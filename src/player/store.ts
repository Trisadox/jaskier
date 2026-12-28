import { create } from 'zustand';
import { boardState, completeTrack, currentBonus, nextChapter, recordListening, savePosition, useHero } from '../game/engine';
import { computeStats } from '../game/stats';
import { alive, db, getKV, save, setKV } from '../lib/db';
import { refreshShow, storyOrder, toTrack } from '../lib/directory';
import type { Chapter } from '../lib/feedParser';
import { chaptersFromNotes, loadChapters } from '../lib/formats';
import { isNative } from '../lib/http';
import { settings, useSettings } from '../lib/settings';
import type { ShowSettings, Track } from '../lib/types';
import { dayKey, debounce, pool, uid } from '../lib/util';
import { complain, say, ui } from '../ui/store';
import { type DownloadStatus, JaskierNative, type NativeSleep, type NativeState, type NativeTrack } from './native';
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
  boost: boolean;
  queue: Track[];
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
  boost: false,
  queue: [],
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

/** Pick the story back up a little earlier the longer it has been put down. */
export function rewindFor(lastPlayedAt: number | undefined, now = Date.now()): number {
  const away = lastPlayedAt ? (now - lastPlayedAt) / 60e3 : 0;
  return away > 24 * 60 ? 30 : away > 60 ? 15 : away > 5 ? 5 : 0;
}

async function toNative(track: Track, from?: number): Promise<NativeTrack> {
  const [care, state] = await Promise.all([careFor(track.podcastId), db.states.get(track.id)]);
  const s = settings();
  const resume = state && !state.completed && !state.deleted ? Math.max(0, state.position - rewindFor(state.lastPlayedAt)) : 0;
  return {
    id: track.id,
    podcastId: track.podcastId,
    url: track.audioUrl,
    title: track.title,
    podcastTitle: track.podcastTitle,
    artwork: track.artwork,
    duration: track.duration,
    startAt: from ?? resume,
    skipIntro: care.skipIntro ?? 0,
    skipOutro: care.skipOutro ?? 0,
    speed: care.speed ?? s.speed,
    trimSilence: care.trimSilence ?? s.trimSilence,
    boost: care.boost ?? s.boost,
    genres: track.genres ?? [],
  };
}

/** What plays once Up Next runs dry: the following chapters of the same story. */
async function continuation(after: Track, count: number): Promise<Track[]> {
  if (!settings().autoContinue) return [];
  const podcast = await db.podcasts.get(after.podcastId);
  if (!podcast) return [];
  const out: Track[] = [];
  let last = after.id;
  while (out.length < count) {
    const id = await nextChapter(podcast, last);
    const ep = id ? await db.episodes.get(id) : undefined;
    if (!ep) break;
    out.push(toTrack(ep, podcast));
    last = ep.id;
  }
  return out;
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
      onListen: (seconds, content) => {
        const { track, position, duration } = get();
        if (!track) return;
        const now = new Date();
        void recordListening({ track, day: dayKey(now), hour: now.getHours(), seconds, content });
        void savePosition(track, position, duration);
      },
      onNext: () => void playNext(),
    });

async function webEnded() {
  const { track } = get();
  if (!track) return;
  const stop = web!.resting || !settings().autoAdvance;
  await completeTrack(track);
  await tidyDownload(track.id);
  if (get().track?.id !== track.id) return;
  const [next] = get().queue.length ? get().queue : await continuation(track, 1);
  if (!next || stop) {
    set({ playing: false, position: 0 });
    return;
  }
  await playTrack(next);
}

async function tidyDownload(id: string) {
  if (settings().removeWhenDone && (await db.downloads.get(id))) await removeDownload(id);
}

/* ---------------------------------------------------------------- playing */

let current = 0;

