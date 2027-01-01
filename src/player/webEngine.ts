import { db } from '../lib/db';
import { Scout, type Span } from '../lib/seams';
import type { NativeSleep, NativeTrack, Skipped } from './native';

export interface EngineState {
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  buffered: number;
  adverts: [from: number, to: number][];
  credits: number | null;
  sealed: boolean;
  sleep: NativeSleep;
  error?: string;
}

export interface EngineHost {
  onState: (s: Partial<EngineState>) => void;
  /** The current item reached its end. */
  onEnded: () => void;
  /** Real listening: wall-clock and audio seconds since the last report. */
  onListen: (seconds: number, content: number) => void;
  onNext: () => void;
  onSkipped: (s: Skipped) => void;
}

const FADE = 8;
/** How long to wait at the start of a chapter, in milliseconds, for a verdict on its opening adverts. */
const PATIENCE = 5000;

/** What is known about the recording that plays. */
interface Report {
  adverts: Span[];
  credits?: number;
  /** Where only adverts follow, once the end was read. */
  end?: number;
  /** The second up to which all this is final. */
  settled: number;
  length: number;
}

/** HTML audio engine used by the website. */
export class WebEngine {
  private audio!: HTMLAudioElement;
  private wires: AbortController | undefined;
  private track: NativeTrack | null = null;
  private objectUrl: string | null = null;
  private lastPos = 0;
  private seeking = false;
  private heard = 0;
  private content = 0;
  private sleep: NativeSleep = { mode: 'off' };
  private sleepTick: ReturnType<typeof setInterval> | undefined;
  private graph: { ctx: AudioContext; gain: GainNode } | null = null;
  private pendingStart = 0;
  private wantCors = false;
  private report: Report | undefined;
  private reading: AbortController | undefined;
  /** Moments in adverts that the listener wants to hear after all. */
  private spared: number[] = [];
  /** The advert that was skipped last, and when. */
  private skipped = { from: -1, at: 0 };
  private whole = false;
  /** The host was asked whether this recording may be read. */
  private asked = false;
  private skips = { back: 15, forward: 30 };
  private ended = false;
  /** What the listener asked for while a recording is being opened, when the audio element does not know it yet. */
  private wanted = false;
  private opening = false;
  /** The audio element still holds the recording that played before this one, so nothing it says counts. */
  private stale = false;

  constructor(private host: EngineHost) {
    this.attach(new Audio());
    addEventListener('pagehide', () => this.flush());
    this.bindSession();
  }

  private attach(a: HTMLAudioElement) {
    this.wires?.abort();
    this.wires = new AbortController();
    const { signal } = this.wires;
    const { host } = this;
    const on = (type: keyof HTMLMediaElementEventMap, fn: () => void) => a.addEventListener(type, () => this.stale || fn(), { signal });
    this.audio = a;
    a.preload = 'metadata';
    on('loadedmetadata', () => {
      if (this.opening) return;
      if (this.pendingStart > 0 && this.pendingStart < (a.duration || Infinity) - 5) a.currentTime = this.pendingStart;
      this.pendingStart = 0;
      this.lastPos = a.currentTime;
      a.playbackRate = this.track?.speed ?? 1;
      host.onState({ duration: this.duration(), position: a.currentTime });
      this.updateSession();
    });
    on('timeupdate', () => this.tick());
    on('seeking', () => (this.seeking = true));
    on('seeked', () => {
      this.seeking = false;
      this.lastPos = a.currentTime;
      host.onState({ position: a.currentTime });
      this.updateSession();
    });
    on('playing', () => host.onState({ playing: true, buffering: false, error: undefined }));
    on('waiting', () => host.onState({ buffering: true }));
    on('pause', () => {
      this.flush();
      host.onState({ playing: false, buffering: false });
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    });
    on('play', () => {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    });
    on('progress', () => {
      const b = a.buffered;
      if (b.length) host.onState({ buffered: b.end(b.length - 1) });
    });
    on('ended', () => this.finish());
    on('error', () => this.fail());
  }
  private get going() {
    return this.opening ? this.wanted : !this.audio.paused;
  }

  private duration() {
    const d = this.audio.duration;
    return Number.isFinite(d) && d > 0 ? d : (this.track?.duration ?? 0);
  }

  private tick() {
    const a = this.audio;
    // A recording that is not there yet always claims to be at its beginning.
    if (!a.readyState) return;
    const pos = a.currentTime;
    const step = pos - this.lastPos;
    if (!a.paused && !this.seeking && step > 0 && step < 12) {
      this.content += step;
      this.heard += step / (a.playbackRate || 1);
      if (this.heard >= 15) this.flush();
    }
    this.lastPos = pos;
    this.host.onState({ position: pos });
    if (!a.paused) this.passOver(pos);
  }

