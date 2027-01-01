import type { Table } from 'dexie';
import { create } from 'zustand';
import { loadHero, newProfile, onProfileSaved, setCompanionCount, setProfile, useHero } from '../game/engine';
import { mergeDays, computeStats } from '../game/stats';
import { alive, type Collection, COLLECTIONS, db, getKV, type OutboxRow, save, setKV } from '../lib/db';
import { setFeedProxy, SITE } from '../lib/directory';
import { fetchJson, isNative } from '../lib/http';
import { type Proof, proofIn } from '../lib/links';
import { refreshAll } from '../lib/subs';
import type { EpisodeState, Profile, PublicBadge, Subscription, Synced, Track } from '../lib/types';
import { addDays, dayKey, debounce } from '../lib/util';
import { reorderQueue, usePlayer } from '../player/store';
import { complain, ui } from '../ui/store';
import { PracticeRealm } from './practice';
import type { Realm, Rumour, Session, SyncRow } from './types';

interface RealmStore {
  realm: Realm;
  session: Session | null;
  ready: boolean;
  /** Unread ravens. */
  unread: number;
  /** Heroes waiting for an answer to their invitation. */
  asking: number;
  syncing: boolean;
  syncedAt: number;
  syncError?: string;
  /** Somebody came in through the link of a password letter. */
  letter?: Proof | 'stale';
  /** Who has signed in and had their things fetched. */
  settled?: string;
}

export const useRealm = create<RealmStore>(() => ({
  realm: new PracticeRealm(),
  session: null,
  ready: false,
  unread: 0,
  asking: 0,
  syncing: false,
  syncedAt: 0,
}));

export const realm = () => useRealm.getState().realm;

/** Keep what a letter's link carries for the account page. False for every other address. */
export function openLetter(url: string): boolean {
  const letter = proofIn(url);
  if (letter) useRealm.setState({ letter });
  return !!letter;
}

/* ----------------------------------------------------------- where is it? */

export interface RealmConfig {
  url: string;
  key: string;
}
const CONFIG = 'jaskier.realm';

const valid = (c: Partial<RealmConfig> | null | undefined): c is RealmConfig => !!c?.url && !!c.key && /^https?:\/\/[^\s]+$/.test(c.url) && !/service_role|^sb_secret_/.test(c.key);

export function savedConfig(): RealmConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG) ?? 'null') as RealmConfig | null;
    return valid(c) ? c : null;
  } catch {
    return null;
  }
}

/** Point this device at a realm by hand, for testing before the site is configured. */
export function saveConfig(c: RealmConfig | null): void {
  if (c?.key.trim().startsWith('sb_secret_')) throw new Error('That is a secret key. It must never be put in an app. Use the publishable key.');
  if (c && !valid({ ...c, url: c.url.replace(/\/+$/, '') })) throw new Error('That does not look like a project address and publishable key.');
  if (c) localStorage.setItem(CONFIG, JSON.stringify({ url: c.url.trim().replace(/\/+$/, ''), key: c.key.trim() }));
  else localStorage.removeItem(CONFIG);
}

async function findConfig(): Promise<RealmConfig | null> {
  const saved = savedConfig();
  if (saved) return saved;
  // One small file on the website tells every installed app where the realm is.
  for (const url of isNative ? [`${SITE}config.json`, new URL('config.json', document.baseURI).href] : [new URL('config.json', document.baseURI).href]) {
    try {
      const c = (await fetchJson<{ realm?: RealmConfig }>(url, 6000)).realm;
      if (valid(c)) {
        const clean = { url: c.url.replace(/\/+$/, ''), key: c.key };
        await setKV('realm:config', clean);
        return clean;
      }
      if (c) break;
    } catch {
      /* offline: fall back to the last known realm */
    }
  }
  const last = await getKV<RealmConfig | null>('realm:config', null);
  return navigator.onLine ? null : last;
}

/* ------------------------------------------------------------------- start */

let stopBells: (() => void) | undefined;
let joining: Promise<void> | undefined;

const checkBells = debounce(async () => {
  const { realm: r, session } = useRealm.getState();
  if (!session) return useRealm.setState({ unread: 0, asking: 0 });
  try {
    const [talks, people] = await Promise.all([r.conversations(), r.companions()]);
    const unread = talks.reduce((t, c) => t + c.unread, 0);
    const fresh = talks.find((c) => c.unread);
    if (fresh && unread > useRealm.getState().unread && !location.hash.startsWith('#/ravens')) ui().toast({ icon: 'raven', title: 'A raven has arrived', text: fresh.last?.text.slice(0, 80), to: `/ravens/${fresh.id}` });
    useRealm.setState({ unread, asking: people.incoming.length });
    setCompanionCount(people.friends.length);
  } catch {
    /* try again on the next bell */
  }
}, 250);

