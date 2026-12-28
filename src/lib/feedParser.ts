import { XMLParser } from 'fast-xml-parser';
import type { Episode, EpisodeKind, Person, Podcast, TranscriptRef } from './types';
import { decodeEntities, episodeId, excerpt, podcastGuid, toPlain } from './util.ts';

export interface Chapter {
  start: number;
  title: string;
  img?: string;
  url?: string;
}

export interface ParsedFeed {
  podcast: Podcast & { podroll?: { feedUrl?: string; feedGuid?: string; title?: string }[]; newFeedUrl?: string };
  episodes: (Episode & { chapters?: Chapter[] })[];
}

type Node = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

const list = (x: unknown): unknown[] => (x === undefined || x === null || x === '' ? [] : Array.isArray(x) ? x : [x]);
const node = (x: unknown): Node => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Node) : {});

function raw(x: unknown): string {
  const v = Array.isArray(x) ? x[0] : x;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return v && typeof v === 'object' && '#' in v ? String((v as Node)['#']) : '';
}
const text = (x: unknown) => decodeEntities(raw(x)).trim();
const attr = (x: unknown, name: string) => {
  const v = node(Array.isArray(x) ? x[0] : x)[`@${name}`];
  return typeof v === 'string' ? decodeEntities(v).trim() : '';
};
const first = (...xs: string[]) => xs.find((x) => x) ?? '';

/** Undo double-escaped HTML such as `&lt;p&gt;`, which many hosts emit outside CDATA. */
function html(x: unknown): string {
  const s = raw(x);
  return /<[a-z][\s\S]*>/i.test(s) ? s : decodeEntities(s);
}

export function parseDuration(s: string): number {
  if (!s) return 0;
  const parts = s.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return Math.max(0, Math.round(parts.reduce((t, n) => t * 60 + n, 0)));
}

function parseDate(s: string): number {
  const t = Date.parse(s);
  if (Number.isFinite(t)) return t;
  const loose = Date.parse(s.replace(/^[A-Za-z]+,\s*/, '').replace(/\s+[A-Z]{2,5}$/, ' GMT'));
  return Number.isFinite(loose) ? loose : 0;
}

const TRAILER = /\b(trailer|teaser|coming soon|sneak peek)\b/i;
const FEED_DROP =
  /^(introducing|presenting|announcing|feed ?drop|feed swap|listen now|preview|bonus|special announcement|recommend(ed|ing)|check out|you might also like|from the feed of|crossover promo)\b/i;

/** Fiction feeds are littered with promos; telling them apart is what makes "story order" work. */
export function guessKind(declared: string, title: string, duration: number): EpisodeKind {
  const d = declared.toLowerCase();
  if (d === 'trailer' || d === 'bonus') return d;
  if (TRAILER.test(title) && (!duration || duration < 420)) return 'trailer';
  if (FEED_DROP.test(title)) return 'bonus';
  return 'full';
}

function categories(channel: Node): string[] {
  const out = new Set<string>();
  for (const c of list(channel['itunes:category'])) {
    const top = attr(c, 'text');
    if (top) out.add(top);
    for (const sub of list(node(c)['itunes:category'])) if (attr(sub, 'text')) out.add(attr(sub, 'text'));
  }
  return [...out];
}

function people(x: unknown): Person[] {
  return list(x)
    .map((p) => ({
      name: text(p),
      role: attr(p, 'role') || undefined,
      img: attr(p, 'img') || undefined,
      href: attr(p, 'href') || undefined,
    }))
    .filter((p) => p.name);
}

function transcripts(x: unknown): TranscriptRef[] | undefined {
  const out = list(x)
    .map((t) => ({ url: attr(t, 'url'), type: attr(t, 'type'), lang: attr(t, 'language') || undefined }))
    .filter((t) => t.url);
  return out.length ? out : undefined;
}

function enclosure(item: Node): { url: string; type: string; bytes: number } | undefined {
  const all = list(item.enclosure).map((e) => ({
    url: attr(e, 'url'),
    type: attr(e, 'type'),
    bytes: Number(attr(e, 'length')) || 0,
  }));
  return all.find((e) => e.url && /^audio/i.test(e.type)) ?? all.find((e) => e.url && !/^(image|application\/pdf)/i.test(e.type));
}

