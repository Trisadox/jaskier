/** Decodes MP3 and writes down what is said. */
import { initWhisper } from '@fugood/whisper.node';
import { MPEGDecoder } from 'mpg123-decoder';

export const RATE = 16000;
const decoder = new MPEGDecoder();
await decoder.ready;

/** 16 kHz mono samples of a stretch of MP3. */
export async function decode(mp3) {
  await decoder.reset();
  const { channelData, sampleRate, samplesDecoded } = decoder.decode(mp3);
  const [left, right = left] = channelData;
  const step = sampleRate / RATE;
  const width = Math.ceil(step);
  const out = new Float32Array(Math.floor(samplesDecoded / step));
  // Averaging a few neighbours is all the filtering that speech needs.
  for (let i = 0; i < out.length; i++) {
    const from = Math.max(0, Math.floor(i * step - width / 2));
    const to = Math.min(samplesDecoded, from + width + 1);
    let sum = 0;
    for (let k = from; k < to; k++) sum += left[k] + right[k];
    out[i] = sum / (2 * (to - from));
  }
  return out;
}

let whisper;
export async function openEar(model, backend) {
  whisper = await initWhisper({ filePath: model, useGpu: backend !== 'cpu', useFlashAttn: true }, backend === 'cpu' ? 'default' : backend);
}

let turn = Promise.resolve();
/** What is said, as lines with their times in seconds. One recording at a time. */
export function hear(samples, threads) {
  const job = turn.then(async () => {
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, samples[i] * 32767));
    const { promise } = whisper.transcribeData(pcm.buffer, { language: 'en', temperature: 0, ...(threads ? { maxThreads: threads } : {}) });
    return (await promise).segments.map((s) => ({ from: s.t0 / 1000, to: s.t1 / 1000, text: s.text.trim() }));
  });
  turn = job.catch(() => undefined);
  return job;
}

/** Music makes the recogniser repeat itself and invent thanks. Keeps each run of the same words once. */
export function tidy(lines) {
  const recent = [];
  return lines.filter(({ text }) => {
    const words = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!words || /^(you|thank you|music|blank audio|bye|the|applause|laughter)$/.test(words) || recent.slice(-4).includes(words)) return false;
    recent.push(words);
    return true;
  });
}

/** The quietest moment between two times, where a cut is least noticed. */
export function quietest(samples, from, to) {
  const width = Math.round(RATE * 0.12);
  const start = Math.max(0, Math.round(from * RATE));
  const end = Math.min(samples.length - width, Math.round(to * RATE));
  let best = start;
  let least = Infinity;
  for (let i = start; i <= end; i += width >> 2) {
    let power = 0;
    for (let k = i; k < i + width; k += 4) power += samples[k] * samples[k];
    // The later of two equally quiet moments.
    if (power <= least * 1.02) {
      least = Math.min(least, power);
      best = i;
    }
  }
  return (best + width / 2) / RATE;
}
