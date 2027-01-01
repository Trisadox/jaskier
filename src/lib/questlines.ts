import { alter, db, save } from './db';
import type { Listing } from './directory';
import type { PodcastRef, Questline, QuestlineShow } from './types';
import { uid } from './util';

export const QUESTLINE_ICONS = ['treasure-map', 'campfire', 'haunting', 'spell-book', 'compass', 'night-sleep', 'coffee-cup', 'dragon-head', 'castle', 'galleon', 'magnifying-glass', 'hearts', 'theater-curtains', 'crystal-ball', 'dice-twenty-faces-twenty', 'space-needle'];
export const MOST_SHOWS = 200;

export async function newQuestline(o: Partial<Omit<Questline, 'id' | 'updatedAt'>> & { name: string }): Promise<string> {
  const id = uid();
  await save('questlines', { about: '', icon: QUESTLINE_ICONS[(await db.questlines.count()) % QUESTLINE_ICONS.length], shows: [], visibility: 'public', createdAt: Date.now(), ...o, id });
  return id;
}

export const holds = (q: { shows: QuestlineShow[] }, id: string) => q.shows.some((s) => s.podcast.id === id);

/** Put a show at the end of a questline, or take it out. */
export const place = (id: string, podcast: PodcastRef, inside: boolean) =>
  alter('questlines', id, (q) => {
    if (inside) return { shows: holds(q, podcast.id) ? q.shows : [...q.shows, { podcast }].slice(0, MOST_SHOWS) };
    return { shows: q.shows.filter((s) => s.podcast.id !== podcast.id) };
  });

/** A few lists from the innkeeper, so that nobody finds an empty wall. Made from what is known about the shows. */
const HOUSE: { id: string; name: string; about: string; icon: string; fits: (s: Listing) => boolean }[] = [
  { id: 'house-weekend', name: 'Done by Sunday night', about: 'Whole stories, beginning to end, that fit into a weekend. For people who do not trust an author to finish.', icon: 'hourglass', fits: (s) => !!s.complete && !!s.hours && s.hours > 2 && s.hours < 9 },
  { id: 'house-lantern', name: 'Leave the lantern lit', about: 'For the walk home after dark, if you must. Horror that knows what to leave unsaid.', icon: 'haunting', fits: (s) => !!s.tags?.includes('horror') && !!s.complete },
  { id: 'house-hearth', name: 'By a warm hearth', about: 'Nothing with teeth. Found families, small kindnesses, and the occasional well-behaved ghost.', icon: 'coffee-cup', fits: (s) => !!s.tags?.some((t) => ['cozy', 'sleep', 'romance'].includes(t)) },
  { id: 'house-stars', name: 'Past the last lighthouse', about: 'Ships, stars, and people who should have read the contract before leaving port.', icon: 'galleon', fits: (s) => !!s.tags?.some((t) => ['sci-fi', 'space'].includes(t)) && (s.hours ?? 0) > 4 },
];

export interface HouseList {
  id: string;
  name: string;
  about: string;
  icon: string;
  shows: QuestlineShow[];
}

export function houseLists(shows: Listing[]): HouseList[] {
  const taken = new Set<string>();
  return HOUSE.map(({ fits, ...list }) => {
    const picked = shows.filter((s) => s.id && s.feedUrl && !taken.has(s.id) && fits(s)).slice(0, 8);
    for (const s of picked) taken.add(s.id!);
    return { ...list, shows: picked.map((s) => ({ podcast: { id: s.id!, title: s.title, author: s.author, artwork: s.artwork, feedUrl: s.feedUrl!, appleId: s.appleId }, note: s.note })) };
  }).filter((l) => l.shows.length > 2);
}