const secure = (url: string) => url.replace(/^http:\/\//i, 'https://');

export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  // oxlint-disable-next-line no-control-regex -- stray control bytes are illegal in XML but common in feeds
  const doc = parser.parse(xml.replace(/^\uFEFF/, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')) as Node;
  const channel = node(node(doc.rss).channel ?? node(doc['rdf:RDF']).channel);
  if (!Object.keys(channel).length) throw new Error('This link is not a podcast feed.');

  const id = podcastGuid(feedUrl);
  const cover = first(attr(channel['itunes:image'], 'href'), text(node(channel.image).url), text(channel['itunes:image']));
  const seen = new Set<string>();
  const episodes: ParsedFeed['episodes'] = [];

  for (const it of list(channel.item ?? node(doc['rdf:RDF']).item)) {
    const item = node(it);
    const enc = enclosure(item);
    if (!enc) continue;
    const guid = text(item.guid) || enc.url;
    const eid = episodeId(id, guid);
    if (seen.has(eid)) continue;
    seen.add(eid);

    const title = first(text(item.title), text(item['itunes:title']), 'Untitled chapter');
    const duration = parseDuration(text(item['itunes:duration']));
    const notes = first(html(item['content:encoded']), html(item.description), html(item['itunes:summary']));
    const summary = excerpt(toPlain(first(html(item['itunes:summary']), html(item.description), notes)), 320);
    const psc = list(node(item['psc:chapters'])['psc:chapter'])
      .map((c) => ({
        start: parseDuration(attr(c, 'start').replace(/\.\d+$/, '')),
        title: attr(c, 'title'),
        img: attr(c, 'image') || undefined,
        url: attr(c, 'href') || undefined,
      }))
      .filter((c) => c.title);

    episodes.push({
      id: eid,
      podcastId: id,
      guid,
      title,
      summary,
      html: notes || undefined,
      publishedAt: parseDate(text(item.pubDate) || text(item['dc:date'])),
      duration,
      audioUrl: enc.url,
      audioType: enc.type || undefined,
      bytes: enc.bytes || undefined,
      image: attr(item['itunes:image'], 'href') || undefined,
      season: parseInt(first(text(item['itunes:season']), text(item['podcast:season'])), 10) || undefined,
      number: parseFloat(first(text(item['itunes:episode']), text(item['podcast:episode']))) || undefined,
      kind: guessKind(text(item['itunes:episodeType']), title, duration),
      link: text(item.link) || undefined,
      chaptersUrl: attr(item['podcast:chapters'], 'url') || undefined,
      chapters: psc.length ? psc : undefined,
      transcripts: transcripts(item['podcast:transcript']),
      explicit: /^(yes|true|explicit)$/i.test(text(item['itunes:explicit'])) || undefined,
    });
  }
  episodes.sort((a, b) => b.publishedAt - a.publishedAt);

  const podroll = list(node(channel['podcast:podroll'])['podcast:remoteItem'])
    .map((r) => ({
      feedUrl: attr(r, 'feedUrl') || undefined,
      feedGuid: attr(r, 'feedGuid') || undefined,
      title: attr(r, 'title') || undefined,
    }))
    .filter((r) => r.feedUrl);
  const funding = list(channel['podcast:funding'])
    .map((f) => ({ url: attr(f, 'url'), text: text(f) || 'Support the show' }))
    .filter((f) => /^https?:/i.test(f.url));
  const crew = people(channel['podcast:person']);

  return {
    podcast: {
      id,
      feedUrl,
      title: first(text(channel.title), text(channel['itunes:title']), 'Untitled podcast'),
      author: first(text(channel['itunes:author']), text(node(channel['itunes:owner'])['itunes:name']), text(channel['dc:creator'])),
      description: toPlain(first(html(channel.description), html(channel['itunes:summary']), html(channel['itunes:subtitle']))),
      artwork: cover ? secure(cover) : '',
      genres: categories(channel),
      language: text(channel.language).toLowerCase() || undefined,
      link: text(list(channel.link)[0]) || undefined,
      explicit: /^(yes|true|explicit)$/i.test(text(channel['itunes:explicit'])) || undefined,
      serial: /^serial$/i.test(text(channel['itunes:type'])) || undefined,
      complete: /^yes$/i.test(text(channel['itunes:complete'])) || undefined,
      funding: funding.length ? funding : undefined,
      people: crew.length ? crew : undefined,
      episodeCount: episodes.length,
      lastEpisodeAt: episodes[0]?.publishedAt,
      podroll: podroll.length ? podroll : undefined,
      newFeedUrl: text(channel['itunes:new-feed-url']) || undefined,
      source: 'feed',
    },
    episodes,
  };
}
