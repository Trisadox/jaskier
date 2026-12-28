// Builds public/catalog from data/shows.json: one index plus one full back catalogue per show.
// Runs daily in GitHub Actions so the static website can open feeds that browsers may not read directly.
// Usage: node scripts/build-catalog.mjs [--limit 10]
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { parseFeed } from '../src/lib/feedParser.ts';
import { keywordWeights } from '../src/lib/recs.ts';
import { excerpt, podcastGuid } from '../src/lib/util.ts';

const root = new URL('../', import.meta.url);
const outDir = new URL('public/catalog/', root);
const LIVE = process.env.JASKIER_SITE ?? 'https://trisadox.github.io/jaskier/';
const UA = 'Jaskier/0.1 (+https://github.com/Trisadox/jaskier) podcast catalogue';
const NOTES_MAX = 3500;
const limitArg = process.argv.indexOf('--limit');

let seeds = JSON.parse(await readFile(new URL('data/shows.json', root), 'utf8'));
if (limitArg > 0) seeds = seeds.slice(0, Number(process.argv[limitArg + 1]));

const get = async (url, headers = {}, tries = 3) => {
  let error;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(45000) });
      if (r.ok) return r;
      error = new Error(`HTTP ${r.status}`);
    } catch (e) {
      error = e;
    }
    await new Promise((r) => setTimeout(r, 2500 * (i + 1)));
  }
  throw error;
};

const apple = new Map();
for (let i = 0; i < seeds.length; i += 80) {
  const ids = seeds.slice(i, i + 80).map((s) => s.appleId);
  const { results } = await (await get(`https://itunes.apple.com/lookup?id=${ids.join(',')}`)).json();
  for (const r of results) apple.set(r.collectionId, r);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(new URL('shows/', outDir), { recursive: true });

const clip = (html) => {
  if (!html || html.length <= NOTES_MAX) return html;
  const cut = html.slice(0, NOTES_MAX);
  return cut.slice(0, Math.max(cut.lastIndexOf('>') + 1, cut.lastIndexOf(' ')));
};

const shows = [];
const problems = [];

async function build(seed) {
  const a = apple.get(seed.appleId);
  if (!a?.feedUrl) throw new Error('no open feed in the Apple directory');
  const id = podcastGuid(a.feedUrl);
  let feed;
  let cors = false;
  try {
    const r = await get(a.feedUrl, { origin: new URL(LIVE).origin });
    cors = ['*', new URL(LIVE).origin].includes(r.headers.get('access-control-allow-origin'));
    feed = parseFeed(await r.text(), a.feedUrl);
  } catch (e) {
    problems.push(`${seed.title}: ${e.message}; reusing the published copy`);
    feed = await (await get(`${LIVE}catalog/shows/${id}.json`, {}, 1)).json();
  }
  const full = feed.episodes.filter((e) => e.kind === 'full');
  const recent = full.slice(0, 40);
  const listing = {
    ref: `a${seed.appleId}`,
    id,
    appleId: seed.appleId,
    feedUrl: a.feedUrl,
    title: a.collectionName ?? feed.podcast.title,
    author: a.artistName ?? feed.podcast.author,
    artwork: a.artworkUrl600 ?? feed.podcast.artwork,
    genres: (a.genres ?? feed.podcast.genres).filter((g) => g !== 'Podcasts'),
    tags: seed.tags,
    note: seed.note,
    blurb: excerpt(feed.podcast.description, 320),
    episodeCount: full.length || feed.episodes.length,
    hours: Math.round(full.reduce((t, e) => t + e.duration, 0) / 360) / 10,
    lastEpisodeAt: feed.episodes[0]?.publishedAt,
    firstEpisodeAt: feed.episodes.at(-1)?.publishedAt,
    complete: seed.tags.includes('complete') || feed.podcast.complete || undefined,
    serial: feed.podcast.serial,
    keywords: keywordWeights([
      { text: feed.podcast.title, weight: 0.4 },
      { text: feed.podcast.description, weight: 1.4 },
      { text: seed.note ?? '', weight: 1.4 },
      ...recent.map((e) => ({ text: `${e.title} ${e.summary}`, weight: 0.35 })),
    ]),
    cors,
  };
  shows.push(listing);
  const podcast = { ...feed.podcast, id, appleId: seed.appleId, title: listing.title, author: listing.author, artwork: listing.artwork, tags: seed.tags, source: 'catalog' };
  const episodes = feed.episodes.map((e) => ({ ...e, html: clip(e.html) }));
  await writeFile(new URL(`shows/${id}.json`, outDir), JSON.stringify({ podcast, episodes }));
}

let next = 0;
await Promise.all(
  Array.from({ length: 10 }, async () => {
    while (next < seeds.length) {
      const seed = seeds[next++];
      await build(seed).catch((e) => problems.push(`${seed.title}: skipped, ${e.message}`));
    }
  }),
);

const order = new Map(seeds.map((s, i) => [s.appleId, i]));
shows.sort((a, b) => order.get(a.appleId) - order.get(b.appleId));
if (shows.length < seeds.length * 0.6) throw new Error(`only ${shows.length} of ${seeds.length} shows could be built`);
await writeFile(new URL('index.json', outDir), JSON.stringify({ builtAt: Date.now(), shows }));
console.log(`built ${shows.length}/${seeds.length} shows, ${shows.reduce((t, s) => t + s.episodeCount, 0)} chapters, ${shows.filter((s) => !s.cors).length} closed to browsers`);
if (problems.length) console.log(problems.join('\n'));
