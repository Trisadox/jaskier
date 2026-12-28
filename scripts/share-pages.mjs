// Gives every catalogue show a small static page, so links shared in chats and social media
// unfold with the show's own title and cover. People are sent on to the app at once.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { slugify } from '../src/lib/util.ts';

const dist = new URL('../dist/', import.meta.url);
const site = process.env.JASKIER_SITE ?? 'https://trisadox.github.io/jaskier/';
const { shows } = JSON.parse(await readFile(new URL('catalog/index.json', dist), 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

for (const s of shows) {
  const slug = `${slugify(s.title).slice(0, 60)}-${s.appleId}`;
  const dir = new URL(`p/${slug}/`, dist);
  await mkdir(dir, { recursive: true });
  const to = `../../#/podcast/${s.ref}`;
  const text = `${s.note ?? s.blurb ?? ''} ${s.episodeCount} chapters. Take up the quest on Jaskier.`;
  await writeFile(
    new URL('index.html', dir),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(s.title)} on Jaskier</title><meta name="description" content="${esc(text)}"><meta property="og:type" content="music.playlist"><meta property="og:site_name" content="Jaskier"><meta property="og:title" content="${esc(s.title)}"><meta property="og:description" content="${esc(text)}"><meta property="og:image" content="${esc(s.artwork)}"><meta property="og:url" content="${site}p/${slug}/"><meta name="twitter:card" content="summary"><link rel="icon" href="../../icons/icon-192.png"><link rel="canonical" href="${site}p/${slug}/"><meta http-equiv="refresh" content="0;url=${to}"></head><body style="background:#140d08;color:#f2e5ca;font:20px Georgia,serif;padding:12vh 8vw"><p><a style="color:#ffdc85" href="${to}">Take up the quest: ${esc(s.title)}</a></p></body></html>\n`,
  );
}
await writeFile(new URL('.nojekyll', dist), '');
console.log(`${shows.length} share pages`);