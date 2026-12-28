import { addDays, dayKey, dayToDate, hash32, rng, shuffle, weekKey } from '../lib/util';

/** Facts about one day or week, from which bounty progress is read. */
export interface Facts {
  seconds: number;
  finished: number;
  guildSeconds: Record<string, number>;
  earlySeconds: number;
  lateSeconds: number;
  newShows: number;
  oldFriend: number;
  dusty: number;
  bookmarks: number;
  accepted: number;
  rolls: number;
  shares: number;
  reviews: number;
  tavern: number;
  days: number;
  festivalSeconds: number;
  festivalFinished: number;
  featuredSeconds: number;
}

export interface Task {
  id: string;
  title: string;
  text: string;
  icon: string;
  goal: number;
  unit: 'time' | 'count';
  xp: number;
  coins: number;
  read: (f: Facts) => number;
}

const t = (id: string, title: string, text: string, icon: string, goal: number, unit: 'time' | 'count', xp: number, coins: number, read: (f: Facts) => number): Task => ({ id, title, text, icon, goal, unit, xp, coins, read });
const guild = (f: Facts, ...ids: string[]) => ids.reduce((s, id) => s + (f.guildSeconds[id] ?? 0), 0);
const min = 60;

const EASY: Task[] = [
  t('ride', 'A short ride', 'Listen for 20 minutes', 'horseshoe', 20 * min, 'time', 90, 10, (f) => f.seconds),
  t('close', 'Close a chapter', 'Finish any chapter', 'open-book', 1, 'count', 90, 10, (f) => f.finished),
  t('errand', 'A small errand', 'Listen for 10 minutes', 'shoulder-bag', 10 * min, 'time', 60, 8, (f) => f.seconds),
  t('supper', 'Supper tale', 'Listen for 30 minutes', 'hot-meal', 30 * min, 'time', 110, 12, (f) => f.seconds),
];

const STEADY: Task[] = [
  t('road', 'The long road', 'Listen for an hour', 'walking-boot', 60 * min, 'time', 180, 18, (f) => f.seconds),
  t('pair', 'Two for the road', 'Finish two chapters', 'book-pile', 2, 'count', 180, 18, (f) => f.finished),
  t('hearth', 'Hearthside', 'Listen to 30 minutes of fiction', 'fireplace', 30 * min, 'time', 160, 16, (f) => guild(f, 'hearth', 'crypt', 'spire', 'dragon', 'table', 'jester', 'lantern', 'rose', 'stage')),
  t('odd-jobs', 'Odd jobs', 'Spend 10 minutes in two different guilds', 'crossed-swords', 2, 'count', 170, 18, (f) => Object.values(f.guildSeconds).filter((s) => s >= 10 * min).length),
  t('dawn', 'Dawn patrol', 'Listen for 10 minutes before nine', 'sunrise', 10 * min, 'time', 140, 15, (f) => f.earlySeconds),
  t('candle', 'By candlelight', 'Listen for 15 minutes after nine at night', 'candle-flame', 15 * min, 'time', 140, 15, (f) => f.lateSeconds),
];

const CURIOUS: Task[] = [
  t('stranger', 'Speak to a stranger', 'Start a show you have never heard', 'hood', 1, 'count', 200, 20, (f) => f.newShows),
  t('fate', 'Let fate decide', 'Roll for adventure', 'rolling-dices', 1, 'count', 80, 10, (f) => f.rolls),
  t('ink', 'Ink and quill', 'Save a moment you want to remember', 'quill-ink', 1, 'count', 110, 12, (f) => f.bookmarks),
  t('pin', 'Fresh ink', 'Accept a new quest', 'wax-seal', 1, 'count', 90, 10, (f) => f.accepted),
  t('friend', 'Call on an old friend', 'Return to a show you have not heard in two weeks', 'hobbit-door', 1, 'count', 170, 18, (f) => f.oldFriend),
  t('dust', 'Blow off the dust', 'Finish a chapter more than a year old', 'secret-book', 1, 'count', 150, 15, (f) => f.dusty),
  t('word', 'Spread the word', 'Share a podcast with someone', 'talk', 1, 'count', 110, 12, (f) => f.shares),
  t('pull-up', 'Pull up a chair', 'Post or reply in the tavern', 'beer-stein', 1, 'count', 110, 12, (f) => f.tavern),
];

