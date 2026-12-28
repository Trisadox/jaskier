import type { Profile } from '../lib/types';

/**
 * The regulars of the practice realm. They are scripted characters, always labelled NPC,
 * so the tavern can be tried out before a real server is connected.
 */
type Npc = Pick<Profile, 'id' | 'username' | 'displayName' | 'bio' | 'heroClass' | 'avatar' | 'banner' | 'frame' | 'title' | 'xp'> & { lines: string[]; likes: string[] };

const crest = (field: string, charge: string, tinctureA: string, tinctureB: string, tinctureC: string) => ({ kind: 'crest' as const, crest: { field, charge, tinctureA, tinctureB, tinctureC } });

export const NPCS: Npc[] = [
  {
    id: 'npc-marta', username: 'marta', displayName: 'Marta Copperkettle', title: 'title-listener', heroClass: 'bard', xp: 431200, frame: 'frame-oak',
    bio: 'Keeper of the Gilded Lute. I have heard every story twice and I will hear yours a third time if you are paying.\n\n**House rules:** boots off, spoilers warded, no summoning.',
    avatar: crest('chief', 'beer-stein', 'gules', 'sable', 'or'), banner: { kind: 'scene', id: 'scene-tavern' }, likes: ['cozy', 'comedy', 'winter'],
    lines: ['Kettle is on. What are you listening to?', 'You look like someone halfway through a cliffhanger. Sit.', 'I had a bard in last week who would not stop. Lovely voice. Terrible at leaving.', 'If the stew moves, it is still fresh.'],
  },
  {
    id: 'npc-quill', username: 'brother_quill', displayName: 'Brother Quill', title: 'title-cliff', heroClass: 'chronicler', xp: 38900, frame: 'frame-runes',
    bio: 'I took a vow of silence, not a vow of typing. Archivist, tea enthusiast, afraid of exactly one door.',
    avatar: crest('pale', 'quill-ink', 'purpure', 'sable', 'argent'), banner: { kind: 'scene', id: 'scene-keep' }, likes: ['horror', 'anthology', 'folklore'],
    lines: ['...', 'Forgive me. I was at the good part.', 'I have catalogued four hundred ghost stories. Only one of them has catalogued me.', 'Listen in order. I beg you. In order.'],
  },
  {
    id: 'npc-sable', username: 'sable_wren', displayName: 'Sable Wren', title: 'title-wanderer', heroClass: 'ranger', xp: 151000, frame: 'frame-ivy',
    bio: 'Scout. I listen on long roads. If I stop answering, something with teeth has found the camp or I have found a new show.',
    avatar: crest('bend', 'raven', 'vert', 'sable', 'argent'), banner: { kind: 'scene', id: 'scene-forest' }, likes: ['actual-play', 'fantasy', 'adventure'],
    lines: ['On the road. Talk fast.', 'Eleven miles today. Two chapters and a very rude badger.', 'I pick a show the way I pick a trail. The one that looks like a mistake.', 'Keep one ear free. That is how you hear the wolves.'],
  },
  {
    id: 'npc-pim', username: 'pim', displayName: 'Pim Applewick', title: 'title-wanderer', heroClass: 'jester', xp: 4100, frame: 'frame-rope',
    bio: 'Professional fool, amateur baker. Winner, third place, regional giggling.',
    avatar: crest('checks', 'jester-hat', 'or', 'gules', 'sable'), banner: { kind: 'scene', id: 'scene-dawn' }, likes: ['comedy', 'improv'],
    lines: ['HELLO. Sorry. Hello.', 'I laughed so hard on the cart that they put me on a different cart.', 'Two owlbears walk into a tavern. There is no more tavern.', 'I have a pie. It is not relevant. I just wanted you to know.'],
  },
  {
    id: 'npc-ysolde', username: 'ysolde', displayName: 'Ysolde of the Ninth Bell', title: 'title-midnight', heroClass: 'warlock', xp: 88000, frame: 'frame-moon',
    bio: 'I only listen after midnight. My patron insists on picking every third episode and has *excellent* taste.',
    avatar: crest('saltire', 'warlock-eye', 'sable', 'purpure', 'or'), banner: { kind: 'scene', id: 'scene-blood' }, likes: ['horror', 'cosmic-horror', 'folk-horror'],
    lines: ['You are up late. Good.', 'The candle leaned towards the speaker. That is how you know it is a fine episode.', 'My patron says hello. Do not say it back.', 'It is not the scream that frightens me. It is the good sound design just before it.'],
  },
  {
    id: 'npc-orsa', username: 'captain_orsa', displayName: 'Captain Orsa Vane', title: 'title-static', heroClass: 'artificer', xp: 742000, frame: 'frame-gold',
    bio: 'Skyship *Second Opinion*. Forty crew, one good radio. We vote on what plays. I count the votes.',
    avatar: crest('rays', 'ringed-planet', 'azure', 'sable', 'or'), banner: { kind: 'scene', id: 'scene-aurora' }, likes: ['sci-fi', 'space', 'complete'],
    lines: ['Vane here. Signal is thin. Go ahead.', 'The crew has mutinied twice. Both times over what to play next.', 'Give me a finished series and a clear night and I will cross an ocean.', 'Static on the line. Say that again, slower, with more drama.'],
  },
  {
    id: 'npc-tam', username: 'tam', displayName: 'Tam from the stables', title: 'title-wanderer', heroClass: 'sorcerer', xp: 640, frame: 'frame-oak',
    bio: 'New here. The horses like it when I play stories out loud. The grey one likes romance.',
    avatar: crest('plain', 'high-shot', 'tenne', 'gules', 'argent'), banner: { kind: 'scene', id: 'scene-dawn' }, likes: ['fantasy', 'romance', 'family'],
    lines: ['Oh! Hello. Nobody usually writes to the stables.', 'What should I start with? I have never finished a whole one.', 'The grey horse says hello. She did not. But she looked at me.', 'I got my porcelain tag and I have not taken it off, even in the bath.'],
  },
  {
    id: 'npc-stranger', username: 'the_stranger', displayName: 'The Stranger in the Corner', title: 'title-theory', heroClass: 'rogue', xp: 1311000, frame: 'frame-halo',
    bio: 'I was never here. Neither were you. Five stars.',
    avatar: crest('plain', 'hood', 'sable', 'sable', 'argent'), banner: { kind: 'scene', id: 'scene-hollow' }, likes: ['mystery', 'thriller', 'noir'],
    lines: ['You found me. Most people only find the chair.', 'The narrator is lying. I will not say which one.', 'Go back to the first episode. Listen to the footsteps. Count them.', 'Do not look now. No, really. It is just the cat.'],
  },
];

