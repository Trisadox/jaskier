/**
 * Finds what a podcast's host stitched into an episode, from the MP3 data alone.
 *
 * Two habits of MP3 encoders give the seams away.
 *
 * The rhythm. Most bit rates don't come out at a whole number of bytes per frame, so now and then a frame gets one
 * more, in a fixed rhythm that begins with the recording. Where the rhythm breaks, two recordings meet. An advert
 * begins on its first beat. An interrupted episode goes on with the very beat it would have had without the advert,
 * which proves that all in between was put there by somebody else, and that the two halves belong together.
 *
 * The reservoir. A frame may keep part of its sound in the room that earlier frames left over. The usual encoder, LAME,
 * always borrows as much as it can, so it can be worked out how much that is. Where the sum does not come out, two
 * recordings meet as well. That says at which frame exactly, and it is all there is at 48 kHz, where nothing is padded.
 *
 * The Android player has the same rules in Scout.kt. Keep the two in step: both are tested with the same cases.
 */

/** Longest stretch, in seconds, that is taken for an advert without proof. */
const LONGEST = 130;
/** Longest interruption of an episode. */
const BREAK = 600;
/** Fewer frames than this don't make a recording. */
const SCRAP = 13;
/** This many frames settle the beat. */
const SETTLED = 60;
/** With more odd frames than this, the episode was not made with LAME and its reservoir says nothing. */
const FEW = 60;
/** The position of every so many frames is remembered. */
const STEP = 128;

export interface Span {
  /** Seconds from the start of the file. */
  from: number;
  to: number;
}

interface Piece {
  /** Its first frame. */
  at: number;
  /** The seam is not before this frame. */
  low: number;
  /** Not after this one. */
  high: number;
  /** `at` is certain. */
  exact: boolean;
  /** A recording begins here, rather than going on. */
  fresh: boolean;
  /** Or it was made in portions, without the first frames of each, unless the episode goes on here. */
  portion?: boolean;
  /** Its beat at frame 0 of the file, had it been there. */
  beat: number;
  /** The same by the time it ends: some encoders count a little fast or slow. */
  later: number;
  /** The recording before it was interrupted: it did not fall silent. */
  cut: boolean;
}

const PAD = 512;
const ODD = 1024;
const SHUT = 2048;
const MUTE = 4096;

const KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
const RATES = [44100, 48000, 32000];

interface Header {
  length: number;
  pad: number;
  kbps: number;
  rate: number;
  mpeg1: boolean;
  mono: boolean;
  crc: number;
  /** Bytes before the frame's sound data. */
  side: number;
}

function header(b: Uint8Array, i: number): Header | undefined {
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return;
  const version = (b[i + 1] >> 3) & 3;
  const index = b[i + 2] >> 4;
  const speed = (b[i + 2] >> 2) & 3;
  if (version === 1 || ((b[i + 1] >> 1) & 3) !== 1 || !index || index === 15 || speed === 3) return;
  const mpeg1 = version === 3;
  const kbps = KBPS[mpeg1 ? 0 : 1][index];
  const rate = RATES[speed] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const mono = b[i + 3] >> 6 === 3;
  const crc = b[i + 1] & 1 ? 0 : 2;
  const pad = (b[i + 2] >> 1) & 1;
  return { length: Math.floor(((mpeg1 ? 144000 : 72000) * kbps) / rate) + pad, pad, kbps, rate, mpeg1, mono, crc, side: 4 + crc + (mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17) };
}

/** Which frames of a recording get an extra byte, until it repeats. Empty when none ever does. */
function rhythm(kbps: number, rate: number, perFrame: number): Uint8Array {
  const part = (perFrame * 125 * kbps) % rate;
  if (!part) return new Uint8Array(0);
  let [a, b] = [rate, part];
  while (b) [a, b] = [b, a % b];
  const beats = new Uint8Array(rate / a);
  let lag = 0;
  for (let k = 0; k < beats.length; k++, lag -= part) {
    if (lag >= 0) continue;
    lag += rate;
    beats[k] = 1;
  }
  return beats;
}

