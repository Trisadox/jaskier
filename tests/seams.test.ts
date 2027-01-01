import { describe, expect, it } from 'vitest';
import { Scout, storyTime } from '../src/lib/seams';
import cases from './cases/seams.json';
import { KBPS, OTHER, type Part, type Recording, stitch } from './forge';

describe('the scout', () => {
  it.each(cases.cases)('$name', ({ recordings, parts, rate = 44100, told = 0, bitRates, start = 0, until = 0, expect: wanted }) => {
    const file = stitch(recordings as unknown as Record<string, Recording>, parts as Part[], rate, bitRates ? [OTHER, OTHER] : []);
    const seconds = (frames: number) => (frames * 1152) / rate;
    const from = start && Math.round(seconds(start) * KBPS * 125);
    const to = until ? Math.round(seconds(until) * KBPS * 125) : file.length;
    const scout = new Scout(from, from ? 0 : -1);
    for (let i = from; i < to; i += 50_000) scout.feed(file.subarray(i, Math.min(to, i + 50_000)));
    if (!until) scout.end();
    const got = scout.inserts(seconds(told), file.length);
    expect(got.map((s) => [s.from, s.to].map((t) => t.toFixed(1)))).toEqual(wanted.map((s) => s.map((n) => seconds(n).toFixed(1))));
  });

  it('is sure of nothing that it takes back later', () => {
    const { recordings, parts } = cases.cases[2];
    const file = stitch(recordings as unknown as Record<string, Recording>, parts as Part[]);
    const scout = new Scout();
    const said = new Set<string>();
    for (let i = 0; i < file.length; i += 50_000) {
      scout.feed(file.subarray(i, i + 50_000));
      for (const s of scout.inserts()) said.add(`${s.from.toFixed(1)}-${s.to.toFixed(1)}`);
    }
    expect([...said].sort()).toEqual(['0.0-52.9', '68.8-192.1']);
  });

  it('keeps the time of somebody who jumps, even where the file is shorter than its bit rate says', () => {
    const file = stitch({ show: { frames: 30000, encoder: 'never' } }, [['show', 0, 30000]]);
    const whole = new Scout();
    whole.feed(file);
    whole.end();
    const at = 10_000_000;
    const late = new Scout(at, whole.start, whole.pace);
    late.feed(file.subarray(at));
    late.end();
    // A player takes the bit rate at its word, and is more than a second off after ten minutes.
    expect(late.began).toBeCloseTo(at / 16000, 1);
    expect(whole.timeAt(at)! - late.began).toBeCloseTo((at / 417) * (1152 / 44100) - at / 16000, 1);
    expect(whole.drift(whole.seconds)).toBeCloseTo((30000 * 417) / 16000 - whole.seconds, 1);
    expect(late.length(file.length) - late.began).toBeCloseTo(whole.seconds - whole.timeAt(at)!, 1);
  });

  it('knows the same moment again in a copy with other adverts', () => {
    const recordings = { show: { frames: 9000 }, one: { frames: 1150 }, two: { frames: 770 } };
    const moments = (file: Uint8Array) => {
      const scout = new Scout();
      const at = new Map<number, number>();
      scout.each = (second, print) => at.set(print, second);
      scout.feed(file);
      scout.end();
      return { at, inserts: scout.inserts() };
    };
    const a = moments(stitch(recordings, [['one', 0, 1150], ['show', 0, 9000]]));
    const b = moments(stitch(recordings, [['two', 0, 770], ['show', 0, 5000], ['one', 0, 1150], ['show', 5000, 9000]]));
    const [print, second] = [...a.at].find(([, t]) => storyTime(t, a.inserts) > 200)!;
    expect(storyTime(b.at.get(print)!, b.inserts)).toBeCloseTo(storyTime(second, a.inserts), 1);
  });
});
