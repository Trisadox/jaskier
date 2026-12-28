import type { Listing } from './directory';
import type { Episode, Podcast } from './types';
import { hash32 } from './util.ts';

/**
 * On-device recommendations. Nothing about what you hear leaves the device:
 * each show becomes a small bag of weighted words plus its curated tags, and we
 * look for neighbours, leaning towards the chapters you actually listened to.
 */

const STOP = new Set(
  `a about above after again against all also am an and any are around as at audio back be because been before behind being below
  best between both but by came can cast chapter christmas club com coming content could created day days did different do does doing
  don down drama during each ep episode episodes even ever every everyone everything family feat featuring few fiction find first follow
  following for free from full further get gets getting go goes going good got great had has have having he hear her here hers herself
  him himself his host hosted hosts how http https i if in instagram into is it its itself join just know last least let life like
  listen listener listeners little ll long look made make makes man many may me media member members merch more most much music must my
  myself name need network never new next no nor not now of off official on once one only or other our ours ourselves out over own part
  patreon people please podcast podcasts presented presents privacy produced producer production put re read real right s said same
  season see seen series she should show shows since so some something sound special sponsor sponsors stay still story stories such
  support t take tale tales tell tells than thank thanks that the their theirs them themselves then there these they thing things think
  this those three through time to today together too transcript transcripts two under until up us use ve version very via visit voice
  voiced want was way we web website week weekly well were what when where which while who whom why will with within without won
  word work world would written www year years yet you young your yours yourself yourselves`.split(/\s+/),
);

