/**
 * The scribe listens to the last minutes of the chapters in the catalogue and notes where each story ends and the
 * credits begin. The app reads the notes as catalog/marks/<podcast>.json and can stop there.
 *
 *   node scripts/scribe/scribe.mjs --out marks [--show <podcast id>] [--minutes 60] [--drafts drafts]
 *
 * A note is [seconds from there to the end of the show, fingerprint], or 0 when there is nothing to leave out. Hosts
 * stitch different adverts into every download, so a time would not do. The fingerprint, which the player's scout looks
 * for, is made of three MP3 frames of the show itself and those are the same for everybody.
 *
 * It needs a Whisper model (WHISPER) and one or more llama.cpp servers with an instruction model (JUDGES). Where two
 * of them disagree the later end counts. See .github/workflows/scribe.yml for how it is run every night.
 *
 * With --drafts everything that was heard is kept, so that the notes can be written again after a change of the rules:
 * node scripts/scribe/scribe.mjs --out marks --drafts drafts --minutes 0
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Scout } from '../../src/lib/seams.ts';
import { decode, hear, openEar, quietest, RATE, tidy } from './ear.mjs';
import { awake, judge } from './judge.mjs';
import { agreed, decide, habits, isMeta, isRoll } from './rules.mjs';

const { values: options } = parseArgs({
  options: {
    out: { type: 'string', default: 'marks' },
    show: { type: 'string', multiple: true },
    minutes: { type: 'string', default: '60' },
    drafts: { type: 'string' },
    first: { type: 'string', default: '25' },
  },
});
const CATALOG = process.env.CATALOG ?? 'https://trisadox.github.io/jaskier/catalog/';
const JUDGES = (process.env.JUDGES ?? 'http://127.0.0.1:8099').split(',');
const AGENT = 'Jaskier/0.4 (podcast app; +https://trisadox.github.io/jaskier/)';
/** Its sponsors are made up, and part of the joke. */
const NEVER = new Set(['The Hidden Almanac']);
/** Seconds of the show's own ending to listen to: usually enough, and what is tried after that. */
const WINDOWS = [240, 660];
/** Adverts that may follow it or lie in between. */
const ADVERTS = 200;
const deadline = Date.now() + Number(options.minutes) * 60e3;

/* ------------------------------------------------------------- recordings */

async function get(url, range) {
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': AGENT, ...(range ? { range: `bytes=${range}` } : {}) }, signal: AbortSignal.timeout(180e3) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const total = Number(r.headers.get('content-range')?.split('/')[1] ?? r.headers.get('content-length') ?? 0);
      return { bytes: new Uint8Array(await r.arrayBuffer()), total, url: r.url, whole: r.status === 200 };
    } catch (e) {
      if (tries >= 2 || /HTTP 4/.test(e.message)) throw e;
      await new Promise((ok) => setTimeout(ok, 3000 * (tries + 1)));
    }
  }
}

/** The last seconds of a recording, with a scout that has read them. */
async function ending(episode, seconds) {
  const head = await get(episode.audioUrl, '0-65535');
  let file = head.bytes;
  const { total, url } = head;
  if (head.whole) return scan(file, 0, seconds);
  // Tags with a cover come first and can be large.
  let skip = 0;
  while (file[0] === 0x49 && file[1] === 0x44 && file[2] === 0x33) {
    const tag = 10 + ((file[6] << 21) | (file[7] << 14) | (file[8] << 7) | file[9]);
    skip += tag;
    file = tag + 8192 < file.length ? file.subarray(tag) : (await get(url, `${skip}-${skip + 65535}`)).bytes;
  }
  const scout = new Scout(skip);
  scout.feed(file);
  if (!(scout.start >= 0)) throw new Error('no MP3 sound found');
  const perSecond = scout.able ? (total - scout.start) / scout.length(total) : ((total - skip) / (episode.duration || 1800)) * 1.25;
  const from = Math.max(scout.start, total - Math.ceil(perSecond * (seconds + ADVERTS)));
  const tail = await get(url, `${from}-`);
  return scan(tail.bytes, from, seconds, scout);
}