async function enter(session: Session | null) {
  const r = realm();
  const was = useRealm.getState().session;
  useRealm.setState({ session, ready: true });
  stopBells?.();
  stopBells = undefined;
  if (!session) {
    useRealm.setState({ unread: 0, asking: 0, settled: undefined });
    return;
  }
  stopBells = r.watchRavens(checkBells);
  checkBells();
  try {
    if (r.info.kind === 'cloud' && was?.userId !== session.userId) joining = joinRealm(session).finally(() => (joining = undefined));
    await joining; // the same sign-in can be announced twice
  } finally {
    useRealm.setState({ settled: session.userId });
  }
}

/** Waits until whoever just signed in is here with their belongings, or for as long as patience lasts. */
export function arrived(patience = 20_000): Promise<void> {
  const here = () => {
    const { session, settled } = useRealm.getState();
    return !!session && session.userId === settled;
  };
  if (here()) return Promise.resolve();
  return new Promise((ok) => {
    const done = () => {
      stop();
      clearTimeout(late);
      ok();
    };
    const stop = useRealm.subscribe(() => here() && done());
    const late = setTimeout(done, patience);
  });
}

export async function startRealm(): Promise<void> {
  const config = await findConfig();
  if (config) {
    const { CloudRealm } = await import('./cloud');
    const cloud = new CloudRealm(config.url, config.key);
    useRealm.setState({ realm: cloud });
    setFeedProxy((url) => cloud.feedText(url));
  }
  const r = realm();
  r.onSession((s) => void enter(s).catch((e) => complain('The realm is out of reach', e)));
  try {
    await enter(await r.session());
  } catch {
    useRealm.setState({ ready: true });
  }
  onProfileSaved(() => soon());
  setInterval(() => void idleSync(), 45000);
  addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => void (document.hidden ? flush() : syncNow()));
}

/* -------------------------------------------------------------------- sync */

interface Guest {
  states: EpisodeState[];
  subs: Subscription[];
  queue: Track[];
}

/**
 * The newest copy of a record wins, but what somebody tries out on a new phone before signing in is always newest. So it
 * steps back behind everything the account already has: the hero's page, Up Next, places in chapters, settings of shows.
 */
async function stepBack(): Promise<Guest> {
  const guest = { states: await db.states.toArray(), subs: await db.subs.toArray(), queue: (await db.queue.get('main'))?.tracks ?? [] };
  const { profile } = useHero.getState();
  if (profile) {
    useHero.setState({ profile: { ...profile, updatedAt: 1 } });
    await setKV('profile', { ...profile, updatedAt: 1 });
  }
  for (const table of [db.states, db.subs, db.queue] as Table<Synced, string>[]) await table.toCollection().modify({ updatedAt: 1 });
  return guest;
}

/** After the account's own records are in: keep what is new to it, and whatever got further than it had. */
async function catchUp(guest: Guest): Promise<void> {
  const states = await db.states.bulkGet(guest.states.map((s) => s.id));
  const kept = guest.states.map((mine, i) => {
    const theirs = states[i];
    if (!theirs || theirs.updatedAt === 1) return mine;
    const further = !mine.deleted && !theirs.completed && (mine.completed || mine.position > theirs.position);
    const starred = theirs.starred || mine.starred;
    return further || starred !== theirs.starred ? { ...(further ? mine : theirs), starred } : undefined;
  });
  await save('states', ...kept.filter((s) => !!s));
  const subs = await db.subs.bulkGet(guest.subs.map((s) => s.id));
  await save('subs', ...guest.subs.filter((mine, i) => !subs[i] || subs[i].updatedAt === 1 || (subs[i].deleted && !mine.deleted)));
  const line = (await db.queue.get('main'))?.tracks ?? [];
  const known = new Set([...line.map((t) => t.id), usePlayer.getState().track?.id]);
  await reorderQueue([...line, ...guest.queue.filter((t) => !known.has(t.id))]);
}