export function tokens(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/https?:\S+|www\.\S+|\S+@\S+/g, ' ')
      .normalize('NFKD')
      .replace(/[\u0300-\u036fâ€™']/g, '')
      .match(/[a-z]{4,}/g) ?? []
  )
    .map((w) => (w.length > 5 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .filter((w) => !STOP.has(w));
}

export function keywordWeights(parts: { text: string; weight: number }[], keep = 40): Record<string, number> {
  const tf = new Map<string, number>();
  for (const { text, weight } of parts) {
    const seen = new Map<string, number>();
    for (const w of tokens(text)) seen.set(w, (seen.get(w) ?? 0) + 1);
    for (const [w, n] of seen) tf.set(w, (tf.get(w) ?? 0) + weight * (1 + Math.log(n)));
  }
  const top = [...tf].sort((a, b) => b[1] - a[1]).slice(0, keep);
  const max = top[0]?.[1] ?? 1;
  return Object.fromEntries(top.map(([w, n]) => [w, Math.round((n / max) * 100) / 100]));
}

const PRACTICAL = new Set(['complete', 'full-cast', 'serial', 'short-episodes', 'long', 'adult', 'winter', 'halloween', 'valentine']);
/** Story tags say much more about taste than broad directory genres do. */
const tagWeight = (t: string) => (PRACTICAL.has(t) ? 0.35 : 1);

export interface Suggestion {
  show: Listing;
  score: number;
  /** Short human reasons, best first. */
  because: string[];
}

export interface TasteSource {
  show: Pick<Podcast, 'title' | 'author' | 'description' | 'tags' | 'genres' | 'keywords'>;
  /** Chapters you heard or started. Their themes count more than the show's blurb. */
  heard?: Pick<Episode, 'title' | 'summary'>[];
  weight?: number;
}

const PRETTY: Record<string, string> = {
  'sci-fi': 'science fiction',
  'full-cast': 'full cast performances',
  'actual-play': 'actual play adventures',
  'found-footage': 'found footage',
  'folk-horror': 'folk horror',
  'cosmic-horror': 'cosmic horror',
  'post-apocalyptic': 'life after the end',
  'time-travel': 'time travel',
  'urban-fantasy': 'urban fantasy',
  'short-fiction': 'short fiction',
  'short-episodes': 'short chapters',
  'slice-of-life': 'slice of life stories',
  cozy: 'cosy company',
  lgbtq: 'queer stories',
  ai: 'artificial minds',
};
export const prettyTag = (t: string) => PRETTY[t] ?? t.replace(/-/g, ' ');

export function recommend(sources: TasteSource[], candidates: Listing[], opts: { exclude?: Set<string>; limit?: number; jitter?: string } = {}): Suggestion[] {
  const taste = new Map<string, number>();
  const words = new Map<string, number>();
  const authors = new Set<string>();
  const titles = new Set(sources.map((s) => s.show.title.toLowerCase()));

  for (const { show, heard, weight = 1 } of sources) {
    for (const t of show.tags ?? []) taste.set(t, (taste.get(t) ?? 0) + weight * tagWeight(t));
    if (!show.tags?.length) for (const g of show.genres) taste.set(g.toLowerCase(), (taste.get(g.toLowerCase()) ?? 0) + weight * 0.6);
    if (show.author) authors.add(show.author.toLowerCase());
    const kw = keywordWeights([
      { text: show.title, weight: 0.5 },
      { text: show.description, weight: 1.2 },
      ...(heard ?? []).slice(0, 60).map((e) => ({ text: `${e.title} ${e.summary}`, weight: 0.8 })),
    ]);
    for (const [w, n] of Object.entries({ ...show.keywords, ...kw })) words.set(w, (words.get(w) ?? 0) + n * weight);
  }

  const df = new Map<string, number>();
  for (const c of candidates) for (const w of Object.keys(c.keywords ?? {})) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string) => Math.log(1 + candidates.length / (1 + (df.get(w) ?? 0)));
  const norm = (m: Iterable<number>) => Math.sqrt([...m].reduce((t, x) => t + x * x, 0)) || 1;
  const tasteNorm = norm(taste.values());
  const wordNorm = norm([...words].map(([w, n]) => n * idf(w)));

  const out: Suggestion[] = [];
  for (const c of candidates) {
    if (opts.exclude?.has(c.ref) || (c.id && opts.exclude?.has(c.id)) || titles.has(c.title.toLowerCase())) continue;
    const tags = c.tags?.length ? c.tags : c.genres.map((g) => g.toLowerCase());
    const shared = tags.filter((t) => taste.has(t)).sort((a, b) => (taste.get(b)! * tagWeight(b)) - (taste.get(a)! * tagWeight(a)));
    const tagScore = shared.reduce((t, x) => t + taste.get(x)! * tagWeight(x), 0) / (tasteNorm * norm(tags.map(tagWeight)));

    const mine = Object.entries(c.keywords ?? {});
    const hits = mine
      .filter(([w]) => words.has(w))
      .map(([w, n]) => [w, n * words.get(w)! * idf(w) ** 2] as const)
      .sort((a, b) => b[1] - a[1]);
    const wordScore = hits.reduce((t, [, n]) => t + n, 0) / (wordNorm * norm(mine.map(([w, n]) => n * idf(w))));

    const sameMaker = authors.has(c.author.toLowerCase());
    const jitter = opts.jitter ? ((hash32(opts.jitter + c.ref) % 1000) / 1000) * 0.08 : 0;
    const score = tagScore * 0.62 + wordScore * 0.9 + (sameMaker ? 0.14 : 0) + (c.note ? 0.03 : 0) + jitter;
    if (score < 0.12) continue;

    const because: string[] = [];
    if (sameMaker) because.push(`from the makers of ${sources.find((s) => s.show.author.toLowerCase() === c.author.toLowerCase())!.show.title}`);
    const themes = shared.filter((t) => !PRACTICAL.has(t)).slice(0, 2).map(prettyTag);
    if (themes.length) because.push(themes.join(' and '));
    const echoes = hits.slice(0, 2).filter(([, n]) => n > 0.35).map(([w]) => w);
    if (echoes.length) because.push(`echoes of ${echoes.map((w) => `â€œ${w}â€`).join(' and ')}`);
    out.push({ show: c, score, because });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 12);
}
