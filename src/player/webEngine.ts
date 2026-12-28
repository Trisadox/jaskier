import { db } from '../lib/db';
import type { NativeSleep, NativeTrack } from './native';

export interface EngineState {
  playing: boolean;
  buffering: boolean;
  position: number;
  duration: number;
  buffered: number;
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
}

const FADE = 8;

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
  private skips = { back: 15, forward: 30 };
  private ended = false;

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
    const on = (type: keyof HTMLMediaElementEventMap, fn: () => void) => a.addEventListener(type, fn, { signal });
    this.audio = a;
    a.preload = 'metadata';
    on('loadedmetadata', () => {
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
  private duration() {
    const d = this.audio.duration;
    return Number.isFinite(d) && d > 0 ? d : (this.track?.duration ?? 0);
  }

  private tick() {
    const a = this.audio;
    const pos = a.currentTime;
    const step = pos - this.lastPos;
    if (!a.paused && !this.seeking && step > 0 && step < 12) {
      this.content += step;
      this.heard += step / (a.playbackRate || 1);
      if (this.heard >= 15) this.flush();
    }
    this.lastPos = pos;
    this.host.onState({ position: pos });
    const end = this.duration();
    const outro = this.track?.skipOutro ?? 0;
    if (outro && end > outro * 3 && pos >= end - outro && !a.paused) this.finish();
  }

  flush() {
    const { heard, content } = this;
    this.heard = 0;
    this.content = 0;
    if (heard > 0.5) this.host.onListen(heard, content);
  }

  private finish() {
    if (this.ended) return;
    this.ended = true;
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
      const wasPlaying = !a.paused;
      this.replaceAudio();
      void this.start({ ...track, boost: false, startAt: at }, wasPlaying);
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
    this.ended = false;
    this.track = track;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    const saved = await db.downloads.get(track.id);
    if (this.track !== track) return;
    if (saved?.blob) this.objectUrl = URL.createObjectURL(saved.blob);
    this.wantCors = track.boost && !this.objectUrl;
    if (this.wantCors) a.crossOrigin = 'anonymous';
    else a.removeAttribute('crossorigin');
    this.pendingStart = track.startAt > 0 ? track.startAt : track.skipIntro;
    this.lastPos = this.pendingStart;
    a.src = this.objectUrl ?? track.url.replace(/^http:\/\//i, location.protocol === 'https:' ? 'https://' : 'http://');
    a.playbackRate = track.speed;
    a.defaultPlaybackRate = track.speed;
    if (track.boost) this.applyBoost(true);
    this.host.onState({ position: this.pendingStart, duration: track.duration, buffering: autoplay, buffered: 0, error: undefined });
    this.updateSession();
    if (autoplay) await this.play();
  }

  async play() {
    this.ended = false;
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
    this.audio.pause();
  }

  seek(to: number) {
    const end = this.duration();
    this.ended = false;
    if (this.audio.readyState === 0) {
      this.pendingStart = to;
      this.lastPos = to;
      this.host.onState({ position: to });
    } else this.audio.currentTime = Math.max(0, end ? Math.min(to, end - 0.5) : to);
  }

  playback({ speed, boost }: { speed?: number; boost?: boolean; trimSilence?: boolean }) {
    if (!this.track) return;
    if (speed !== undefined) {
      this.track = { ...this.track, speed };
      this.audio.playbackRate = speed;
      this.audio.defaultPlaybackRate = speed;
      this.updateSession();
    }
    if (boost !== undefined && boost !== this.track.boost) {
      this.track = { ...this.track, boost };
      if (this.graph) this.graph.gain.gain.value = boost ? 1.9 : 1;
      else if (boost) {
        const playing = !this.audio.paused;
        void this.start({ ...this.track, startAt: this.audio.currentTime }, playing);
      }
    }
  }

  private applyBoost(on: boolean) {
    try {
      if (!this.graph) {
        const ctx = new AudioContext();
        const gain = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        ctx.createMediaElementSource(this.audio).connect(gain).connect(limiter).connect(ctx.destination);
        this.graph = { ctx, gain };
      }
      this.graph.gain.gain.value = on ? 1.9 : 1;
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
