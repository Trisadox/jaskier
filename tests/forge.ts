/** Makes MP3 files for tests. The Android tests have the same in Forge.kt. */

export interface Recording {
  frames: number;
  encoder?: string;
}
export type Part = [recording: string, from: number, to: number];

const RATES = [44100, 48000];
export const KBPS = 128;

/** A recording as LAME would make it: the padding, the reservoir and the closing silence are true, the sound is not. */
function forge(name: string, { frames, encoder }: Recording, rate: number): Uint8Array[] {
  let seed = [...name].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 7);
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 16;
  const part = (144000 * KBPS) % rate;
  let lag = part;
  let left = 0;
  return Array.from({ length: frames }, (_, k) => {
    // A slip is one step more or less of the rhythm's smallest unit.
    lag -= part - (encoder === 'slips' && k % 1500 === 1499 ? 900 : 0);
    const pad = lag < 0 && encoder !== 'never' ? 1 : 0;
    if (lag < 0) lag += rate;
    const room = Math.floor((144000 * KBPS) / rate) + pad - 36;
    const last = k === frames - 1;
    const used = last ? 0 : Math.min(left + room, room - 120 + (random() % 240));
    // Others keep their room to themselves now and then, which LAME never does.
    const borrows = left - Math.min(left, Math.max(0, left + room - used - 511)) - (encoder && k % 7 === 6 ? Math.min(left, 40) : 0);
    const bytes = new Uint8Array(room + 36);
    bytes.set([0xff, 0xfb, (9 << 4) | (RATES.indexOf(rate) << 2) | (pad << 1), 0]);
    let bit = 32;
    const write = (value: number, count: number) => {
      for (let i = count - 1; i >= 0; i--, bit++) if ((value >> i) & 1) bytes[bit >> 3] |= 128 >> (bit & 7);
    };
    const kept = Math.min(used, borrows + room);
    write(borrows, 9);
    write(0, 11);
    for (let g = 0; g < 4; g++) {
      write(kept * 2, 12);
      write(0, 9);
      write(last ? 0 : 150, 8);
      write(0, 30);
    }
    for (let i = 36; i < bytes.length; i++) bytes[i] = random() & 127;
    left = borrows + room - kept;
    return bytes;
  });
}

/** A silent frame of 64 instead of 128 kbit/s. */
export const OTHER = Uint8Array.from({ length: 208 }, (_, i) => [0xff, 0xfb, 5 << 4][i] ?? 0);

export function stitch(recordings: Record<string, Recording>, parts: Part[], rate = 44100, extra: Uint8Array[] = []): Uint8Array {
  const made = new Map(Object.entries(recordings).map(([name, r]) => [name, forge(name, r, rate)]));
  const frames = parts.flatMap(([name, from, to]) => made.get(name)!.slice(from, to)).concat(extra);
  const file = new Uint8Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    file.set(f, at);
    at += f.length;
  }
  return file;
}