async function joinRealm(session: Session): Promise<void> {
  const owner = await getKV<string>('sync:user', '');
  if (owner && owner !== session.userId) {
    // Another hero used this device. Their records stay safe in the realm, not here.
    await db.transaction('rw', [...COLLECTIONS.map((c) => db[c]), db.outbox, db.slices, db.kv], async () => {
      for (const c of COLLECTIONS) await db[c].clear();
      await db.outbox.clear();
      await db.slices.clear();
      for (const k of ['profile', 'fate', 'now', 'ending', 'crestMade', 'announced']) await db.kv.delete(k);
    });
    await setKV('sync:cursor', 0);
    useHero.setState({ profile: null });
  }
  const guest = owner !== session.userId ? await stepBack() : undefined;
  if (guest) {
    // Whatever was earned before signing in comes along.
    const now = Date.now();
    for (const collection of COLLECTIONS) {
      const ids = (await db[collection].toCollection().primaryKeys()) as string[];
      await db.outbox.bulkPut(ids.map((id): OutboxRow => ({ key: `${collection}|${id}`, collection, id, at: now })));
    }
    await setKV('sync:cursor', 0);
  }
  await pullAll();
  if (guest) {
    await catchUp(guest);
    // Only now, so that a first visit cut short starts over instead of counting as done.
    await setKV('sync:user', session.userId);
  }
  const mine = useHero.getState().profile;
  const theirs = await realm().profile(session.username);
  const base = mine && (mine.id === session.userId || !owner) ? mine : (theirs ?? newProfile({ id: session.userId }));
  if (base.id !== session.userId || base.username !== session.username)
    await setProfile({ ...base, id: session.userId, username: session.username, displayName: base.displayName === 'Nameless Traveller' ? (theirs?.displayName ?? base.displayName) : base.displayName });
  await syncNow();
}

const BATCH = 300;

async function pushAll(): Promise<number> {
  const r = realm();
  let sent = 0;
  for (;;) {
    const box = await db.outbox.orderBy('at').limit(BATCH).toArray();
    if (!box.length || !r.push) return sent;
    const rows: SyncRow[] = [];
    for (const o of box) {
      if (o.collection === 'profile') {
        const p = useHero.getState().profile;
        if (p) rows.push({ collection: 'profile', id: 'me', data: p as unknown as Record<string, unknown>, updatedAt: p.updatedAt });
        continue;
      }
      const row = (await db[o.collection].get(o.id)) as Synced | undefined;
      if (row) rows.push({ collection: o.collection, id: o.id, data: row as unknown as Record<string, unknown>, updatedAt: row.updatedAt });
    }
    if (rows.length) await r.push(rows);
    // Keep anything that changed again while it was being sent.
    await db.transaction('rw', db.outbox, async () => {
      const now = await db.outbox.bulkGet(box.map((o) => o.key));
      await db.outbox.bulkDelete(box.filter((o, i) => now[i]?.at === o.at).map((o) => o.key));
    });
    sent += rows.length;
    if (box.length < BATCH) return sent;
  }
}

export async function applyRows(rows: SyncRow[]): Promise<Set<string>> {
  const touched = new Set<string>();
  const groups = new Map<Collection, SyncRow[]>();
  for (const row of rows) {
    if (row.collection === 'profile') {
      const p = { ...(row.data as unknown as Profile), updatedAt: row.updatedAt };
      if (row.updatedAt > (useHero.getState().profile?.updatedAt ?? 0)) {
        useHero.setState({ profile: p });
        await setKV('profile', p);
        touched.add('profile');
      }
    } else if (COLLECTIONS.includes(row.collection)) groups.set(row.collection, [...(groups.get(row.collection) ?? []), row]);
  }
  for (const [collection, list] of groups) {
    const table = db[collection] as unknown as Table<Synced, string>;
    await db.transaction('rw', table, async () => {
      const have = await table.bulkGet(list.map((r) => r.id));
      const newer = list.filter((r, i) => r.updatedAt > (have[i]?.updatedAt ?? 0)).map((r) => ({ ...r.data, id: r.id, updatedAt: r.updatedAt }));
      if (newer.length) {
        await table.bulkPut(newer);
        touched.add(collection);
      }
    });
  }
  return touched;
}

async function pullAll(): Promise<void> {
  const r = realm();
  if (!r.pull) return;
  const touched = new Set<string>();
  for (;;) {
    const page = await r.pull(await getKV('sync:cursor', 0));
    (await applyRows(page.rows)).forEach((t) => touched.add(t));
    await setKV('sync:cursor', page.cursor);
    if (!page.more) break;
  }
  if (touched.has('ledger') || touched.has('items')) await loadHero();
  // Shows accepted on another device arrive without their chapters, so fetch those now.
  if (touched.has('subs')) void refreshAll();
  if (touched.has('queue') && !usePlayer.getState().playing) usePlayer.setState({ queue: (await db.queue.get('main'))?.tracks ?? [] });
}

