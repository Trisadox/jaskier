import { create } from 'zustand';
import { boardState, chaptersAfter, completeTrack, currentBonus, recordListening, savePosition, useHero } from '../game/engine';
import { computeStats } from '../game/stats';
import { alive, alter, db, getKV, save, setKV } from '../lib/db';
import { refreshShow, storyOrder, toTrack } from '../lib/directory';
import type { Chapter } from '../lib/feedParser';
import { chaptersFromNotes, loadChapters } from '../lib/formats';
import { isNative } from '../lib/http';
import { isNoted, markOf } from '../lib/marks';
import { settings, useSettings } from '../lib/settings';
import type { EpisodeState, Podcast, ShowSettings, Track } from '../lib/types';
import { dayKey, debounce, fmtClock, plural, pool, uid } from '../lib/util';
import { complain, say, ui } from '../ui/store';
import { type DownloadStatus, JaskierNative, type NativeSleep, type NativeState, type NativeTrack, type Skipped } from './native';
import { WebEngine } from './webEngine';

export interface PlayerState {
  track: Track | null;
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  buffered: number;
  speed: number;
  trimSilence: boolean;
  volume: number;
  skipAds: boolean;
  skipCredits: boolean;
  /** Adverts found in the recording so far. */
  adverts: [from: number, to: number][];
  /** Where the story ends and the makers begin to speak, once that is known. */
  credits: number | null;
  /** This host does not let a browser look into its recordings, so nothing can be skipped or made louder. */
  sealed: boolean;
  queue: Track[];
  /** What plays by itself once Up Next is empty. */
  upcoming: Track[];
  sleep: NativeSleep;
  chapters: Chapter[];
  /** Bonus on XP for the current show, 0.15 = +15%. */
  bonus: number;
  error?: string;
}

export const usePlayer = create<PlayerState>(() => ({
  track: null,
  playing: false,
  buffering: false,
  position: 0,
  duration: 0,
  buffered: 0,
  speed: 1,
  trimSilence: false,
  volume: 1,
  skipAds: false,
  skipCredits: false,
  adverts: [],
  credits: null,
  sealed: false,
  queue: [],
  upcoming: [],
  sleep: { mode: 'off' },
  chapters: [],
  bonus: 0,
}));

const get = usePlayer.getState;
const set = usePlayer.setState;

/* ---------------------------------------------------------- per-show care */

async function careFor(podcastId: string): Promise<ShowSettings> {
  const sub = await db.subs.get(podcastId);
  return sub && !sub.deleted ? sub.settings : {};
}

type Care = Pick<PlayerState, 'speed' | 'trimSilence' | 'volume' | 'skipAds' | 'skipCredits'>;

/** How a show is played: its own settings, and the usual ones for the rest. */
function careOf(own: ShowSettings): Care {
  const s = settings();
  return {
    speed: own.speed ?? s.speed,
    trimSilence: own.trimSilence ?? s.trimSilence,
    volume: own.volume ?? (own.boost ? 2 : s.volume),
    skipAds: own.skipAds ?? s.skipAds,
    skipCredits: own.skipCredits ?? s.skipCredits,
  };
}
/** Pick the story back up a little earlier the longer it has been put down. */
export function rewindFor(lastPlayedAt: number | undefined, now = Date.now()): number {
  const away = lastPlayedAt ? (now - lastPlayedAt) / 60e3 : 0;
  return away > 24 * 60 ? 30 : away > 60 ? 15 : away > 5 ? 5 : 0;
}

async function toNative(track: Track, from?: number): Promise<NativeTrack> {
  const [own, state, credits] = await Promise.all([careFor(track.podcastId), db.states.get(track.id), markOf(track)]);
  // Whoever only looked in for a moment begins at the beginning.
  const resume = state && !state.completed && !state.deleted && state.position > 20 ? state.position - rewindFor(state.lastPlayedAt) : 0;
  return {
    id: track.id,
    podcastId: track.podcastId,
    url: track.audioUrl,
    title: track.title,
    podcastTitle: track.podcastTitle,
    artwork: track.artwork,
    duration: track.duration,
    startAt: from ?? Math.max(0, resume),
    skipIntro: own.skipIntro ?? 0,
    skipOutro: own.skipOutro ?? 0,
    ...careOf(own),
    // Megaphone writes the length of a file into its feeds that carried the adverts of that day.
    told: /megaphone/i.test(track.audioUrl) ? 0 : track.duration,
    credits,
    genres: track.genres ?? [],
  };
}

