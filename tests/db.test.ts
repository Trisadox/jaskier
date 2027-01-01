import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { expect, it } from 'vitest';

it('turns the folders of version 0.3 into questlines', async () => {
  const old = new Dexie('jaskier');
  old.version(1).stores({ podcasts: 'id', subs: 'id, updatedAt', kv: 'key', outbox: 'key, at' });
  const sub = (id: string, folder?: string, deleted = false) => ({ id, folder, deleted, settings: {}, updatedAt: 5, podcast: { id, title: id, author: 'x', artwork: '', feedUrl: `https://example.com/${id}`, description: 'long' } });
  await old.table('subs').bulkAdd([sub('a', 'Bedtime'), sub('b', 'Bedtime'), sub('c', 'Long drives'), sub('d'), sub('e', 'Bedtime', true)]);
  await old.table('kv').bulkAdd([{ key: 'sync:user', value: 'hero-1' }, { key: 'sync:cursor', value: 99 }]);
  old.close();

  const { alive, db, getKV } = await import('../src/lib/db');
  const lists = alive(await db.questlines.toArray()).sort((a, b) => a.name.localeCompare(b.name));
  expect(lists.map((q) => [q.name, q.visibility, q.shows.map((s) => s.podcast.id)])).toEqual([
    ['Bedtime', 'private', ['a', 'b']],
    ['Long drives', 'private', ['c']],
  ]);
  // They have to reach the hero's other devices, and what those sent meanwhile has to be fetched once more.
  expect((await db.outbox.toArray()).map((o) => o.id).sort()).toEqual(lists.map((q) => q.id).sort());
  expect(await getKV('sync:cursor', -1)).toBe(0);
});
