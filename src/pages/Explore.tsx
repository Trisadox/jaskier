import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { guildListings, type Listing, searchPodcasts, toListing } from '../lib/directory';
import { GUILDS, guildById } from '../lib/guilds';
import { prettyTag } from '../lib/recs';
import { COUNTRIES, useSettings } from '../lib/settings';
import { directRef } from '../lib/links';
import { fmtNum } from '../lib/util';
import { Empty, Icon, Section, Ui } from '../ui/bits';
import { errand, Notice, Shelf, ShowCard } from '../ui/cards';
import { useAccepted, useAsync, useCatalog } from '../ui/hooks';
import { useNames } from '../ui/names';
import { QuestlineWall } from './Questline';

const MOODS: { name: string; icon: string; line: string; tags: string[]; test?: (s: Listing) => boolean }[] = [
  { name: 'Finished stories', icon: 'laurels', line: 'The ending exists. You can have it.', tags: ['complete'] },
  { name: 'Under ten hours', icon: 'hourglass', line: 'Begin on Friday, done by Sunday.', tags: [], test: (s) => !!s.hours && s.hours < 10 && (s.episodeCount ?? 0) > 3 },
  { name: 'Full cast', icon: 'drama-masks', line: 'Many voices, real footsteps.', tags: ['full-cast'] },
  { name: 'One voice in the dark', icon: 'candle-flame', line: 'A single narrator, very close to your ear.', tags: ['monologue'] },
  { name: 'Found recordings', icon: 'pocket-radio', line: 'Someone taped this. Someone should not have.', tags: ['found-footage'] },
  { name: 'Queer stories', icon: 'rainbow-star', line: 'Love and trouble in every direction.', tags: ['lgbtq'] },
  { name: 'Gentle company', icon: 'coffee-cup', line: 'Nothing with teeth. Probably.', tags: ['cozy', 'sleep'] },
  { name: 'A hundred hours or more', icon: 'mountain-climbing', line: 'Bring provisions.', tags: [], test: (s) => (s.hours ?? 0) >= 100 },
  { name: 'Sung, not said', icon: 'lyre', line: 'Musicals for your ears.', tags: ['musical'] },
  { name: 'Short stories', icon: 'scroll-unfurled', line: 'A new world every time.', tags: ['anthology', 'short-fiction'] },
];

type Sort = 'board' | 'short' | 'long' | 'fresh' | 'old';
const SORTS: [Sort, string][] = [
  ['board', 'Curated order'],
  ['fresh', 'Newest chapter'],
  ['short', 'Shortest first'],
  ['long', 'Longest first'],
  ['old', 'Oldest tales'],
];
const sorters: Record<Sort, ((a: Listing, b: Listing) => number) | null> = {
  board: null,
  fresh: (a, b) => (b.lastEpisodeAt ?? 0) - (a.lastEpisodeAt ?? 0),
  short: (a, b) => (a.hours || 1e9) - (b.hours || 1e9),
  long: (a, b) => (b.hours ?? 0) - (a.hours ?? 0),
  old: (a, b) => (a.firstEpisodeAt ?? 1e15) - (b.firstEpisodeAt ?? 1e15),
};