async function present(track: Track, native: NativeTrack) {
  const token = ++current;
  set({
    track,
    position: native.startAt || native.skipIntro,
    duration: native.duration,
    speed: native.speed,
    trimSilence: native.trimSilence,
    boost: native.boost,
    chapters: [],
    error: undefined,
    queue: get().queue.filter((t) => t.id !== track.id),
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

export async function playTrack(track: Track, opts: { from?: number; autoplay?: boolean } = {}): Promise<void> {
  const before = get();
  if (before.track?.id === track.id && opts.from === undefined && opts.autoplay !== false) return resume();
  if (before.track && before.position > 0) await savePosition(before.track, before.position, before.duration);
  const native = await toNative(track, opts.from);
  const showing = present(track, native);
  if (opts.autoplay !== false) {
    await savePosition(track, native.startAt, track.duration);
    if (!isNative && !navigator.onLine && !(await db.downloads.get(track.id))?.blob) complain('No road to that tale', 'You are offline and this chapter is not in your satchel.');
  }
  if (web) await web.start(native, opts.autoplay !== false);
  else {
    const rest = await upcomingNative(track);
    await JaskierNative.setQueue({ tracks: [native, ...rest], startIndex: 0, position: native.startAt || undefined, autoplay: opts.autoplay !== false });
  }
  await persistQueue();
  await showing;
}

async function upcomingNative(track: Track): Promise<NativeTrack[]> {
  if (!settings().autoAdvance) return [];
  const queue = get().queue.filter((t) => t.id !== track.id);
  const tail = await continuation(queue.at(-1) ?? track, 12);
  const ids = new Set([track.id, ...queue.map((t) => t.id)]);
  const all = [...queue, ...tail.filter((t) => !ids.has(t.id))].slice(0, 60);
  return Promise.all(all.map((t) => toNative(t)));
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
  const { queue, track } = get();
  const next = queue[0] ?? (track ? (await continuation(track, 1))[0] : undefined);
  if (next) await playTrack(next);
  else say('The road ends here', 'Add something to Up Next to keep walking.', 'wooden-sign');
}

export async function stop(): Promise<void> {
  const { track, position, duration } = get();
  if (track) await savePosition(track, position, duration);
  if (web) web.stop();
  else await JaskierNative.stop();
  current++;
  set({ track: null, playing: false, position: 0, duration: 0, chapters: [], error: undefined, sleep: { mode: 'off' } });
  ui().openPlayer(false);
  await setKV('now', null);
}

/** Change live playback, remembering it for this show when it has been accepted, otherwise everywhere. */
export async function setPlayback(patch: { speed?: number; trimSilence?: boolean; boost?: boolean }): Promise<void> {
  set(patch);
  if (web) web.playback(patch);
  else await JaskierNative.setPlayback(patch);
  const { track } = get();
  const sub = track && (await db.subs.get(track.podcastId));
  if (sub && !sub.deleted) await save('subs', { ...sub, settings: { ...sub.settings, ...patch } });
  else settings().set(patch);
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
  const { track } = get();
  if (!web && track) await JaskierNative.setUpcoming({ tracks: await upcomingNative(track) });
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
  const row = { id: track.id, podcastId: track.podcastId, status: 'queued' as DownloadStatus, progress: 0, bytes: 0, total: 0, at: Date.now() };
  await db.downloads.put(row);
  if (!(await db.states.get(track.id))) await savePosition(track, 0, track.duration, 0);
  if (isNative) {
    await JaskierNative.download({ id: track.id, url: track.audioUrl, title: track.title, subtitle: track.podcastTitle, wifiOnly: settings().wifiOnly });
    return;
  }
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
      if (!(await db.downloads.get(track.id))) return void reader.cancel();
      if (Date.now() - shown > 500) {
        shown = Date.now();
        await db.downloads.update(track.id, { status: 'running', bytes, total, progress: total ? bytes / total : 0 });
      }
    }
    await db.downloads.update(track.id, { status: 'done', bytes, total: bytes, progress: 1, blob: new Blob(parts, { type: r.headers.get('content-type') ?? 'audio/mpeg' }) });
    say('Packed in your satchel', track.title, 'knapsack');
  } catch (e) {
    await db.downloads.delete(track.id);
    complain('This host will not hand over parcels in a browser', e instanceof TypeError ? 'Streaming still works. The Android app can download it.' : e);
  }
}

export async function removeDownload(id: string): Promise<void> {
  if (isNative) await JaskierNative.removeDownload({ id });
  await db.downloads.delete(id);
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
  for (const e of next) if (!(await db.downloads.get(e.id))) await download(toTrack(e, podcast));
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
        await tidyDownload(track.id);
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
    const track = await findTrack(s.trackId);
    if (!track) return;
    const { queue } = get();
    const at = queue.findIndex((t) => t.id === track.id);
    set({ queue: at >= 0 ? queue.slice(at + 1) : queue });
    void persistQueue();
    void present(track, await toNative(track, s.position));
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
    boost: s.boost,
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

export async function startPlayer(): Promise<void> {
  const [record, now] = await Promise.all([db.queue.get('main'), getKV<Track | null>('now', null)]);
  set({ queue: record && !record.deleted ? record.tracks : [], speed: settings().speed, trimSilence: settings().trimSilence, boost: settings().boost });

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
    if (!web && (a.autoAdvance !== b.autoAdvance || a.autoContinue !== b.autoContinue)) void changeQueue(get().queue);
  });

  if (isNative) {
    await JaskierNative.addListener('feedsUpdated', ({ podcastIds }) => void gatherNews(podcastIds));
    await JaskierNative.addListener('state', (s) => void onNativeState(s));
    await JaskierNative.addListener('completed', () => void syncLedger());
    await JaskierNative.addListener('download', (d) => {
      void db.downloads.update(d.id, { status: d.status, progress: d.progress, bytes: d.bytes, total: d.total, reason: d.reason });
      if (d.status === 'done') void findTrack(d.id).then((t) => say('Packed in your satchel', t?.title, 'knapsack'));
    });
    setInterval(() => get().playing && void syncLedger(), 20000);
    await syncLedger();
    void refreshDownloads();
    void gatherNews();
    const state = await JaskierNative.getState();
    if (state.active) return onNativeState(state);
  }
  if (now && !get().track) {
    const native = await toNative(now);
    if (web) await playTrack(now, { autoplay: false });
    else void present(now, native);
  }
}

/** A stable id for things created by hand, such as bookmarks and playlists. */
export const newId = uid;
