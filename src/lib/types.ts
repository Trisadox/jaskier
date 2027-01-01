export type Id = string;

/** Fields shared by every record that syncs between devices (last write wins on `updatedAt`). */
export interface Synced {
  id: Id;
  updatedAt: number;
  deleted?: boolean;
}

export interface Podcast {
  /** Podcast GUID: UUIDv5 of the feed URL, identical on every device and for every user. */
  id: Id;
  appleId?: number;
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  artwork: string;
  genres: string[];
  tags?: string[];
  language?: string;
  link?: string;
  explicit?: boolean;
  /** True when the show is meant to be heard in order from the first episode. */
  serial?: boolean;
  /** The show has told its whole story. */
  complete?: boolean;
  funding?: { url: string; text: string }[];
  people?: Person[];
  episodeCount?: number;
  lastEpisodeAt?: number;
  /** Only the most recent episodes could be loaded (browser fallback). */
  partial?: boolean;
  fetchedAt?: number;
  etag?: string;
  lastModified?: string;
  source?: 'catalog' | 'feed' | 'proxy' | 'apple';
  keywords?: Record<string, number>;
}

export interface Person {
  name: string;
  role?: string;
  img?: string;
  href?: string;
}

export type EpisodeKind = 'full' | 'trailer' | 'bonus';

export interface TranscriptRef {
  url: string;
  type: string;
  lang?: string;
}

export interface Episode {
  id: Id;
  podcastId: Id;
  guid: string;
  title: string;
  summary: string;
  html?: string;
  publishedAt: number;
  /** Seconds, 0 when the feed does not say. */
  duration: number;
  audioUrl: string;
  audioType?: string;
  bytes?: number;
  image?: string;
  season?: number;
  number?: number;
  kind: EpisodeKind;
  link?: string;
  chaptersUrl?: string;
  transcripts?: TranscriptRef[];
  explicit?: boolean;
}

/** Everything the player needs, self-contained so it survives without the feed being loaded. */
export interface Track {
  id: Id;
  podcastId: Id;
  title: string;
  podcastTitle: string;
  artwork: string;
  audioUrl: string;
  duration: number;
  publishedAt: number;
  kind: EpisodeKind;
  season?: number;
  number?: number;
  genres?: string[];
  chaptersUrl?: string;
  transcripts?: TranscriptRef[];
  appleId?: number;
  feedUrl?: string;
}

export interface EpisodeState extends Synced {
  podcastId: Id;
  position: number;
  duration: number;
  completed: boolean;
  completedAt?: number;
  plays: number;
  starred?: boolean;
  hidden?: boolean;
  lastPlayedAt?: number;
  track: Track;
}

export interface ShowSettings {
  speed?: number;
  trimSilence?: boolean;
  /** How much louder than it was recorded; 1 is unchanged. */
  volume?: number;
  /** Before version 0.4 the volume could only be doubled. */
  boost?: boolean;
  skipAds?: boolean;
  skipCredits?: boolean;
  skipIntro?: number;
  /** Seconds at the end of the show's own recording that this listener does without. */
  skipOutro?: number;
  /** Delete downloads once they were heard. */
  removeWhenDone?: boolean;
  notify?: boolean;
  /** Keep this many of the next unheard episodes downloaded (0 = off). */
  autoDownload?: number;
  order?: 'story' | 'newest';
}

export interface Subscription extends Synced {
  podcast: Podcast;
  acceptedAt: number;
  settings: ShowSettings;
  /** Episodes published after this moment show a "new" ribbon. */
  seenAt: number;
}

export interface Playlist extends Synced {
  name: string;
  icon: string;
  tracks: Track[];
  createdAt: number;
}

/** Shows gathered under one heading: a folder for oneself, and a curated list for whoever may see it. */
export interface Questline extends Synced {
  name: string;
  /** What holds it together, in the words of whoever made it. */
  about: string;
  icon: string;
  shows: QuestlineShow[];
  visibility: 'public' | 'companions' | 'private';
  createdAt: number;
}

export interface QuestlineShow {
  podcast: PodcastRef;
  /** Why it is in here. */
  note?: string;
}

export interface Bookmark extends Synced {
  episodeId: Id;
  podcastId: Id;
  time: number;
  note: string;
  createdAt: number;
  track: Track;
}

export interface QueueRecord extends Synced {
  tracks: Track[];
}