/** How many frames in a row make the fingerprint of a moment. */
const PRINT = 3;
const FNV = 0x811c9dc5;
const mix = (hash: number, byte: number) => Math.imul(hash ^ byte, 0x01000193);

export class Scout {
  private rest: Uint8Array = new Uint8Array(0);
  /** Position in the file of the first byte in `rest`. */
  private at: number;
  private skip = 0;
  private synced = false;
  private ended = false;

  private first: number;
  private speed: number;
  private rate = 0;
  private perFrame = 0;
  private kbps = 0;
  private steady = true;
  /** The second at which this scout began. */
  private since = 0;
  private beats: Uint8Array = new Uint8Array(0);

  private n = 0;
  /** How many of them had an extra byte. */
  private pads = 0;
  /** Position in the file where the last of them ends, and where every 128th began. */
  private done = 0;
  private marks: number[] = [];
  /** What is known of every frame: how much it borrows, and the flags above. */
  private frames = new Uint16Array(4096);
  /** Frames whose sum did not come out. */
  private odd: number[] = [];
  /** What the frames so far leave for the next one to borrow. */
  private left = 0;
  /** Loudness of the latest granules, 0 for silence. */
  private levels: number[] = [];

  private prints: number[] = [];
  /**
   * Called after every frame, with the second at which it ends, a fingerprint of the last few frames and whether they
   * all have sound in them. The show's own frames are the same in every download, whatever was stitched in, so a
   * fingerprint marks the same moment for everybody.
   */
  each?: (at: number, print: number, loud: boolean) => void;

  /**
   * @param from Where in the file the first bytes come from.
   * @param first Where its sound begins, when that is known from an earlier look at the start.
   * @param pace And how many bytes make a second, as known from the same look.
   */
  constructor(from = 0, first = -1, pace = 0) {
    this.at = from;
    this.first = first;
    this.speed = pace;
  }

  /** The second at which this scout began. */
  get began(): number {
    return this.since;
  }
  /** Position in the file where its sound begins, or -1. */
  get start(): number {
    return this.first;
  }
  /** Bytes per second: what a player reckons with that has to find a moment in the file. */
  get pace(): number {
    return this.speed;
  }
  /** The second up to which everything was read. */
  get seconds(): number {
    return this.time(this.n);
  }
  /** Nothing is ever stitched into files of changing bit rate, and their times would only be guesses. */
  get able(): boolean {
    return this.steady && this.n > 0 && (this.beats.length > 0 || this.odd.length <= FEW);
  }
  /** Length of the whole file, from its size. */
  length(bytes: number): number {
    if (!this.n || this.first < 0) return 0;
    const frame = Math.floor((this.perFrame * 125 * this.kbps) / this.rate) + this.pads / this.n;
    return this.seconds + (((bytes - this.done) / frame) * this.perFrame) / this.rate;
  }
  /** How far off somebody is, in seconds, who looks for a moment by its place in the file. Next to nothing in most files. */
  drift(at: number): number {
    return this.n ? (((this.done - this.first) / this.speed - this.seconds) * at) / this.seconds : 0;
  }
  /** The second at which a position in the file is heard by somebody who listens from the start, if it was read. */
  timeAt(position: number): number | undefined {
    const { marks, n, done } = this;
    if (!n || position > done) return;
    let k = marks.length - 1;
    while (k > 0 && marks[k] > position) k--;
    const [to, frames] = k + 1 < marks.length ? [marks[k + 1], STEP] : [done, n - k * STEP];
    return this.time(k * STEP + (Math.max(0, position - marks[k]) / (to - marks[k])) * frames);
  }
  private time(frame: number): number {
    return this.rate ? this.since + (frame * this.perFrame) / this.rate : 0;
  }

