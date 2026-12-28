// Resolves data/shows.txt to Apple directory ids and writes data/shows.json.
// Existing matches are kept, so re-running only looks up new lines.
// Usage: node scripts/resolve-shows.mjs [--all]
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const redo = process.argv.includes('--all');
const norm = (s) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w && !['the', 'a', 'podcast', 'and', 'of'].includes(w)));
const overlap = (a, b) => {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
};
const FICTION = /fiction|drama|performing arts|games|comedy|kids|arts|leisure|society|history|books/i;

function score(show, hit) {
  const title = norm(hit.collectionName);
  const want = norm(show.title);
  let s = title === want ? 3 : title.startsWith(want) || want.startsWith(title) ? 2 : overlap(show.title, hit.collectionName) * 1.6;
  if (show.author) s += overlap(show.author, hit.artistName) + (norm(hit.artistName).includes(norm(show.author)) ? 0.8 : 0);
  if (FICTION.test((hit.genres ?? []).join(' '))) s += 0.35;
  if (/fiction|drama/i.test((hit.genres ?? []).join(' '))) s += 0.35;
  if (!hit.feedUrl) s -= 2;
  s += Math.min(0.3, (hit.trackCount ?? 0) / 300);
  return s;
}

const lines = (await readFile(new URL('data/shows.txt', root), 'utf8')).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
const wanted = lines.map((l) => {
  const [title, author, tags, note] = l.split('|').map((x) => x.trim());
  return { title, author, tags: tags.split(',').map((t) => t.trim()).filter(Boolean), note: note || undefined };
});

let known = [];
try {
  known = JSON.parse(await readFile(new URL('data/shows.json', root), 'utf8'));
} catch {}
const byTitle = new Map(known.map((k) => [k.query ?? k.title, k]));

const out = [];
const doubtful = [];
for (const show of wanted) {
  const old = byTitle.get(show.title);
  if (old && !redo) {
    out.push({ ...old, tags: show.tags, note: show.note });
    continue;
  }
  let hits = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(`https://itunes.apple.com/search?media=podcast&limit=12&country=US&term=${encodeURIComponent(show.title)}`);
      if (r.ok) {
        hits = (await r.json()).results;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 15000 * (attempt + 1)));
  }
  const best = hits.map((h) => ({ h, s: score(show, h) })).sort((a, b) => b.s - a.s)[0];
  await new Promise((r) => setTimeout(r, 2600));
  if (!best || best.s < 1.5) {
    doubtful.push(`MISSING  ${show.title} (${show.author})  best=${best?.h.collectionName ?? '-'} / ${best?.h.artistName ?? '-'} ${best?.s.toFixed(2) ?? ''}`);
    continue;
  }
  if (best.s < 2.6) doubtful.push(`CHECK    ${show.title} (${show.author})  ->  ${best.h.collectionName} / ${best.h.artistName}  ${best.s.toFixed(2)}`);
  out.push({ query: show.title, appleId: best.h.collectionId, title: best.h.collectionName, author: best.h.artistName, tags: show.tags, note: show.note });
}
await writeFile(new URL('data/shows.json', root), `${JSON.stringify(out, null, 1)}\n`);
console.log(`resolved ${out.length}/${wanted.length}`);
console.log(doubtful.join('\n'));
