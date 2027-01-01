import { db, getKV, setKV, type StoredEpisode } from './db';
import type { ParsedFeed } from './feedParser';
import type { Guild } from './guilds';
import { fetchJson, fetchText, isNative } from './http';
import type { Episode, Podcast, PodcastRef, Track } from './types';
import { b64url, episodeId, excerpt, podcastGuid, toPlain } from './util';

/** A show as it appears on a board, before its feed has been opened. */
export interface Listing {
  /** Stable, shareable reference: a<appleId> or f<base64url feed url>. */
  ref: string;
  id?: string;
  appleId?: number;
  feedUrl?: string;
  title: string;
  author: string;
  artwork: string;
  genres: string[];
  tags?: string[];
  blurb?: string;
  note?: string;
  episodeCount?: number;
  hours?: number;
  lastEpisodeAt?: number;
  firstEpisodeAt?: number;
  complete?: boolean;
  serial?: boolean;
  keywords?: Record<string, number>;
  cors?: boolean;
}

export interface Catalog {
  builtAt: number;
  shows: Listing[];
}

export const SITE = 'https://trisadox.github.io/jaskier/';

export const refOf = (p: { appleId?: number; feedUrl?: string }) => (p.appleId ? `a${p.appleId}` : `f${b64url.encode(p.feedUrl ?? '')}`);

export const toRef = (p: Podcast | (Listing & { id: string; feedUrl: string })): PodcastRef => ({
  id: p.id,
  title: p.title,
  author: p.author,
  artwork: p.artwork,
  feedUrl: p.feedUrl,
  appleId: p.appleId,
});

export const toListing = (p: Podcast): Listing => ({
  ref: refOf(p),
  id: p.id,
  appleId: p.appleId,
  feedUrl: p.feedUrl,
  title: p.title,
  author: p.author,
  artwork: p.artwork,
  genres: p.genres,
  tags: p.tags,
  blurb: excerpt(p.description, 220),
  episodeCount: p.episodeCount,
  lastEpisodeAt: p.lastEpisodeAt,
  complete: p.complete,
  serial: p.serial,
  keywords: p.keywords,
});

/* --------------------------------------------------------------- catalogue */

let catalogOnce: Promise<Catalog> | undefined;
const asset = (path: string) => new URL(path, document.baseURI).href;

export function loadCatalog(): Promise<Catalog> {
  catalogOnce ??= (async () => {
    const sources = isNative ? [`${SITE}catalog/index.json`, asset('catalog/index.json')] : [asset('catalog/index.json')];
    for (const url of sources) {
      try {
        const c = await fetchJson<Catalog>(url, 9000);
        if (c.shows?.length) return c;
      } catch {
        /* try the next source */
      }
    }
    catalogOnce = undefined;
    return { builtAt: 0, shows: [] };
  })();
  return catalogOnce;
}

/** The website carries the catalogue; the app asks there for whatever is not built in. */
export const inCatalog = (path: string) => (isNative ? `${SITE}catalog/${path}` : asset(`catalog/${path}`));

async function catalogShow(id: string): Promise<ParsedFeed | undefined> {
  try {
    return await fetchJson<ParsedFeed>(inCatalog(`shows/${id}.json`), 15000);
  } catch {
    return undefined;
  }
}

/* --------------------------------------------------------- Apple directory */

interface AppleShow {
  wrapperType?: string;
  kind?: string;
  collectionId: number;
  collectionName: string;
  artistName?: string;
  feedUrl?: string;
  artworkUrl600?: string;
  artworkUrl100?: string;
  genres?: string[];
  trackCount?: number;
  releaseDate?: string;
  collectionExplicitness?: string;
}

interface AppleEpisode {
  kind: string;
  trackId: number;
  trackName: string;
  episodeGuid?: string;
  episodeUrl?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  description?: string;
  episodeFileExtension?: string;
  episodeContentType?: string;
  trackViewUrl?: string;
}