/** `before` is a scout that has seen the start of the file. */
function scan(bytes, from, seconds, before) {
  const scout = new Scout(from, before?.start, before?.pace);
  scout.feed(bytes);
  scout.end();
  return { bytes, from, scout, seconds };
}

/** The parts of the ending that belong to the show, from the last `seconds` of it. */
function ownParts(tail, told) {
  const { scout } = tail;
  const end = scout.seconds;
  const start = scout.began;
  const inserts = scout.inserts(told).filter((s) => s.to > start);
  const parts = [];
  let left = tail.seconds;
  let to = end;
  for (const s of [...inserts].reverse().concat({ from: -1, to: start })) {
    const from = Math.max(s.to, to - left);
    if (to - from > 0.5) {
      parts.unshift({ from, to });
      left -= to - from;
    }
    to = s.from;
    if (left <= 0) break;
  }
  return parts;
}

/* ---------------------------------------------------------------- verdict */

const GAP = 0.6;

async function listen(show, episode, seconds) {
  const tail = await ending(episode, seconds);
  // Megaphone counts the adverts of the day in its feeds.
  const told = /megaphone/.test(episode.audioUrl) ? 0 : episode.duration;
  const parts = ownParts(tail, told);
  const sound = await decode(tail.bytes);
  const start = tail.scout.began;
  // One recording without the adverts, and the way back from a moment in it to one in the file.
  const pieces = parts.map((p) => sound.subarray(Math.max(0, Math.round((p.from - start) * RATE)), Math.round((p.to - start) * RATE)));
  const own = new Float32Array(pieces.reduce((n, p) => n + p.length + GAP * RATE, 0));
  const map = [];
  let at = 0;
  pieces.forEach((p, i) => {
    own.set(p, at);
    map.push({ at: at / RATE, from: parts[i].from, long: p.length / RATE });
    at += p.length + GAP * RATE;
  });
  const inFile = (t) => {
    const m = map.findLast((x) => x.at <= t) ?? map[0];
    return m.from + Math.min(m.long, t - m.at);
  };
  const lines = tidy(await hear(own, Number(process.env.THREADS) || undefined));
  if (lines.length < 2) return { lines: [], said: [] };
  // One after the other. Without a graphics card each of them needs the whole machine.
  const said = [];
  for (const server of JUDGES) said.push(await judge(server, show.title, episode.title, lines));
  // Whichever line it will be in the end, note where one would have to stop before it.
  const prints = fingerprints(tail);
  const end = parts.at(-1).to;
  lines.forEach((line, i) => {
    const before = i ? lines[i - 1].to : 0;
    // Just before the makers speak up, in the quietest moment around. Closing music stays in.
    const from = line.from - before > 3 ? line.from - 1.5 : Math.max(before - 0.6, line.from - 1.5);
    const cut = inFile(quietest(own, Math.max(0, from), line.from + 0.3));
    const print = prints.findLast((p) => p.at <= cut + 0.03);
    if (!print || print.at < cut - 5) return;
    line.left = Math.round(parts.reduce((t, p) => t + Math.max(0, Math.min(end, p.to) - Math.max(p.from, print.at)), 0) * 10) / 10;
    line.print = print.value;
  });
  return { lines, said };
}

/** The moments that can be found again: made of sound, not of a silence that may return, and the only ones of their kind. */
function fingerprints(tail) {
  const seen = new Map();
  const all = [];
  const scout = new Scout(tail.from, tail.scout.start, tail.scout.pace);
  scout.each = (at, value, loud) => {
    seen.set(value, (seen.get(value) ?? 0) + 1);
    if (loud) all.push({ at, value });
  };
  scout.feed(tail.bytes);
  scout.end();
  return all.filter((p) => seen.get(p.value) === 1);
}

async function draft(show, episode) {
  const heard = await listen(show, episode, WINDOWS[0]);
  if (!heard.lines.length) return heard;
  const at = agreed(heard.lines, heard.said);
  const silent = at < 0 && heard.lines.slice(-6).some((l) => isMeta(l.text) || isRoll(l.text));
  // The credits may be longer than what was listened to.
  return (at >= 0 && at < 4) || silent || heard.said.some((v) => v.end > 0 && v.end <= 4) ? listen(show, episode, WINDOWS[1]) : heard;
}

