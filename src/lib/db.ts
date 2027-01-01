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
  Questline,
  QueueRecord,
  Subscription,
  Synced,
} from './types';
import type { Chapter } from './feedParser';
import { uid, uuid5 } from './util';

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
  'questlines',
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
  questlines: Questline;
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
  questlines!: EntityTable<Questline, 'id'>;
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
    this.version(2)
      .stores({ questlines: 'id, updatedAt' })
      .upgrade(async (tx) => {
        // Folders used to be a word in the settings of a show. Every device of a hero arrives at the same ids.
        const kv = tx.table<KV, string>('kv');
        const owner = String((await kv.get('sync:user'))?.value || (await kv.get('device'))?.value || uid());
        const now = Date.now();
        const folders = new Map<string, Questline>();
        for (const { deleted, folder: name, podcast: p } of (await tx.table<Subscription & { folder?: string }>('subs').toArray())) {
          if (deleted || !name) continue;
          const id = uuid5(`${owner}/${name}`, FOLDERS);
          const q = folders.get(id) ?? { id, name, about: '', icon: 'treasure-map', shows: [], visibility: 'private', createdAt: now, updatedAt: now };
          q.shows.push({ podcast: { id: p.id, title: p.title, author: p.author, artwork: p.artwork, feedUrl: p.feedUrl, appleId: p.appleId } });
          folders.set(id, q);
        }
        await tx.table('questlines').bulkPut([...folders.values()]);
        await tx.table('outbox').bulkPut([...folders.keys()].map((id) => ({ key: `questlines|${id}`, collection: 'questlines', id, at: now })));
        // Another device may have sent questlines already, which this one did not know what to do with.
        await kv.put({ key: 'sync:cursor', value: 0, updatedAt: now });
      });
  }
}

const FOLDERS = '6f1c2f0e-0c5b-4a43-9d0b-6b1f6a4b7a10';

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

/** Change a record as it is by now, which may not be what the page was drawn with. */
export async function alter<C extends Collection>(collection: C, id: string, how: (row: CollectionMap[C]) => Partial<CollectionMap[C]>): Promise<void> {
  await db.transaction('rw', db[collection], db.outbox, async () => {
    const row = await (db[collection] as unknown as EntityTable<Synced, 'id'>).get(id);
    if (row && !row.deleted) await save(collection, { ...(row as CollectionMap[C]), ...how(row as CollectionMap[C]) });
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