  feed(bytes: Uint8Array): void {
    if (this.skip >= bytes.length && bytes.length) {
      this.skip -= bytes.length;
      this.at += bytes.length;
      return;
    }
    const b = new Uint8Array(this.rest.length + bytes.length - this.skip);
    b.set(this.rest);
    b.set(bytes.subarray(this.skip), this.rest.length);
    this.at += this.skip;
    this.skip = 0;
    let i = 0;
    while (i + 10 <= b.length) {
      if (b[i] === 0x49 && b[i + 1] === 0x44 && b[i + 2] === 0x33) {
        const tag = 10 + (((b[i + 6] & 127) << 21) | ((b[i + 7] & 127) << 14) | ((b[i + 8] & 127) << 7) | (b[i + 9] & 127));
        if (i + tag > b.length) {
          this.skip = i + tag - b.length;
          this.at += b.length;
          this.rest = new Uint8Array(0);
          return;
        }
        i += tag;
        continue;
      }
      const h = header(b, i);
      if (!h) {
        this.synced = false;
        i++;
        continue;
      }
      if (i + h.length + (this.ended ? 0 : 4) > b.length) break;
      if (!this.synced && !this.ended) {
        // Two headers in a row, or the first was a coincidence.
        const next = header(b, i + h.length);
        if (!next || next.rate !== h.rate || next.mpeg1 !== h.mpeg1) {
          i++;
          continue;
        }
        this.synced = true;
      }
      this.frame(b, i, h);
      i += h.length;
    }
    this.rest = b.slice(i);
    this.at += i;
  }

  /** The file is over. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.feed(new Uint8Array(0));
  }

  private frame(b: Uint8Array, i: number, h: Header) {
    let bit = (i + 4 + h.crc) * 8;
    const read = (n: number) => {
      let v = 0;
      for (; n > 0; n--, bit++) v = (v << 1) | ((b[bit >> 3] >> (7 - (bit & 7))) & 1);
      return v;
    };
    const borrows = read(h.mpeg1 ? 9 : 8);
    bit += h.mpeg1 ? (h.mono ? 9 : 11) : h.mono ? 1 : 2;
    let bits = 0;
    let level = 0;
    for (let g = 0; g < (h.mpeg1 ? 2 : 1); g++) {
      level = 0;
      for (let c = 0; c < (h.mono ? 1 : 2); c++) {
        const start = bit;
        const part = read(12);
        read(9);
        if (part) level = Math.max(level, read(8));
        bits += part;
        bit = start + (h.mpeg1 ? 59 : 63);
      }
      this.levels.push(level);
    }
    if (this.levels.length > 60) this.levels.splice(0, 40);
    if (!this.n && !this.since) {
      const tag = String.fromCharCode(...b.subarray(i + h.side, i + h.side + 4));
      this.rate = h.rate;
      this.perFrame = h.mpeg1 ? 1152 : 576;
      if (this.first < 0 && (tag === 'Xing' || tag === 'Info' || tag === 'VBRI')) {
        // A table of contents, not sound. It says how many frames and bytes there are.
        const view = new DataView(b.buffer, b.byteOffset + i + h.side, 16);
        if (tag !== 'VBRI' && (view.getUint32(4) & 3) === 3) this.speed = ((view.getUint32(12) - h.length) * h.rate) / (view.getUint32(8) * this.perFrame);
        this.levels = [];
        return;
      }
      if (this.first < 0) this.first = this.at + i;
      this.kbps = h.kbps;
      if (!(this.speed > 0 && this.speed < 5e4)) this.speed = h.kbps * 125;
      this.beats = rhythm(h.kbps, h.rate, this.perFrame);
      this.since = (this.at + i - this.first) / this.speed;
    } else if (h.kbps !== this.kbps || h.rate !== this.rate) this.steady = false;

    const room = h.length - h.side;
    const used = Math.ceil(bits / 8);
    let info = borrows | (h.pad ? PAD : 0) | (bits ? 0 : MUTE);
    // A scout that starts in the middle does not know what was left over before.
    if (this.n && !(this.n < 3 && this.since)) {
      const most = h.mpeg1 ? 511 : 255;
      const lost = this.left - borrows;
      const over = this.left + room - used;
      const adds = (hold: number) => Math.abs(lost - Math.min(this.left, Math.max(0, this.left - most, over - hold))) <= 1;
      if (!adds(most) && !(h.kbps === 320 && adds(395))) {
        info |= ODD;
        if (this.odd.length <= FEW) this.odd.push(this.n);
      }
    }
    this.left = borrows + room - used;
    if (!level || Math.max(...this.levels.slice(-6)) - level >= 25) info |= SHUT;
    if (this.n === this.frames.length) {
      const more = new Uint16Array(this.n * 2);
      more.set(this.frames);
      this.frames = more;
    }
    if (this.n % STEP === 0) this.marks.push(this.at + i);
    this.frames[this.n++] = info;
    this.pads += h.pad;
    this.done = this.at + i + h.length;

    if (this.each) this.fingerprint(b, i + 2, i + Math.min(h.length, h.side + 48));
  }

  private fingerprint(b: Uint8Array, from: number, to: number) {
    let hash = FNV;
    for (let k = from; k < to; k++) hash = mix(hash, b[k]);
    this.prints.push(hash >>> 0);
    if (this.prints.length < PRINT) return;
    if (this.prints.length > PRINT) this.prints.shift();
    let all = FNV;
    for (const p of this.prints) for (let s = 0; s < 32; s += 8) all = mix(all, (p >>> s) & 255);
    let loud = true;
    for (let k = this.n - PRINT; k < this.n; k++) if (this.is(k, MUTE)) loud = false;
    this.each?.(this.seconds, all >>> 0, loud);
  }

  private borrows(frame: number): number {
    return this.frames[frame] & 511;
  }
  private is(frame: number, flag: number): boolean {
    return (this.frames[frame] & flag) !== 0;
  }
  /** Where a recording is in its rhythm. Those that never pad, or always, have no beat. */
  private beat(beat: number, frame: number): number {
    return beat < this.beats.length ? (beat + frame) % this.beats.length : -1;
  }