const fromApple = (r: AppleShow): Listing => ({
  ref: `a${r.collectionId}`,
  id: r.feedUrl ? podcastGuid(r.feedUrl) : undefined,
  appleId: r.collectionId,
  feedUrl: r.feedUrl,
  title: r.collectionName,
  author: r.artistName ?? '',
  artwork: r.artworkUrl600 ?? r.artworkUrl100 ?? '',
  genres: (r.genres ?? []).filter((g) => g !== 'Podcasts'),
  episodeCount: r.trackCount,
  lastEpisodeAt: r.releaseDate ? Date.parse(r.releaseDate) : undefined,
});

const searchCache = new Map<string, Listing[]>();

const fold = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export async function searchPodcasts(term: string, country = 'US'): Promise<Listing[]> {
  const q = term.trim();
  if (!q) return [];
  const key = `${country}|${q.toLowerCase()}`;
  const hit = searchCache.get(key);
  if (hit) return hit;

  const needle = fold(q);
  const local = (await loadCatalog()).shows.filter(
    (s) => fold(s.title).includes(needle) || fold(s.author).includes(needle) || s.tags?.some((t) => fold(t) === needle),
  );
  const remote = await fetchJson<{ results: AppleShow[] }>(
    `https://itunes.apple.com/search?media=podcast&limit=40&country=${country}&term=${encodeURIComponent(q)}`,
  ).then(
    (r) => r.results.filter((x) => x.feedUrl).map(fromApple),
    (e: unknown) => {
      if (local.length) return [];
      throw e;
    },
  );

  const seen = new Set<string>();
  const curated = new Map((await loadCatalog()).shows.map((s) => [s.ref, s]));
  const merged = [...local.filter((s) => fold(s.title).startsWith(needle)), ...remote, ...local]
    .map((s) => curated.get(s.ref) ?? s)
    .filter((s) => !seen.has(s.ref) && seen.add(s.ref));
  searchCache.set(key, merged);
  return merged;
}

interface ChartEntry {
  id: { attributes: { 'im:id': string } };
  'im:name': { label: string };
  'im:artist'?: { label: string };
  'im:image'?: { label: string }[];
  summary?: { label: string };
  category?: { attributes: { label: string } };
}

const CHART_TTL = 6 * 3600e3;

export async function chart(genre: number, country = 'US', limit = 60): Promise<Listing[]> {
  const key = `chart:${country}:${genre}`;
  const cached = await getKV<{ at: number; items: Listing[] } | null>(key, null);
  if (cached && Date.now() - cached.at < CHART_TTL) return cached.items;
  try {
    const r = await fetchJson<{ feed: { entry?: ChartEntry | ChartEntry[] } }>(
      `https://itunes.apple.com/${country.toLowerCase()}/rss/toppodcasts/limit=${limit}/genre=${genre}/json`,
    );
    const entries = r.feed.entry ? (Array.isArray(r.feed.entry) ? r.feed.entry : [r.feed.entry]) : [];
    const items = entries.map(
      (e): Listing => ({
        ref: `a${e.id.attributes['im:id']}`,
        appleId: Number(e.id.attributes['im:id']),
        title: e['im:name'].label,
        author: e['im:artist']?.label ?? '',
        artwork: (e['im:image']?.at(-1)?.label ?? '').replace(/\/\d+x\d+(bb)?[^/]*$/, '/600x600bb.jpg'),
        genres: e.category ? [e.category.attributes.label] : [],
        blurb: excerpt(e.summary?.label ?? '', 220),
      }),
    );
    if (items.length) await setKV(key, { at: Date.now(), items });
    return items;
  } catch (e) {
    if (cached) return cached.items;
    throw e;
  }
}

