import { dayKey, rng, shuffle, weekKey } from '../lib/util';

export type ItemKind = 'frame' | 'scene' | 'skin' | 'title' | 'dice';

export interface Item {
  id: string;
  kind: ItemKind;
  name: string;
  blurb: string;
  /** Crowns. Undefined means it cannot be bought. */
  price?: number;
  /** Owned from the start. */
  free?: boolean;
  /** Granted on reaching this rank index. */
  rank?: number;
  /** Festival that grants it. */
  festival?: string;
}

export const ITEMS: Item[] = [
  /* avatar frames */
  { id: 'frame-oak', kind: 'frame', name: 'Oak roundel', blurb: 'Plain, sturdy and honest.', free: true },
  { id: 'frame-iron', kind: 'frame', name: 'Iron band', blurb: 'Hammered by someone in a hurry.', price: 150 },
  { id: 'frame-rope', kind: 'frame', name: "Sailor's rope", blurb: 'Smells faintly of the sea.', price: 220 },
  { id: 'frame-ivy', kind: 'frame', name: 'Creeping ivy', blurb: 'It has grown since you bought it.', price: 320 },
  { id: 'frame-thorns', kind: 'frame', name: 'Crown of briars', blurb: 'For protagonists.', price: 420 },
  { id: 'frame-moon', kind: 'frame', name: 'Moon phases', blurb: 'Eight moons, one of them watching.', price: 560 },
  { id: 'frame-runes', kind: 'frame', name: 'Whispering runes', blurb: 'They mostly whisper about lunch.', price: 700 },
  { id: 'frame-gold', kind: 'frame', name: 'Gilded filigree', blurb: 'Tasteful. Expensive. Mostly expensive.', price: 1200 },
  { id: 'frame-ember', kind: 'frame', name: 'Living ember', blurb: 'Do not lean on the tapestry.', rank: 5 },
  { id: 'frame-laurel', kind: 'frame', name: 'Silver laurel', blurb: 'Awarded, never sold.', rank: 7 },
  { id: 'frame-halo', kind: 'frame', name: 'Platinum halo', blurb: 'Birds follow you now.', rank: 9 },
  { id: 'frame-frost', kind: 'frame', name: 'Hoarfrost', blurb: "Earned at Midwinter's Feast.", festival: 'midwinter' },
  { id: 'frame-hearts', kind: 'frame', name: 'Rose garland', blurb: 'Earned at the Feast of Hearts.', festival: 'hearts' },
  { id: 'frame-bloom', kind: 'frame', name: 'Bloomtide wreath', blurb: 'Earned at Bloomtide.', festival: 'bloom' },
  { id: 'frame-sun', kind: 'frame', name: 'Midsummer sun', blurb: 'Earned at the Midsummer Revel.', festival: 'midsummer' },
  { id: 'frame-hallow', kind: 'frame', name: 'Grinning lanterns', blurb: 'Earned at Hallowtide.', festival: 'hallow' },
  { id: 'frame-harvest', kind: 'frame', name: 'Sheaves of gold', blurb: 'Earned under the Harvest Moon.', festival: 'harvest' },

  /* profile scenes */
  { id: 'scene-tavern', kind: 'scene', name: 'Village at dusk', blurb: 'Lit windows. Someone is singing.', free: true },
  { id: 'scene-dawn', kind: 'scene', name: 'Mountain dawn', blurb: 'The first day of the journey.', free: true },
  { id: 'scene-forest', kind: 'scene', name: 'The night wood', blurb: 'Between the trees, other trees.', price: 260 },
  { id: 'scene-sea', kind: 'scene', name: 'The silver crossing', blurb: 'Calm water, for once.', price: 320 },
  { id: 'scene-keep', kind: 'scene', name: 'The old keep', blurb: 'Drafty but defensible.', price: 380 },
  { id: 'scene-aurora', kind: 'scene', name: 'Northlights', blurb: 'The sky is telling a story too.', price: 520 },
  { id: 'scene-swamp', kind: 'scene', name: 'The witchwood mire', blurb: 'Something out there sings back.', price: 520 },
  { id: 'scene-dunes', kind: 'scene', name: 'Dunes of the lost caravan', blurb: 'They were only a little lost.', price: 520 },
  { id: 'scene-hollow', kind: 'scene', name: 'The Hollow Below', blurb: 'Glowing fungus and poor decisions.', price: 760 },
  { id: 'scene-blood', kind: 'scene', name: 'The red moon', blurb: 'Best viewed from indoors.', price: 760 },
  { id: 'scene-dragon', kind: 'scene', name: 'The dragon hoard', blurb: 'Wide wings over the pass.', rank: 8 },

  /* realm skins (whole-app themes) */
  { id: 'skin-tavern', kind: 'skin', name: 'The Gilded Lute', blurb: 'Warm timber, candlelight and brass.', free: true },
  { id: 'skin-table', kind: 'skin', name: "The Game Master's Table", blurb: 'Parchment and oxblood. A bright, readable realm.', free: true },
  { id: 'skin-frost', kind: 'skin', name: 'Frosthold', blurb: 'Grey stone, cold iron, northern light.', rank: 2 },
  { id: 'skin-witch', kind: 'skin', name: 'The Witchwood', blurb: 'Moss, bone and a red thread.', rank: 4 },
  { id: 'skin-hollow', kind: 'skin', name: 'The Hollow Below', blurb: 'Violet dark and strange lights.', rank: 6 },
  { id: 'skin-grove', kind: 'skin', name: 'The Moonlit Grove', blurb: 'Silver leaves over deep water.', price: 900 },

  /* titles */
  { id: 'title-wanderer', kind: 'title', name: 'the Wanderer', blurb: 'Everyone begins here.', free: true },
  { id: 'title-listener', kind: 'title', name: 'the Good Listener', blurb: 'Rarer than dragons.', free: true },
  { id: 'title-unhurried', kind: 'title', name: 'the Unhurried', blurb: 'You play everything at 1x.', price: 120 },
  { id: 'title-swift', kind: 'title', name: 'the Swift of Ear', blurb: 'You do not.', price: 120 },
  { id: 'title-cliff', kind: 'title', name: 'Keeper of Cliffhangers', blurb: 'And then', price: 200 },
  { id: 'title-midnight', kind: 'title', name: 'of the Midnight Hour', blurb: 'One more chapter.', price: 200 },
  { id: 'title-theory', kind: 'title', name: 'Weaver of Theories', blurb: 'The red string was expensive.', price: 260 },
  { id: 'title-static', kind: 'title', name: 'Voice in the Static', blurb: 'Say again? Over.', price: 320 },
  { id: 'title-end', kind: 'title', name: 'Finisher of Tales', blurb: 'You do not abandon stories.', price: 420 },
  { id: 'title-hoard', kind: 'title', name: 'Hoarder of Episodes', blurb: 'Dragons send recruiters.', price: 420 },
  { id: 'title-lute', kind: 'title', name: 'the Twice-Sung', blurb: 'There are two ballads. One is flattering.', price: 900 },
  { id: 'title-patron', kind: 'title', name: 'Patron of Voices', blurb: 'Earned at the Festival of Voices.', festival: 'voices' },
  { id: 'title-legend', kind: 'title', name: 'Legend of the Guild', blurb: 'They will name an inn after you.', rank: 8 },

  /* dice */
  { id: 'dice-bone', kind: 'dice', name: 'Old bone', blurb: 'Nobody asks whose.', free: true },
  { id: 'dice-ember', kind: 'dice', name: 'Ember glass', blurb: 'Warm to the touch.', price: 240 },
  { id: 'dice-moss', kind: 'dice', name: 'Moss agate', blurb: 'Rolls a little slower.', price: 240 },
  { id: 'dice-void', kind: 'dice', name: 'Void shard', blurb: 'Light bends around the 13.', price: 480 },
  { id: 'dice-rose', kind: 'dice', name: 'Rose quartz', blurb: 'Loves you regardless of the roll.', price: 360 },
  { id: 'dice-sapphire', kind: 'dice', name: 'Sapphire', blurb: 'A gift from the guild.', rank: 3 },
];