  /** The recordings the file is made of. */
  private pieces(): Piece[] {
    const { beats, frames, n } = this;
    const N = beats.length;
    const lame = this.odd.length <= FEW;
    const list: Piece[] = [{ at: 0, low: 0, high: 0, exact: true, fresh: !this.since, beat: N, later: N, cut: false }];
    const padded = (beat: number, frame: number) => (beat < N ? beats[(beat + frame) % N] : beat - N);
    const pads = beats.reduce((a, b) => a + b, 0);
    let scraps = -1;
    for (let i = 0; N && i < n; ) {
      let beat = 0;
      let end = i;
      // The last two stand for encoders that never pad, or always do.
      for (let c = 0; c < N + 2; c++) {
        let j = i;
        while (j < n && padded(c, j) === (frames[j] & PAD ? 1 : 0)) j++;
        if (j > end) [end, beat] = [j, c];
      }
      if (end - i < (end === n && !this.ended ? SETTLED : SCRAP)) {
        if (scraps < 0) scraps = i;
      } else {
        if (scraps > 0 && i - scraps > SETTLED) list.push(this.lawless(scraps));
        scraps = -1;
        const before = list[list.length - 1];
        let low = i;
        while (low > before.at + 1 && padded(beat, low - 1) === (frames[low - 1] & PAD ? 1 : 0)) low--;
        // The smallest change the rhythm can make.
        const slip = beat < N && before.later < N ? ((beat - before.later + N) * pads) % N : 0;
        if (i < SCRAP && list.length === 1) before.beat = before.later = beat;
        else {
          const p = this.seam({ at: i, low, high: i, exact: false, fresh: false, beat, later: beat, cut: false }, lame);
          // Unless the reservoir insists that somebody else is speaking.
          if ((slip === 1 || slip === N - 1) && !(lame && p.exact && (this.is(p.at, ODD) || this.is(p.at + 1, ODD)))) before.later = beat;
          else list.push(p);
        }
      }
      i = end;
    }
    if (scraps > 0 && n - scraps > SETTLED) list.push(this.lawless(scraps));
    if (lame) this.quiet(list);
    for (const p of list) p.cut = p.at > 0 && !this.is(p.at - 1, SHUT);
    return list;
  }

  /** A recording that follows no rhythm at all. */
  private lawless(at: number): Piece {
    return { at, low: at, high: at, exact: true, fresh: !this.borrows(at) && this.is(at, ODD), beat: this.beats.length + 2, later: this.beats.length + 2, cut: false };
  }