/** One device's listening for one local day. Per-device rows make merging conflict-free. */
export interface ListenDay extends Synced {
  day: string;
  device: string;
  seconds: number;
  /** Seconds of audio heard (more than `seconds` when speeding). */
  content: number;
  hours: number[];
  podcasts: Record<Id, number>;
  genres: Record<string, number>;
  finished: number;
}

export type LedgerKind =
  | 'listen'
  | 'episode'
  | 'show'
  | 'bounty'
  | 'badge'
  | 'event'
  | 'roll'
  | 'social'
  | 'journey'
  | 'spend'
  | 'welcome';

/** XP and coin ledger. Ids are deterministic so the same deed can never be rewarded twice. */
export interface LedgerEntry extends Synced {
  at: number;
  day: string;
  kind: LedgerKind;
  xp: number;
  coins: number;
  label: string;
  ref?: string;
}

export interface EarnedBadge extends Synced {
  badge: string;
  earnedAt: number;
  /** Set for completionist medallions. */
  podcast?: Pick<Podcast, 'id' | 'title' | 'artwork' | 'author' | 'appleId' | 'feedUrl'>;
  /** How many times the whole show has been finished. */
  tier?: number;
}

export interface OwnedItem extends Synced {
  item: string;
  acquiredAt: number;
}

export interface Crest {
  field: string;
  charge: string;
  tinctureA: string;
  tinctureB: string;
  tinctureC: string;
}

export type Avatar = { kind: 'crest'; crest: Crest } | { kind: 'image'; url: string };
export type Banner = { kind: 'scene'; id: string } | { kind: 'image'; url: string };

export type ShowcaseKind =
  | 'favourite'
  | 'completionist'
  | 'trophies'
  | 'review'
  | 'stats'
  | 'journey'
  | 'now'
  | 'ballad'
  | 'shelf'
  | 'moments'
  | 'companions'
  | 'heatmap';

export interface Showcase {
  id: string;
  kind: ShowcaseKind;
  title?: string;
  text?: string;
  podcasts?: PodcastRef[];
  badges?: string[];
  stats?: string[];
  reviewId?: string;
}

export interface PodcastRef {
  id: Id;
  title: string;
  author: string;
  artwork: string;
  feedUrl: string;
  appleId?: number;
}

export interface PublicBadge {
  badge: string;
  earnedAt: number;
  title?: string;
  artwork?: string;
  tier?: number;
}

export interface PublicStats {
  seconds: number;
  episodes: number;
  shows: number;
  accepted: number;
  streak: number;
  bestStreak: number;
  reviews: number;
  bounties: number;
  topGenres: string[];
  heatmap?: Record<string, number>;
  journey?: number;
}

export interface Profile {
  id: Id;
  username: string;
  displayName: string;
  title?: string;
  bio: string;
  heroClass: string;
  avatar: Avatar;
  banner: Banner;
  frame?: string;
  accent?: string;
  showcases: Showcase[];
  xp: number;
  badges: PublicBadge[];
  stats: PublicStats;
  nowPlaying?: { title: string; podcastTitle: string; artwork: string; podcast?: PodcastRef; at: number } | null;
  createdAt: number;
  updatedAt: number;
  /** Who may open the full profile. */
  visibility?: 'public' | 'companions' | 'private';
  /** Who may start a conversation. */
  ravens?: 'everyone' | 'companions';
  npc?: boolean;
}

export interface Settings {
  speed: number;
  trimSilence: boolean;
  volume: number;
  /** Leave out adverts that a host stitched into an episode. */
  skipAds: boolean;
  /** Stop where the story ends and the makers begin to speak about it. */
  skipCredits: boolean;
  skipBack: number;
  skipForward: number;
  autoAdvance: boolean;
  /** When a chapter ends and Up Next is empty, carry on with the next one from the same show. */
  autoContinue: boolean;
  theme: string;
  season: 'auto' | 'off' | string;
  plainNames: boolean;
  motion: 'full' | 'calm';
  sfx: boolean;
  spoilerWards: boolean;
  wifiOnly: boolean;
  notifyNew: boolean;
  checkEveryHours: number;
  country: string;
  removeWhenDone: boolean;
  /** Guilds chosen on arrival; they steer the main board. */
  tastes?: string[];
  dice?: string;
  /** The hero has agreed to the house rules. */
  rulesOk?: boolean;
  /** Asked about an account, the hero said not now. */
  signLater?: boolean;
}