const WEEKLY: Task[] = [
  t('w-five', 'Five hours by the fire', 'Listen for five hours this week', 'campfire', 5 * 60 * min, 'time', 700, 70, (f) => f.seconds),
  t('w-seven', 'Seven seals', 'Finish seven chapters this week', 'wax-seal', 7, 'count', 700, 70, (f) => f.finished),
  t('w-four', 'Regular at the inn', 'Listen on four different days this week', 'tavern-sign', 4, 'count', 600, 60, (f) => f.days),
  t('w-guilds', 'Freelancer', 'Spend 30 minutes in three different guilds this week', 'direction-signs', 3, 'count', 650, 65, (f) => Object.values(f.guildSeconds).filter((s) => s >= 30 * min).length),
  t('w-critic', 'The critic', 'Write a review and finish three chapters this week', 'scroll-quill', 4, 'count', 650, 65, (f) => Math.min(1, f.reviews) + Math.min(3, f.finished)),
];

export interface Bounty extends Task {
  /** Ledger id; also makes the reward idempotent across devices. */
  key: string;
  scope: 'day' | 'week' | 'festival';
}

const pick = (pool: Task[], seed: string) => pool[Math.floor(rng(seed)() * pool.length)];

export function dailyBounties(day: string, hero: string): Bounty[] {
  const seed = `${day}|${hero}`;
  // Skip whatever was offered yesterday so the board feels freshly pinned.
  const before = `${addDays(day, -1)}|${hero}`;
  const choose = (pool: Task[], slot: string) => {
    const last = pick(pool, before + slot).id;
    return pick(pool.filter((x) => x.id !== last), seed + slot);
  };
  return [choose(EASY, 'a'), choose(STEADY, 'b'), choose(CURIOUS, 'c')].map((x) => ({ ...x, scope: 'day', key: `bounty:${day}:${x.id}` }));
}

export function weeklyBounty(day: string, hero: string): Bounty {
  const week = weekKey(day);
  const x = WEEKLY[(hash32(hero) + Math.round(dayToDate(week).getTime() / 604800e3)) % WEEKLY.length];
  return { ...x, scope: 'week', key: `bounty:${week}:${x.id}` };
}

/* -------------------------------------------------------------- festivals */

export type Particles = 'snow' | 'embers' | 'hearts' | 'petals' | 'leaves' | 'fireflies' | 'confetti' | 'motes';
export type Garland = 'holly' | 'bats' | 'hearts' | 'blossom' | 'leaves' | 'lanterns' | 'pennants';

export interface Festival {
  id: string;
  name: string;
  plain: string;
  icon: string;
  /** Inclusive [month, day]; may wrap over new year. */
  from: [number, number];
  to: [number, number];
  blurb: string;
  greeting: string;
  tags: string[];
  /** Apple search used to widen the festival's reading list. */
  term: string;
  accent: string;
  glow: string;
  particles: Particles;
  garland: Garland;
  reward: string;
  tasks: Task[];
}