  /** Leaves out what is not wanted. */
  private passOver(pos: number) {
    const { track } = this;
    if (!track) return;
    const stop = this.stopAt();
    if (stop !== undefined && pos >= stop) {
      this.host.onSkipped({ trackId: track.id, credits: true, from: stop, to: this.duration() });
      return this.finish();
    }
    const advert = track.skipAds && this.report?.adverts.find((s) => pos >= s.from - 0.05 && pos < s.to - 0.2 && !this.spared.some((x) => x > s.from - 1 && x < s.to));
    if (!advert) return;
    // Back so soon? Then this host does not let anybody jump, and the advert has to be endured.
    if (this.skipped.from === advert.from && Date.now() - this.skipped.at < 4000) return void this.spared.push(advert.from);
    this.skipped = { from: advert.from, at: Date.now() };
    this.host.onSkipped({ trackId: track.id, credits: false, ...advert });
    if (advert.to > this.duration() - 1) this.finish();
    else this.audio.currentTime = advert.to + (advert.from < 1 && track.startAt <= 0 ? track.skipIntro : 0);
  }

  /** Where the chapter is over for this listener, if that is before its end. */
  private stopAt(): number | undefined {
    const { track, report } = this;
    if (!track || this.whole) return undefined;
    if (track.skipCredits && report?.credits) return report.credits;
    const end = report?.end ?? this.duration();
    return track.skipOutro && end > track.skipOutro * 2 ? end - track.skipOutro : undefined;
  }