export function Explore() {
  const names = useNames();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const guild = guildById(params.get('guild') ?? '');
  const mood = MOODS.find((m) => m.name === params.get('mood'));
  const sort = (params.get('sort') as Sort | null) ?? 'board';
  const [text, setText] = useState(q);
  const country = useSettings((s) => s.country);
  const catalog = useCatalog();
  const accepted = useAccepted();
  const [more, setMore] = useState(36);

  useEffect(() => setText(q), [q]);
  useEffect(() => setMore(36), [q, guild?.id, mood?.name, sort]);
  useEffect(() => {
    const t = setTimeout(() => {
      const next = text.trim();
      if (next === q || (next.length < 2 && next)) return;
      const ref = directRef(next);
      if (ref) void go(`/podcast/${ref}`);
      else setParams(next ? { q: next } : {}, { replace: true });
    }, 420);
    return () => clearTimeout(t);
  }, [text]);

  const found = useAsync(async () => (q ? searchPodcasts(q, country) : guild ? guildListings(guild, country) : []), [q, guild?.id, country]);
  const list = useMemo(() => {
    const base = q || guild ? (found.data ?? []) : mood ? (catalog?.shows ?? []).filter((s) => (mood.test ? mood.test(s) : s.tags?.some((t) => mood.tags.includes(t)))) : [];
    const by = sorters[sort];
    return by ? base.slice().sort(by) : base;
  }, [q, guild, mood, found.data, catalog, sort]);

  const browsing = !q && !guild && !mood;
  const heading = q ? `Tales of “${q}”` : guild ? guild.name : mood ? mood.name : names('explore');

  return (
    <>
      <div className="pagehead">
        {!browsing && (
          <button className="row dim" onClick={() => setParams({})}>
            <Ui name="left" />
            All corners
          </button>
        )}
        <h1 className="title">{heading}</h1>
        <p className="sub">{q ? (found.loading ? 'Consulting the oracle' : `${fmtNum(list.length)} found`) : guild ? `${guild.blurb}.` : mood ? mood.line : 'Search every podcast in the known world, or wander the guild halls.'}</p>
      </div>
      <div className="searchbox">
        <Ui name="search" />
        <input className="input" type="search" enterKeyHint="search" placeholder="A title, a maker, or paste a feed link" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search podcasts" />
      </div>

      {browsing ? (
        <>
          <QuestlineWall />
          <Section icon="castle" title="The guild halls">
            <div className="halls">
              {GUILDS.map((g) => (
                <Link key={g.id} to={`/explore?guild=${g.id}`} className="hall" style={{ '--h': g.hue } as React.CSSProperties}>
                  <Icon name={g.icon} />
                  <span>
                    <b>{g.name}</b>
                    <small>{g.plain}</small>
                  </span>
                </Link>
              ))}
            </div>
          </Section>
          <Section icon="crystal-ball" title="By the mood you are in">
            <div className="halls">
              {MOODS.map((m) => (
                <Link key={m.name} to={`/explore?mood=${encodeURIComponent(m.name)}`} className="hall plain">
                  <Icon name={m.icon} />
                  <span>
                    <b>{m.name}</b>
                    <small>{m.line}</small>
                  </span>
                </Link>
              ))}
            </div>
          </Section>
          <Section icon="spyglass" title="Freshly told">
            <Shelf>
              {(catalog?.shows ?? [])
                .slice()
                .sort(sorters.fresh!)
                .slice(0, 16)
                .map((s) => (
                  <ShowCard key={s.ref} show={s} />
                ))}
            </Shelf>
          </Section>
          <Section icon="hourglass" title="Small enough to finish">
            <Shelf>
              {(catalog?.shows ?? [])
                .filter((s) => s.complete && s.hours)
                .sort(sorters.short!)
                .slice(0, 16)
                .map((s) => (
                  <ShowCard key={s.ref} show={s} sub={`${s.episodeCount} chapters, ${Math.round(s.hours!)}h. ${errand(s.hours)}.`} />
                ))}
            </Shelf>
          </Section>
        </>
      ) : (
        <>
          <div className="row wrap" style={{ margin: '16px 0 14px', justifyContent: 'space-between' }}>
            <label className="row small dim">
              Sort
              <select className="select" style={{ width: 'auto', minHeight: 38 }} value={sort} onChange={(e) => setParams((p) => (p.set('sort', e.target.value), p), { replace: true })}>
                {SORTS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {(guild?.genres.length || q) && (
              <label className="row small dim">
                Charts from
                <select className="select" style={{ width: 'auto', minHeight: 38 }} value={country} onChange={(e) => useSettings.getState().set({ country: e.target.value })}>
                  {COUNTRIES.map((c) => (
                    <option key={c} value={c}>
                      {new Intl.DisplayNames(undefined, { type: 'region' }).of(c)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {found.error && !list.length ? (
            <Empty icon="broken-wall" title="The road is out">
              <p>{found.error.message}</p>
              <button className="btn" onClick={found.reload}>
                Try again
              </button>
            </Empty>
          ) : !list.length && (found.loading || !catalog) ? (
            <div className="board">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skeleton" style={{ height: 300 }} />
              ))}
            </div>
          ) : !list.length ? (
            <Empty icon="empty-hourglass" title="No tale by that name">
              <p>Try fewer words, or paste the show’s RSS feed link. Private feeds from Patreon and others work too, and stay on your device.</p>
            </Empty>
          ) : (
            <div className="board">
              {list.slice(0, more).map((s, i) => (
                <Notice key={s.ref} show={s} i={i} accepted={accepted.has(s.ref)} />
              ))}
            </div>
          )}
          {list.length > more && (
            <div className="stack center" style={{ marginTop: 24 }}>
              <button className="btn" onClick={() => setMore(more + 36)}>
                Show more
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

export const tagLine = (tags?: string[]) => tags?.slice(0, 3).map(prettyTag).join(', ');
export { toListing };
