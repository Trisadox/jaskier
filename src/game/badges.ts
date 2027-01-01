/** Everything a badge or bounty may ask about. Computed from local data in stats.ts. */
export interface HeroStats {
  seconds: number;
  content: number;
  episodes: number;
  shows: number;
  accepted: number;
  streak: number;
  bestStreak: number;
  daysHeard: number;
  nightSeconds: number;
  dawnSeconds: number;
  longestDay: number;
  guildSeconds: Record<string, number>;
  longestShow: number;
  relistens: number;
  bookmarks: number;
  playlists: number;
  /** Lists of three shows or more that others may see. */
  questlines: number;
  bounties: number;
  festivals: number;
  festivalQuests: number;
  rolls: number;
  nat20: number;
  nat1: number;
  reviews: number;
  threads: number;
  replies: number;
  messages: number;
  shares: number;
  companions: number;
  crest: boolean;
  biggestSitting: number;
  archive: number;
  spent: number;
  miles: number;
  level: number;
  sources: number;
}

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very-rare' | 'legendary';

export const RARITY: Record<Rarity, { name: string; colour: string; glow: string; xp: number; coins: number }> = {
  common: { name: 'Common', colour: '#b8b0a2', glow: '#e7e0d2', xp: 50, coins: 10 },
  uncommon: { name: 'Uncommon', colour: '#4fae62', glow: '#a9f0b5', xp: 150, coins: 25 },
  rare: { name: 'Rare', colour: '#3f86d9', glow: '#a8d4ff', xp: 400, coins: 60 },
  'very-rare': { name: 'Very rare', colour: '#a05ad6', glow: '#dfb6ff', xp: 1000, coins: 140 },
  legendary: { name: 'Legendary', colour: '#e08b25', glow: '#ffd98a', xp: 3000, coins: 400 },
};

export interface Badge {
  id: string;
  name: string;
  icon: string;
  rarity: Rarity;
  /** How it is earned, in plain words. */
  how: string;
  flavour: string;
  group: string;
  goal: number;
  value: (s: HeroStats) => number;
  secret?: boolean;
}

const hours = (n: number) => n * 3600;
type Row = [id: string, name: string, icon: string, rarity: Rarity, how: string, flavour: string, goal: number, value: (s: HeroStats) => number, secret?: boolean];

const group = (name: string, rows: Row[]): Badge[] =>
  rows.map(([id, n, icon, rarity, how, flavour, goal, value, secret]) => ({ id, name: n, icon, rarity, how, flavour, group: name, goal, value, secret }));