  /**
   * Reads along to find out what the recording is made of. Hosts stitch other adverts into every request, so what plays
   * has to be the very file that is read here: the one the links lead to.
   */
  private async read(track: NativeTrack, source: Response | Blob, bytes: number) {
    this.reading?.abort();
    const { signal } = (this.reading = new AbortController());
    const scout = new Scout();
    let credits: number | undefined;
    if (track.credits)
      scout.each = (at, print) => {
        const [left, wanted] = track.credits!;
        const rest = scout.length(bytes) - at;
        if (print === wanted && (!bytes || (rest > left - 3 && rest < left + 900)) && Math.abs(scout.drift(at)) < 0.5) credits = at;
      };
    let judged = 0;
    const judge = (over: boolean) => {
      judged = scout.seconds;
      // Browsers jump by the place in the file. Where that is not exact, a skip would cost a piece of the story.
      const exact = (at: number) => Math.abs(scout.drift(at)) < 0.5;
      const adverts = scout.inserts(track.told, bytes).filter((s) => exact(s.to));
      const last = adverts.at(-1);
      this.report = {
        adverts,
        credits,
        end: over ? (last && last.to > scout.seconds - 1.5 ? last.from : scout.seconds) : undefined,
        settled: scout.settled(track.told, bytes),
        length: over ? scout.seconds : scout.length(bytes),
      };
      this.host.onState({ adverts: adverts.map((s) => [s.from, s.to]), credits: credits ?? null });
    };
    const reader = (source instanceof Response ? source.body! : source.stream()).getReader();
    signal.addEventListener('abort', () => void reader.cancel().catch(() => undefined));
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (done) break;
        scout.feed(value);
        if (scout.seconds - judged > 10) judge(false);
      }
      scout.end();
      judge(true);
    } catch {
      /* the connection is gone; what is known so far still holds */
    }
  }

  /** Reading along costs a second download, so it is only done for those who want something to be skipped. */
  private curious(track: NativeTrack) {
    return !this.asked && !this.objectUrl && (track.skipAds || (track.skipCredits && !!track.credits));
  }

  /** Opens the recording for reading along. The address of what was opened, or nothing when the host does not allow it. */
  private async open(track: NativeTrack, url: string): Promise<string | undefined> {
    try {
      const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(20_000) });
      if (!r.ok || !r.body) return undefined;
      // Somebody has moved on meanwhile, and what is read from now on would be taken for their recording.
      if (this.track !== track) return void r.body.cancel();
      void this.read(track, r, Number(r.headers.get('content-length')) || 0);
      return r.url || url;
    } catch {
      return undefined;
    }
  }

  /** Waits a moment at the start of a chapter until it is clear whether it opens with adverts. */
  private async patience(track: NativeTrack) {
    if (!track.skipAds || !this.reading || this.reading.signal.aborted || this.pendingStart > track.skipIntro + 1) return;
    const until = Date.now() + PATIENCE;
    while (Date.now() < until && this.track === track && !((this.report?.settled ?? 0) > this.pendingStart)) await new Promise((ok) => setTimeout(ok, 60));
    const opening = this.report?.adverts.find((s) => this.pendingStart >= s.from && this.pendingStart < s.to);
    if (!opening || this.track !== track) return;
    this.pendingStart = this.lastPos = opening.to + (opening.from < 1 ? track.skipIntro : 0);
    this.host.onSkipped({ trackId: track.id, credits: false, ...opening });
  }

  flush() {
    const { heard, content } = this;
    this.heard = 0;
    this.content = 0;
    if (heard > 0.5) this.host.onListen(heard, content);
  }

  /** The chapter counts as heard. */
  finish() {
    if (this.ended) return;
    this.ended = true;
    this.wanted = false;
    this.flush();
    this.audio.pause();
    if (this.sleep.mode === 'episode') {
      const left = this.sleep.episodesLeft - 1;
      this.setSleep(left > 0 ? { episodes: left } : {});
      if (left <= 0) {
        this.host.onState({ playing: false });
        this.host.onEnded();
        return;
      }
    }
    this.host.onEnded();
  }

  /** True when the sleep timer says playback should not roll on to another chapter. */
  get resting() {
    return this.sleep.mode === 'episode' && this.sleep.episodesLeft <= 1;
  }

  private fail() {
    const { audio: a, track } = this;
    if (!track || !a.src) return;
    if (this.wantCors) {
      // This host refuses cross-origin processing. Play it plainly, without the boost.
      this.wantCors = false;
      const at = a.currentTime || this.pendingStart;
      const { going } = this;
      this.replaceAudio();
      this.host.onState({ sealed: true });
      void this.start({ ...track, volume: 1, startAt: at }, going);
      return;
    }
    const code = a.error?.code;
    this.host.onState({
      playing: false,
      buffering: false,
      error: !navigator.onLine
        ? 'You are offline. Downloaded chapters still play.'
        : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? 'This recording is missing, or your browser cannot play its format.'
          : 'The recording stopped arriving. Try again in a moment.',
    });
  }

  /** An element that has been routed through Web Audio cannot be routed back, so make a new one. */
  private replaceAudio() {
    void this.graph?.ctx.close();
    this.graph = null;
    this.audio.removeAttribute('src');
    this.attach(new Audio());
  }
  async start(track: NativeTrack, autoplay: boolean) {
    this.flush();
    const a = this.audio;
    if (this.track?.id !== track.id) {
      this.stale = true;
      a.pause();
    }
    this.ended = false;
    this.wanted = autoplay;
    this.opening = true;
    this.track = track;
    this.pendingStart = this.lastPos = track.startAt > 0 ? track.startAt : track.skipIntro;
    this.reading?.abort();
    this.report = undefined;
    this.spared = [];
    this.whole = false;
    this.asked = false;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    const saved = await db.downloads.get(track.id);
    if (this.track !== track) return;
    if (saved?.blob) this.objectUrl = URL.createObjectURL(saved.blob);
    this.host.onState({ position: this.pendingStart, duration: track.duration, buffering: autoplay, buffered: 0, error: undefined });
    let url = this.objectUrl ?? track.url.replace(/^http:\/\//i, location.protocol === 'https:' ? 'https://' : 'http://');
    if (saved?.blob) void this.read(track, saved.blob, saved.blob.size);
    else if (autoplay && this.curious(track)) {
      this.asked = true;
      const opened = await this.open(track, url);
      if (this.track !== track) return;
      this.host.onState({ sealed: !opened });
      url = opened ?? url;
    }
    if (autoplay) await this.patience(track);
    if (this.track !== track) return;
    this.wantCors = track.volume > 1 && !this.objectUrl;
    if (this.wantCors) a.crossOrigin = 'anonymous';
    else a.removeAttribute('crossorigin');
    a.src = url;
    this.stale = false;
    a.playbackRate = track.speed;
    a.defaultPlaybackRate = track.speed;
    if (track.volume > 1) this.amplify(track.volume);
    this.updateSession();
    this.opening = false;
    if (this.wanted) await this.play();
  }
  async play() {
    this.ended = false;
    this.wanted = true;
    if (this.opening) return this.host.onState({ playing: true, buffering: true });
    if (this.track && this.curious(this.track)) return this.start({ ...this.track, startAt: this.lastPos }, true);
    void this.graph?.ctx.resume();
    if (this.audio.error && this.track) {
      await this.start({ ...this.track, startAt: this.lastPos }, false);
    }
    try {
      await this.audio.play();
    } catch (e) {
      if ((e as Error).name === 'NotAllowedError') this.host.onState({ playing: false, buffering: false });
    }
  }

  pause() {
    this.wanted = false;
    this.audio.pause();
    if (this.opening) this.host.onState({ playing: false, buffering: false });
  }

  /** With `listen` the advert or the credits at that position are played this time, whatever the settings say. */
  seek(to: number, listen = false) {
    const end = this.duration();
    this.ended = false;
    if (listen) {
      if (this.report?.adverts.some((s) => to >= s.from - 0.1 && to < s.to)) this.spared.push(to);
      else this.whole = true;
    }
    const there = this.audio.readyState > 0;
    if (this.opening || !there) {
      this.pendingStart = to;
      this.lastPos = to;
      this.host.onState({ position: to });
    }
    if (there && !this.stale) this.audio.currentTime = Math.max(0, end ? Math.min(to, end - 0.5) : to);
  }

  playback(patch: Partial<Pick<NativeTrack, 'speed' | 'trimSilence' | 'volume' | 'skipAds' | 'skipCredits'>>) {
    const before = this.track;
    if (!before) return;
    const track = (this.track = { ...before, ...patch });
    if (track.speed !== before.speed) {
      this.audio.playbackRate = track.speed;
      this.audio.defaultPlaybackRate = track.speed;
      this.updateSession();
    }
    // Both need the recording to be opened in another way than it was.
    const louder = track.volume > 1 && !this.graph;
    if (louder || this.opening || this.curious(track)) void this.start({ ...track, startAt: this.pendingStart || (this.opening ? 0 : this.audio.currentTime) }, this.going);
    else if (this.graph) this.amplify(track.volume);
  }

  private amplify(volume: number) {
    try {
      if (!this.graph) {
        const ctx = new AudioContext();
        const gain = ctx.createGain();
        const limiter = new DynamicsCompressorNode(ctx, { threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.2 });
        ctx.createMediaElementSource(this.audio).connect(gain).connect(limiter).connect(ctx.destination);
        this.graph = { ctx, gain };
      }
      this.graph.gain.gain.value = volume;
    } catch {
      /* Web Audio is unavailable; plain playback carries on */
    }
  }
  setSleep(o: { minutes?: number; episodes?: number }) {
    clearInterval(this.sleepTick);
    this.audio.volume = 1;
    if (o.minutes) {
      const endsAt = Date.now() + o.minutes * 60e3;
      this.sleep = { mode: 'time', endsAt };
      this.sleepTick = setInterval(() => {
        const left = (endsAt - Date.now()) / 1000;
        if (left <= 0) {
          this.pause();
          this.setSleep({});
        } else if (left < FADE) this.audio.volume = Math.max(0.02, left / FADE);
      }, 400);
    } else if (o.episodes) this.sleep = { mode: 'episode', episodesLeft: o.episodes };
    else this.sleep = { mode: 'off' };
    this.host.onState({ sleep: this.sleep });
  }

  configure(o: { skipBack: number; skipForward: number }) {
    this.skips = { back: o.skipBack, forward: o.skipForward };
  }

  stop() {
    this.flush();
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.reading?.abort();
    this.report = undefined;
    this.opening = false;
    this.track = null;
    this.setSleep({});
  }

  /* -------------------------------------------------------- media session */

  private bindSession() {
    if (!('mediaSession' in navigator)) return;
    const on = (action: MediaSessionAction, fn: MediaSessionActionHandler) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {
        /* not supported here */
      }
    };
    on('play', () => void this.play());
    on('pause', () => this.pause());
    on('seekbackward', (d) => this.seek(this.audio.currentTime - (d.seekOffset ?? this.skips.back)));
    on('seekforward', (d) => this.seek(this.audio.currentTime + (d.seekOffset ?? this.skips.forward)));
    on('seekto', (d) => d.seekTime !== undefined && this.seek(d.seekTime));
    on('nexttrack', () => this.host.onNext());
  }

  private updateSession() {
    if (!('mediaSession' in navigator) || !this.track) return;
    const { title, podcastTitle, artwork } = this.track;
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: podcastTitle,
      album: 'Jaskier',
      artwork: artwork ? [{ src: artwork, sizes: '600x600' }] : [],
    });
    const duration = this.duration();
    if (duration > 0)
      try {
        navigator.mediaSession.setPositionState({ duration, position: Math.min(this.audio.currentTime, duration), playbackRate: this.audio.playbackRate });
      } catch {
        /* some browsers reject transient values */
      }
  }
}
