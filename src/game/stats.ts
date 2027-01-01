import { alive, db } from '../lib/db';
import type { LedgerEntry, ListenDay } from '../lib/types';
import { addDays, dayKey, sum } from '../lib/util';
import type { HeroStats } from './badges';
import type { Facts } from './bounties';
import { milesFrom } from './items';
import { standing } from './ranks';

/** A day counts towards a streak after this much listening. */
export const STREAK_SECONDS = 120;
const REST_EVERY = 5;
const MAX_RESTS = 2;

export interface Streak {
  current: number;
  best: number;
  /** Long rests banked. Each one quietly covers a missed day. */
  rests: number;
  rested: Set<string>;
}

/**
 * Streaks that forgive. Every five days of listening banks a long rest (two at most),
 * and a banked rest covers a missed day so the streak pauses instead of breaking.
 */
export function streakFrom(heard: Iterable<string>, today: string = dayKey()): Streak {
  const days = new Set(heard);
  const rested = new Set<string>();
  const first = [...days].sort()[0];
  let current = 0;
  let best = 0;
  let rests = 0;
  let since = 0;
  if (first) {
    for (let d = first; d <= today; d = addDays(d, 1)) {
      if (days.has(d)) {
        current++;
        if (++since % REST_EVERY === 0) rests = Math.min(MAX_RESTS, rests + 1);
      } else if (d === today) {
        break;
      } else if (current && rests) {
        rests--;
        rested.add(d);
      } else {
        current = 0;
        since = 0;
        rests = 0;
      }
      best = Math.max(best, current);
    }
  }
  return { current, best, rests, rested };
}

export interface DayTotals {
  day: string;
  seconds: number;
  content: number;
  hours: number[];
  podcasts: Record<string, number>;
  genres: Record<string, number>;
  finished: number;
}

const add = (into: Record<string, number>, from: Record<string, number>) => {
  for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v;
};

/** Merge per-device rows into one total per day. */
export function mergeDays(rows: ListenDay[]): Map<string, DayTotals> {
  const out = new Map<string, DayTotals>();
  for (const r of rows) {
    let t = out.get(r.day);
    if (!t) out.set(r.day, (t = { day: r.day, seconds: 0, content: 0, hours: Array<number>(24).fill(0), podcasts: {}, genres: {}, finished: 0 }));
    t.seconds += r.seconds;
    t.content += r.content;
    t.finished += r.finished;
    r.hours.forEach((s, h) => (t.hours[h] += s));
    add(t.podcasts, r.podcasts);
    add(t.genres, r.genres);
  }
  return out;
}

const hoursSum = (d: DayTotals, from: number, to: number) => sum(d.hours.slice(from, to));
const deeds = (rows: LedgerEntry[], ref: string) => rows.filter((l) => l.ref === ref).length;

export function computeFacts(days: DayTotals[], ledger: LedgerEntry[]): Facts {
  const genres: Record<string, number> = {};
  for (const d of days) add(genres, d.genres);
  const { '~festival': festivalSeconds = 0, '~featured': featuredSeconds = 0, ...guildSeconds } = genres;
  return {
    seconds: sum(days.map((d) => d.seconds)),
    finished: ledger.filter((l) => l.kind === 'episode').length,
    guildSeconds,
    earlySeconds: sum(days.map((d) => hoursSum(d, 4, 9))),
    lateSeconds: sum(days.map((d) => hoursSum(d, 21, 24) + hoursSum(d, 0, 4))),
    newShows: deeds(ledger, 'new-show'),
    oldFriend: deeds(ledger, 'old-friend'),
    dusty: deeds(ledger, 'dusty'),
    bookmarks: deeds(ledger, 'bookmark'),
    accepted: deeds(ledger, 'accept'),
    rolls: ledger.filter((l) => l.kind === 'roll').length,
    shares: deeds(ledger, 'share'),
    reviews: deeds(ledger, 'review'),
    tavern: deeds(ledger, 'thread') + deeds(ledger, 'reply'),
    days: days.filter((d) => d.seconds >= STREAK_SECONDS).length,
    festivalSeconds,
    festivalFinished: 0,
    featuredSeconds,
  };
}

export async function factsBetween(from: string, to: string): Promise<Facts> {
  const [days, ledger] = await Promise.all([
    db.days.where('day').between(from, to, true, true).toArray(),
    db.ledger.where('day').between(from, to, true, true).toArray(),
  ]);
  return computeFacts([...mergeDays(alive(days)).values()], alive(ledger));
}

export async function computeStats(extra: { companions?: number; crest?: boolean } = {}): Promise<HeroStats> {
  const [dayRows, ledgerRows, badges, subs, playlists, questlines] = await Promise.all([
    db.days.toArray(),
    db.ledger.toArray(),
    db.badges.toArray(),
    db.subs.toArray(),
    db.playlists.toArray(),
    db.questlines.toArray(),
  ]);
  const days = [...mergeDays(alive(dayRows)).values()];
  const ledger = alive(ledgerRows);
  const streak = streakFrom(days.filter((d) => d.seconds >= STREAK_SECONDS).map((d) => d.day));
  const facts = computeFacts(days, ledger);
  const medals = alive(badges).filter((b) => b.podcast);
  const chapters = ledger.filter((l) => l.kind === 'episode');
  const perDay = new Map<string, number>();
  for (const c of chapters) perDay.set(c.day, (perDay.get(c.day) ?? 0) + 1);
  return {
    seconds: facts.seconds,
    content: sum(days.map((d) => d.content)),
    episodes: chapters.filter((c) => !c.id.includes('#')).length,
    shows: medals.length,
    accepted: alive(subs).length,
    streak: streak.current,
    bestStreak: streak.best,
    daysHeard: facts.days,
    nightSeconds: sum(days.map((d) => hoursSum(d, 0, 5))),
    dawnSeconds: sum(days.map((d) => hoursSum(d, 5, 8))),
    longestDay: Math.max(0, ...days.map((d) => d.seconds)),
    guildSeconds: facts.guildSeconds,
    longestShow: Math.max(0, ...ledger.filter((l) => l.kind === 'show').map((l) => Number(l.ref) || 0)),
    relistens: chapters.filter((c) => c.id.includes('#')).length,
    bookmarks: facts.bookmarks,
    playlists: alive(playlists).length,
    questlines: alive(questlines).filter((q) => q.visibility !== 'private' && q.shows.length >= 3).length,
    bounties: ledger.filter((l) => l.kind === 'bounty').length,
    festivals: ledger.filter((l) => l.kind === 'event' && l.ref === 'festival-complete').length,
    festivalQuests: ledger.filter((l) => l.kind === 'event').length,
    rolls: facts.rolls,
    nat20: ledger.filter((l) => l.kind === 'roll' && l.ref === '20').length,
    nat1: ledger.filter((l) => l.kind === 'roll' && l.ref === '1').length,
    reviews: facts.reviews,
    threads: deeds(ledger, 'thread'),
    replies: deeds(ledger, 'reply'),
    messages: deeds(ledger, 'message'),
    shares: facts.shares,
    companions: extra.companions ?? 0,
    crest: extra.crest ?? false,
    biggestSitting: Math.max(0, ...perDay.values()),
    archive: deeds(ledger, 'archive'),
    spent: -sum(ledger.filter((l) => l.kind === 'spend').map((l) => l.coins)),
    miles: milesFrom(facts.seconds),
    level: standing(sum(ledger.map((l) => l.xp))).level,
    sources: 0,
  };
}