  /** At which frame exactly the new rhythm begins, and whether a recording does. */
  private seam(p: Piece, lame: boolean): Piece {
    const N = this.beats.length;
    // An advert's file may begin with a table of contents, which plays as a moment of silence.
    const contents = (k: number) => k > 0 && !this.borrows(k) && this.is(k, MUTE);
    for (let k = p.low; k <= p.high + 1 && k < this.n; k++) {
      if (this.borrows(k) || (p.beat < N ? this.beat(p.beat, k) : !this.is(k, ODD)) || (k > p.high && !contents(k - 1))) continue;
      p.exact = p.fresh = true;
      p.at = k >= p.low && contents(k - 1) && (k > p.high || p.low === k) ? k - 1 : k;
      return p;
    }
    for (let k = p.low; lame && k <= p.high; k++) {
      if (!this.is(k, ODD)) continue;
      p.exact = true;
      p.at = k;
      p.portion = p.beat < N && this.beat(p.beat, k) <= 2;
      return p;
    }
    p.at = p.low;
    return p;
  }
  /** Adds the seams that only the reservoir shows. */
  private quiet(list: Piece[]) {
    let last = -1e9;
    for (const k of this.odd) {
      const long = this.time(k) - this.time(last);
      last = k;
      if (list.some((p) => k >= p.low - SETTLED && k <= p.high + SETTLED)) continue;
      const inside = list.filter((p) => p.at < k).pop();
      if (!inside) continue;
      const starts = !this.borrows(k);
      if (starts ? this.beat(inside.later, k) > 0 : !this.is(k - 1, SHUT) || long < 2) continue;
      list.push({ at: k, low: k, high: k, exact: true, fresh: starts, beat: inside.later, later: inside.later, cut: false });
      list.sort((x, y) => x.at - y.at);
    }
  }

  /** The earlier recording that goes on with this one, and how sure that is. Finding it tells the exact frame, too. */
  private origin(list: Piece[], k: number): { from: number; sure: boolean } | undefined {
    const p = list[k];
    const N = this.beats.length;
    if (p.fresh) return;
    const maybe: { from: number; at: number; sure: boolean }[] = [];
    for (let j = k - 2; j >= 0 && this.time(p.at) - this.time(list[j + 1].at) < BREAK; j--) {
      const x = list[j];
      const next = list[j + 1];
      if (x.later >= N || p.beat >= N) {
        // Nothing to tell them by but how they ended, or that nobody else never pads.
        if (x.later === p.beat && (N ? true : next.cut && next.fresh)) maybe.push({ from: j, at: p.at, sure: !N });
        continue;
      }
      const due = this.beat(x.later, next.at);
      if (p.exact && next.exact) {
        // Some hosts lose a frame where they cut.
        if ((this.beat(p.beat, p.at) - due + N + 1) % N <= 2) maybe.push({ from: j, at: p.at, sure: true });
        continue;
      }
      for (let at = p.low; at <= p.high; at++) if (this.beat(p.beat, at) === due) maybe.push({ from: j, at, sure: false });
    }
    // It may be chance, so rather one that cannot be an advert: too long, or not at its beginning.
    const best = maybe.find(({ from }) => !list[from].fresh || this.time(list[from + 1].at) - this.time(list[from].at) > LONGEST) ?? maybe[0];
    if (best) p.at = best.at;
    return best;
  }
  /**
   * What was stitched in, as far as it is certain by now.
   * @param told Length of the episode according to its feed, 0 when that cannot be relied upon.
   * @param bytes Size of the whole file, 0 when unknown.
   */
  inserts(told = 0, bytes = 0): Span[] {
    return this.judge(told, bytes).inserts;
  }

  /** The second up to which the verdict will not change any more. */
  settled(told = 0, bytes = 0): number {
    return this.judge(told, bytes).settled;
  }

