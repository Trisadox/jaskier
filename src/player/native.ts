import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/**
 * Contract between the shared web UI and the Android audio engine
 * (android/app/src/main/java/io/github/trisadox/jaskier/player).
 *
 * All times are SECONDS unless a name ends in `At` (epoch milliseconds).
 */

export interface NativeTrack {
  id: string;
  podcastId: string;
  url: string;
  title: string;
  podcastTitle: string;
  artwork: string;
  duration: number;
  /** Resume position. */
  startAt: number;
  skipIntro: number;
  skipOutro: number;
  speed: number;
  trimSilence: boolean;
  boost: boolean;
  genres: string[];
}

export type NativeSleep =
  | { mode: 'off' }
  | { mode: 'time'; endsAt: number }
  | { mode: 'episode'; episodesLeft: number };

export interface NativeState {
  /** False when nothing is loaded. */
  active: boolean;
  trackId: string | null;
  index: number;
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  buffered: number;
  speed: number;
  trimSilence: boolean;
  boost: boolean;
  sleep: NativeSleep;
  error?: string;
}

/** Listening that really happened, recorded natively so it is counted while the UI is asleep. */
export interface NativeSlice {
  /** Stable id for (day, hour, track) within a batch; used to apply each slice once. */
  id: string;
  trackId: string;
  podcastId: string;
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  hour: number;
  /** Wall-clock seconds spent listening. */
  seconds: number;
  /** Seconds of audio consumed. */
  content: number;
}

export interface NativePosition {
  trackId: string;
  podcastId: string;
  position: number;
  duration: number;
  completed: boolean;
  at: number;
}

export interface NativeLedger {
  token: string;
  slices: NativeSlice[];
  positions: NativePosition[];
}

export type DownloadStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed';

export interface NativeDownload {
  id: string;
  status: DownloadStatus;
  /** 0..1 */
  progress: number;
  bytes: number;
  total: number;
  reason?: string;
}

export interface WatchedFeed {
  podcastId: string;
  feedUrl: string;
  title: string;
  artwork: string;
  /** Newest episode the UI already knows about. */
  latestAt: number;
  notify: boolean;
  /** Download this many new episodes automatically. */
  autoDownload: number;
}

export interface BrowseNode {
  id: string;
  title: string;
  tracks: NativeTrack[];
}

export interface FeedResponse {
  /** HTTP status; 304 when unchanged. */
  status: number;
  body: string;
  finalUrl: string;
  etag?: string;
  lastModified?: string;
}

export interface JaskierNativePlugin {
  setQueue(o: { tracks: NativeTrack[]; startIndex: number; position?: number; autoplay: boolean }): Promise<void>;
  /** Replace everything after the current item without interrupting playback. */
  setUpcoming(o: { tracks: NativeTrack[] }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  next(): Promise<void>;
  seekTo(o: { position: number }): Promise<void>;
  seekBy(o: { delta: number }): Promise<void>;
  setPlayback(o: { speed?: number; trimSilence?: boolean; boost?: boolean }): Promise<void>;
  configure(o: { skipBack: number; skipForward: number }): Promise<void>;
  /** `minutes` stops after that long; `episodes` stops when that many episodes have ended; neither cancels. */
  setSleep(o: { minutes?: number; episodes?: number }): Promise<void>;
  getState(): Promise<NativeState>;

  /** Read the unacknowledged listening ledger. Calling again before `ackLedger` returns the same data or more. */
  readLedger(): Promise<NativeLedger>;
  /** Discard everything that was returned with this token. */
  ackLedger(o: { token: string }): Promise<void>;

  download(o: { id: string; url: string; title: string; subtitle: string; wifiOnly: boolean }): Promise<void>;
  removeDownload(o: { id: string }): Promise<void>;
  listDownloads(): Promise<{ items: NativeDownload[] }>;

  setWatchlist(o: { feeds: WatchedFeed[]; everyHours: number; wifiOnly: boolean }): Promise<void>;
  checkFeedsNow(): Promise<void>;
  /** Podcast ids that gained episodes while the UI was away; cleared by the call. */
  takeUpdatedFeeds(): Promise<{ podcastIds: string[] }>;

  /** Folders shown in Android Auto and other media browsers. */
  setBrowseTree(o: { nodes: BrowseNode[] }): Promise<void>;
  /** Text for the home-screen widget. */
  setWidget(o: { rank: string; level: number; streak: number; bounty: string }): Promise<void>;

  /** Fetch a feed natively (no CORS), following redirects and honouring the XML charset. */
  fetchFeed(o: { url: string; etag?: string; lastModified?: string }): Promise<FeedResponse>;
  /** Open the system share sheet with a generated file (OPML, backup, share card). */
  shareFile(o: { name: string; mime: string; base64: string; title?: string }): Promise<void>;
  requestNotifications(): Promise<{ granted: boolean }>;
  getInfo(): Promise<{ version: string; build: number; sdk: number }>;

  addListener(event: 'state', fn: (s: NativeState) => void): Promise<PluginListenerHandle>;
  addListener(event: 'completed', fn: (e: { trackId: string; podcastId: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'download', fn: (d: NativeDownload) => void): Promise<PluginListenerHandle>;
  addListener(event: 'feedsUpdated', fn: (e: { podcastIds: string[] }) => void): Promise<PluginListenerHandle>;
}

export const JaskierNative = registerPlugin<JaskierNativePlugin>('JaskierNative');