/* ------------------------------------------------------- what comes next */

/** This chapter was heard before, so what follows it is wanted again, too. */
let rehearing: string | undefined;

/** The chapters of a show may not be on this device, for example when it was accepted on another one. */
async function knowShow(track: Track): Promise<Podcast | undefined> {
  const have = await db.podcasts.get(track.podcastId);
  if (have && (await db.episodes.where('podcastId').equals(track.podcastId).count())) return have;
  if (!have && !track.feedUrl) return undefined;
  const { podcastId: id, appleId, feedUrl = '', podcastTitle: title, artwork, genres = [] } = track;
  return refreshShow(have ?? { id, appleId, feedUrl, title, author: '', description: '', artwork, genres }).catch(() => have);
}

/** What plays once Up Next runs dry: the following chapters of the same story. */
async function continuation(after: Track, count: number): Promise<Track[]> {
  if (!settings().autoContinue) return [];
  const podcast = await db.podcasts.get(after.podcastId);
  if (!podcast) return [];
  return (await chaptersAfter(after, count, after.id === rehearing)).map((e) => toTrack(e, podcast));
}

/** Enough to keep going for days without the app being opened. */
const AHEAD = 40;

async function followers(track: Track): Promise<Track[]> {
  const queue = get().queue.filter((t) => t.id !== track.id);
  const ids = new Set([track.id, ...queue.map((t) => t.id)]);
  return (await continuation(queue.at(-1) ?? track, AHEAD)).filter((t) => !ids.has(t.id));
}

async function upcomingNative(track: Track): Promise<NativeTrack[]> {
  const upcoming = await followers(track);
  if (get().track?.id === track.id) set({ upcoming });
  if (!settings().autoAdvance) return [];
  return Promise.all([...get().queue.filter((t) => t.id !== track.id), ...upcoming].slice(0, 60).map((t) => toNative(t)));
}

/** Says what comes next, to the screen and to the Android player. */
async function planAhead(): Promise<void> {
  const { track } = get();
  if (!track) return;
  const tracks = await upcomingNative(track);
  if (!web && get().track?.id === track.id) await JaskierNative.setUpcoming({ tracks });
}

/** Makes sure that the story goes on by itself, also when its chapters were not at hand as this one began. */
async function topUp(track: Track): Promise<void> {
  const last = get().queue.at(-1) ?? track;
  const podcast = await knowShow(last);
  if (podcast && settings().autoContinue && !(await continuation(last, 1)).length) await refreshShow(podcast).catch(() => undefined);
  if (get().track?.id === track.id) await planAhead();
}
/* ------------------------------------------------------------- the engine */

const web = isNative
  ? undefined
  : new WebEngine({
      onState: (s) => {
        if (s.error && s.error !== get().error) complain('The tale was interrupted', s.error);
        set(s);
      },
      onEnded: () => void webEnded(),
      onSkipped: (s) => told(s),
      onListen: (seconds, content) => {
        const { track, position, duration } = get();
        if (!track) return;
        const now = new Date();
        void recordListening({ track, day: dayKey(now), hour: now.getHours(), seconds, content });
        void savePosition(track, position, duration);
      },
      onNext: () => void playNext(),
    });

/** The last chapter is being entered into the books as heard. */
let closing = Promise.resolve();

async function webEnded() {
  const { track, queue, upcoming } = get();
  if (!track) return;
  const stop = web!.resting || !settings().autoAdvance;
  const next = queue[0] ?? upcoming[0];
  closing = completeTrack(track).then(() => tidyDownload(track));
  await closing;
  if (get().track?.id !== track.id) return;
  set({ position: 0 });
  if (next && !stop) await playTrack(next);
  else set({ playing: false });
}

/** Says what was left out, and offers to hear it after all. */
function told({ trackId, credits, from, to }: Skipped) {
  const { track, queue, upcoming } = get();
  const heard = [track, ...queue, ...upcoming].find((t) => t?.id === trackId) ?? (just?.id === trackId ? just : undefined);
  const span = fmtClock(Math.max(1, to - from));
  ui().toast({
    icon: credits ? 'theater-curtains' : 'hourglass',
    title: credits ? 'The tale is told' : 'Adverts skipped',
    text: credits ? `${span} of credits skipped.` : `${span} that did not belong to it.`,
    act: heard && {
      label: 'Hear it',
      run: () => {
        if (get().track?.id === trackId) listenTo(from);
        else void playTrack(heard, { from: Math.max(0, from - 2), whole: true });
      },
    },
  });
}

