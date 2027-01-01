import { deed } from '../game/engine';
import { briefNative, careChanged, packAhead } from '../player/store';
import { complain, say } from '../ui/store';
import { alive, db, erase, save } from './db';
import { type Listing, listingToPodcast, refreshShow, resolveShow, slim } from './directory';
import { readOpml } from './formats';
import type { Podcast, ShowSettings, Subscription } from './types';
import { debounce, pool } from './util';

const briefSoon = debounce(() => void briefNative().catch(() => undefined), 2500);
export { briefSoon };

export async function accept(podcast: Podcast, opts: { quiet?: boolean } = {}): Promise<void> {
  const old = await db.subs.get(podcast.id);
  await save('subs', {
    id: podcast.id,
    podcast: slim(podcast),
    acceptedAt: Date.now(),
    settings: old?.settings ?? {},
    seenAt: Date.now(),
    deleted: false,
  });
  await deed('accept', podcast.id, `Accepted ${podcast.title}`);
  if (!opts.quiet) say('Quest accepted', podcast.title, 'wax-seal');
  briefSoon();
  void refreshShow(podcast).catch(() => undefined);
}

export async function abandon(id: string): Promise<void> {
  await erase('subs', id);
  briefSoon();
}

export async function acceptListing(l: Listing): Promise<void> {
  try {
    await accept(l.feedUrl ? listingToPodcast(l) : await resolveShow(l.ref));
  } catch (e) {
    complain('That quest could not be accepted', e);
  }
}

export async function tuneShow(id: string, patch: Partial<Subscription> & { settings?: ShowSettings }): Promise<void> {
  const sub = await db.subs.get(id);
  if (!sub) return;
  await save('subs', { ...sub, ...patch, settings: { ...sub.settings, ...patch.settings } });
  briefSoon();
  void careChanged();
  if (patch.settings?.autoDownload) void packAhead(id);
}

/** Refresh every accepted show, oldest news first, without hammering anyone's server. */
export async function refreshAll(force = false): Promise<number> {
  const subs = alive(await db.subs.toArray());
  const before = new Map(subs.map((s) => [s.id, s.podcast.lastEpisodeAt ?? 0]));
  let fresh = 0;
  await pool(subs, 4, async (s) => {
    const p = await refreshShow((await db.podcasts.get(s.id)) ?? s.podcast, force);
    if ((p.lastEpisodeAt ?? 0) > (before.get(s.id) ?? 0)) fresh++;
    await packAhead(s.id);
  });
  briefSoon();
  return fresh;
}

export async function importOpml(xml: string, onProgress?: (done: number, total: number) => void): Promise<{ added: number; failed: string[] }> {
  const rows = readOpml(xml);
  if (!rows.length) throw new Error('No podcast links were found in that file.');
  const have = new Set(alive(await db.subs.toArray()).map((s) => s.podcast.feedUrl));
  const failed: string[] = [];
  let added = 0;
  let done = 0;
  const { podcastGuid } = await import('./util');
  await pool(rows, 5, async (row) => {
    if (!have.has(row.feedUrl)) {
      const stub: Podcast = { id: podcastGuid(row.feedUrl), feedUrl: row.feedUrl, title: row.title, author: '', description: '', artwork: '', genres: [] };
      let podcast = stub;
      try {
        podcast = await refreshShow(stub);
      } catch {
        failed.push(row.title);
      }
      await accept(podcast, { quiet: true });
      added++;
    }
    onProgress?.(++done, rows.length);
  });
  return { added, failed };
}