/** Everything pinned in one corner of the board: curated shows first, then the charts. */
export async function guildListings(guild: Guild, country = 'US'): Promise<Listing[]> {
  const catalog = await loadCatalog();
  const curated = catalog.shows.filter((s) => s.tags?.some((t) => guild.tags.includes(t)));
  const byRef = new Map(catalog.shows.map((s) => [s.ref, s]));
  const charts = await Promise.all(guild.genres.map((g) => chart(g, country).catch(() => [] as Listing[])));
  if (!guild.genres.length && guild.term) charts.push(await searchPodcasts(guild.term, country).catch(() => []));
  const seen = new Set<string>();
  const mixed: Listing[] = [];
  const top = charts.flat();
  for (let i = 0; i < Math.max(curated.length, top.length); i++) for (const s of [curated[i], top[i]]) if (s) mixed.push(byRef.get(s.ref) ?? s);
  return mixed.filter((s) => !seen.has(s.ref) && seen.add(s.ref));
}

/* ----------------------------------------------------------- opening shows */

type FeedProxy = (url: string) => Promise<string>;
let proxy: FeedProxy | undefined;
/** A cloud realm can lend its own feed proxy to the browser version. */
export const setFeedProxy = (p: FeedProxy | undefined) => {
  proxy = p;
};

let worker: Worker | undefined;
let seq = 0;
const waiting = new Map<number, { ok: (f: ParsedFeed) => void; fail: (e: Error) => void }>();