let running: Promise<void> | undefined;

export function syncNow(): Promise<void> {
  const { realm: r, session } = useRealm.getState();
  if (!session || !r.push || !navigator.onLine) return Promise.resolve();
  running ??= (async () => {
    useRealm.setState({ syncing: true });
    try {
      await pullAll();
      const sent = await pushAll();
      if (sent || Date.now() - (await getKV('published:at', 0)) > 10 * 60e3) {
        await r.publish(await publicProfile());
        await setKV('published:at', Date.now());
      }
      useRealm.setState({ syncedAt: Date.now(), syncError: undefined });
    } catch (e) {
      useRealm.setState({ syncError: (e as Error).message });
    } finally {
      useRealm.setState({ syncing: false });
      running = undefined;
    }
  })();
  return running;
}

const soon = debounce(() => void syncNow(), 4000);
const flush = async () => void ((await db.outbox.count()) && (await syncNow()));
const idleSync = async () => {
  if (document.hidden) return;
  if (useRealm.getState().session) realm().ring?.();
  if ((await db.outbox.count()) || Date.now() - useRealm.getState().syncedAt > 3 * 60e3) await syncNow();
};

/** The profile as others may see it: chosen decorations plus freshly counted deeds. */
export async function publicProfile(): Promise<Profile> {
  const h = useHero.getState();
  const [stats, badges, days] = await Promise.all([computeStats(), db.badges.toArray(), db.days.where('day').above(addDays(dayKey(), -371)).toArray()]);
  const { track, playing } = usePlayer.getState();
  const top = Object.entries(stats.guildSeconds).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g]) => g);
  return {
    ...(h.profile ?? newProfile()),
    xp: Math.round(h.xp),
    badges: alive(badges)
      .sort((a, b) => b.earnedAt - a.earnedAt)
      .slice(0, 300)
      .map((b): PublicBadge => ({ badge: b.badge, earnedAt: b.earnedAt, title: b.podcast?.title, artwork: b.podcast?.artwork, tier: b.tier })),
    stats: {
      seconds: Math.round(stats.seconds),
      episodes: stats.episodes,
      shows: stats.shows,
      accepted: stats.accepted,
      streak: stats.streak,
      bestStreak: stats.bestStreak,
      reviews: stats.reviews,
      bounties: stats.bounties,
      topGenres: top,
      journey: Math.round(stats.miles),
      heatmap: Object.fromEntries([...mergeDays(alive(days))].map(([d, t]) => [d, Math.round(t.seconds / 60)])),
    },
    nowPlaying: track
      ? { title: track.title, podcastTitle: track.podcastTitle, artwork: track.artwork, at: playing ? Date.now() : 0, podcast: { id: track.podcastId, title: track.podcastTitle, author: '', artwork: track.artwork, feedUrl: track.feedUrl ?? '', appleId: track.appleId } }
      : null,
  };
}

/** Tell companions about a milestone, at most once each. */
export async function announce(key: string, r: Pick<Rumour, 'kind' | 'text' | 'podcast'>): Promise<void> {
  if (!useRealm.getState().session) return;
  const told = await getKV<string[]>('announced', []);
  if (told.includes(key)) return;
  await setKV('announced', [...told.slice(-400), key]);
  await realm().announce(r).catch(() => undefined);
}

/* ------------------------------------------------------------------ backup */

export async function exportSave(): Promise<Blob> {
  const data: Record<string, unknown> = { app: 'jaskier', version: 1, exportedAt: new Date().toISOString(), profile: useHero.getState().profile };
  for (const c of COLLECTIONS) data[c] = await db[c].toArray();
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

export async function importSave(text: string): Promise<number> {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (data.app !== 'jaskier') throw new Error('That is not a Jaskier save file.');
  let n = 0;
  for (const c of COLLECTIONS) {
    const rows = (Array.isArray(data[c]) ? data[c] : []) as Synced[];
    const have = (await db[c].bulkGet(rows.map((r) => r.id) as never)) as (Synced | undefined)[];
    const newer = rows.filter((r, i) => typeof r.id === 'string' && (r.updatedAt ?? 0) > (have[i]?.updatedAt ?? 0));
    for (let i = 0; i < newer.length; i += 500) await save(c, ...(newer.slice(i, i + 500) as never[]));
    n += newer.length;
  }
  if (!useHero.getState().profile && data.profile) await setProfile(data.profile as Profile);
  await loadHero();
  return n;
}