/** Go to something that is usually skipped, and hear it this time. */
export function listenTo(position: number) {
  set({ position });
  if (web) web.seek(position, true);
  else void JaskierNative.seekTo({ position, listen: true });
}

/** What was heard leaves the satchel. A chapter ended by hand waits for the next one, because that can be undone on the road, too. */
async function tidyDownload(track: Track) {
  const ended = (await getKV<Ending | null>('ending', null))?.track;
  if (ended?.id === track.id) return;
  for (const { id, podcastId } of ended ? [track, ended] : [track]) {
    const { removeWhenDone = settings().removeWhenDone } = await careFor(podcastId);
    const [state, download] = await Promise.all([db.states.get(id), db.downloads.get(id)]);
    if (removeWhenDone && state?.completed && download) await removeDownloads([id]);
  }
}

/* ---------------------------------------------------------------- playing */

let current = 0;
/** What played before this. */
let just: Track | undefined;
/** Counts what somebody wanted to hear, because only the last wish counts. */
let wishes = 0;
/** Chapters on their way to the Android player. Until it has them, it still talks about the one before. */
let underway = 0;

/** What plays so far returns to Up Next if it is among those that `came` from there. */
async function present(track: Track, native: NativeTrack, came: Track[] = []) {
  const token = ++current;
  const before = get();
  const back = came.filter((t) => t.id === before.track?.id);
  if (before.track && before.track.id !== track.id) just = before.track;
  const { speed, trimSilence, volume, skipAds, skipCredits } = native;
  set({
    track,
    position: native.startAt || native.skipIntro,
    duration: native.duration,
    speed,
    trimSilence,
    volume,
    skipAds,
    skipCredits,
    adverts: [],
    credits: null,
    sealed: false,
    chapters: [],
    error: undefined,
    queue: [...back, ...before.queue.filter((t) => t.id !== back[0]?.id)].filter((t) => t.id !== track.id),
    upcoming: before.upcoming.filter((t) => t.id !== track.id),
  });
  useHero.setState({ sessionXp: 0 });
  await setKV('now', track);
  void currentBonus(track).then((bonus) => token === current && set({ bonus }));
  const ep = await db.episodes.get(track.id);
  let chapters = ep?.chapters ?? [];
  const url = track.chaptersUrl ?? ep?.chaptersUrl;
  if (!chapters.length && url) chapters = await loadChapters(url).catch(() => []);
  if (!chapters.length && ep?.html) chapters = chaptersFromNotes(ep.html, track.duration);
  if (token === current && chapters.length) set({ chapters });
}

/** With `whole` nothing is skipped at the end this time. What was taken from the `queue` since then goes back to it. */
export async function playTrack(track: Track, opts: { from?: number; autoplay?: boolean; whole?: boolean; queue?: Track[] } = {}): Promise<void> {
  const before = get();
  if (before.track?.id === track.id && opts.from === undefined && opts.autoplay !== false) return resume();
  const wish = ++wishes;
  if (before.track && before.position > 0) await savePosition(before.track, before.position, before.duration);
  rehearing = (await db.states.get(track.id))?.completed ? track.id : undefined;
  const native = await toNative(track, opts.from);
  if (opts.whole) Object.assign(native, { skipCredits: false, skipOutro: 0 });
  if (wish !== wishes) return;
  const showing = present(track, native, opts.queue);
  underway++;
  try {
    if (opts.autoplay !== false) {
      await savePosition(track, native.startAt, track.duration);
      if (!isNative && !navigator.onLine && !(await db.downloads.get(track.id))?.blob) complain('No road to that tale', 'You are offline and this chapter is not in your satchel.');
    }
    const rest = web ? [] : await upcomingNative(track);
    if (wish !== wishes) return;
    if (web) await web.start(native, opts.autoplay !== false);
    else await JaskierNative.setQueue({ tracks: [native, ...rest], startIndex: 0, position: native.startAt || undefined, autoplay: opts.autoplay !== false });
  } finally {
    underway--;
  }
  await persistQueue();
  await showing;
  void topUp(track);
}