export const itemById = new Map(ITEMS.map((i) => [i.id, i]));

export const isUnlocked = (item: Item, owned: Set<string>, rankIndex: number) =>
  !!item.free || owned.has(item.id) || (item.rank !== undefined && rankIndex >= item.rank);

/** The merchant's stall changes every Monday. Skins and dice are always in stock. */
export function merchantStock(day: string = dayKey()): Item[] {
  const rand = rng(`merchant-${weekKey(day)}`);
  const sold = ITEMS.filter((i) => i.price);
  const always = sold.filter((i) => i.kind === 'skin' || i.kind === 'dice');
  const rotating = (kind: ItemKind, n: number) => shuffle(sold.filter((i) => i.kind === kind), rand).slice(0, n);
  return [...rotating('frame', 4), ...rotating('scene', 4), ...rotating('title', 4), ...always];
}

/* --------------------------------------------------------- the Long Road */

export const MILES_PER_HOUR = 3;

export interface Waypoint {
  miles: number;
  name: string;
  icon: string;
  tale: string;
  coins: number;
  xp: number;
}

export const ROAD: Waypoint[] = [
  { miles: 0, name: 'The Gilded Lute', icon: 'tavern-sign', tale: 'An inn at a crossroads. The door sticks. The stew does not bear thinking about. Your road starts here.', coins: 0, xp: 0 },
  { miles: 3, name: 'Milestone Hill', icon: 'stone-path', tale: 'The first milestone has been carved over so many times that it now simply reads KEEP GOING.', coins: 20, xp: 60 },
  { miles: 12, name: 'Tatterbridge', icon: 'stone-bridge', tale: 'The troll retired years ago. He still collects the toll, mostly for the conversation.', coins: 30, xp: 100 },
  { miles: 30, name: 'Larkfield Market', icon: 'shop', tale: 'You can buy anything here except a straight answer about where it came from.', coins: 40, xp: 150 },
  { miles: 60, name: 'The Singing Marsh', icon: 'swamp', tale: 'The reeds hum at dusk. Locals leave the last verse unsung, out of politeness.', coins: 60, xp: 220 },
  { miles: 100, name: 'Candlewick Abbey', icon: 'church', tale: 'The monks took a vow of silence. They are wonderful listeners and extremely good at charades.', coins: 80, xp: 300 },
  { miles: 150, name: 'Wolfsgrave Pass', icon: 'wolf-howl', tale: 'No wolves have been seen for a century. The howling is considered traditional.', coins: 100, xp: 400 },
  { miles: 225, name: 'The Drowned Library', icon: 'bookshelf', tale: 'Books are lent by boat. Late fees are paid in stories.', coins: 120, xp: 500 },
  { miles: 300, name: 'Emberfall', icon: 'volcano', tale: 'A town built on a sleeping mountain. Everyone here lives very much in the moment.', coins: 150, xp: 650 },
  { miles: 400, name: 'The Hanging Orchard', icon: 'fruit-tree', tale: 'The trees grow downward from the cliff. Harvest is thrilling.', coins: 180, xp: 800 },
  { miles: 520, name: 'Saltmother Harbour', icon: 'lighthouse', tale: 'The lighthouse keeper has been waiting for one particular ship. She will tell you about it. Bring a chair.', coins: 210, xp: 950 },
  { miles: 650, name: 'The Glass Sea', icon: 'waves', tale: 'So still that sailors navigate by the reflection. Do not whistle.', coins: 240, xp: 1100 },
  { miles: 800, name: 'Nine Lantern City', icon: 'paper-lantern', tale: 'There are ten lanterns. Nobody will discuss it.', coins: 280, xp: 1300 },
  { miles: 1000, name: 'The Whispering Stair', icon: 'stairs', tale: 'One thousand steps, each with something to confess. Your knees have a confession of their own.', coins: 340, xp: 1600 },
  { miles: 1250, name: 'Winterhold Gate', icon: 'castle', tale: 'The guards ask everyone the same question: how does it end? They have been on duty a long time.', coins: 400, xp: 2000 },
  { miles: 1550, name: 'The Clockwork Forest', icon: 'clockwork', tale: 'Every autumn the leaves are wound back up by hand.', coins: 460, xp: 2400 },
  { miles: 1900, name: "The Giant's Table", icon: 'giant', tale: 'She has set a place for you. It has been set for four hundred years. The soup is still hot.', coins: 540, xp: 2900 },
  { miles: 2300, name: 'The Star Quarry', icon: 'falling-star', tale: 'Miners here work at night, with nets.', coins: 620, xp: 3500 },
  { miles: 2800, name: 'The Last Inn', icon: 'hobbit-door', tale: 'The keeper is a woman you swear you have met before. She pours without asking. She was right.', coins: 720, xp: 4200 },
  { miles: 3500, name: 'The End of the Story', icon: 'infinity', tale: 'There is a door, and a page pinned to it. It reads: AND THEN. You turn the handle.', coins: 1500, xp: 8000 },
];

