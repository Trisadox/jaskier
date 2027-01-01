import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyBounties, festivalBounties, festivalOn, festivalSpan, FESTIVALS, showOfTheWeek } from '../src/game/bounties';
import { ITEMS, itemById, merchantStock, ROAD } from '../src/game/items';
import { listenXp, RANKS, standing } from '../src/game/ranks';
import { streakFrom } from '../src/game/stats';
import type { Podcast, Track } from '../src/lib/types';
import { addDays, dayKey } from '../src/lib/util';

vi.mock('../src/lib/directory', async (original) => ({
  ...(await original<typeof import('../src/lib/directory')>()),
  loadCatalog: async () => ({ builtAt: 0, shows: [] }),
}));

const { db, save } = await import('../src/lib/db');
const engine = await import('../src/game/engine');
const { useUi } = await import('../src/ui/store');

const track = (n: number, patch: Partial<Track> = {}): Track => ({
  id: `ep-${n}`,
  podcastId: 'show-1',
  title: `Chapter ${n}`,
  podcastTitle: 'The Lute',
  artwork: '',
  audioUrl: 'https://example.com/a.mp3',
  duration: 1800,
  publishedAt: Date.now() - 86400e3,
  kind: 'full',
  genres: ['horror'],
  feedUrl: 'https://example.com/feed.xml',
  ...patch,
});

describe('ranks', () => {
  it('has ten ranks from porcelain to platinum with rising thresholds', () => {
    expect(RANKS.map((r) => r.id)).toEqual(['porcelain', 'obsidian', 'steel', 'sapphire', 'emerald', 'ruby', 'bronze', 'silver', 'gold', 'platinum']);
    RANKS.reduce((a, b) => (expect(b.at).toBeGreaterThan(a.at), b));
  });

  it('places XP in the right rank and level', () => {
    expect(standing(0)).toMatchObject({ level: 1, index: 0, toRank: 2000 });
    expect(standing(1999.9)).toMatchObject({ level: 10, index: 0 });
    expect(standing(2000)).toMatchObject({ level: 11, index: 1 });
    expect(standing(RANKS[9].at + 60000 * 12)).toMatchObject({ level: 103, index: 9 });
    for (let xp = 0, last = 0; xp < 1.4e6; xp += 777) {
      const { level, levelProgress } = standing(xp);
      expect(level).toBeGreaterThanOrEqual(last);
      expect(levelProgress).toBeGreaterThanOrEqual(0);
      expect(levelProgress).toBeLessThanOrEqual(1);
      last = level;
    }
  });

  it('doubles only the rested part of the day and adds class affinity', () => {
    const plain = { heroClass: 'courtier', guild: 'crypt', heardFromShow: 9, featured: false, blessed: false };
    expect(listenXp(600, 0, plain)).toBeCloseTo(200);
    expect(listenXp(600, 1200, plain)).toBeCloseTo(100);
    expect(listenXp(600, 900, plain)).toBeCloseTo(150);
    expect(listenXp(600, 1200, { ...plain, heroClass: 'warlock' })).toBeCloseTo(115);
    expect(listenXp(600, 1200, { ...plain, blessed: true })).toBeCloseTo(200);
  });
});

describe('streaks', () => {
  const run = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

  it('counts consecutive days and does not punish an unfinished today', () => {
    expect(streakFrom(run('2026-03-01', 3), '2026-03-04').current).toBe(3);
    expect(streakFrom(run('2026-03-01', 3), '2026-03-05').current).toBe(0);
  });

  it('spends a banked long rest on a missed day', () => {
    const days = [...run('2026-03-01', 5), ...run('2026-03-07', 2)];
    const s = streakFrom(days, '2026-03-08');
    expect(s.current).toBe(7);
    expect([...s.rested]).toEqual(['2026-03-06']);
    expect(streakFrom([...run('2026-03-01', 4), '2026-03-06'], '2026-03-06').current).toBe(1);
  });

  it('remembers the best run', () => {
    expect(streakFrom([...run('2026-01-01', 4), ...run('2026-02-01', 2)], '2026-02-02')).toMatchObject({ current: 2, best: 4 });
  });
});