export function resume() {
  const { track, position } = get();
  if (!track) return;
  if (web) void web.play();
  else
    void JaskierNative.getState().then((s) =>
      s.active && s.trackId === track.id ? JaskierNative.play() : playTrack(track, { from: position }),
    );
}

export function pause() {
  if (web) web.pause();
  else void JaskierNative.pause();
  const { track, position, duration } = get();
  if (track) void savePosition(track, position, duration);
}

export const toggle = () => (get().playing ? pause() : resume());

export function seek(to: number) {
  const { duration } = get();
  const position = Math.max(0, duration ? Math.min(to, duration) : to);
  set({ position });
  if (web) web.seek(position);
  else void JaskierNative.seekTo({ position });
}
export const seekBy = (delta: number) => seek(get().position + delta);

export async function playNext(): Promise<void> {
  const { queue, track, upcoming } = get();
  const next = queue[0] ?? upcoming[0] ?? (track ? (await continuation(track, 1))[0] : undefined);
  if (next) await playTrack(next);
  else say('The road ends here', 'Add something to Up Next to keep walking.', 'wooden-sign');
}

export async function stop(): Promise<void> {
  const { track, position, duration } = get();
  if (track) await savePosition(track, position, duration);
  if (web) web.stop();
  else await JaskierNative.stop();
  current++;
  wishes++;
  set({ track: null, playing: false, position: 0, duration: 0, chapters: [], adverts: [], credits: null, upcoming: [], error: undefined, sleep: { mode: 'off' } });
  ui().openPlayer(false);
  await setKV('now', null);
}

/** Change live playback, remembering it for this show when it has been accepted, otherwise everywhere. */
export async function setPlayback(patch: Partial<Pick<Care, 'speed' | 'trimSilence' | 'volume'>>): Promise<void> {
  apply(patch);
  const { track } = get();
  const sub = track && (await db.subs.get(track.podcastId));
  if (sub && !sub.deleted) await save('subs', { ...sub, settings: { ...sub.settings, ...patch } });
  else settings().set(patch);
}

/** Leave adverts or credits out everywhere, or only in this show when it has a rule of its own. */
export async function setSkips(patch: Partial<Pick<Care, 'skipAds' | 'skipCredits'>>): Promise<void> {
  const { track } = get();
  const sub = track && (await db.subs.get(track.podcastId));
  const own = !!sub && !sub.deleted && Object.keys(patch).some((k) => sub.settings[k as keyof typeof patch] !== undefined);
  if (own) await save('subs', { ...sub, settings: { ...sub.settings, ...patch } });
  else settings().set(patch);
  await careChanged();
}

function apply(patch: Partial<Care>) {
  set(patch);
  if (web) web.playback(patch);
  else void JaskierNative.setPlayback(patch);
}

/** Settings were changed somewhere: bring what plays now, and what follows, in line. */
export async function careChanged(): Promise<void> {
  const { track, ...before } = get();
  if (!track) return;
  const care = careOf(await careFor(track.podcastId));
  const changed = Object.fromEntries(Object.entries(care).filter(([k, v]) => before[k as keyof Care] !== v));
  if (get().track?.id === track.id && Object.keys(changed).length) apply(changed);
  await planAhead();
}

/** Seconds of the show itself that are left, without adverts behind it. */
export function restOfShow(): number {
  const { position, duration, adverts } = get();
  const last = adverts.at(-1);
  return (last && last[1] > duration - 2 ? last[0] : duration) - position;
}

/** A chapter that was ended by hand, and all it takes to undo that. */
export interface Ending {
  track: Track;
  position: number;
  at: number;
  /** What was known of the chapter until then. */
  state?: EpisodeState;
  queue: Track[];
  /** What it means for the other chapters of the show, and what was true for them before. */
  rule?: { outro: number; before?: number };
  /** Chapters that were left until the long rest. */
  rest?: number;
}

const SECOND_THOUGHTS = 24 * 3600e3;
/** The message that offers to undo it. */
let offer = '';

/** The chapter that was ended by hand last, as long as that can be undone. */
export async function lastEnding(): Promise<Ending | undefined> {
  const last = await getKV<Ending | null>('ending', null);
  return last && Date.now() - last.at < SECOND_THOUGHTS ? last : undefined;
}