export const BADGES: Badge[] = [
  ...group('The long road', [
    ['first-steps', 'First steps', 'boots', 'common', 'Listen for 10 minutes', 'Every saga starts with someone putting their shoes on.', 600, (s) => s.seconds],
    ['ten-hours', 'Warm by the fire', 'campfire', 'common', 'Listen for 10 hours', 'You have stopped checking how long is left.', hours(10), (s) => s.seconds],
    ['fifty-hours', 'Road-worn', 'walking-boot', 'uncommon', 'Listen for 50 hours', 'The innkeepers have started pouring before you sit.', hours(50), (s) => s.seconds],
    ['hundred-hours', 'Century of candles', 'candles', 'rare', 'Listen for 100 hours', 'One hundred hours. The wax bill alone.', hours(100), (s) => s.seconds],
    ['five-hundred-hours', 'The listening stone', 'stone-tower', 'very-rare', 'Listen for 500 hours', 'Travellers leave flowers near you. You are not dead. You are busy.', hours(500), (s) => s.seconds],
    ['thousand-hours', 'A thousand and one nights', 'arabic-door', 'legendary', 'Listen for 1,000 hours', 'Scheherazade would like a word. She has run out.', hours(1000), (s) => s.seconds],
    ['long-day', 'The all-nighter', 'moon', 'rare', 'Listen for 6 hours in one day', 'You were only going to finish the chapter.', hours(6), (s) => s.longestDay],
    ['sitting', 'Rooted to the spot', 'tree-roots', 'uncommon', 'Finish 5 chapters in one day', 'Moss has begun to take an interest.', 5, (s) => s.biggestSitting],
  ]),
  ...group('Chapters and tomes', [
    ['chapter-1', 'Turned the page', 'open-book', 'common', 'Finish a chapter', 'And then what happened?', 1, (s) => s.episodes],
    ['chapter-25', 'Well-thumbed', 'book-pile', 'common', 'Finish 25 chapters', 'Your bookmark needs a bookmark.', 25, (s) => s.episodes],
    ['chapter-100', 'The hundredth tale', 'scroll-unfurled', 'uncommon', 'Finish 100 chapters', 'You could keep a village entertained all winter.', 100, (s) => s.episodes],
    ['chapter-500', 'Walking library', 'bookshelf', 'rare', 'Finish 500 chapters', 'Librarians curtsey.', 500, (s) => s.episodes],
    ['chapter-2000', 'Archive incarnate', 'spell-book', 'legendary', 'Finish 2,000 chapters', 'Statement ends.', 2000, (s) => s.episodes],
    ['show-1', 'The end', 'laurels', 'uncommon', 'Finish every chapter of a show', 'You stayed for the credits.', 1, (s) => s.shows],
    ['show-5', 'Closer of books', 'laurels-trophy', 'rare', 'Finish 5 whole shows', 'You do not leave people hanging. Unlike writers.', 5, (s) => s.shows],
    ['show-20', 'Keeper of endings', 'crown', 'very-rare', 'Finish 20 whole shows', 'You know how they all end. You say nothing.', 20, (s) => s.shows],
    ['epic', 'Epic undertaking', 'mountain-climbing', 'very-rare', 'Finish a show with 100 or more chapters', 'There is a flag at the top. It is yours.', 100, (s) => s.longestShow],
    ['again', 'Once more, with feeling', 'infinity', 'uncommon', 'Hear a finished chapter again', 'You know what is behind the door. You open it anyway.', 1, (s) => s.relistens],
    ['archive', 'Dust and treasure', 'secret-book', 'uncommon', 'Finish 10 chapters more than five years old', 'Old stories have the best bones.', 10, (s) => s.archive],
  ]),
  ...group('Habits of heroes', [
    ['streak-3', 'Three nights running', 'candle-flame', 'common', 'Listen three days in a row', 'A habit is just a quest you forgot was a quest.', 3, (s) => s.bestStreak],
    ['streak-7', 'Seven bells', 'ringing-bell', 'uncommon', 'Listen seven days in a row', 'A full week without silence.', 7, (s) => s.bestStreak],
    ['streak-30', 'The moon-long vigil', 'moon-orbit', 'rare', 'Listen thirty days in a row', 'She waxed. She waned. You were still listening.', 30, (s) => s.bestStreak],
    ['streak-100', 'Unbroken oath', 'knot', 'very-rare', 'Listen one hundred days in a row', 'Long rests were taken. The oath held.', 100, (s) => s.bestStreak],
    ['days-200', 'Seasoned', 'calendar', 'rare', 'Listen on 200 different days', 'No streak required. You simply kept turning up.', 200, (s) => s.daysHeard],
    ['night', 'By candlelight', 'night-sleep', 'uncommon', 'Listen for 5 hours between midnight and five', 'The floorboards are part of the soundtrack now.', hours(5), (s) => s.nightSeconds],
    ['dawn', 'Dawn patrol', 'sunrise', 'uncommon', 'Listen for 5 hours between five and eight', 'You and the baker. No one else.', hours(5), (s) => s.dawnSeconds],
    ['bounty-10', 'Dependable', 'wax-seal', 'common', 'Complete 10 bounties', 'The guild clerk has learned to spell your name.', 10, (s) => s.bounties],
    ['bounty-100', 'Bounty board regular', 'notebook', 'rare', 'Complete 100 bounties', 'You have your own nail on the board.', 100, (s) => s.bounties],
  ]),
  ...group('Guild honours', [
    ['g-crypt', 'Friend of the dark', 'haunting', 'uncommon', 'Listen to horror for 10 hours', 'It waved. You waved back.', hours(10), (s) => s.guildSeconds.crypt ?? 0],
    ['g-spire', 'Star-touched', 'ringed-planet', 'uncommon', 'Listen to science fiction for 10 hours', 'You have opinions about airlocks.', hours(10), (s) => s.guildSeconds.spire ?? 0],
    ['g-dragon', 'Dragon-friend', 'dragon-head', 'uncommon', 'Listen to fantasy for 10 hours', 'You asked first. Dragons remember that.', hours(10), (s) => s.guildSeconds.dragon ?? 0],
    ['g-table', 'Fifth seat at the table', 'dice-twenty-faces-twenty', 'uncommon', 'Listen to actual play for 10 hours', 'You have shouted advice at people who cannot hear you.', hours(10), (s) => s.guildSeconds.table ?? 0],
    ['g-jester', 'Licensed fool', 'jester-hat', 'uncommon', 'Listen to comedy for 10 hours', 'You laughed on the coach. They moved seats.', hours(10), (s) => s.guildSeconds.jester ?? 0],
    ['g-lantern', 'Knows who did it', 'magnifying-glass', 'uncommon', 'Listen to mysteries for 10 hours', 'It was the butler. It was never the butler.', hours(10), (s) => s.guildSeconds.lantern ?? 0],
    ['g-hearth', 'Hearth-sworn', 'fireplace', 'uncommon', 'Listen to audio drama for 10 hours', 'You can tell a good door slam from a great one.', hours(10), (s) => s.guildSeconds.hearth ?? 0],
    ['g-many', 'Citizen of everywhere', 'world', 'rare', 'Spend an hour in 8 different guilds', 'You drink in every tavern and argue in most.', 8, (s) => Object.values(s.guildSeconds).filter((x) => x >= 3600).length],
    ['quests-10', 'Overcommitted', 'tied-scroll', 'common', 'Accept 10 quests', 'You will get to them. You will.', 10, (s) => s.accepted],
    ['quests-50', 'The bottomless satchel', 'swap-bag', 'uncommon', 'Accept 50 quests', 'It is bigger on the inside. It has to be.', 50, (s) => s.accepted],
  ]),
  ...group('Tavern renown', [
    ['share-1', 'Word of mouth', 'talk', 'common', 'Share a podcast with someone', 'All the best stories arrive this way.', 1, (s) => s.shares],
    ['share-25', 'Town crier', 'megaphone', 'rare', 'Share podcasts 25 times', 'Half the province listens because of you.', 25, (s) => s.shares],
    ['review-1', 'A critic is born', 'quill-ink', 'common', 'Write a review', 'You had thoughts. Correct ones.', 1, (s) => s.reviews],
    ['review-10', 'Feared in three guildhalls', 'scroll-quill', 'rare', 'Write 10 reviews', 'Playwrights go quiet when you sit down.', 10, (s) => s.reviews],
    ['questline-1', 'Loremaster', 'treasure-map', 'uncommon', 'Gather three shows into a questline for others to see', 'You did not just hear the stories. You drew the map.', 1, (s) => s.questlines],
    ['thread-1', 'Stood on a table', 'table', 'common', 'Start a tale in the tavern', 'Everyone turned. You kept going.', 1, (s) => s.threads],
    ['reply-20', 'Good company', 'beer-stein', 'uncommon', 'Reply 20 times in the tavern', 'They save you the seat by the fire.', 20, (s) => s.replies],
    ['raven-1', 'Ravenmaster', 'raven', 'common', 'Send your first raven', 'It came back smug.', 1, (s) => s.messages],
    ['friends-3', 'A proper party', 'three-friends', 'uncommon', 'Have three companions', 'One to scout, one to fight, one to complain.', 3, (s) => s.companions],
    ['crest', 'Of noble bearing', 'griffin-shield', 'common', 'Design your own crest', 'The heralds are arguing about it already.', 1, (s) => (s.crest ? 1 : 0)],
  ]),
  ...group('Festivals and fortune', [
    ['festival-1', 'Life of the festival', 'party-popper', 'uncommon', 'Finish every quest in a festival', 'There is confetti in places you will find in spring.', 1, (s) => s.festivals],
    ['festival-4', 'A year of merriment', 'party-flags', 'very-rare', 'Finish four different festivals', 'You have a hat for each.', 4, (s) => s.festivals],
    ['roll-10', 'Trust in fate', 'rolling-dices', 'common', 'Roll for adventure 10 times', 'Planning is for wizards.', 10, (s) => s.rolls],
    ['nat-20', 'Natural twenty', 'dice-twenty-faces-twenty', 'rare', 'Roll a 20', 'The table erupts.', 1, (s) => s.nat20],
    ['nat-1', 'Natural one', 'dice-twenty-faces-one', 'uncommon', 'Roll a 1', 'The table also erupts.', 1, (s) => s.nat1, true],
    ['bookmark-10', 'Pressed flowers', 'bookmark', 'uncommon', 'Save 10 moments', 'You marked the page where it hurt.', 10, (s) => s.bookmarks],
    ['spender', 'Friend of the merchant', 'coins-pile', 'uncommon', 'Spend 1,000 crowns with the merchant', 'He has bought a second donkey.', 1000, (s) => s.spent],
    ['miles-100', 'A hundred miles of story', 'path-distance', 'uncommon', 'Walk 100 miles on the Long Road', 'Three miles for every hour you listen.', 100, (s) => s.miles],
    ['miles-1000', 'To the edge of the map', 'treasure-map', 'very-rare', 'Walk 1,000 miles on the Long Road', 'Here be you.', 1000, (s) => s.miles],
    ['level-50', 'Halfway to legend', 'mountaintop', 'very-rare', 'Reach level 50', 'The view is excellent. The air is thin.', 50, (s) => s.level],
  ]),
];

export const badgeById = new Map(BADGES.map((b) => [b.id, b]));