export const FESTIVALS: Festival[] = [
  {
    id: 'midwinter', name: "Midwinter's Feast", plain: 'Christmas and New Year', icon: 'pine-tree', from: [12, 1], to: [1, 6],
    blurb: 'Snow at the shutters, spice in the pot. The guild has pinned ghost stories and gentle tales for the longest nights.',
    greeting: 'Shut the door, you are letting the snow in.', tags: ['winter', 'ghost', 'cozy'], term: 'christmas audio drama',
    accent: '#c0392b', glow: '#ffd98a', particles: 'snow', garland: 'holly', reward: 'frame-frost',
    tasks: [
      t('mw-1', 'Stoke the fire', 'Listen for 2 hours during the feast', 'fireplace', 120 * min, 'time', 300, 40, (f) => f.seconds),
      t('mw-2', 'A ghost for midwinter', 'Listen to an hour from the feast table', 'haunting', 60 * min, 'time', 350, 45, (f) => f.festivalSeconds),
      t('mw-3', 'Unwrap a stranger', 'Start two shows you have never heard', 'present', 2, 'count', 300, 40, (f) => f.newShows),
      t('mw-4', 'A gift for a friend', 'Share a podcast with someone', 'ribbon', 1, 'count', 250, 30, (f) => f.shares),
      t('mw-5', 'Twelve nights', 'Listen on 12 different days of the feast', 'candles', 12, 'count', 800, 100, (f) => f.days),
    ],
  },
  {
    id: 'hearts', name: 'The Feast of Hearts', plain: "Valentine's Day", icon: 'rose', from: [2, 7], to: [2, 16],
    blurb: 'Garlands on every beam. Longing, letters and lovers who really ought to just talk to each other.',
    greeting: 'Someone left a rose on your chair. No, there is no note.', tags: ['romance', 'valentine', 'lgbtq'], term: 'romance fiction podcast',
    accent: '#d1476e', glow: '#ffc1d3', particles: 'hearts', garland: 'hearts', reward: 'frame-hearts',
    tasks: [
      t('fh-1', 'Love letters', 'Listen to an hour from the feast table', 'love-letter', 60 * min, 'time', 300, 40, (f) => f.festivalSeconds),
      t('fh-2', 'Play cupid', 'Share a podcast with someone you like', 'cupidon-arrow', 1, 'count', 250, 30, (f) => f.shares),
      t('fh-3', 'Fall for someone new', 'Start a show you have never heard', 'hearts', 1, 'count', 250, 30, (f) => f.newShows),
      t('fh-4', 'Say it out loud', 'Write a review of a show you love', 'scroll-quill', 1, 'count', 350, 45, (f) => f.reviews),
    ],
  },
  {
    id: 'bloom', name: 'Bloomtide', plain: 'Spring', icon: 'flower-twirl', from: [3, 20], to: [4, 14],
    blurb: 'Windows open, boots muddy. A season for beginnings, with one day set aside for fools.',
    greeting: 'There is a bee in the taproom. We have decided it is lucky.', tags: ['family', 'comedy', 'cozy'], term: 'comedy fiction podcast',
    accent: '#5f9f47', glow: '#e6ffc4', particles: 'petals', garland: 'blossom', reward: 'frame-bloom',
    tasks: [
      t('bl-1', 'Plant something', 'Accept three new quests', 'plant-seed', 3, 'count', 250, 30, (f) => f.accepted),
      t('bl-2', "Fool's errand", 'Listen to an hour from the feast table', 'jester-hat', 60 * min, 'time', 300, 40, (f) => f.festivalSeconds),
      t('bl-3', 'Green shoots', 'Start two shows you have never heard', 'sprout', 2, 'count', 300, 40, (f) => f.newShows),
      t('bl-4', 'Spring clean', 'Finish eight chapters', 'broom', 8, 'count', 450, 60, (f) => f.finished),
    ],
  },
  {
    id: 'midsummer', name: 'The Midsummer Revel', plain: 'Summer', icon: 'sun', from: [6, 18], to: [7, 16],
    blurb: 'Bonfires on the hill until the sky turns pale. Tales of the open road, told loudly.',
    greeting: 'Take your boots off. Everyone else has.', tags: ['adventure', 'actual-play', 'fantasy'], term: 'fantasy adventure audio drama',
    accent: '#d8871d', glow: '#ffe9a0', particles: 'fireflies', garland: 'lanterns', reward: 'frame-sun',
    tasks: [
      t('ms-1', 'The open road', 'Listen for five hours during the revel', 'walking-boot', 300 * min, 'time', 400, 50, (f) => f.seconds),
      t('ms-2', 'Bonfire tales', 'Listen to two hours from the feast table', 'campfire', 120 * min, 'time', 400, 50, (f) => f.festivalSeconds),
      t('ms-3', 'Leap the flames', 'Roll for adventure three times', 'rolling-dices', 3, 'count', 200, 25, (f) => f.rolls),
      t('ms-4', 'Until sunrise', 'Finish ten chapters', 'sunrise', 10, 'count', 500, 65, (f) => f.finished),
    ],
  },
  {
    id: 'voices', name: 'The Festival of Voices', plain: 'International Podcast Day', icon: 'megaphone', from: [9, 24], to: [10, 2],
    blurb: 'Nine days in honour of everyone who ever spoke into the dark and hoped someone was listening. Podcast Day itself is 30 September.',
    greeting: 'Raise a glass to the storytellers.', tags: ['full-cast', 'anthology', 'complete'], term: 'audio drama',
    accent: '#8b5cc7', glow: '#e6d0ff', particles: 'confetti', garland: 'pennants', reward: 'title-patron',
    tasks: [
      t('fv-1', 'Applause', 'Write a review', 'scroll-quill', 1, 'count', 350, 45, (f) => f.reviews),
      t('fv-2', 'Pass it on', 'Share three podcasts', 'talk', 3, 'count', 300, 40, (f) => f.shares),
      t('fv-3', 'A new voice', 'Start two shows you have never heard', 'microphone', 2, 'count', 300, 40, (f) => f.newShows),
      t('fv-4', 'Stay for the encore', 'Finish six chapters', 'laurels', 6, 'count', 400, 50, (f) => f.finished),
    ],
  },
  {
    id: 'hallow', name: 'Hallowtide', plain: 'Halloween', icon: 'pumpkin-lantern', from: [10, 8], to: [11, 2],
    blurb: 'The veil is thin and so are the walls. World Audio Drama Day falls on 30 October, a fitting night for broadcasts from elsewhere.',
    greeting: 'We counted the guests twice. We got different numbers.', tags: ['halloween', 'horror', 'supernatural', 'folk-horror'], term: 'horror audio drama',
    accent: '#d9681d', glow: '#ffb25e', particles: 'embers', garland: 'bats', reward: 'frame-hallow',
    tasks: [
      t('ht-1', 'Leave a light on', 'Listen to three hours from the feast table', 'pumpkin-lantern', 180 * min, 'time', 450, 55, (f) => f.festivalSeconds),
      t('ht-2', 'After midnight', 'Listen for an hour after nine at night', 'evil-moon', 60 * min, 'time', 300, 40, (f) => f.lateSeconds),
      t('ht-3', 'Knock on a strange door', 'Start two shows you have never heard', 'door-ring-handle', 2, 'count', 300, 40, (f) => f.newShows),
      t('ht-4', 'Thirteen tales', 'Finish 13 chapters', 'evil-book', 13, 'count', 600, 75, (f) => f.finished),
    ],
  },
  {
    id: 'harvest', name: 'The Harvest Moon', plain: 'Autumn', icon: 'wheat', from: [11, 8], to: [11, 29],
    blurb: 'Barns full, evenings long. The guild pins the great sprawling sagas now, the ones that need a whole winter.',
    greeting: 'Mind the scarecrow. He has been moving again.', tags: ['folklore', 'historical', 'long', 'serial'], term: 'folklore podcast',
    accent: '#b5762a', glow: '#ffd9a0', particles: 'leaves', garland: 'leaves', reward: 'frame-harvest',
    tasks: [
      t('hm-1', 'Bring it in', 'Finish ten chapters', 'wheat', 10, 'count', 450, 60, (f) => f.finished),
      t('hm-2', 'Old songs', 'Finish three chapters more than a year old', 'secret-book', 3, 'count', 300, 40, (f) => f.dusty),
      t('hm-3', 'Lay in stores', 'Accept three new quests', 'barrel', 3, 'count', 250, 30, (f) => f.accepted),
      t('hm-4', 'By the big fire', 'Listen for six hours', 'fireplace', 360 * min, 'time', 450, 60, (f) => f.seconds),
    ],
  },
];