export interface ThreadSeed {
  board: string;
  by: string;
  hoursAgo: number;
  title: string;
  text: string;
  /** Apple id of a curated show to attach. */
  show?: number;
  ward?: boolean;
  cheers: number;
  replies: [by: string, text: string][];
}

export const THREADS: ThreadSeed[] = [
  {
    board: 'hearth', by: 'npc-marta', hoursAgo: 5, title: 'Fire is lit. What is everyone listening to tonight?', cheers: 14,
    text: 'Snow to the windowsills and the cellar door is frozen shut with *somebody* on the other side. So we are all here for a while.\n\nTell the room what you are in the middle of. No spoilers past the first act.',
    replies: [
      ['npc-orsa', 'Third pass through a space station comedy that stops being a comedy. The crew pretends not to cry. I pretend not to notice.'],
      ['npc-pim', 'Something with dads in it. I cannot explain further. I am laughing too hard to hold the pen.'],
      ['npc-quill', 'It is me in the cellar.'],
    ],
  },
  {
    board: 'seeking', by: 'npc-tam', hoursAgo: 9, title: 'Never finished an audio drama. Where do I start?', cheers: 9,
    text: 'I like dragons and I get lost when there are more than six voices. Something with an *ending* please. The horses get invested.',
    replies: [
      ['npc-sable', 'Filter the board by complete stories. Then pick the shortest one that makes you nervous.'],
      ['npc-marta', 'Start small, love. There is no prize for suffering. Well, there is a badge. But it is a small badge.'],
      ['npc-tam', 'I accepted FOUR quests. Is that allowed?'],
    ],
  },
  {
    board: 'theories', by: 'npc-stranger', hoursAgo: 26, title: 'The door was never locked', ward: true, cheers: 21,
    text: 'Listen again. Season one, the corridor. ||You hear the latch *before* she reaches for it.||\n\nThat is all.',
    replies: [
      ['npc-ysolde', '||I heard it too. My patron laughed for an hour.||'],
      ['npc-quill', 'I have gone back and I wish I had not. ||It is in every episode. EVERY episode.||'],
    ],
  },
  {
    board: 'tales', by: 'npc-ysolde', hoursAgo: 31, title: 'For the long nights: ghosts under the ice', show: 1267043823, cheers: 17,
    text: 'A repair crew, an Arctic outpost, a storm that will not lift. Headphones on, candle *out*.\n\nI have pinned it below. Accept it if you dare, and do write to me when you reach the part with the statues.',
    replies: [['npc-tam', 'I listened to ten minutes and now I sleep in the hayloft with all the horses.']],
  },
  {
    board: 'table', by: 'npc-sable', hoursAgo: 52, title: 'Best natural one you have ever heard?', cheers: 12,
    text: 'Not the best roll. The best *failure*. The one where the whole table goes quiet and then somebody whispers "okay, so".',
    replies: [
      ['npc-pim', 'The bard tried to seduce a door. The door was a mimic. The mimic was into it.'],
      ['npc-orsa', 'Navigator rolled a one in session four. We are still paying for it in session ninety.'],
    ],
  },
  {
    board: 'makers', by: 'npc-quill', hoursAgo: 70, title: 'How do you record footsteps in snow?', cheers: 8,
    text: 'A pillowcase of cornflour, squeezed slowly. I learned this from a woman who will not tell me how she does the *bones*.',
    replies: [['npc-ysolde', 'Celery. It is always celery.']],
  },
  {
    board: 'guildhall', by: 'npc-marta', hoursAgo: 90, title: 'How ranks work, for the freshly arrived', cheers: 26,
    text: 'You start with a porcelain tag. Listening earns XP, about ten for every minute, and the first twenty minutes of each day count double because you are *rested*.\n\nFinish chapters, claim bounties and finish whole shows for more. Ten ranks, porcelain to platinum. Missing a day will not ruin you: long rests cover for you.',
    replies: [['npc-tam', 'What happens at platinum?'], ['npc-stranger', 'Ask me nicely.']],
  },
];

