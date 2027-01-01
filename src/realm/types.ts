import type { Collection } from '../lib/db';
import type { Proof } from '../lib/links';
import type { Avatar, PodcastRef, Profile, Questline, QuestlineShow, Track } from '../lib/types';

/** Where accounts, tavern talk and sync live. Pages only ever speak to this interface. */

export interface RealmInfo {
  kind: 'practice' | 'cloud';
  name: string;
}

export interface Session {
  userId: string;
  username: string;
  email?: string;
}

export interface Person {
  id: string;
  username: string;
  displayName: string;
  avatar: Avatar;
  frame?: string;
  title?: string;
  heroClass?: string;
  xp: number;
  /** Built-in character of the practice realm, never a real person. */
  npc?: boolean;
}

export interface Board {
  id: string;
  name: string;
  plain: string;
  blurb: string;
  icon: string;
  threads: number;
  lastAt?: number;
}

export interface Thread {
  id: string;
  board: string;
  author: Person;
  title: string;
  text: string;
  podcast?: PodcastRef;
  episode?: { id: string; title: string };
  /** The author marked this as giving story away. */
  ward: boolean;
  at: number;
  lastAt: number;
  replies: number;
  cheers: number;
  cheered: boolean;
  mine: boolean;
}

export interface Reply {
  id: string;
  thread: string;
  author: Person;
  text: string;
  at: number;
  cheers: number;
  cheered: boolean;
  mine: boolean;
}

export interface Review {
  id: string;
  author: Person;
  podcast: PodcastRef;
  stars: number;
  text: string;
  at: number;
  cheers: number;
  cheered: boolean;
  mine: boolean;
}

export interface Conversation {
  id: string;
  name?: string;
  members: Person[];
  last?: { text: string; at: number; mine: boolean };
  unread: number;
}

export interface Message {
  id: string;
  conversation: string;
  author: Person;
  text: string;
  at: number;
  mine: boolean;
}

export interface Rumour {
  id: string;
  author: Person;
  kind: 'show' | 'rank' | 'badge' | 'review' | 'accept' | 'festival';
  text: string;
  podcast?: PodcastRef;
  at: number;
}

export interface WallNote {
  id: string;
  author: Person;
  text: string;
  at: number;
  mine: boolean;
}

/** A questline as others see it. */
export interface SharedQuestline {
  id: string;
  author: Person;
  name: string;
  about: string;
  icon: string;
  shows: QuestlineShow[];
  visibility: Questline['visibility'];
  at: number;
  cheers: number;
  cheered: boolean;
  mine: boolean;
}

export type PostKind = 'thread' | 'reply' | 'review' | 'wall' | 'message' | 'profile' | 'questline';
export type CheerKind = 'thread' | 'reply' | 'review' | 'questline';

export interface NewThread {
  board: string;
  title: string;
  text: string;
  podcast?: PodcastRef;
  episode?: { id: string; title: string };
  ward?: boolean;
}

export interface SyncRow {
  collection: Collection | 'profile';
  id: string;
  data: Record<string, unknown>;
  updatedAt: number;
}

export interface Realm {
  info: RealmInfo;

  session: () => Promise<Session | null>;
  onSession: (fn: (s: Session | null) => void) => () => void;
  signUp: (o: { email: string; password: string; username: string; displayName: string }) => Promise<{ confirmEmail: boolean }>;
  /** Sends the code that confirms a new address once more. */
  resend: (email: string) => Promise<void>;
  /** Confirms a new address and signs in. The names are those just typed to sign up, if that was here and now. */
  confirm: (o: { email: string; password: string; code: string; username?: string; displayName?: string }) => Promise<void>;
  /** Fails with the code `email_not_confirmed` while the address waits for its letter to be answered. */
  signIn: (o: { email: string; password: string }) => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  /** Sets a new password, signs out every device and answers with the address. */
  redeem: (proof: Proof, password: string) => Promise<string>;
  deleteAccount: () => Promise<void>;
  usernameFree: (name: string) => Promise<boolean>;

  profile: (username: string) => Promise<Profile | null>;
  publish: (p: Profile) => Promise<void>;
  search: (q: string) => Promise<Person[]>;
  legends: (span: 'all' | 'week') => Promise<(Person & { score: number })[]>;
  upload: (kind: 'avatar' | 'banner', image: Blob) => Promise<string>;

