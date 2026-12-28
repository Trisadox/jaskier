import { settings } from '../lib/settings';

/**
 * Every sound is synthesised, so there are no samples to license or download.
 * The lute is a Karplus-Strong plucked string.
 */
let ctx: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (!settings().sfx) return undefined;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return undefined;
  }
}

function pluck(c: AudioContext, freq: number, at: number, gain = 0.22, seconds = 1.6) {
  const rate = c.sampleRate;
  const period = Math.round(rate / freq);
  const buf = c.createBuffer(1, Math.floor(rate * seconds), rate);
  const out = buf.getChannelData(0);
  const ring = Float32Array.from({ length: period }, () => Math.random() * 2 - 1);
  // Soften the pick attack so it sounds like gut string rather than wire.
  for (let i = 1; i < period; i++) ring[i] = ring[i] * 0.55 + ring[i - 1] * 0.45;
  for (let i = 0; i < out.length; i++) {
    const k = i % period;
    out[i] = ring[k];
    ring[k] = (ring[k] + ring[(k + 1) % period]) * 0.4978;
  }
  const src = c.createBufferSource();
  const g = c.createGain();
  const body = c.createBiquadFilter();
  body.type = 'peaking';
  body.frequency.value = 280;
  body.gain.value = 5;
  src.buffer = buf;
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + seconds);
  src.connect(body).connect(g).connect(c.destination);
  src.start(at);
}

function noise(c: AudioContext, at: number, seconds: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass') {
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  const src = c.createBufferSource();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  g.gain.value = gain;
  src.buffer = buf;
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
}

function tone(c: AudioContext, freq: number, at: number, seconds: number, gain: number, type: OscillatorType = 'sine', to?: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + seconds);
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0008, at + seconds);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + seconds);
}

const D = 146.83;
const note = (semitones: number) => D * 2 ** (semitones / 12);

export const sfx = {
  /** Wax seal pressed onto parchment. */
  stamp() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    tone(c, 120, t, 0.16, 0.34, 'sine', 46);
    noise(c, t, 0.09, 900, 0.7, 0.14);
  },
  coin() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    for (const [i, f] of [2350, 3140, 4180].entries()) tone(c, f, t + i * 0.045, 0.34, 0.045, 'triangle');
  },
  page() {
    const c = audio();
    if (c) noise(c, c.currentTime, 0.24, 3200, 0.6, 0.07);
  },
  die() {
    const c = audio();
    if (!c) return;
    let t = c.currentTime;
    for (let i = 0, gap = 0.05; i < 11; i++, gap *= 1.17) {
      noise(c, t, 0.035, 1500 + Math.random() * 1900, 3.5, 0.3);
      t += gap;
    }
  },
  /** A small phrase in D Dorian for good news. */
  strum() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.02;
    [0, 7, 12, 15, 19].forEach((n, i) => pluck(c, note(n), t + i * 0.055, 0.17));
  },
  fanfare() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.05;
    const tune: [number, number][] = [[0, 0], [7, 0.16], [12, 0.32], [14, 0.48], [15, 0.64], [19, 0.86], [17, 1.04], [15, 1.16], [14, 1.28], [12, 1.5]];
    for (const [n, at] of tune) pluck(c, note(n + 12), t + at, 0.2, 1.9);
    for (const [n, at] of [[-12, 0], [0, 0.32], [-5, 0.86], [-12, 1.5], [-5, 1.52], [0, 1.54], [3, 1.56]] as const) pluck(c, note(n), t + at, 0.24, 2.6);
  },
};