/** From now on there is no way back. */
async function settleEnding(): Promise<void> {
  const last = await getKV<Ending | null>('ending', null);
  if (!last) return;
  await setKV('ending', null);
  await tidyDownload(last.track);
}

/** How long before its end a show stops, or nothing to hear it out. */
export const setOutro = (podcastId: string, skipOutro?: number) => alter('subs', podcastId, ({ settings }) => ({ settings: { ...settings, skipOutro } }));

/** What an ending by hand means for the other chapters. Where the real ending is `noted`, that one counts. */
export const stopsShort = (outro: number, noted: boolean) => `stops ${fmtClock(outro)} before its end${noted ? ', unless its real ending is known' : ''}`;

/** The listener has heard enough: the rest is not part of the story, here and in all other chapters of the show. */
export async function endHere(): Promise<void> {
  const { track, position, queue, sleep, skipCredits } = get();
  if (!track) return;
  const outro = Math.round(restOfShow());
  const noted = skipCredits && isNoted(track.podcastId);
  const [sub, state] = await Promise.all([db.subs.get(track.podcastId), db.states.get(track.id)]);
  const rule = sub && !sub.deleted && outro > 0 ? { outro, before: sub.settings.skipOutro } : undefined;
  await settleEnding();
  await setKV('ending', { track, position, at: Date.now(), state, queue, rule, rest: sleep.mode === 'episode' ? sleep.episodesLeft : undefined } satisfies Ending);
  if (rule) await setOutro(track.podcastId, outro);
  await planAhead();
  if (web) web.finish();
  else await JaskierNative.finish();
  offer = ui().toast({
    icon: 'theater-curtains',
    title: 'The tale ends here',
    text: rule ? `From now on every chapter of ${track.podcastTitle} ${stopsShort(outro, await noted)}.` : 'This chapter counts as heard.',
    act: { label: 'Undo', run: () => void undoEnding() },
  });
}

/** Goes back to the chapter that was ended by hand, as if nothing had happened. Its XP may stay, for it is only ever paid once. */
export async function undoEnding(): Promise<void> {
  const last = await lastEnding();
  ui().dismiss(offer);
  if (!last) return;
  const { track, position, at, state, queue, rule, rest } = last;
  // The books have to be closed first, or the chapter would still be entered as heard. The Android player may have
  // been asked for its news just before it knew of the ending, hence twice.
  await closing.catch(() => undefined);
  await syncLedger();
  await syncLedger();
  await setKV('ending', null);
  if (rule && (await careFor(track.podcastId)).skipOutro === rule.outro) await setOutro(track.podcastId, rule.before);
  await save('states', {
    ...(state ?? { id: track.id, podcastId: track.podcastId, duration: track.duration, completed: false, plays: 0 }),
    track,
    position,
    lastPlayedAt: Date.now(),
    deleted: false,
  });
  if (rest && Date.now() - at < 10 * 60e3) setSleep({ episodes: rest });
  say('The tale goes on', `Back at ${fmtClock(position)}, and ${track.podcastTitle} is as it was before.`, 'open-book');
  const states = await db.states.bulkGet(queue.map((t) => t.id));
  await playTrack(track, { from: Math.max(0, position - 2), queue: queue.filter((_, i) => (states[i]?.completedAt ?? 0) < at) });
}
export function setSleep(o: { minutes?: number; episodes?: number }) {
  if (web) web.setSleep(o);
  else void JaskierNative.setSleep(o);
}

/* ------------------------------------------------------------------ queue */

async function persistQueue() {
  await save('queue', { id: 'main', tracks: get().queue });
}

async function changeQueue(queue: Track[]) {
  set({ queue });
  await persistQueue();
  await planAhead();
}

export async function enqueue(track: Track, where: 'next' | 'last'): Promise<void> {
  const rest = get().queue.filter((t) => t.id !== track.id);
  await changeQueue(where === 'next' ? [track, ...rest] : [...rest, track]);
  say(where === 'next' ? 'Next on the road' : 'Added to the road', track.title, 'path-distance');
}
export const enqueueMany = (tracks: Track[]) => {
  const ids = new Set(get().queue.map((t) => t.id));
  return changeQueue([...get().queue, ...tracks.filter((t) => !ids.has(t.id))]);
};
export const dequeue = (id: string) => changeQueue(get().queue.filter((t) => t.id !== id));
export const reorderQueue = (queue: Track[]) => changeQueue(queue);
export const clearQueue = () => changeQueue([]);

