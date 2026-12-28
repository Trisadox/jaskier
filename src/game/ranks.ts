/**
 * Ten guild ranks. The materials run from humble to legendary, with ten levels inside each.
 * Tuned so a keen listener (about 12 hours a week) meets Steel in week one, Ruby in roughly
 * three months and Platinum after about two years.
 */
export interface Rank {
  id: string;
  name: string;
  at: number;
  /** Highlight, body and shadow of the tag material. */
  metal: [string, string, string];
  ink: string;
  epithet: string;
  perk: string;
  /** Steam-style: higher ranks unlock more profile showcases. */
  showcases: number;
}

export const RANKS: Rank[] = [
  { id: 'porcelain', name: 'Porcelain', at: 0, metal: ['#ffffff', '#e4ded2', '#a79f8f'], ink: '#6b6353', epithet: 'Newly inked in the guild ledger', perk: 'A tag of your own and two profile showcases', showcases: 2 },
  { id: 'obsidian', name: 'Obsidian', at: 2000, metal: ['#8d86a3', '#2c2838', '#0c0a12'], ink: '#d9d2ee', epithet: 'Trusted to carry the lantern', perk: 'The wandering merchant will trade with you', showcases: 3 },
  { id: 'steel', name: 'Steel', at: 8000, metal: ['#f3f7fa', '#9aa7b2', '#4a555f'], ink: '#25303a', epithet: 'Proven on the road', perk: 'The Frosthold realm skin', showcases: 4 },
  { id: 'sapphire', name: 'Sapphire', at: 25000, metal: ['#bfe0ff', '#2f6fd0', '#0f2f73'], ink: '#eaf4ff', epithet: 'Known by name in three taverns', perk: 'Sapphire dice', showcases: 5 },
  { id: 'emerald', name: 'Emerald', at: 60000, metal: ['#c9ffd9', '#219a55', '#0a4a28'], ink: '#eafff1', epithet: 'Keeper of long tales', perk: 'The Witchwood realm skin', showcases: 6 },
  { id: 'ruby', name: 'Ruby', at: 125000, metal: ['#ffd0d0', '#c42a3a', '#5e0a18'], ink: '#fff0f0', epithet: 'Songs are sung of you, some accurate', perk: 'The Ember avatar frame', showcases: 7 },
  { id: 'bronze', name: 'Bronze', at: 230000, metal: ['#ffdcae', '#b0713a', '#5a3112'], ink: '#fff3e2', epithet: 'Veteran of a thousand chapters', perk: 'The Hollow Below realm skin', showcases: 8 },
  { id: 'silver', name: 'Silver', at: 400000, metal: ['#ffffff', '#c3ccd6', '#77828e'], ink: '#2b3440', epithet: 'Bards ask for your opinion', perk: 'The Silver Laurel frame', showcases: 9 },
  { id: 'gold', name: 'Gold', at: 700000, metal: ['#fff6c4', '#e0ab2f', '#84590c'], ink: '#4a3003', epithet: 'A legend, and insufferable about it', perk: 'The Dragon Hoard profile scene', showcases: 10 },
  { id: 'platinum', name: 'Platinum', at: 1200000, metal: ['#ffffff', '#d7e6ea', '#7fa3ad'], ink: '#1d3a42', epithet: 'Once in a generation', perk: 'The Platinum Halo frame and the gratitude of kings', showcases: 12 },
];

const BEYOND = 60000;

export interface Standing {
  rank: Rank;
  index: number;
  next?: Rank;
  level: number;
  /** 0..1 through the current level. */
  levelProgress: number;
  /** 0..1 through the current rank. */
  rankProgress: number;
  xp: number;
  toLevel: number;
  toRank: number;
}

export function standing(xp: number): Standing {
  let index = RANKS.length - 1;
  while (index > 0 && xp < RANKS[index].at) index--;
  const rank = RANKS[index];
  const next = RANKS[index + 1];
  const span = next ? (next.at - rank.at) / 10 : BEYOND;
  const into = Math.max(0, xp - rank.at);
  const step = next ? Math.min(9, Math.floor(into / span)) : Math.floor(into / span);
  return {
    rank,
    index,
    next,
    level: index * 10 + step + 1,
    levelProgress: Math.min(1, into / span - step),
    rankProgress: next ? Math.min(1, into / (next.at - rank.at)) : 1,
    xp,
    toLevel: Math.ceil(span * (step + 1) - into),
    toRank: next ? Math.ceil(next.at - xp) : 0,
  };
}

/* ---------------------------------------------------------------- classes */

export interface HeroClass {
  id: string;
  name: string;
  icon: string;
  blurb: string;
  perk: string;
  guilds: string[];
  bonus: number;
}