  private judge(told: number, bytes: number): { inserts: Span[]; settled: number } {
    if (!this.n && !this.ended) return { inserts: [], settled: 0 };
    if (!this.able || this.untouched(told, bytes)) return { inserts: [], settled: Infinity };
    const list = this.pieces();
    const links = list.map((_, k) => this.origin(list, k));
    const until = (k: number) => (k + 1 < list.length ? list[k + 1].at : this.n);
    const long = (k: number) => this.time(until(k)) - this.time(list[k].at);
    // The episode is the longest recording, with all that it goes on from and all that goes on from it. When that one
    // could be an advert, the episode is rather what goes on than what begins.
    const longest = (some: (k: number) => boolean) => list.reduce((best, _, k) => (some(k) && (best < 0 || long(k) > long(best)) ? k : best), -1);
    const top = longest(() => true);
    const underway = long(top) > LONGEST ? -1 : longest((k) => !list[k].fresh && !list[k].portion);
    const main = underway < 0 ? top : underway;
    const episode = list.map((_, k) => k === main);
    for (let changed = true; changed; ) {
      changed = false;
      links.forEach((l, k) => {
        if (!l || episode[k] === episode[l.from]) return;
        episode[k] = episode[l.from] = changed = true;
      });
    }
    for (const [k, p] of list.entries()) if (p.portion && !episode[k]) p.fresh = true;
    const proven = list.map(() => false);
    links.forEach((l, k) => {
      if (l && episode[k]) for (let j = l.from + 1; j < k; j++) if (!episode[j] && (l.sure || long(j) <= LONGEST)) proven[j] = true;
    });
    // A teaser before the first adverts looks like one of them until the episode goes on from it. Once something has been
    // running that is too long for an advert, nothing before it will turn out to belong to the episode.
    let running = this.ended ? list.length : 0;
    if (!running) list.forEach((_, k) => long(k) > LONGEST && (running = k + 1));
    let likely = list.map((_, k) => k).filter((k) => k < running && !episode[k] && !proven[k] && list[k].fresh && long(k) <= LONGEST);
    const total = this.ended ? this.seconds : this.length(bytes);
    if (told && total > told) likely = this.weigh(list, likely, long, total - told - proven.reduce((t, yes, k) => t + (yes ? long(k) : 0), 0), episode, proven);
    const inserts: Span[] = [];
    list.forEach((p, k) => {
      if (!proven[k] && !likely.includes(k)) return;
      const span = { from: this.time(p.at), to: this.time(until(k)) };
      const before = inserts[inserts.length - 1];
      if (before && Math.abs(before.to - span.from) < 0.05) before.to = span.to;
      else inserts.push(span);
    });
    return {
      inserts: inserts.filter((s) => s.to - s.from >= 1 || s.to < this.seconds - 0.1),
      settled: this.ended ? Infinity : running ? this.time(until(running - 1)) : 0,
    };
  }
  /** Some episodes are made of several recordings themselves. The feed says how much is left to be explained. */
  private weigh(list: Piece[], likely: number[], long: (k: number) => number, extra: number, episode: boolean[], proven: boolean[]): number[] {
    const sum = (ks: number[]) => ks.reduce((t, k) => t + long(k), 0);
    if (this.ended && sum(likely) < extra - 4) {
      // An advert longer than usual?
      const big = list.findIndex((p, k) => !episode[k] && !proven[k] && p.fresh && !likely.includes(k) && Math.abs(sum(likely) + long(k) - extra) < 2.5);
      return big < 0 ? likely : [...likely, big];
    }
    if (sum(likely) <= extra + 4 || likely.length > 14) return likely;
    let best: number[] | undefined;
    for (let set = (1 << likely.length) - 1; set >= 0; set--) {
      const some = likely.filter((_, x) => (set >> x) & 1);
      const off = Math.abs(sum(some) - extra);
      if (off <= 4 && (!best || some.length > best.length || (some.length === best.length && off < Math.abs(sum(best) - extra)))) best = some;
    }
    return best ?? likely;
  }

  /** As long as it should be, so nothing was added. */
  private untouched(told: number, bytes: number): boolean {
    const total = this.ended ? this.seconds : this.length(bytes);
    return told > 0 && total > 0 && Math.abs(total - told) < 1.5;
  }
}

/** Seconds of the episode itself up to a moment, without what was stitched in. */
export const storyTime = (at: number, inserts: Span[]): number => at - inserts.reduce((t, s) => t + Math.max(0, Math.min(at, s.to) - s.from), 0);