/* -------------------------------------------------------------- downloads */

export async function download(track: Track): Promise<void> {
  // What is known of the chapter has to outlast its show.
  if (!(await db.states.get(track.id))) await savePosition(track, 0, track.duration, 0);
  await downloadMany([track]);
}

/** Pack chapters for the road, in this order. Those that are packed already stay as they are. */
export async function downloadMany(tracks: Track[]): Promise<void> {
  const have = await db.downloads.bulkGet(tracks.map((t) => t.id));
  const wanted = tracks.filter((_, i) => !have[i] || have[i].status === 'failed');
  if (!wanted.length) return;
  const at = Date.now();
  await db.downloads.bulkPut(wanted.map((t, i) => ({ id: t.id, podcastId: t.podcastId, status: 'queued' as DownloadStatus, progress: 0, bytes: 0, total: 0, at: at - i })));
  if (isNative) {
    await JaskierNative.download({ items: wanted.map((t) => ({ id: t.id, url: t.audioUrl, title: t.title, subtitle: t.podcastTitle })), wifiOnly: settings().wifiOnly });
    return;
  }
  let refused = false;
  await pool(wanted, 2, async (t) => {
    if (!refused && !(await fetchParcel(t))) refused = true;
  });
  if (refused) await db.downloads.bulkDelete((await db.downloads.bulkGet(wanted.map((t) => t.id))).flatMap((d) => (d?.status === 'queued' ? [d.id] : [])));
}

/** Downloads in the browser. False when the host does not allow it. */
async function fetchParcel(track: Track): Promise<boolean> {
  if (!(await db.downloads.get(track.id))) return true;
  try {
    const r = await fetch(track.audioUrl.replace(/^http:/, 'https:'), { credentials: 'omit' });
    if (!r.ok || !r.body) throw new Error(`The server answered ${r.status}.`);
    const total = Number(r.headers.get('content-length')) || 0;
    const parts: BlobPart[] = [];
    let bytes = 0;
    let shown = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      bytes += value.length;
      if (Date.now() - shown > 500) {
        shown = Date.now();
        // Removed in the meantime.
        if (!(await db.downloads.update(track.id, { status: 'running', bytes, total, progress: total ? bytes / total : 0 }))) {
          void reader.cancel();
          return true;
        }
      }
    }
    await db.downloads.update(track.id, { status: 'done', bytes, total: bytes, progress: 1, blob: new Blob(parts, { type: r.headers.get('content-type') ?? 'audio/mpeg' }) });
    await parcelArrived(track.id);
    return true;
  } catch (e) {
    await db.downloads.delete(track.id);
    complain('This host will not hand over parcels in a browser', e instanceof TypeError ? 'Streaming still works. The Android app can download it.' : e);
    return !(e instanceof TypeError);
  }
}

/** Says so when a parcel has arrived, but only once for a whole cartload. */
let arrived = 0;
async function parcelArrived(id: string) {
  arrived++;
  if (await db.downloads.where('status').anyOf('queued', 'running', 'paused').count()) return;
  const count = arrived;
  arrived = 0;
  say('Packed in your satchel', count > 1 ? plural(count, 'chapter') : (await findTrack(id))?.title, 'knapsack');
}

export async function removeDownloads(ids: string[]): Promise<void> {
  await db.downloads.bulkDelete(ids);
  if (isNative) await JaskierNative.removeDownloads({ ids });
}
export const removeDownload = (id: string) => removeDownloads([id]);

/** Free space for downloads in bytes, if the system tells. */
export async function freeSpace(): Promise<number | undefined> {
  if (isNative) return (await JaskierNative.getStorage()).free;
  const { quota, usage } = (await navigator.storage?.estimate?.()) ?? {};
  return quota ? quota - (usage ?? 0) : undefined;
}
/** Keep the next few unheard chapters of chosen shows packed for the road. */
export async function packAhead(podcastId: string): Promise<void> {
  const sub = await db.subs.get(podcastId);
  const want = sub && !sub.deleted ? (sub.settings.autoDownload ?? 0) : 0;
  const podcast = await db.podcasts.get(podcastId);
  if (!want || !podcast || !isNative) return;
  const states = new Map((await db.states.where('podcastId').equals(podcastId).toArray()).map((s) => [s.id, s]));
  const eps = storyOrder((await db.episodes.where('podcastId').equals(podcastId).toArray()).filter((e) => e.kind === 'full' && !states.get(e.id)?.completed));
  const next = sub!.settings.order === 'newest' ? eps.slice(-want) : eps.slice(0, want);
  await downloadMany(next.map((e) => toTrack(e, podcast)));
}