describe('festivals and bounties', () => {
  it('wraps midwinter over new year and gives both halves the same edition', () => {
    expect(festivalOn('2026-12-28')?.id).toBe('midwinter');
    expect(festivalOn('2027-01-05')?.id).toBe('midwinter');
    expect(festivalOn('2027-01-07')).toBeUndefined();
    const f = FESTIVALS[0];
    expect(festivalSpan(f, '2026-12-28')).toEqual(festivalSpan(f, '2027-01-05'));
    expect(festivalSpan(f, '2026-12-28')).toEqual({ start: '2026-12-01', end: '2027-01-06', year: 2026 });
    expect(festivalOn('2027-10-30')?.id).toBe('hallow');
    expect(festivalOn('2027-02-14')?.id).toBe('hearts');
  });

  it('never overlaps two festivals and always has a reward that exists', () => {
    for (let d = '2027-01-01'; d <= '2027-12-31'; d = addDays(d, 1)) {
      const md = Number(d.slice(5, 7)) * 100 + Number(d.slice(8));
      const live = FESTIVALS.filter((f) => {
        const a = f.from[0] * 100 + f.from[1];
        const b = f.to[0] * 100 + f.to[1];
        return a <= b ? md >= a && md <= b : md >= a || md <= b;
      });
      expect(live.length).toBeLessThanOrEqual(1);
    }
    for (const f of FESTIVALS) expect(itemById.get(f.reward)?.festival).toBe(f.id);
    expect(new Set(festivalBounties(FESTIVALS[0], 2026).map((b) => b.key)).size).toBe(FESTIVALS[0].tasks.length);
  });

  it('posts three different bounties a day, steady within a day and fresh the next', () => {
    const today = dailyBounties('2026-12-28', 'hero');
    expect(dailyBounties('2026-12-28', 'hero')).toEqual(today);
    expect(new Set(today.map((b) => b.id)).size).toBe(3);
    for (let i = 0, d = '2026-01-01'; i < 60; i++, d = addDays(d, 1)) {
      const a = dailyBounties(d, 'hero').map((b) => b.id);
      const b = dailyBounties(addDays(d, 1), 'hero').map((x) => x.id);
      expect(a.filter((x) => b.includes(x)).length).toBeLessThanOrEqual(1);
    }
  });

  it('chooses one show a week and works through the whole shelf before repeating', () => {
    const shows = Array.from({ length: 8 }, (_, i) => ({ ref: `a${i}`, note: 'n' }));
    expect(showOfTheWeek(shows, '2026-12-28')).toBe(showOfTheWeek(shows, '2027-01-03'));
    expect(showOfTheWeek(shows, '2026-12-28')).not.toBe(showOfTheWeek(shows, '2027-01-04'));
  });

  it('keeps shop and road data coherent', () => {
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
    for (const i of ITEMS) expect([i.price, i.free, i.rank, i.festival].filter((x) => x !== undefined)).toHaveLength(1);
    expect(merchantStock('2026-12-28')).toEqual(merchantStock('2026-12-30'));
    ROAD.reduce((a, b) => (expect(b.miles).toBeGreaterThan(a.miles), b));
  });
});