function note(chapter, usual) {
  const at = decide(chapter, usual);
  const line = chapter.lines[at];
  return line?.print && line.left >= 4 ? [line.left, line.print] : 0;
}
/* -------------------------------------------------------------- the round */

const store = (dir, id, value) => writeFileSync(join(dir, `${id}.json`), JSON.stringify(value));
const load = (dir, id) => (dir && existsSync(join(dir, `${id}.json`)) ? JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) : {});

mkdirSync(options.out, { recursive: true });
if (options.drafts) mkdirSync(options.drafts, { recursive: true });
if (Number(options.minutes)) await Promise.all([awake(JUDGES), openEar(process.env.WHISPER ?? 'ggml-large-v3-turbo-q5_0.bin', process.env.BACKEND ?? 'cpu')]);

const json = async (path) => JSON.parse(new TextDecoder().decode((await get(CATALOG + path)).bytes));
const catalog = (await json('index.json')).shows.filter((s) => s.id && (!options.show || options.show.includes(s.id)));
const shows = [];
for (const { id, title } of catalog) {
  const { episodes } = await json(`shows/${id}.json`).catch(() => ({ episodes: [] }));
  const { usual = [], marks = {} } = load(options.out, id);
  shows.push({ id, title, usual, marks, drafts: load(options.drafts, id), episodes: episodes.filter((e) => e.kind === 'full' && e.duration > 150).sort((a, b) => a.publishedAt - b.publishedAt) });
}

/** Writes a show's notes. With all drafts at hand its habits are learned anew, otherwise only when none are known. */
function publish(show) {
  if (options.drafts) store(options.drafts, show.id, show.drafts);
  const drafts = Object.entries(show.drafts);
  if (drafts.length >= 5 && (options.drafts || !show.usual.length)) show.usual = habits(drafts.map(([, d]) => d));
  for (const [id, d] of drafts) show.marks[id] = NEVER.has(show.title) ? 0 : note(d, show.usual);
  if (Object.keys(show.marks).length) store(options.out, show.id, { usual: show.usual, marks: show.marks });
}

// New chapters first, then the beginning of every show, because that is where people start, then the rest.
const jobs = shows.flatMap((show) =>
  show.episodes.map((episode, i) => ({
    show,
    episode,
    order: Date.now() - episode.publishedAt < 14 * 86400e3 ? 0 : i < Number(options.first) ? 1 : 2 + show.episodes.length / 1e6,
  })),
);
const todo = jobs.filter((j) => !j.show.drafts[j.episode.id] && (j.show.marks[j.episode.id] === undefined || (options.drafts && Number(options.minutes)))).sort((a, b) => a.order - b.order);
console.log(`${jobs.length} chapters of ${shows.length} shows, ${todo.length} still to be heard`);

const tally = { heard: 0, failed: 0 };
const dirty = new Set(options.drafts ? shows : []);
const flush = () => {
  for (const show of dirty) publish(show);
  dirty.clear();
};
const saving = setInterval(flush, 30e3);
const started = Date.now();

async function hand() {
  for (let job; Date.now() < deadline && (job = todo.shift()); ) {
    const { show, episode } = job;
    const began = Date.now();
    try {
      show.drafts[episode.id] = NEVER.has(show.title) ? { lines: [], said: [] } : await draft(show, episode);
      tally.heard++;
      dirty.add(show);
      if (process.env.CI) console.log(`${show.title}: ${episode.title}: ${((Date.now() - began) / 60e3).toFixed(1)} min`);
    } catch (e) {
      tally.failed++;
      console.warn(`${show.title}: ${episode.title}: ${e.message}`);
    }
    const n = tally.heard + tally.failed;
    if (n % 100 === 0) console.log(`${tally.heard} heard, ${tally.failed} failed, ${((Date.now() - started) / 1000 / n).toFixed(1)} s each`);
  }
}
await Promise.all(Array.from({ length: Number(process.env.HANDS ?? 4) }, hand));
clearInterval(saving);
flush();
const notes = shows.flatMap((s) => Object.values(s.marks));
console.log(`${tally.heard} heard, ${tally.failed} failed. ${notes.length} chapters noted, ${notes.filter(Boolean).length} of them with an end. ${todo.length} left for another night.`);
process.exit(0);