/* ----------------------------------------------------------------- native */

async function findTrack(id: string): Promise<Track | undefined> {
  const s = get();
  if (s.track?.id === id) return s.track;
  const queued = s.queue.find((t) => t.id === id) ?? (await db.states.get(id))?.track;
  if (queued) return queued;
  const ep = await db.episodes.get(id);
  const podcast = ep && (await db.podcasts.get(ep.podcastId));
  return ep && podcast ? toTrack(ep, podcast) : undefined;
}

let syncing: Promise<void> | undefined;
/** Pull listening that the Android service recorded, including while this screen was asleep. */
export function syncLedger(): Promise<void> {
  if (!isNative) return Promise.resolve();
  syncing ??= (async () => {
    const batch = await JaskierNative.readLedger();
    if (!batch.slices.length && !batch.positions.length) return;
    for (const s of batch.slices) {
      const track = await findTrack(s.trackId);
      if (track) await recordListening({ id: s.id, track, day: s.day, hour: s.hour, seconds: s.seconds, content: s.content });
    }
    for (const p of batch.positions) {
      const track = await findTrack(p.trackId);
      if (!track) continue;
      if (p.completed) {
        await completeTrack({ ...track, duration: p.duration || track.duration }, p.at);
        await tidyDownload(track);
        await packAhead(track.podcastId);
      } else await savePosition(track, p.position, p.duration, p.at);
    }
    await JaskierNative.ackLedger({ token: batch.token });
  })().finally(() => (syncing = undefined));
  return syncing;
}

async function onNativeState(s: NativeState) {
  if (!s.active || !s.trackId) {
    if (get().playing) set({ playing: false });
    return;
  }
  if (s.trackId !== get().track?.id) {
    if (underway) return;
    const track = await findTrack(s.trackId);
    if (!track || underway) return;
    const { queue } = get();
    const at = queue.findIndex((t) => t.id === track.id);
    set({ queue: at >= 0 ? queue.slice(at + 1) : queue });
    void persistQueue();
    rehearing = (await db.states.get(track.id))?.completed ? track.id : undefined;
    void present(track, await toNative(track, s.position));
    // The Android player has moved on by itself. Without this it would run dry one day.
    void topUp(track);
  }
  if (s.error && s.error !== get().error) complain('The tale was interrupted', s.error);
  set({
    playing: s.playing,
    buffering: s.buffering,
    position: s.position,
    duration: s.duration || get().track?.duration || 0,
    buffered: s.buffered,
    speed: s.speed,
    trimSilence: s.trimSilence,
    volume: s.volume,
    adverts: s.adverts,
    credits: s.credits,
    sleep: s.sleep,
    error: s.error,
  });
}

export async function refreshDownloads(): Promise<void> {
  if (!isNative) return;
  const { items } = await JaskierNative.listDownloads();
  const known = new Map((await db.downloads.toArray()).map((d) => [d.id, d]));
  const seen = new Set<string>();
  for (const d of items) {
    seen.add(d.id);
    const old = known.get(d.id);
    const track = old ? undefined : await findTrack(d.id);
    await db.downloads.put({ id: d.id, podcastId: old?.podcastId ?? track?.podcastId ?? '', status: d.status, progress: d.progress, bytes: d.bytes, total: d.total, reason: d.reason, at: old?.at ?? Date.now() });
  }
  await db.downloads.bulkDelete([...known.keys()].filter((id) => !seen.has(id)));
}

/** Open the feeds that the watcher found changed while the app was away. */
export async function gatherNews(ids?: string[]): Promise<void> {
  if (!isNative) return;
  const changed = new Set([...(ids ?? []), ...(await JaskierNative.takeUpdatedFeeds()).podcastIds]);
  await pool([...changed], 3, async (id) => {
    const podcast = await db.podcasts.get(id);
    if (podcast) await refreshShow(podcast, true);
  });
}

