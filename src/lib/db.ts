import Dexie, { type EntityTable } from 'dexie';
import type {
  Bookmark,
  EarnedBadge,
  Episode,
  EpisodeState,
  LedgerEntry,
  ListenDay,
  OwnedItem,
  Playlist,
  Podcast,
  QueueRecord,
  Subscription,
  Synced,
} from './types';
import type { Chapter } from './feedParser';
import { uid } from './util';

export interface KV {
  key: string;
  value: unknown;
  updatedAt: number;
}

export interface OutboxRow {
  key: string;
  collection: Collection | 'profile';
  id: string;
  at: number;
}

export interface DownloadRow {
  id: string;
  podcastId: string;
  status: 'queued' | 'running' | 'paused' | 'done' | 'failed';
  progress: number;
  bytes: number;
  total: number;
  at: number;
  blob?: Blob;
  reason?: string;
}

/** Social records owned by the on-device practice realm. */
export interface RealmRow {
  id: string;
  kind: string;
  parent?: string;
  at: number;
  data: unknown;
}

export type StoredEpisode = Episode & { chapters?: Chapter[] };

export const COLLECTIONS = [
  'subs',
  'states',
  'playlists',
  'bookmarks',
  'queue',
  'days',
  'ledger',
  'badges',
  'items',
] as const;
export type Collection = (typeof COLLECTIONS)[number];

interface CollectionMap {
  subs: Subscription;
  states: EpisodeState;
  playlists: Playlist;
  bookmarks: Bookmark;
  queue: QueueRecord;
  days: ListenDay;
  ledger: LedgerEntry;
  badges: EarnedBadge;
  items: OwnedItem;
}

class JaskierDB extends Dexie {
  podcasts!: EntityTable<Podcast, 'id'>;
  episodes!: EntityTable<StoredEpisode, 'id'>;
  subs!: EntityTable<Subscription, 'id'>;
  states!: EntityTable<EpisodeState, 'id'>;
  playlists!: EntityTable<Playlist, 'id'>;
  bookmarks!: EntityTable<Bookmark, 'id'>;
  queue!: EntityTable<QueueRecord, 'id'>;
  days!: EntityTable<ListenDay, 'id'>;
  ledger!: EntityTable<LedgerEntry, 'id'>;
  badges!: EntityTable<EarnedBadge, 'id'>;
  items!: EntityTable<OwnedItem, 'id'>;
  kv!: EntityTable<KV, 'key'>;
  outbox!: EntityTable<OutboxRow, 'key'>;
  downloads!: EntityTable<DownloadRow, 'id'>;
  slices!: EntityTable<{ id: string; at: number }, 'id'>;
  realm!: EntityTable<RealmRow, 'id'>;

  constructor() {
    super('jaskier');
    this.version(1).stores({
      podcasts: 'id, appleId, fetchedAt',
      episodes: 'id, podcastId, [podcastId+publishedAt]',
      subs: 'id, updatedAt',
      states: 'id, podcastId, updatedAt, lastPlayedAt, completedAt',
      playlists: 'id, updatedAt',
      bookmarks: 'id, episodeId, podcastId, createdAt',
      queue: 'id',
      days: 'id, day',
      ledger: 'id, day, kind, at',
      badges: 'id, badge, earnedAt',
      items: 'id, item',
      kv: 'key',
      outbox: 'key, at',
      downloads: 'id, podcastId, status',
      slices: 'id, at',
      realm: 'id, kind, [kind+parent], at',
    });
  }
}

export const db = new JaskierDB();

const table = <C extends Collection>(c: C) => db[c] as unknown as EntityTable<CollectionMap[C], 'id'>;

type Draft<T> = Omit<T, 'updatedAt'> & { updatedAt?: number };

/** Write synced records and queue them for the next sync in one transaction. */
export async function save<C extends Collection>(collection: C, ...records: Draft<CollectionMap[C]>[]): Promise<void> {
  if (!records.length) return;
  const now = Date.now();
  const rows = records.map((r) => ({ ...r, updatedAt: now }) as CollectionMap[C]);
  await db.transaction('rw', db[collection], db.outbox, async () => {
    await table(collection).bulkPut(rows);
    await db.outbox.bulkPut(rows.map((r) => ({ key: `${collection}|${(r as Synced).id}`, collection, id: (r as Synced).id, at: now })));
  });
}

/** Tombstone a record so the deletion reaches other devices. */
export async function erase(collection: Collection, id: string): Promise<void> {
  const row = await (db[collection] as EntityTable<Synced, 'id'>).get(id);
  if (row) await save(collection, { ...(row as unknown as Draft<CollectionMap[typeof collection]>), deleted: true });
}

export const alive = <T extends Synced>(rows: T[] | undefined): T[] => (rows ?? []).filter((r) => !r.deleted);

export async function getKV<T>(key: string, fallback: T): Promise<T> {
  const row = await db.kv.get(key);
  return row === undefined ? fallback : (row.value as T);
}

export async function setKV(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value, updatedAt: Date.now() });
}

let device: string | undefined;
export async function deviceId(): Promise<string> {
  if (device) return device;
  device = await getKV<string>('device', '');
  if (!device) {
    device = uid().slice(0, 8);
    await setKV('device', device);
  }
  return device;
}
