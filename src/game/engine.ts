import { create } from 'zustand';
import { alive, db, deviceId, getKV, save, setKV, type StoredEpisode } from '../lib/db';
import { guildFor } from '../lib/guilds';
import { loadCatalog, refOf, storyOrder } from '../lib/directory';
import type { Crest, EpisodeState, LedgerEntry, LedgerKind, ListenDay, Profile, Track } from '../lib/types';
import { addDays, dayKey, debounce, rng, sum, uid, weekKey } from '../lib/util';
import { say, ui } from '../ui/store';
import { BADGES, RARITY } from './badges';
import { type Bounty, dailyBounties, festivalBounties, festivalOn, festivalSpan, showOfTheWeek, weeklyBounty } from './bounties';
import { CHARGES, FIELDS, type Item, ITEMS, itemById, milesFrom, ROAD, TINCTURES } from './items';
import { bonusRate, chapterCoins, chapterXp, listenXp, RANKS, showCoins, showXp, type Standing, standing } from './ranks';
import { computeStats, factsBetween } from './stats';

/* ------------------------------------------------------------------- hero */

interface HeroStore {
  ready: boolean;
  profile: Profile | null;
  xp: number;
  coins: number;
  standing: Standing;
  owned: Set<string>;
  /** XP earned since playback last started; the player shows it ticking up. */
  sessionXp: number;
  fate: Fate | null;
}

export interface Fate {
  day: string;
  value: number;
  ref: string;
  title: string;
}

export const useHero = create<HeroStore>(() => ({
  ready: false,
  profile: null,
  xp: 0,
  coins: 0,
  standing: standing(0),
  owned: new Set(),
  sessionXp: 0,
  fate: null,
}));

const hero = () => useHero.getState();
/** When each show was last heard this session, so most slices skip a history scan. */
const lastHeard = new Map<string, string>();

export function randomCrest(seed: string = uid()): Crest {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const metals = ['or', 'argent'];
  const colours = TINCTURES.map((t) => t.id).filter((t) => !metals.includes(t));
  const a = pick(colours);
  return { field: pick(FIELDS).id, charge: pick(CHARGES), tinctureA: a, tinctureB: pick(colours.filter((c) => c !== a)), tinctureC: pick(metals) };
}