async function parse(xml: string, feedUrl: string): Promise<ParsedFeed> {
  if (typeof Worker === 'undefined') return (await import('./feedParser')).parseFeed(xml, feedUrl);
  if (!worker) {
    worker = new Worker(new URL('./feed.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ n: number; feed?: ParsedFeed; error?: string }>) => {
      const w = waiting.get(e.data.n);
      waiting.delete(e.data.n);
      if (e.data.feed) w?.ok(e.data.feed);
      else w?.fail(new Error(e.data.error ?? 'The feed could not be read.'));
    };
    worker.onerror = () => {
      for (const w of waiting.values()) w.fail(new Error('The feed could not be read.'));
      waiting.clear();
      worker = undefined;
    };
  }
  const n = ++seq;
  return new Promise((ok, fail) => {
    waiting.set(n, { ok, fail });
    worker!.postMessage({ n, xml, feedUrl });
  });
}

async function appleLookup(appleId: number, episodes: number): Promise<{ show?: AppleShow; episodes: AppleEpisode[] }> {
  const r = await fetchJson<{ results: (AppleShow | AppleEpisode)[] }>(
    `https://itunes.apple.com/lookup?id=${appleId}${episodes ? `&entity=podcastEpisode&limit=${episodes}` : ''}`,
  );
  return {
    show: r.results.find((x) => x.kind === 'podcast') as AppleShow | undefined,
    episodes: r.results.filter((x) => x.kind === 'podcast-episode') as AppleEpisode[],
  };
}

const fromAppleEpisode = (e: AppleEpisode, podcastId: string): StoredEpisode | undefined =>
  e.episodeUrl
    ? {
        id: episodeId(podcastId, e.episodeGuid || e.episodeUrl),
        podcastId,
        guid: e.episodeGuid || e.episodeUrl,
        title: e.trackName,
        summary: excerpt(toPlain(e.description ?? ''), 320),
        html: e.description?.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>'),
        publishedAt: Date.parse(e.releaseDate ?? '') || 0,
        duration: Math.round((e.trackTimeMillis ?? 0) / 1000),
        audioUrl: e.episodeUrl,
        kind: /\b(trailer|teaser)\b/i.test(e.trackName) && (e.trackTimeMillis ?? 0) < 420000 ? 'trailer' : 'full',
        link: e.trackViewUrl,
      }
    : undefined;

/** Find (but do not fully load) a show from a shared reference. */
export async function resolveShow(ref: string): Promise<Podcast> {
  const appleId = /^a\d+$/.test(ref) ? Number(ref.slice(1)) : undefined;
  const feedUrl = ref.startsWith('f') ? b64url.decode(ref.slice(1)) : undefined;
  const uuid = /^[0-9a-f]{8}-/.test(ref) ? ref : undefined;
  if (!appleId && !uuid && !/^https?:\/\//i.test(feedUrl ?? '')) throw new Error('This notice is unreadable. The link may be broken.');

  const known = uuid
    ? await db.podcasts.get(uuid)
    : appleId
      ? await db.podcasts.where('appleId').equals(appleId).first()
      : await db.podcasts.get(podcastGuid(feedUrl!));
  if (known) return known;

  const listed = (await loadCatalog()).shows.find((s) => s.ref === ref || s.id === (uuid ?? (feedUrl && podcastGuid(feedUrl))));
  if (listed?.id && listed.feedUrl) return listingToPodcast(listed);

  if (appleId) {
    const { show } = await appleLookup(appleId, 0);
    if (!show?.feedUrl) throw new Error('This show does not publish an open feed, so no podcast app can play it.');
    return listingToPodcast(fromApple(show));
  }
  if (feedUrl) return { id: podcastGuid(feedUrl), feedUrl, title: '', author: '', description: '', artwork: '', genres: [] };
  throw new Error('That show is not on this device yet.');
}

export const listingToPodcast = (l: Listing): Podcast => ({
  id: l.id ?? podcastGuid(l.feedUrl!),
  appleId: l.appleId,
  feedUrl: l.feedUrl!,
  title: l.title,
  author: l.author,
  description: l.blurb ?? '',
  artwork: l.artwork,
  genres: l.genres,
  tags: l.tags,
  episodeCount: l.episodeCount,
  lastEpisodeAt: l.lastEpisodeAt,
  complete: l.complete,
  serial: l.serial,
  keywords: l.keywords,
});

const FRESH = 20 * 60e3;
const inFlight = new Map<string, Promise<Podcast>>();

/** Load or refresh a show and its episodes into the local database. */
export function refreshShow(show: Podcast, force = false): Promise<Podcast> {
  const running = inFlight.get(show.id);
  if (running) return running;
  const job = doRefresh(show, force).finally(() => inFlight.delete(show.id));
  inFlight.set(show.id, job);
  return job;
}

async function doRefresh(show: Podcast, force: boolean): Promise<Podcast> {
  const have = await db.podcasts.get(show.id);
  if (!force && have?.fetchedAt && Date.now() - have.fetchedAt < FRESH) return have;
  const listed = (await loadCatalog()).shows.find((s) => s.id === show.id);

  let feed: ParsedFeed | undefined;
  let etag: string | undefined;
  let lastModified: string | undefined;
  let failure: Error | undefined;

  const direct = async () => {
    const r = await fetchText(show.feedUrl, { timeout: 25000, etag: have?.etag, lastModified: have?.lastModified });
    if (r.status === 304) return;
    if (r.status >= 400) throw new Error(`The feed answered ${r.status}.`);
    feed = await parse(r.body, show.feedUrl);
    feed.podcast.source = 'feed';
    etag = r.etag;
    lastModified = r.lastModified;
  };
  const attempt = async (job: () => Promise<void>) => {
    if (feed) return;
    try {
      await job();
    } catch (e) {
      failure = e as Error;
    }
  };

  if (isNative) {
    try {
      await direct();
      if (!feed && have) {
        await db.podcasts.update(show.id, { fetchedAt: Date.now() });
        return (await db.podcasts.get(show.id))!;
      }
    } catch (e) {
      failure = e as Error;
    }
  } else {
    if (listed?.cors !== false) await attempt(direct);
    await attempt(async () => {
      if (!proxy) return;
      feed = await parse(await proxy(show.feedUrl), show.feedUrl);
      feed.podcast.source = 'proxy';
    });
  }
  if (!feed && listed) feed = await catalogShow(show.id);
  const complete = !!feed;

  // Browsers cannot read every host's feed. Apple's directory fills in the newest chapters.
  if ((!feed || feed.podcast.source === 'catalog') && (show.appleId ?? listed?.appleId)) {
    await (async () => {
      const got = await appleLookup((show.appleId ?? listed?.appleId)!, complete ? 25 : 200);
      const extra = got.episodes.map((e) => fromAppleEpisode(e, show.id)).filter((e): e is StoredEpisode => !!e);
      if (feed) {
        const ids = new Set(feed.episodes.map((e) => e.id));
        feed.episodes.unshift(...extra.filter((e) => !ids.has(e.id)));
      } else if (extra.length) {
        feed = {
          podcast: { ...show, ...(got.show ? listingToPodcast({ ...fromApple(got.show), blurb: show.description }) : {}), source: 'apple' },
          episodes: extra,
        };
        feed.podcast.partial = extra.length >= 195;
      }
    })().catch((e: Error) => {
      failure ??= e;
    });
  }

  if (!feed) {
    if (have) return have;
    throw failure ?? new Error('This show could not be reached.');
  }

  const merged: Podcast = {
    ...have,
    ...show,
    ...Object.fromEntries(Object.entries(feed.podcast).filter(([, v]) => v !== undefined && v !== '')),
    id: show.id,
    feedUrl: show.feedUrl,
    appleId: show.appleId ?? have?.appleId ?? listed?.appleId,
    tags: listed?.tags ?? show.tags,
    serial: feed.podcast.serial ?? listed?.serial,
    complete: feed.podcast.complete ?? listed?.complete,
    keywords: listed?.keywords ?? show.keywords,
    artwork: listed?.artwork || show.artwork || feed.podcast.artwork,
    episodeCount: feed.episodes.length,
    lastEpisodeAt: feed.episodes.reduce((m, e) => Math.max(m, e.publishedAt), 0),
    partial: feed.podcast.partial,
    etag,
    lastModified,
    fetchedAt: Date.now(),
  } as Podcast;

  const episodes = feed.episodes;
  await db.transaction('rw', db.podcasts, db.episodes, db.subs, async () => {
    await db.podcasts.put(merged);
    if (!merged.partial) {
      const keep = new Set(episodes.map((e) => e.id));
      const stale = (await db.episodes.where('podcastId').equals(show.id).primaryKeys()).filter((k) => !keep.has(k));
      if (stale.length && episodes.length) await db.episodes.bulkDelete(stale);
    }
    await db.episodes.bulkPut(episodes);
    const sub = await db.subs.get(show.id);
    if (sub && !sub.deleted) await db.subs.update(show.id, { podcast: slim(merged) });
  });
  return merged;
}

/** Trim a podcast down to what is worth syncing with a subscription. */
export function slim(p: Podcast): Podcast {
  const { etag: _e, lastModified: _l, fetchedAt: _f, people: _p, keywords: _k, source: _s, ...rest } = p;
  return { ...rest, description: excerpt(p.description, 400) };
}

export const toTrack = (e: Episode, p: Podcast): Track => ({
  id: e.id,
  podcastId: p.id,
  title: e.title,
  podcastTitle: p.title,
  artwork: e.image || p.artwork,
  audioUrl: e.audioUrl,
  duration: e.duration,
  publishedAt: e.publishedAt,
  kind: e.kind,
  season: e.season,
  number: e.number,
  genres: [...(p.tags ?? []), ...p.genres].slice(0, 6),
  chaptersUrl: e.chaptersUrl,
  transcripts: e.transcripts,
  appleId: p.appleId,
  feedUrl: p.feedUrl,
});

/** Story order: oldest first, letting season and episode numbers break ties on bulk-upload days. */
export function storyOrder<T extends Pick<Episode, 'publishedAt' | 'season' | 'number'>>(eps: readonly T[]): T[] {
  return eps.slice().sort((a, b) => {
    const dayA = Math.floor(a.publishedAt / 86400e3);
    const dayB = Math.floor(b.publishedAt / 86400e3);
    if (dayA !== dayB) return dayA - dayB;
    return (a.season ?? 0) - (b.season ?? 0) || (a.number ?? 0) - (b.number ?? 0) || a.publishedAt - b.publishedAt;
  });
}
