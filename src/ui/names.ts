import { useSettings } from '../lib/settings';

/** Fantasy names beside their everyday meaning. "Common tongue" in Settings swaps them. */
export const NAMES = {
  board: ['Quest Board', 'Home'],
  explore: ['Explore', 'Search'],
  journal: ['Quest Log', 'Library'],
  tavern: ['Tavern', 'Community'],
  hero: ['Hero', 'Profile'],
  boardNav: ['Board', 'Home'],
  journalNav: ['Journal', 'Library'],
  quests: ['Accepted quests', 'Subscriptions'],
  accept: ['Accept quest', 'Subscribe'],
  accepted: ['Accepted', 'Subscribed'],
  abandon: ['Abandon quest', 'Unsubscribe'],
  road: ['The road ahead', 'Up next'],
  satchel: ['Satchel', 'Downloads'],
  moments: ['Pressed flowers', 'Bookmarks'],
  history: ['Footprints', 'History'],
  lists: ['Songbooks', 'Playlists'],
  questlines: ['Questlines', 'Collections'],
  chapters: ['Chapters', 'Episodes'],
  chapter: ['chapter', 'episode'],
  ravens: ['Ravens', 'Messages'],
  companions: ['Companions', 'Friends'],
  hall: ['Hall of Legends', 'Leaderboard'],
  trophies: ['Trophy hall', 'Badges'],
  longRoad: ['The Long Road', 'Journey map'],
  merchant: ['Wandering Merchant', 'Shop'],
  festivals: ['Festivals', 'Events'],
  chronicle: ['Chronicle', 'Statistics'],
  workshop: ['Workshop', 'Settings'],
  bounties: ["Today's bounties", 'Daily goals'],
  crowns: ['crowns', 'coins'],
} as const;

export type NameKey = keyof typeof NAMES;

export function useNames(): (k: NameKey) => string {
  const plain = useSettings((s) => s.plainNames);
  return (k) => NAMES[k][plain ? 1 : 0];
}
export const plainOf = (k: NameKey) => NAMES[k][1];