  companions: () => Promise<{ friends: Person[]; incoming: Person[]; outgoing: Person[] }>;
  /** Ask, or accept when they asked first. */
  befriend: (id: string) => Promise<void>;
  unfriend: (id: string) => Promise<void>;
  block: (id: string) => Promise<void>;
  unblock: (id: string) => Promise<void>;
  blocked: () => Promise<Person[]>;

  rumours: () => Promise<Rumour[]>;
  announce: (r: Pick<Rumour, 'kind' | 'text' | 'podcast'>) => Promise<void>;

  wall: (profileId: string) => Promise<WallNote[]>;
  signWall: (profileId: string, text: string) => Promise<void>;

  boards: () => Promise<Board[]>;
  threads: (q: { board?: string; podcastId?: string; before?: number }) => Promise<Thread[]>;
  thread: (id: string) => Promise<{ thread: Thread; replies: Reply[] } | null>;
  openThread: (t: NewThread) => Promise<string>;
  reply: (thread: string, text: string) => Promise<void>;
  cheer: (kind: CheerKind, id: string, on: boolean) => Promise<void>;
  removePost: (kind: PostKind, id: string) => Promise<void>;
  report: (kind: PostKind, id: string, reason: string) => Promise<void>;
  watchThread: (id: string, fn: () => void) => () => void;

  reviews: (q: { podcastId?: string; author?: string }) => Promise<Review[]>;
  saveReview: (podcast: PodcastRef, stars: number, text: string) => Promise<void>;

  /**
   * What others may see: of one hero, with one show in it, or the favourites of everybody. Questlines are written like
   * any other record that syncs, so there is nothing here to save them with.
   */
  questlines: (q: { author?: string; podcastId?: string }) => Promise<SharedQuestline[]>;
  questline: (id: string) => Promise<SharedQuestline | null>;

  conversations: () => Promise<Conversation[]>;
  messages: (conversation: string) => Promise<Message[]>;
  send: (conversation: string, text: string) => Promise<void>;
  converse: (people: string[], name?: string) => Promise<string>;
  markRead: (conversation: string) => Promise<void>;
  /** Fires when a raven arrives anywhere, or something else needs the hero's attention. */
  watchRavens: (fn: () => void) => () => void;
  /** Have every watcher look again, in case a bell was missed. */
  ring?: () => void;

  push?: (rows: SyncRow[]) => Promise<void>;
  pull?: (cursor: number) => Promise<{ rows: SyncRow[]; cursor: number; more: boolean }>;
  feedText?: (url: string) => Promise<string>;
  /** Listen together: everyone round the fire follows the same track. */
  camp?: (conversation: string, on: { state: (s: CampState) => void; people: (names: string[]) => void }) => Promise<Camp>;
}

export interface CampState {
  host: string;
  hostName: string;
  track: Track;
  position: number;
  playing: boolean;
  speed: number;
}

export interface Camp {
  tell: (s: CampState) => void;
  leave: () => void;
}

export const BOARDS: Omit<Board, 'threads' | 'lastAt'>[] = [
  { id: 'hearth', name: 'By the Hearth', plain: 'General chat', blurb: 'Pull up a chair. Anything goes, within reason and the fire code.', icon: 'campfire' },
  { id: 'seeking', name: 'Seeking a Quest', plain: 'Recommendations wanted', blurb: 'Describe the itch. Someone here has the tale that scratches it.', icon: 'direction-signs' },
  { id: 'tales', name: 'Tales Worth Telling', plain: 'Podcasts to share', blurb: 'Finished something wonderful? Paste the link and tell the room.', icon: 'megaphone' },
  { id: 'theories', name: 'The Red String Room', plain: 'Theories and spoilers', blurb: 'Speculation, evidence and unwell diagrams. Expect wards on everything.', icon: 'spider-web' },
  { id: 'table', name: 'The Gaming Table', plain: 'Actual play and tabletop', blurb: 'For people who listen to dice.', icon: 'dice-twenty-faces-twenty' },
  { id: 'makers', name: "The Bards' Workshop", plain: 'Making podcasts', blurb: 'Writers, actors and sound designers trading secrets.', icon: 'quill-ink' },
  { id: 'guildhall', name: 'The Guildhall', plain: 'Help and ideas for Jaskier', blurb: 'Bugs, wishes and complaints about the stew.', icon: 'castle' },
];

export const RULES = [
  'Be kind. Disagree with the theory, never the person.',
  'Ward your spoilers. Put ||double bars|| around anything that gives a story away.',
  'No hatred, harassment, threats or sexual content. No exceptions for characters in stories.',
  'Share links to podcasts, never pirated copies of them.',
  'Keep private things private, yours and other people’s.',
];
