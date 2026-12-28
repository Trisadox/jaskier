import type { Chapter } from './feedParser';
import { fetchText } from './http';
import type { TranscriptRef } from './types';
import { decodeEntities, toPlain } from './util';

/* --------------------------------------------------------------- chapters */

export async function loadChapters(url: string): Promise<Chapter[]> {
  const { body } = await fetchText(url);
  const json = JSON.parse(body) as { chapters?: { startTime?: number; title?: string; img?: string; url?: string; toc?: boolean }[] };
  return (json.chapters ?? [])
    .filter((c) => c.toc !== false && Number.isFinite(c.startTime))
    .map((c) => ({ start: c.startTime!, title: c.title?.trim() || 'Untitled', img: c.img, url: c.url }))
    .sort((a, b) => a.start - b.start);
}

const STAMP = /(?:^|[\s([])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\].,:–—-])/;
export const clockToSec = (s: string) => s.split(':').reduce((t, n) => t * 60 + Number(n), 0);

/** Many shows only list timestamps in their notes. Turn those lines into chapters. */
export function chaptersFromNotes(html: string, duration = 0): Chapter[] {
  const out: Chapter[] = [];
  for (const line of toPlain(html).split('\n')) {
    const m = STAMP.exec(line);
    if (!m) continue;
    const start = clockToSec(m[1]);
    if (duration && start > duration) continue;
    const title = line.replace(m[1], '').replace(/^[\s()[\].,:–—|-]+|[\s()[\]:–—|-]+$/g, '');
    if (title) out.push({ start, title: title.slice(0, 120) });
  }
  const ascending = out.every((c, i) => !i || c.start >= out[i - 1].start);
  return out.length >= 3 && ascending ? out : [];
}

/* ------------------------------------------------------------ transcripts */

export interface Cue {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

const RANK = ['application/x-subrip', 'application/srt', 'text/vtt', 'application/json', 'text/html', 'text/plain'];

export function pickTranscript(refs: TranscriptRef[] | undefined): TranscriptRef | undefined {
  const rank = (t: TranscriptRef) => {
    const i = RANK.indexOf(t.type.toLowerCase());
    return i < 0 ? 99 : i;
  };
  return refs?.slice().sort((a, b) => rank(a) - rank(b))[0];
}

const time = (s: string) => {
  const p = s.trim().replace(',', '.').split(':').map(Number);
  return p.reduce((t, n) => t * 60 + n, 0);
};

function parseCues(body: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of body.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const rawText = lines.slice(at + 1).join(' ');
    const voice = /<v(?:\.[^\s>]+)?\s+([^>]+)>/i.exec(rawText)?.[1];
    let text = decodeEntities(rawText.replace(/<[^>]+>/g, '')).trim();
    let speaker = voice?.trim();
    const named = /^([A-Z][\w .'’-]{1,28}):\s+(.*)$/s.exec(text);
    if (!speaker && named) [, speaker, text] = named;
    if (text) cues.push({ start: time(a), end: time(b.trim().split(/\s/)[0]), text, speaker });
  }
  return cues;
}

/** Join fragments into readable lines, breaking when the speaker changes or a sentence ends. */
export function joinCues(cues: Cue[]): Cue[] {
  const out: Cue[] = [];
  for (const c of cues) {
    const last = out.at(-1);
    const sameVoice = last && (!c.speaker || c.speaker === last.speaker);
    if (last && sameVoice && last.text.length < 220 && !/[.!?…"”]$/.test(last.text) && c.start - last.end < 3) {
      last.text += ` ${c.text}`;
      last.end = c.end;
    } else out.push({ ...c });
  }
  return out;
}

export async function loadTranscript(ref: TranscriptRef): Promise<{ cues: Cue[]; plain?: string }> {
  const { body } = await fetchText(ref.url);
  const type = ref.type.toLowerCase();
  if (type.includes('json')) {
    const j = JSON.parse(body) as { segments?: { startTime: number; endTime: number; body: string; speaker?: string }[] };
    return {
      cues: joinCues((j.segments ?? []).map((s) => ({ start: s.startTime, end: s.endTime, text: s.body.trim(), speaker: s.speaker }))),
    };
  }
  if (body.includes('-->')) return { cues: joinCues(parseCues(body)) };
  return { cues: [], plain: type.includes('html') || /<\w+/.test(body) ? toPlain(body) : body.trim() };
}

/* ------------------------------------------------------------------- opml */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function writeOpml(shows: { title: string; feedUrl: string; link?: string }[]): string {
  const rows = shows.map(
    (s) =>
      `    <outline type="rss" text="${esc(s.title)}" title="${esc(s.title)}" xmlUrl="${esc(s.feedUrl)}"${s.link ? ` htmlUrl="${esc(s.link)}"` : ''}/>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Jaskier quest log</title></head>\n  <body>\n${rows.join('\n')}\n  </body>\n</opml>\n`;
}

export function readOpml(xml: string): { title: string; feedUrl: string }[] {
  const seen = new Set<string>();
  const out: { title: string; feedUrl: string }[] = [];
  for (const [tag] of xml.matchAll(/<outline\b[^>]*>/gi)) {
    const get = (n: string) => decodeEntities(new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(2).find(Boolean) ?? '');
    const feedUrl = get('xmlUrl').trim();
    if (!/^https?:\/\//i.test(feedUrl) || seen.has(feedUrl)) continue;
    seen.add(feedUrl);
    out.push({ feedUrl, title: get('title') || get('text') || feedUrl });
  }
  return out;
}
