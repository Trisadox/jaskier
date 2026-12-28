/** Themed corners of the quest board. Each maps onto Apple directory genres and our own curated tags. */
export interface Guild {
  id: string;
  name: string;
  plain: string;
  blurb: string;
  icon: string;
  hue: string;
  genres: number[];
  tags: string[];
  /** Fallback search when Apple has no matching chart. */
  term?: string;
}

export const GUILDS: Guild[] = [
  { id: 'hearth', name: 'The Story Hearth', plain: 'Audio drama', blurb: 'Full cast tales told by firelight', icon: 'campfire', hue: '#c8702a', genres: [1483], tags: ['full-cast', 'anthology'] },
  { id: 'crypt', name: 'The Haunted Crypt', plain: 'Horror', blurb: 'Bring a torch. Bring two.', icon: 'haunting', hue: '#7a2f3b', genres: [], tags: ['horror', 'ghost', 'supernatural'], term: 'horror fiction podcast' },
  { id: 'spire', name: "The Star-Seer's Spire", plain: 'Science fiction', blurb: 'Dispatches from beyond the moon', icon: 'ringed-planet', hue: '#3c5fa8', genres: [1485], tags: ['sci-fi', 'space'] },
  { id: 'dragon', name: "The Dragon's Hoard", plain: 'Fantasy', blurb: 'Swords, spells and very old grudges', icon: 'dragon-head', hue: '#3f7a4a', genres: [], tags: ['fantasy', 'urban-fantasy', 'fae'], term: 'fantasy audio drama' },
  { id: 'table', name: 'The Gaming Table', plain: 'Actual play', blurb: 'Dice, friends and terrible plans', icon: 'dice-twenty-faces-twenty', hue: '#8c3b8f', genres: [], tags: ['actual-play'], term: 'dungeons dragons actual play' },
  { id: 'jester', name: "The Jester's Court", plain: 'Comedy', blurb: 'Laughter, some of it intentional', icon: 'jester-hat', hue: '#c79a1f', genres: [1486, 1303], tags: ['comedy', 'improv'] },
  { id: 'lantern', name: 'Lantern Alley', plain: 'Mystery and thriller', blurb: 'Every door has someone behind it', icon: 'lantern', hue: '#4d6a6d', genres: [], tags: ['mystery', 'thriller', 'noir'], term: 'mystery thriller fiction podcast' },
  { id: 'rose', name: 'The Rose Garden', plain: 'Romance', blurb: 'Longing glances, audibly', icon: 'rose', hue: '#b5476b', genres: [], tags: ['romance', 'valentine'], term: 'romance audio drama' },
  { id: 'stage', name: 'The Grand Stage', plain: 'Drama', blurb: 'The human heart, amplified', icon: 'drama-masks', hue: '#8a5a34', genres: [1484], tags: ['drama', 'musical'] },
  { id: 'moonwell', name: 'The Moonwell', plain: 'Cosy and sleep', blurb: 'Soft voices for the small hours', icon: 'night-sleep', hue: '#5a5aa0', genres: [], tags: ['cozy', 'sleep', 'slice-of-life'], term: 'bedtime stories for adults' },
  { id: 'nursery', name: 'Little Adventurers', plain: 'Kids and family', blurb: 'Quests for smaller boots', icon: 'bear-face', hue: '#3c93a0', genres: [1305], tags: ['family'] },
  { id: 'gallows', name: 'Gallows Hill', plain: 'True crime', blurb: 'It really happened', icon: 'guillotine', hue: '#6b3535', genres: [1488], tags: [] },
  { id: 'chronicle', name: 'The Hall of Chronicles', plain: 'History', blurb: 'Empires, blunders and lore', icon: 'scroll-unfurled', hue: '#9a7434', genres: [1487], tags: ['historical', 'history', 'folklore'] },
  { id: 'alchemist', name: "The Alchemist's Laboratory", plain: 'Science', blurb: 'Curiosity, lightly singed', icon: 'bubbling-flask', hue: '#4c8a52', genres: [1533], tags: [] },
  { id: 'artificer', name: "The Artificer's Workshop", plain: 'Technology', blurb: 'Cogs, code and consequences', icon: 'gears', hue: '#7c7f86', genres: [1318], tags: [] },
  { id: 'agora', name: 'The Agora', plain: 'Society and culture', blurb: 'People, talking, brilliantly', icon: 'conversation', hue: '#a3683d', genres: [1324], tags: [] },
  { id: 'crier', name: 'The Town Crier', plain: 'News', blurb: 'Hear ye, hear ye', icon: 'ringing-bell', hue: '#9c4a2f', genres: [1489], tags: [] },
  { id: 'arcade', name: 'The Gamesmaster', plain: 'Games and hobbies', blurb: 'For those who also roll at home', icon: 'rolling-dices', hue: '#6a4fa3', genres: [1502], tags: [] },
  { id: 'minstrel', name: "The Minstrels' Gallery", plain: 'Music', blurb: 'Songs, and the stories of songs', icon: 'lyre', hue: '#b0782a', genres: [1310], tags: ['musical'] },
  { id: 'healer', name: "The Healer's Hut", plain: 'Health and fitness', blurb: 'Potions, poultices, good advice', icon: 'health-potion', hue: '#5c9a5a', genres: [1512], tags: [] },
  { id: 'market', name: 'Market Square', plain: 'Business', blurb: 'Coin, craft and ambition', icon: 'trade', hue: '#8b7a3a', genres: [1321], tags: [] },
  { id: 'yard', name: 'The Sparring Yard', plain: 'Sport', blurb: 'Sweat and glory', icon: 'sword-clash', hue: '#a14a3c', genres: [1545], tags: [] },
];

export const guildById = (id: string) => GUILDS.find((g) => g.id === id);

const GENRE_RULES: [RegExp, string][] = [
  [/horror|ghost|supernatural|halloween/i, 'crypt'],
  [/science fiction|sci-fi|space/i, 'spire'],
  [/actual-play/i, 'table'],
  [/fantasy|fae|folk/i, 'dragon'],
  [/romance|valentine/i, 'rose'],
  [/mystery|thriller|noir/i, 'lantern'],
  [/comedy|improv/i, 'jester'],
  [/cozy|sleep/i, 'moonwell'],
  [/family|kids/i, 'nursery'],
  [/true crime/i, 'gallows'],
  [/history|historical/i, 'chronicle'],
  [/^drama$|musical|performing/i, 'stage'],
  [/fiction|anthology|full-cast/i, 'hearth'],
  [/^music/i, 'minstrel'],
  [/games|hobbies|leisure/i, 'arcade'],
  [/scien/i, 'alchemist'],
  [/tech/i, 'artificer'],
  [/news|politic|government/i, 'crier'],
  [/health|fitness|medicine|mental/i, 'healer'],
  [/business|career|invest|entrepreneur|marketing/i, 'market'],
  [/sport|football|soccer|basketball|baseball/i, 'yard'],
];

/** The guild whose seal goes on a show's notice. Curated tags outrank feed genres. */
export function guildFor(show: { genres?: string[]; tags?: string[] }): Guild {
  for (const pool of [show.tags ?? [], show.genres ?? []])
    for (const label of pool) for (const [re, id] of GENRE_RULES) if (re.test(label)) return guildById(id)!;
  return guildById('agora')!;
}