const md = (m: number, d: number) => m * 100 + d;

export function festivalOn(day: string = dayKey()): Festival | undefined {
  const d = dayToDate(day);
  const now = md(d.getMonth() + 1, d.getDate());
  return FESTIVALS.find((f) => {
    const a = md(...f.from);
    const b = md(...f.to);
    return a <= b ? now >= a && now <= b : now >= a || now <= b;
  });
}

/** First and last day of the run containing `day` (or the next one). */
export function festivalSpan(f: Festival, day: string = dayKey()): { start: string; end: string; year: number } {
  const y = dayToDate(day).getFullYear();
  const make = (yr: number, [m, d]: [number, number]) => dayKey(new Date(yr, m - 1, d, 12));
  const wraps = md(...f.from) > md(...f.to);
  for (const yr of [y - 1, y, y + 1]) {
    const start = make(yr, f.from);
    const end = make(wraps ? yr + 1 : yr, f.to);
    if (end >= day) return { start, end, year: yr };
  }
  return { start: make(y, f.from), end: make(y, f.to), year: y };
}

export const festivalBounties = (f: Festival, year: number): Bounty[] =>
  f.tasks.map((x) => ({ ...x, scope: 'festival', key: `event:${f.id}:${year}:${x.id}` }));

export const festivalById = (id: string) => FESTIVALS.find((f) => f.id === id);

/** One curated show a week earns bonus XP. The same for everyone, with no server needed. */
export function showOfTheWeek<T extends { ref: string; note?: string; tags?: string[] }>(shows: T[], day: string = dayKey()): T | undefined {
  const pool = shows.filter((s) => s.note && !s.tags?.includes('adult'));
  if (!pool.length) return undefined;
  const week = Math.round(dayToDate(weekKey(day)).getTime() / 604800e3);
  const order = shuffle(pool.slice().sort((a, b) => a.ref.localeCompare(b.ref)), rng(`epoch-${Math.floor(week / pool.length)}`));
  return order[week % pool.length];
}