export const milesFrom = (seconds: number) => (seconds / 3600) * MILES_PER_HOUR;

/* --------------------------------------------------------------- heraldry */

export const TINCTURES: { id: string; name: string; hex: string }[] = [
  { id: 'or', name: 'Gold', hex: '#e2ad35' },
  { id: 'argent', name: 'Silver', hex: '#e9e6dc' },
  { id: 'gules', name: 'Red', hex: '#9e2424' },
  { id: 'azure', name: 'Blue', hex: '#24508f' },
  { id: 'vert', name: 'Green', hex: '#2c6b3c' },
  { id: 'purpure', name: 'Purple', hex: '#63347f' },
  { id: 'sable', name: 'Black', hex: '#201c1d' },
  { id: 'tenne', name: 'Orange', hex: '#c2641c' },
  { id: 'rose', name: 'Rose', hex: '#c7718a' },
  { id: 'teal', name: 'Teal', hex: '#1f7a7d' },
];

export const FIELDS: { id: string; name: string; path: string }[] = [
  { id: 'plain', name: 'Plain', path: '' },
  { id: 'pale', name: 'Halved', path: 'M50 0H100V120H50Z' },
  { id: 'fess', name: 'Split', path: 'M0 52H100V120H0Z' },
  { id: 'bend', name: 'Diagonal', path: 'M0 0L100 112V120H0Z' },
  { id: 'quarter', name: 'Quartered', path: 'M50 0H100V54H50ZM0 54H50V120H0Z' },
  { id: 'chevron', name: 'Chevron', path: 'M0 86L50 38L100 86V112L50 64L0 112Z' },
  { id: 'cross', name: 'Cross', path: 'M41 0H59V45H100V63H59V120H41V63H0V45H41Z' },
  { id: 'saltire', name: 'Saltire', path: 'M0 0H16L50 42L84 0H100V14L62 56L100 104V120H86L50 70L14 120H0V104L38 56L0 14Z' },
  { id: 'band', name: 'Band', path: 'M34 0H66V120H34Z' },
  { id: 'sash', name: 'Sash', path: 'M0 0H22L100 90V116L0 4Z' },
  { id: 'chief', name: 'Crown band', path: 'M0 0H100V30H0Z' },
  { id: 'pile', name: 'Spear', path: 'M10 0H90L50 100Z' },
  { id: 'stripes', name: 'Stripes', path: 'M16.7 0H33.3V120H16.7ZM50 0H66.7V120H50ZM83.3 0H100V120H83.3Z' },
  { id: 'checks', name: 'Checks', path: Array.from({ length: 30 }, (_, i) => [i % 5, Math.floor(i / 5)]).filter(([x, y]) => (x + y) % 2).map(([x, y]) => `M${x * 20} ${y * 20}h20v20h-20Z`).join('') },
  { id: 'rays', name: 'Sunburst', path: Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; const b = a + Math.PI / 8; const q = (t: number) => `${(50 + Math.cos(t) * 95).toFixed(1)} ${(52 + Math.sin(t) * 95).toFixed(1)}`; return `M50 52L${q(a)}L${q(b)}Z`; }).join('') },
];

export const CHARGES = [
  'lyre', 'raven', 'wolf-head', 'dragon-head', 'griffin-symbol', 'lion', 'stag-head', 'bear-head', 'fox-head', 'owl', 'cat', 'snake', 'octopus', 'unicorn', 'butterfly', 'bee',
  'crown', 'crossed-swords', 'broadsword', 'warhammer', 'high-shot', 'anvil', 'torch', 'candle-flame', 'open-book', 'quill-ink', 'key', 'hourglass', 'compass', 'crystal-ball', 'potion-ball', 'eye-target',
  'moon', 'sun', 'polar-star', 'ringed-planet', 'mountaintop', 'oak-leaf', 'rose', 'lotus-flower', 'mushroom', 'dandelion-flower', 'crowned-skull', 'ghost', 'anchor', 'beer-stein', 'dice-twenty-faces-twenty', 'heart-shield',
];