const SUGGEST = ['Pin this one to your coat:', 'I would start here:', 'You did not hear this from me, but:', 'Trust me on this one:'];
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

export interface ReplyContext {
  name: string;
  rank: string;
  lastShow?: string;
  streak: number;
  suggestion?: { title: string; link: string };
}

/** A canned but attentive answer to a message. */
export function npcAnswer(id: string, text: string, ctx: ReplyContext): string {
  const npc = NPCS.find((n) => n.id === id) ?? NPCS[0];
  const t = text.toLowerCase();
  if (/\b(recommend|suggest|what should i|listen to next|any ideas|find me)\b/.test(t) && ctx.suggestion) return `${pick(SUGGEST)} **${ctx.suggestion.title}**\n${ctx.suggestion.link}`;
  if (/\b(bot|real person|npc|human)\b/.test(t)) return 'I am one of the regulars painted on the wall here: a scripted character, not a person. Connect this app to a realm in Settings and real adventurers can write back.';
  if (/\b(rank|xp|level|platinum|porcelain)\b/.test(t)) return `${ctx.rank}, are you? It suits you, ${ctx.name}. Keep the bounties coming and mind the first twenty minutes of the day. Those count double.`;
  if (/\bstreak\b/.test(t)) return ctx.streak > 1 ? `${ctx.streak} days running. I tried that once. Then I sat down.` : 'Streaks are like sourdough. Miss a day, it forgives you.';
  if (/\b(thanks|thank you|cheers|ta)\b/.test(t)) return pick(['Think nothing of it.', 'You can thank me by finishing it.', 'Any time. Mind the step.']);
  if (/\b(bye|good ?night|farewell|see you)\b/.test(t)) return pick(['Safe roads.', 'Leave the lantern lit.', 'Go on, then. One more chapter first.']);
  if (/\b(hi|hello|hey|greetings|good (morning|evening))\b/.test(t)) return `${npc.lines[0]}${ctx.lastShow ? ` Still in the middle of ${ctx.lastShow}?` : ''}`;
  if (ctx.lastShow && Math.random() > 0.6) return `${pick(npc.lines)} And how is ${ctx.lastShow}? No, do not tell me. Tell me.`;
  return pick(npc.lines.slice(1));
}