export function newProfile(patch: Partial<Profile> = {}): Profile {
  const now = Date.now();
  const id = patch.id ?? uid();
  return {
    id,
    username: `traveller_${id.slice(0, 4)}`,
    displayName: 'Nameless Traveller',
    title: 'title-wanderer',
    bio: '',
    heroClass: 'bard',
    avatar: { kind: 'crest', crest: randomCrest(id) },
    banner: { kind: 'scene', id: 'scene-tavern' },
    frame: 'frame-oak',
    showcases: [
      { id: 'a', kind: 'now' },
      { id: 'b', kind: 'trophies' },
    ],
    xp: 0,
    badges: [],
    stats: { seconds: 0, episodes: 0, shows: 0, accepted: 0, streak: 0, bestStreak: 0, reviews: 0, bounties: 0, topGenres: [] },
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

export async function loadHero(): Promise<void> {
  lastHeard.clear();
  void db.slices.where('at').below(Date.now() - 30 * 86400e3).delete();
  const [profile, ledger, items, fate] = await Promise.all([
    getKV<Profile | null>('profile', null),
    db.ledger.toArray(),
    db.items.toArray(),
    getKV<Fate | null>('fate', null),
  ]);
  const rows = alive(ledger);
  const xp = sum(rows.map((l) => l.xp));
  useHero.setState({
    ready: true,
    profile,
    xp,
    coins: sum(rows.map((l) => l.coins)),
    standing: standing(xp),
    owned: new Set(alive(items).map((i) => i.item)),
    fate: fate?.day === dayKey() ? fate : null,
  });
}

export async function setProfile(patch: Partial<Profile>): Promise<Profile> {
  const profile = { ...(hero().profile ?? newProfile()), ...patch, updatedAt: Date.now() };
  useHero.setState({ profile });
  await setKV('profile', profile);
  await db.outbox.put({ key: 'profile|me', collection: 'profile', id: 'me', at: profile.updatedAt });
  profileListeners.forEach((fn) => fn(profile));
  return profile;
}
const profileListeners = new Set<(p: Profile) => void>();
export const onProfileSaved = (fn: (p: Profile) => void) => {
  profileListeners.add(fn);
  return () => profileListeners.delete(fn);
};

/* ----------------------------------------------------------------- ledger */

function applyTotals(xp: number, coins: number) {
  const s = hero();
  const before = s.standing;
  const total = s.xp + xp;
  const now = standing(total);
  useHero.setState({ xp: total, coins: s.coins + coins, standing: now });
  if (now.index > before.index) void promote(before.index + 1, now.index);
  else if (now.level > before.level) ui().toast({ icon: 'upgrade', title: `Level ${now.level}`, text: `${now.rank.name} rank`, tone: 'gold' });
}

async function promote(from: number, to: number) {
  for (let i = from; i <= to; i++) {
    const rank = RANKS[i];
    const fresh = await grant({ id: `rank:${rank.id}`, kind: 'badge', xp: 0, coins: 60 * i, label: `Promoted to ${rank.name}` }, { quiet: true });
    if (fresh) ui().celebrate({ kind: 'rank', rank, index: i, items: ITEMS.filter((x) => x.rank === i) });
  }
}

interface Grant {
  id: string;
  kind: LedgerKind;
  xp: number;
  coins: number;
  label: string;
  ref?: string;
  day?: string;
}

/** Reward a deed once. Returns false when this id was already rewarded on any device. */
export async function grant(g: Grant, opts: { quiet?: boolean; icon?: string; text?: string } = {}): Promise<boolean> {
  const fresh = await db.transaction('rw', db.ledger, db.outbox, async () => {
    const old = await db.ledger.get(g.id);
    if (old && !old.deleted) return false;
    await save('ledger', { ...g, at: Date.now(), day: g.day ?? dayKey() });
    return true;
  });
  if (!fresh) return false;
  applyTotals(g.xp, g.coins);
  if (!opts.quiet) ui().toast({ icon: opts.icon ?? 'laurels', title: g.label, text: opts.text, xp: g.xp || undefined, coins: g.coins || undefined, tone: 'gold' });
  return true;
}

export type Deed = 'new-show' | 'old-friend' | 'dusty' | 'archive' | 'bookmark' | 'accept' | 'share' | 'review' | 'thread' | 'reply' | 'message';

const DEED_XP: Partial<Record<Deed, [xp: number, coins: number, perDay: number]>> = {
  'new-show': [40, 4, 5],
  accept: [10, 1, 5],
  bookmark: [10, 1, 5],
  share: [30, 3, 3],
  review: [120, 15, 3],
  thread: [40, 4, 3],
  reply: [15, 1, 8],
};

/** Note something the hero did. Rewards taper off so there is no point in spamming. */
export async function deed(kind: Deed, unique: string, label = ''): Promise<void> {
  const [xp, coins, perDay] = DEED_XP[kind] ?? [0, 0, 0];
  const today = dayKey();
  const already = (await db.ledger.where('day').equals(today).toArray()).filter((l) => l.ref === kind && l.xp > 0).length;
  const paid = already < perDay;
  await grant({ id: `deed:${kind}:${unique}`, kind: 'social', xp: paid ? xp : 0, coins: paid ? coins : 0, label, ref: kind }, { quiet: true });
  reviewSoon();
}

/* -------------------------------------------------------------- listening */

export interface Slice {
  /** Present for slices recorded natively, so each is applied exactly once. */
  id?: string;
  track: Track;
  day: string;
  hour: number;
  seconds: number;
  content: number;
}

let featuredRef: string | undefined;
let featuredFor = '';
async function featured(day: string): Promise<string | undefined> {
  if (featuredFor !== day) {
    featuredFor = day;
    featuredRef = showOfTheWeek((await loadCatalog()).shows, day)?.ref;
  }
  return featuredRef;
}

const emptyDay = (day: string, device: string): Omit<ListenDay, 'updatedAt'> => ({
  id: `${day}:${device}`,
  day,
  device,
  seconds: 0,
  content: 0,
  hours: Array<number>(24).fill(0),
  podcasts: {},
  genres: {},
  finished: 0,
});

const isFestive = (genres: string[] | undefined, tags: string[]) => !!genres?.some((g) => tags.includes(g.toLowerCase()));

let chain: Promise<unknown> = Promise.resolve();
/** Listening updates read-modify-write shared rows, so they run one at a time. */
const inOrder = <T,>(job: () => Promise<T>): Promise<T> => {
  const next = chain.then(job, job);
  chain = next.catch(() => undefined);
  return next;
};

export const recordListening = (slice: Slice) => inOrder(() => applySlice(slice));

async function applySlice({ id, track, day, hour, seconds, content }: Slice): Promise<void> {
  if (!(seconds > 0) || seconds > 4 * 3600) return;
  if (id && (await db.slices.get(id))) return;
  const device = await deviceId();
  const guild = guildFor({ tags: track.genres }).id;
  const festival = festivalOn(day);
  const ref = refOf(track);
  const isFeatured = (await featured(day)) === ref;
  const fate = hero().fate;

  const [today, heardFromShow] = await Promise.all([
    db.days.where('day').equals(day).toArray(),
    db.states.where('podcastId').equals(track.podcastId).filter((s) => s.completed).count(),
  ]);
  const before = sum(alive(today).map((d) => d.seconds));
  const ctx = {
    heroClass: hero().profile?.heroClass ?? 'bard',
    guild,
    heardFromShow,
    featured: isFeatured || (!!festival && isFestive(track.genres, festival.tags)),
    blessed: fate?.day === day && fate.value === 20 && fate.ref === ref,
  };
  const xp = listenXp(seconds, before, ctx);
  const knownShow = await wasHeardBefore(track.podcastId, day);

  await db.transaction('rw', [db.days, db.ledger, db.outbox, db.slices], async () => {
    const row = { ...emptyDay(day, device), ...(await db.days.get(`${day}:${device}`)) };
    row.hours = row.hours.slice();
    row.hours[hour] += seconds;
    row.seconds += seconds;
    row.content += content;
    row.podcasts = { ...row.podcasts, [track.podcastId]: (row.podcasts[track.podcastId] ?? 0) + seconds };
    const genres: Record<string, number> = { ...row.genres, [guild]: (row.genres[guild] ?? 0) + seconds };
    if (festival && isFestive(track.genres, festival.tags)) genres['~festival'] = (genres['~festival'] ?? 0) + seconds;
    if (isFeatured) genres['~featured'] = (genres['~featured'] ?? 0) + seconds;
    row.genres = genres;
    await save('days', row);
    const key = `listen:${day}:${device}`;
    const old = await db.ledger.get(key);
    await save('ledger', { id: key, kind: 'listen', day, at: Date.now(), xp: (old?.xp ?? 0) + xp, coins: 0, label: 'Listening' });
    if (id) await db.slices.put({ id, at: Date.now() });
  });
  useHero.setState({ sessionXp: hero().sessionXp + xp });
  applyTotals(xp, 0);

  if (!knownShow.ever) await deed('new-show', track.podcastId, `First steps into ${track.podcastTitle}`);
  else if (knownShow.last && knownShow.last < addDays(day, -14)) await deed('old-friend', `${track.podcastId}:${day}`, `Back to ${track.podcastTitle}`);
  reviewSoon();
}

async function wasHeardBefore(podcastId: string, day: string): Promise<{ ever: boolean; last?: string }> {
  const cached = lastHeard.get(podcastId);
  if (cached) return { ever: true, last: cached === day ? undefined : cached };
  const rows = alive(await db.days.toArray()).filter((d) => d.podcasts[podcastId]);
  const last = rows.map((d) => d.day).sort().at(-1);
  lastHeard.set(podcastId, day);
  return { ever: !!last, last };
}

/** Current bonus on XP for a track, for display in the player. */
export async function currentBonus(track: Track): Promise<number> {
  const day = dayKey();
  const festival = festivalOn(day);
  const fate = hero().fate;
  return bonusRate({
    heroClass: hero().profile?.heroClass ?? 'bard',
    guild: guildFor({ tags: track.genres }).id,
    heardFromShow: await db.states.where('podcastId').equals(track.podcastId).filter((s) => s.completed).count(),
    featured: (await featured(day)) === refOf(track) || (!!festival && isFestive(track.genres, festival.tags)),
    blessed: fate?.day === day && fate.value === 20 && fate.ref === refOf(track),
  });
}

/* ------------------------------------------------------ progress and shows */

export async function savePosition(track: Track, position: number, duration: number, at = Date.now()): Promise<void> {
  const old = await db.states.get(track.id);
  if (old?.lastPlayedAt && old.lastPlayedAt > at) return;
  // Going back for the credits is not a fresh start.
  const again = at - (old?.completedAt ?? 0) > 10 * 60e3 && position > 30 && position < (duration || Infinity) - 60;
  await save('states', {
    ...(old ?? { id: track.id, podcastId: track.podcastId, completed: false, plays: 0 }),
    track: { ...track, duration: duration || track.duration },
    position,
    duration: duration || old?.duration || track.duration,
    // Starting a finished chapter again begins a fresh listen without losing the old medal.
    completed: !!old?.completed && !again,
    lastPlayedAt: at,
    deleted: false,
  } as EpisodeState);
}

export async function completeTrack(track: Track, at = Date.now()): Promise<void> {
  const old = await db.states.get(track.id);
  if (old?.completed && old.completedAt && at - old.completedAt < 5 * 60e3) return;
  const plays = (old?.plays ?? 0) + 1;
  const day = dayKey(at);
  await save('states', {
    ...(old ?? { id: track.id, podcastId: track.podcastId }),
    track,
    position: 0,
    duration: old?.duration || track.duration,
    completed: true,
    completedAt: at,
    plays,
    lastPlayedAt: at,
  } as EpisodeState);

  const again = plays > 1;
  const xp = Math.round(chapterXp(track.duration) * (again ? 0.4 : 1));
  await grant(
    { id: again ? `chapter:${track.id}#${plays}` : `chapter:${track.id}`, kind: 'episode', xp, coins: again ? 1 : chapterCoins(track.duration), label: again ? 'Chapter relived' : 'Chapter complete', day },
    { icon: 'open-book', text: track.title },
  );
  const age = at - track.publishedAt;
  if (track.publishedAt && age > 365 * 86400e3) await deed('dusty', track.id);
  if (track.publishedAt && age > 5 * 365 * 86400e3) await deed('archive', track.id);
  await checkShow(track.podcastId);
  reviewSoon();
}

/** Mark a chapter heard or unheard by hand. This tidies the log but earns nothing. */
export async function markHeard(tracks: Track[], heard: boolean): Promise<void> {
  const olds = await db.states.bulkGet(tracks.map((t) => t.id));
  await save(
    'states',
    ...tracks.map(
      (track, i) =>
        ({
          ...(olds[i] ?? { id: track.id, podcastId: track.podcastId, plays: 0 }),
          track,
          position: 0,
          duration: olds[i]?.duration || track.duration,
          completed: heard,
          completedAt: heard ? (olds[i]?.completedAt ?? Date.now()) : undefined,
        }) as EpisodeState,
    ),
  );
}

async function checkShow(podcastId: string): Promise<void> {
  const podcast = await db.podcasts.get(podcastId);
  if (!podcast || podcast.partial) return;
  const chapters = (await db.episodes.where('podcastId').equals(podcastId).toArray()).filter((e) => e.kind === 'full');
  if (chapters.length < 3) return;
  const states = await db.states.bulkGet(chapters.map((e) => e.id));
  if (!states.every((s) => s?.completed)) return;
  // Completing must mean listening: hand-marked chapters do not count towards a medallion.
  const earned = await db.ledger.bulkGet(chapters.map((e) => `chapter:${e.id}`));
  if (earned.filter(Boolean).length < chapters.length * 0.9) return;
  const tier = Math.max(1, Math.min(...states.map((s) => s!.plays || 1)));
  const id = `show:${podcastId}`;
  const old = await db.badges.get(id);
  if (old && !old.deleted && (old.tier ?? 1) >= tier) return;
  await save('badges', { id, badge: 'completionist', earnedAt: old?.earnedAt ?? Date.now(), tier, podcast: { id: podcast.id, title: podcast.title, artwork: podcast.artwork, author: podcast.author, appleId: podcast.appleId, feedUrl: podcast.feedUrl } });
  const xp = tier === 1 ? showXp(chapters.length) : 300;
  const coins = tier === 1 ? showCoins(chapters.length) : 50;
  const fresh = await grant({ id: `show:${podcastId}:${tier}`, kind: 'show', xp, coins, label: `Finished ${podcast.title}`, ref: String(chapters.length) }, { quiet: true });
  if (fresh) ui().celebrate({ kind: 'show', podcast, chapters: chapters.length, tier, xp, coins });
}

/**
 * The chapters that follow one, in the order in which its show is heard. Chapters that were heard before are passed
 * over, unless this one is being heard again as well or nothing new is left.
 */
export async function chaptersAfter(track: Pick<Track, 'id' | 'podcastId' | 'publishedAt'>, count: number, again = false): Promise<StoredEpisode[]> {
  const [all, states, sub] = await Promise.all([
    db.episodes.where('podcastId').equals(track.podcastId).toArray(),
    db.states.where('podcastId').equals(track.podcastId).toArray(),
    db.subs.get(track.podcastId),
  ]);
  const newestFirst = !!sub && !sub.deleted && sub.settings.order === 'newest';
  const order = storyOrder(all.filter((e) => e.kind === 'full'));
  if (newestFirst) order.reverse();
  const at = order.findIndex((e) => e.id === track.id);
  // After an extra the story goes on where it was when the extra came out.
  const rest = at >= 0 ? order.slice(at + 1) : order.filter((e) => (newestFirst ? e.publishedAt < track.publishedAt : e.publishedAt > track.publishedAt));
  const heard = new Set(alive(states).flatMap((s) => (s.completed ? [s.id] : [])));
  const fresh = again ? [] : rest.filter((e) => !heard.has(e.id));
  return (fresh.length ? fresh : rest).slice(0, count);
}
/* ---------------------------------------------------- bounties and badges */

export interface BoardState {
  daily: (Bounty & { progress: number; done: boolean })[];
  weekly: Bounty & { progress: number; done: boolean };
  festival?: { id: string; start: string; end: string; year: number; tasks: (Bounty & { progress: number; done: boolean })[] };
}

export async function boardState(day: string = dayKey()): Promise<BoardState> {
  const who = hero().profile?.id ?? 'guest';
  const festival = festivalOn(day);
  const span = festival && festivalSpan(festival, day);
  const monday = weekKey(day);
  const [today, week, feast] = await Promise.all([
    factsBetween(day, day),
    factsBetween(monday, addDays(monday, 6)),
    span ? factsBetween(span.start, span.end) : undefined,
  ]);
  const daily = dailyBounties(day, who);
  const weekly = weeklyBounty(day, who);
  const fest = festival && span ? festivalBounties(festival, span.year) : [];
  const claimed = new Set((await db.ledger.bulkGet([...daily, weekly, ...fest].map((b) => b.key))).filter((l) => l && !l.deleted).map((l) => l!.id));
  const view = (b: Bounty, facts: typeof today) => {
    const done = claimed.has(b.key);
    return { ...b, progress: done ? b.goal : Math.min(b.goal, b.read(facts)), done };
  };
  return {
    daily: daily.map((b) => view(b, today)),
    weekly: view(weekly, week),
    festival: festival && span && feast ? { id: festival.id, start: span.start, end: span.end, year: span.year, tasks: fest.map((b) => view(b, feast)) } : undefined,
  };
}

let companions = 0;
export const setCompanionCount = (n: number) => {
  if (n !== companions) {
    companions = n;
    reviewSoon();
  }
};

export async function reviewDeeds(): Promise<void> {
  const day = dayKey();
  const board = await boardState(day);
  for (const b of [...board.daily, board.weekly])
    if (!b.done && b.progress >= b.goal)
      await grant({ id: b.key, kind: 'bounty', xp: b.xp, coins: b.coins, label: `Bounty complete: ${b.title}` }, { icon: b.icon, text: b.text });

  const festival = festivalOn(day);
  if (festival && board.festival) {
    let done = 0;
    for (const b of board.festival.tasks) {
      if (!b.done && b.progress >= b.goal)
        await grant({ id: b.key, kind: 'event', xp: b.xp, coins: b.coins, label: `${festival.name}: ${b.title}` }, { icon: b.icon, text: b.text });
      if (b.done || b.progress >= b.goal) done++;
    }
    if (done === festival.tasks.length) {
      const fresh = await grant({ id: `event:${festival.id}:${board.festival.year}:all`, kind: 'event', xp: 1000, coins: 150, label: `${festival.name} complete`, ref: 'festival-complete' }, { quiet: true });
      if (fresh) {
        await obtain(festival.reward);
        ui().celebrate({ kind: 'festival', name: festival.name, icon: festival.icon, item: itemById.get(festival.reward) });
      }
    }
  }

  const profile = hero().profile;
  const stats = await computeStats({ companions, crest: !!profile && (await getKV('crestMade', false)) });
  for (const w of ROAD)
    if (w.miles && stats.miles >= w.miles)
      await grant({ id: `road:${w.miles}`, kind: 'journey', xp: w.xp, coins: w.coins, label: `Reached ${w.name}` }, { icon: w.icon, text: w.tale });

  const have = new Set(alive(await db.badges.toArray()).map((b) => b.id));
  for (const b of BADGES) {
    if (have.has(b.id) || b.value(stats) < b.goal) continue;
    await save('badges', { id: b.id, badge: b.id, earnedAt: Date.now() });
    const r = RARITY[b.rarity];
    // Everyday badges arrive as a passing toast; only the rarer ones stop the music.
    const small = b.rarity === 'common';
    await grant({ id: `badge:${b.id}`, kind: 'badge', xp: r.xp, coins: r.coins, label: `Badge earned: ${b.name}` }, { quiet: !small, icon: b.icon, text: b.flavour });
    if (!small) ui().celebrate({ kind: 'badge', badge: b });
  }
}

const reviewSoon = debounce(() => void inOrder(reviewDeeds).catch((e) => console.warn('review', e)), 900);
export { reviewSoon };

/* ------------------------------------------------------- merchant and fate */

export async function obtain(id: string): Promise<void> {
  if (hero().owned.has(id)) return;
  await save('items', { id, item: id, acquiredAt: Date.now() });
  useHero.setState({ owned: new Set([...hero().owned, id]) });
}

export async function buy(item: Item): Promise<boolean> {
  if (!item.price || hero().coins < item.price || hero().owned.has(item.id)) return false;
  const paid = await grant({ id: `spend:${item.id}`, kind: 'spend', xp: 0, coins: -item.price, label: `Bought ${item.name}` }, { quiet: true });
  if (!paid) return false;
  await obtain(item.id);
  reviewSoon();
  return true;
}

export const REROLL_COST = 25;

/** Cast the die. The first roll each day is free; later ones cost crowns. */
export async function castFate(show: { ref: string; title: string }, value: number): Promise<Fate | null> {
  const day = dayKey();
  const n = (await db.ledger.where('day').equals(day).toArray()).filter((l) => l.kind === 'roll').length;
  if (n && hero().coins < REROLL_COST) {
    say('Not enough crowns', `Another roll today costs ${REROLL_COST}.`, 'coins');
    return null;
  }
  const fate: Fate = { day, value, ref: show.ref, title: show.title };
  await grant({ id: `roll:${day}:${n}`, kind: 'roll', xp: value === 20 ? 200 : value * 3, coins: n ? -REROLL_COST : value === 1 ? 20 : Math.ceil(value / 2), label: `Rolled a ${value}`, ref: String(value) }, { quiet: true });
  await setKV('fate', fate);
  useHero.setState({ fate });
  reviewSoon();
  return fate;
}

export const rollsToday = async () => (await db.ledger.where('day').equals(dayKey()).toArray()).filter((l) => l.kind === 'roll').length;

export async function recentLedger(limit = 60): Promise<LedgerEntry[]> {
  return alive(await db.ledger.orderBy('at').reverse().limit(limit * 2).toArray()).filter((l) => l.label && (l.xp || l.coins)).slice(0, limit);
}

export const milesNow = async () => milesFrom((await computeStats()).seconds);