describe('engine', () => {
  // A day with no festival, so rewards are the plain ones unless a test asks otherwise.
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 4, 13, 10) });
    await Promise.all(db.tables.map((t) => t.clear()));
    await engine.loadHero();
    await engine.setProfile({ ...engine.newProfile({ id: 'hero' }), heroClass: 'courtier' });
    useUi.setState({ toasts: [], ceremonies: [] });
  });

  afterEach(() => vi.useRealTimers());

  const NEW_SHOW = 40;
  const listen = (n: number, seconds: number, id?: string) =>
    engine.recordListening({ id, track: track(n), day: dayKey(), hour: 10, seconds, content: seconds });

  it('turns listening into XP and applies each native slice once', async () => {
    await listen(1, 600, 'slice-a');
    await listen(1, 600, 'slice-a');
    expect(engine.useHero.getState().xp).toBeCloseTo(200 + NEW_SHOW);
    const [day] = await db.days.toArray();
    expect(day).toMatchObject({ seconds: 600, podcasts: { 'show-1': 600 }, genres: { crypt: 600 } });
  });

  it('counts festival listening and pays the festival bonus', async () => {
    vi.setSystemTime(new Date(2026, 9, 31, 22));
    await listen(1, 1200);
    expect((await db.days.toArray())[0].genres).toEqual({ crypt: 1200, '~festival': 1200 });
    expect(engine.useHero.getState().xp).toBeCloseTo((1200 / 60) * 10 * 2.5 + NEW_SHOW);
  });

  it('keeps concurrent slices from overwriting each other', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => listen(i, 60, `s${i}`)));
    expect((await db.days.toArray())[0].seconds).toBe(600);
    const [listening] = await db.ledger.where('kind').equals('listen').toArray();
    expect(listening.xp).toBeCloseTo(200);
    expect(engine.useHero.getState().xp).toBeCloseTo(200 + NEW_SHOW);
  });

  it('pays for a chapter once, and less for hearing it again', async () => {
    await engine.completeTrack(track(1));
    const first = engine.useHero.getState().xp;
    await engine.completeTrack(track(1));
    expect(engine.useHero.getState().xp).toBe(first);
    await engine.completeTrack(track(1), Date.now() + 3600e3);
    expect(engine.useHero.getState().xp - first).toBeLessThan(first);
    expect((await db.states.get('ep-1'))?.plays).toBe(2);
  });

  it('awards a completionist medallion only when every story chapter was really heard', async () => {
    await db.podcasts.put({ id: 'show-1', feedUrl: 'https://example.com/feed.xml', title: 'The Lute', author: 'Bard', description: '', artwork: '', genres: [] });
    await db.episodes.bulkPut([1, 2, 3].map((n) => ({ ...track(n), guid: `${n}`, summary: '' })));
    await db.episodes.put({ ...track(9, { kind: 'trailer' }), guid: 't', summary: '' });
    await engine.markHeard([track(1), track(2), track(3)], true);
    await engine.completeTrack(track(3), Date.now() + 3600e3);
    expect(await db.badges.get('show:show-1')).toBeUndefined();
    await engine.markHeard([track(1), track(2)], false);
    await engine.completeTrack(track(1));
    await engine.completeTrack(track(2));
    expect(await db.badges.get('show:show-1')).toMatchObject({ badge: 'completionist', podcast: { title: 'The Lute' } });
    expect(useUi.getState().ceremonies.some((c) => c.kind === 'show')).toBe(true);
  });

  it('grants a reward once and spends crowns honestly', async () => {
    expect(await engine.grant({ id: 'x', kind: 'badge', xp: 10, coins: 200, label: 'x' })).toBe(true);
    expect(await engine.grant({ id: 'x', kind: 'badge', xp: 10, coins: 200, label: 'x' })).toBe(false);
    expect(engine.useHero.getState().coins).toBe(200);
    const iron = itemById.get('frame-iron')!;
    expect(await engine.buy(iron)).toBe(true);
    expect(await engine.buy(iron)).toBe(false);
    expect(await engine.buy(itemById.get('frame-gold')!)).toBe(false);
    expect(engine.useHero.getState()).toMatchObject({ coins: 50 });
    await engine.loadHero();
    expect(engine.useHero.getState().coins).toBe(50);
  });

  it('celebrates promotion with the items that rank unlocks', async () => {
    await engine.grant({ id: 'big', kind: 'badge', xp: 8000, coins: 0, label: 'big' });
    await vi.waitFor(() => expect(useUi.getState().ceremonies).toHaveLength(2));
    expect(useUi.getState().ceremonies[1]).toMatchObject({ kind: 'rank', index: 2, items: [{ id: 'skin-frost' }] });
  });

  it('completes bounties and badges from the day’s listening', async () => {
    for (let i = 0; i < 4; i++) await listen(1, 1800, `b${i}`);
    await engine.completeTrack(track(1));
    await engine.reviewDeeds();
    const board = await engine.boardState();
    expect(board.daily[0].done).toBe(true);
    expect(await db.badges.get('first-steps')).toBeTruthy();
    expect(await db.badges.get('ten-hours')).toBeUndefined();
  });

  it('knows which chapters follow', async () => {
    const day = (n: number, over = {}) => ({ ...track(n, { publishedAt: n * 86400e3, ...over }), guid: `${n}`, summary: '' });
    await db.episodes.bulkPut([day(1), day(2), day(3), day(4), { ...day(9, { publishedAt: 2.5 * 86400e3 }), kind: 'bonus' as const }]);
    await engine.markHeard([track(2)], true);
    const after = async (n: number, again = false, over = {}) => (await engine.chaptersAfter(track(n, { publishedAt: n * 86400e3, ...over }), 9, again)).map((e) => e.id);
    expect(await after(1)).toEqual(['ep-3', 'ep-4']);
    expect(await after(1, true)).toEqual(['ep-2', 'ep-3', 'ep-4']);
    // An extra from between the second and the third.
    expect(await after(9, false, { publishedAt: 2.5 * 86400e3 })).toEqual(['ep-3', 'ep-4']);
    expect(await after(4)).toEqual([]);
    // Everything was heard already, out of order. The story still goes on.
    await engine.markHeard([track(3), track(4)], true);
    expect(await after(2)).toEqual(['ep-3', 'ep-4']);
    await save('subs', { id: 'show-1', podcast: { id: 'show-1' } as Podcast, acceptedAt: 1, seenAt: 1, settings: { order: 'newest' } });
    expect(await after(3)).toEqual(['ep-1']);
  });

  it('keeps a chapter finished when somebody goes back for its credits', async () => {
    await engine.completeTrack(track(1));
    await engine.savePosition(track(1), 1200, 1800);
    expect((await db.states.get('ep-1'))?.completed).toBe(true);
    await engine.savePosition(track(1), 300, 1800, Date.now() + 3600e3);
    expect((await db.states.get('ep-1'))?.completed).toBe(false);
  });
});