/** The home-screen widget shows the hero's standing beside what is playing. */
export async function briefWidget(): Promise<void> {
  if (!isNative) return;
  const { standing } = useHero.getState();
  const [board, stats] = await Promise.all([boardState(), computeStats()]);
  const next = [...board.daily, board.weekly].find((b) => !b.done);
  await JaskierNative.setWidget({ rank: standing.rank.name, level: standing.level, streak: stats.streak, bounty: next ? next.text : 'Every bounty claimed' });
}

/** Hand Android Auto and the feed watcher what they need while the app is closed. */
export async function briefNative(): Promise<void> {
  if (!isNative) return;
  const s = settings();
  const subs = alive(await db.subs.toArray());
  await JaskierNative.setWatchlist({
    everyHours: s.checkEveryHours,
    wifiOnly: s.wifiOnly,
    feeds: subs.map((x) => ({
      podcastId: x.id,
      feedUrl: x.podcast.feedUrl,
      title: x.podcast.title,
      artwork: x.podcast.artwork,
      latestAt: x.podcast.lastEpisodeAt ?? Date.now(),
      notify: s.notifyNew && x.settings.notify !== false,
      autoDownload: x.settings.order === 'newest' ? (x.settings.autoDownload ?? 0) : 0,
    })),
  });
  const recent = alive(await db.states.orderBy('lastPlayedAt').reverse().limit(40).toArray()).filter((x) => !x.completed && x.lastPlayedAt).slice(0, 15);
  const packed = (await Promise.all((await db.downloads.where('status').equals('done').toArray()).map((d) => findTrack(d.id)))).filter((t): t is Track => !!t);
  const node = async (id: string, title: string, tracks: Track[]) => ({ id, title, tracks: await Promise.all(tracks.slice(0, 40).map((t) => toNative(t))) });
  await JaskierNative.setBrowseTree({
    nodes: [
      await node('continue', 'Continue the tale', recent.map((x) => x.track)),
      await node('next', 'Up Next', get().queue),
      await node('satchel', 'Downloads', packed),
    ],
  });
}

/** What changes how things are played, or what comes next. */
const CARE = ['speed', 'trimSilence', 'volume', 'skipAds', 'skipCredits', 'autoAdvance', 'autoContinue'] as const;

export async function startPlayer(): Promise<void> {
  const [record, now] = await Promise.all([db.queue.get('main'), getKV<Track | null>('now', null)]);
  if (!(await lastEnding())) await settleEnding();
  set({ queue: record && !record.deleted ? record.tracks : [], ...careOf({}) });

  if (isNative) {
    const tell = debounce(() => void briefWidget().catch(() => undefined), 5000);
    tell();
    useHero.subscribe((a, b) => a.xp !== b.xp && tell());
  }
  const push = () => {
    const { skipBack, skipForward } = settings();
    if (web) web.configure({ skipBack, skipForward });
    else void JaskierNative.configure({ skipBack, skipForward });
  };
  push();
  useSettings.subscribe((a, b) => {
    if (a.skipBack !== b.skipBack || a.skipForward !== b.skipForward) push();
    if (CARE.some((k) => a[k] !== b[k])) void careChanged();
  });

  if (isNative) {
    await JaskierNative.addListener('feedsUpdated', ({ podcastIds }) => void gatherNews(podcastIds));
    await JaskierNative.addListener('state', (s) => void onNativeState(s));
    await JaskierNative.addListener('completed', () => void syncLedger());
    await JaskierNative.addListener('skipped', told);
    await JaskierNative.addListener('download', (d) => {
      if (d.status === 'removed') return void db.downloads.delete(d.id);
      void db.downloads.update(d.id, { status: d.status, progress: d.progress, bytes: d.bytes, total: d.total, reason: d.reason }).then(() => {
        if (d.status === 'done') void parcelArrived(d.id);
      });
    });
    setInterval(() => get().playing && void syncLedger(), 20000);
    await syncLedger();
    void refreshDownloads();
    void gatherNews();
    const state = await JaskierNative.getState();
    if (state.active) return onNativeState(state);
  }
  if (now && !get().track) {
    if (web) await playTrack(now, { autoplay: false });
    else {
      void present(now, await toNative(now));
      void upcomingNative(now);
    }
  }
}

/** A stable id for things created by hand, such as bookmarks and playlists. */
export const newId = uid;