export const CLASSES: HeroClass[] = [
  { id: 'bard', name: 'Bard', icon: 'lyre', blurb: 'You collect stories the way magpies collect spoons.', perk: '+5% XP from everything', guilds: ['*'], bonus: 0.05 },
  { id: 'warlock', name: 'Warlock', icon: 'warlock-eye', blurb: 'Something in the dark learned your name. You left a review.', perk: '+15% XP from horror', guilds: ['crypt'], bonus: 0.15 },
  { id: 'rogue', name: 'Rogue', icon: 'cloak-dagger', blurb: 'You always know who did it. You never say how.', perk: '+15% XP from mystery and true crime', guilds: ['lantern', 'gallows'], bonus: 0.15 },
  { id: 'sorcerer', name: 'Sorcerer', icon: 'wizard-staff', blurb: 'Born with magic, raised on maps with sea serpents.', perk: '+15% XP from fantasy', guilds: ['dragon'], bonus: 0.15 },
  { id: 'artificer', name: 'Artificer', icon: 'gears', blurb: 'If it hums, you have already opened it.', perk: '+15% XP from science fiction, science and technology', guilds: ['spire', 'alchemist', 'artificer'], bonus: 0.15 },
  { id: 'gambler', name: 'Gambler', icon: 'rolling-dices', blurb: 'You have never once regretted a natural one. Loudly.', perk: '+15% XP from actual play and games', guilds: ['table', 'arcade'], bonus: 0.15 },
  { id: 'jester', name: 'Jester', icon: 'jester-hat', blurb: 'The only person allowed to tell the king the truth.', perk: '+15% XP from comedy', guilds: ['jester'], bonus: 0.15 },
  { id: 'druid', name: 'Druid', icon: 'oak-leaf', blurb: 'Slow tea, soft rain, good company.', perk: '+15% XP from cosy, health and family shows', guilds: ['moonwell', 'healer', 'nursery'], bonus: 0.15 },
  { id: 'chronicler', name: 'Chronicler', icon: 'quill-ink', blurb: 'History is gossip that survived.', perk: '+15% XP from history, news and culture', guilds: ['chronicle', 'crier', 'agora'], bonus: 0.15 },
  { id: 'courtier', name: 'Courtier', icon: 'rose', blurb: 'You are here for the longing.', perk: '+15% XP from romance, drama and music', guilds: ['rose', 'stage', 'minstrel'], bonus: 0.15 },
  { id: 'ranger', name: 'Ranger', icon: 'compass', blurb: 'There is always one more road.', perk: '+25% XP from the first three chapters of any new show', guilds: ['new'], bonus: 0.25 },
  { id: 'champion', name: 'Champion', icon: 'crossed-swords', blurb: 'You do laps while you listen. Of course you do.', perk: '+15% XP from sport and business', guilds: ['yard', 'market'], bonus: 0.15 },
];

export const classById = (id: string) => CLASSES.find((c) => c.id === id) ?? CLASSES[0];

/* --------------------------------------------------------------- listening */

export const XP_PER_MINUTE = 10;
/** The first stretch of each day counts double. A reason to come back that never punishes a day off. */
export const RESTED_SECONDS = 20 * 60;

export interface XpContext {
  heroClass: string;
  guild: string;
  /** How many chapters of this show were already finished. */
  heardFromShow: number;
  /** Show of the week or a festival favourite. */
  featured: boolean;
  /** Today's natural-20 show. */
  blessed: boolean;
}

export function bonusRate(ctx: XpContext): number {
  const cls = classById(ctx.heroClass);
  let bonus = 0;
  if (cls.guilds.includes('*') || cls.guilds.includes(ctx.guild) || (cls.guilds.includes('new') && ctx.heardFromShow < 3)) bonus += cls.bonus;
  if (ctx.featured) bonus += 0.5;
  if (ctx.blessed) bonus += 1;
  return bonus;
}

/** XP for a slice of real listening time. `before` is how much was already heard today. */
export function listenXp(seconds: number, before: number, ctx: XpContext): number {
  const rested = Math.max(0, Math.min(seconds, RESTED_SECONDS - before));
  return ((seconds * (1 + bonusRate(ctx)) + rested) / 60) * XP_PER_MINUTE;
}

export const chapterXp = (durationSec: number) => Math.round(40 + Math.min(160, (durationSec / 60) * 2.5));
export const chapterCoins = (durationSec: number) => (durationSec > 1800 ? 6 : durationSec > 600 ? 4 : 2);
export const showXp = (chapters: number) => Math.min(6000, 600 + chapters * 30);
export const showCoins = (chapters: number) => Math.min(600, 80 + chapters * 3);
