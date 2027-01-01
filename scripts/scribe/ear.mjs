/** Decodes MP3 and writes down what is said. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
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

function wav(samples) {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write('RIFF', 0);
  file.writeUInt32LE(file.length - 8, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => file.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  return file;
}

const { WHISPER_CLI = 'whisper-cli', WHISPER = 'ggml-large-v3-turbo-q5_0.bin' } = process.env;
let turn = Promise.resolve();
/** What is said, as lines with their times in seconds. One recording at a time. */
export function hear(samples) {
  const job = turn.then(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scribe-'));
    try {
      await writeFile(join(dir, 'end.wav'), wav(samples));
      await promisify(execFile)(WHISPER_CLI, ['-m', WHISPER, '-f', join(dir, 'end.wav'), '-l', 'en', '-fa', '-np', '-oj', '-of', join(dir, 'end')], { timeout: 60 * 60e3, maxBuffer: 2 ** 26 });
      const { transcription } = JSON.parse(await readFile(join(dir, 'end.json'), 'utf8'));
      return transcription.map(({ offsets, text }) => ({ from: offsets.from / 1000, to: offsets.to / 1000, text: text.trim() }));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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
