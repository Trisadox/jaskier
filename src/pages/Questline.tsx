import { useLiveQuery } from 'dexie-react-hooks';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useHero } from '../game/engine';
import { alive, alter, db, erase } from '../lib/db';
import { listingToPodcast, refOf, resolveShow, searchPodcasts, toRef } from '../lib/directory';
import { holds, houseLists, MOST_SHOWS, newQuestline, place, QUESTLINE_ICONS } from '../lib/questlines';
import { podcastPath, shareQuestline } from '../lib/share';
import { accept } from '../lib/subs';
import type { PodcastRef, Questline, QuestlineShow } from '../lib/types';
import { fmtNum, plural, pool } from '../lib/util';
import { syncNow, useRealm } from '../realm';
import type { SharedQuestline } from '../realm/types';
import { Art, Danger, Empty, Icon, Jotting, Prose, Section, Sheet, Ui } from '../ui/bits';
import { useAccepted, useAsync, useCatalog, useSubs } from '../ui/hooks';
import { useNames } from '../ui/names';
import { sfx } from '../ui/sfx';
import { complain, say } from '../ui/store';
import { Newcomer } from './Podcast';
import { Byline, Cheer, NeedsHero, PostMenu } from './Tavern';

const WHO: Record<Questline['visibility'], { label: string; icon: string; line: string; brief: string }> = {
  public: { label: 'Everyone', icon: 'scroll-unfurled', line: 'On your page, and for anybody with the link.', brief: 'for everyone' },
  companions: { label: 'Companions', icon: 'three-friends', line: 'For the heroes in your party.', brief: 'for companions' },
  private: { label: 'Only me', icon: 'padlock', line: 'A folder of your own.', brief: 'only for you' },
};

export const useQuestlines = () => useLiveQuery(async () => alive(await db.questlines.toArray()).sort((a, b) => a.name.localeCompare(b.name)), []);

/* ------------------------------------------------------------------- cards */

export function QuestlineCard({ q, by, sub }: { q: Pick<Questline, 'id' | 'name' | 'icon' | 'shows'>; by?: string; sub?: ReactNode }) {
  const covers = q.shows.slice(0, 4);
  return (
    <Link to={`/questline/${q.id}`} className="qcard">
      <span className={`covers n${covers.length}`}>
        {covers.length ? covers.map((s) => <Art key={s.podcast.id} src={s.podcast.artwork} size={160} />) : <Icon name={q.icon} />}
      </span>
      <b className="clamp2">{q.name}</b>
      <span className="small dim ell">{sub ?? `${plural(q.shows.length, 'show')}${by ? `, by ${by}` : ''}`}</span>
    </Link>
  );
}

const Wall = ({ list, by }: { list: SharedQuestline[]; by?: boolean }) => (
  <div className="qcards">
    {list.map((q) => (
      <QuestlineCard key={q.id} q={q} by={by ? q.author.displayName : undefined} />
    ))}
  </div>
);

/** What others have gathered. The innkeeper lends a few lists while there are not many. */
export function QuestlineWall() {
  const { realm, session } = useRealm();
  const catalog = useCatalog();
  const found = useAsync(() => realm.questlines({}), [realm, session?.userId]);
  const house = realm.info.kind === 'cloud' && (found.data?.length ?? 0) < 6 ? houseLists(catalog?.shows ?? []) : [];
  if (!found.data?.length && !house.length) return null;
  return (
    <Section icon="treasure-map" title="Questlines" action={<Link to="/journal?tab=questlines">Make your own</Link>}>
      <div className="shelf">
        {found.data?.map((q) => (
          <QuestlineCard key={q.id} q={q} by={q.author.displayName} />
        ))}
        {house.map((q) => (
          <QuestlineCard key={q.id} q={q} by="the innkeeper" />
        ))}
      </div>
    </Section>
  );
}

/** The lists on a hero's page. */
export function HeroQuestlines({ id, own }: { id: string; own: boolean }) {
  const { realm, session } = useRealm();
  const mine = useQuestlines();
  const { data } = useAsync(async () => (own ? [] : realm.questlines({ author: id })), [realm, id, own, session?.userId]);
  const list = own ? (mine ?? []).filter((q) => q.visibility !== 'private' && q.shows.length) : (data ?? []);
  if (!list.length) return null;
  return (
    <Section icon="treasure-map" title="Questlines" action={own ? <Link to="/journal?tab=questlines">All</Link> : undefined}>
      <div className="qcards">
        {list.map((q) => (
          <QuestlineCard key={q.id} q={q} />
        ))}
      </div>
    </Section>
  );
}

/** Lists that a show is in. */
export function FoundIn({ podcastId }: { podcastId: string }) {
  const { realm, session } = useRealm();
  const { data } = useAsync(() => realm.questlines({ podcastId }), [realm, podcastId, session?.userId]);
  if (!data?.length) return null;
  return (
    <Section icon="treasure-map" title="Travellers put it in these questlines">
      <Wall list={data} by />
    </Section>
  );
}

/* --------------------------------------------------------------- gathering */

function Form({ start, done }: { start?: QuestlineShow[]; done: (id: string) => void }) {
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Questline['visibility']>('public');
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void newQuestline({ name: name.trim(), visibility, shows: start ?? [] }).then((id) => {
          sfx.stamp();
          done(id);
        });
      }}
    >
      <input className="input" data-autofocus maxLength={60} placeholder="Name a new questline" value={name} onChange={(e) => setName(e.target.value)} aria-label="Questline name" />
      <Audience value={visibility} set={setVisibility} />
      <button className="btn primary" disabled={!name.trim()}>
        Create
      </button>
    </form>
  );
}

function Audience({ value, set }: { value: Questline['visibility']; set: (v: Questline['visibility']) => void }) {
  return (
    <div className="stack" style={{ gap: 5 }}>
      <div className="row wrap" role="radiogroup" aria-label="Who may see it" style={{ gap: 6 }}>
        {(Object.keys(WHO) as Questline['visibility'][]).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={`chip${value === v ? ' on' : ''}`} onClick={() => set(v)}>
            <Icon name={WHO[v].icon} />
            {WHO[v].label}
          </button>
        ))}
      </div>
      <span className="small dim">{WHO[value].line}</span>
    </div>
  );
}

/** Tick the questlines that a show belongs to. */
export function GatherSheet({ podcast, close }: { podcast: PodcastRef; close: () => void }) {
  const lists = useQuestlines();
  return (
    <Sheet title="Which questlines?" close={close}>
      {!!lists?.length && (
      <div className="stack" style={{ gap: 2 }}>
        {lists.map((q) => {
          const on = holds(q, podcast.id);
          return (
            <button key={q.id} className="navlink" role="checkbox" aria-checked={on} onClick={() => void place(q.id, podcast, !on)}>
              <Icon name={q.icon} />
              <span className="grow">
                <b>{q.name}</b>
                <small>
                  {plural(q.shows.length, 'show')}, {WHO[q.visibility].brief}
                </small>
              </span>
              <Ui name={on ? 'check' : 'plus'} className={on ? 'gold' : ''} />
            </button>
          );
        })}
      </div>
      )}
      <Form
        start={[{ podcast }]}
        done={() => {
          say('A questline begins', podcast.title, 'treasure-map');
          close();
        }}
      />
    </Sheet>
  );
}

export function MyQuestlines() {
  const go = useNavigate();
  const lists = useQuestlines();
  const { session, realm } = useRealm();
  const seen = lists?.some((q) => q.visibility !== 'private');
  return (
    <div className="stack" style={{ gap: 18 }}>
      <p className="sub">Gather shows under one heading: folders for yourself, or lists for others to follow.</p>
      {!!lists?.length && (
        <div className="qcards">
          {lists.map((q) => (
            <QuestlineCard key={q.id} q={q} sub={`${plural(q.shows.length, 'show')}, ${WHO[q.visibility].brief}`} />
          ))}
        </div>
      )}
      {seen && !session && realm.info.kind === 'cloud' && (
        <div className="callout">
          <Icon name="wooden-sign" />
          <span>
            Others can see your questlines once you have an account. <Link className="link" to="/account?new=1">Create your hero</Link>
          </span>
        </div>
      )}
      <div className="panel" style={{ maxWidth: 520 }}>
        <Form done={(id) => void go(`/questline/${id}`)} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the page */

function AddShows({ q, close }: { q: Questline; close: () => void }) {
  const subs = useSubs();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 400);
    return () => clearTimeout(t);
  }, [text]);
  const found = useAsync(async () => (term.length > 1 ? searchPodcasts(term) : []), [term]);
  const needle = term.toLowerCase();
  const mine = (subs ?? [])
    .map((s) => ({ key: s.id, title: s.podcast.title, author: s.podcast.author, artwork: s.podcast.artwork, get: async () => toRef(s.podcast) }))
    .filter((s) => !needle || s.title.toLowerCase().includes(needle))
    .sort((a, b) => a.title.localeCompare(b.title));
  const known = new Set(mine.map((s) => s.title));
  const others = (found.data ?? []).filter((l) => !known.has(l.title)).slice(0, 20).map((l) => ({ key: l.id ?? l.ref, title: l.title, author: l.author, artwork: l.artwork, get: async () => toRef(l.feedUrl ? listingToPodcast(l) : await resolveShow(l.ref)) }));
  return (
    <Sheet title={`Add to ${q.name}`} close={close}>
      <input className="input" data-autofocus type="search" placeholder="Search every podcast" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search podcasts" />
      <div className="stack" style={{ gap: 2, maxHeight: '52vh', overflowY: 'auto' }}>
        {[...mine, ...others].map((s) => {
          const on = holds(q, s.key);
          return (
            <button key={s.key} className="navlink" role="checkbox" aria-checked={on} onClick={() => void s.get().then((p) => place(q.id, p, !on), (e) => complain('That show could not be added', e))}>
              <Art src={s.artwork} size={90} className="thumb-s" />
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="ell" style={{ fontSize: '1.02rem' }}>
                  {s.title}
                </b>
                <small className="ell">{s.author}</small>
              </span>
              <Ui name={on ? 'check' : 'plus'} className={on ? 'gold' : ''} />
            </button>
          );
        })}
        {!mine.length && !others.length && <p className="dim">{found.loading ? 'Asking around' : term ? 'No show by that name.' : 'Search for the first one.'}</p>}
      </div>
    </Sheet>
  );
}

function Row({ s, n, accepted, tools, note }: { s: QuestlineShow; n: number; accepted: boolean; tools?: ReactNode; note?: ReactNode }) {
  return (
    <div className="ep qrow">
      <span className="no">{n}</span>
      <Link to={podcastPath(s.podcast)} aria-hidden="true" tabIndex={-1}>
        <Art src={s.podcast.artwork} size={160} className="thumb" />
      </Link>
      <div className="grow" style={{ minWidth: 0 }}>
        <Link to={podcastPath(s.podcast)}>
          <h4 className="clamp2">{s.podcast.title}</h4>
        </Link>
        <div className="meta">
          <span className="ell">{s.podcast.author}</span>
          {accepted && <span className="tag">Accepted</span>}
        </div>
        {!note && s.note && <p className="small" style={{ fontStyle: 'italic', marginTop: 4 }}>{s.note}</p>}
      </div>
      {note}
      <div className="acts">{tools}</div>
    </div>
  );
}

const toPodcast = (p: PodcastRef) => listingToPodcast({ ref: refOf(p), ...p, genres: [] });

function AcceptAll({ shows }: { shows: QuestlineShow[] }) {
  const accepted = useAccepted();
  const fresh = shows.filter((s) => !accepted.has(s.podcast.id));
  const [busy, setBusy] = useState(false);
  if (!shows.length) return null;
  return (
    <button
      className="btn primary"
      disabled={busy || !fresh.length}
      onClick={() => {
        setBusy(true);
        void pool(fresh, 3, (s) => accept(toPodcast(s.podcast), { quiet: true })).then(() => {
          sfx.stamp();
          say(`${plural(fresh.length, 'quest')} accepted`, 'You will find them in your quest log.', 'wax-seal');
          setBusy(false);
        });
      }}
    >
      <Icon name="wax-seal" />
      {fresh.length ? `Accept ${fresh.length === shows.length ? 'all' : `the other ${fresh.length}`}` : 'All accepted'}
    </button>
  );
}

function Mine({ q }: { q: Questline }) {
  const go = useNavigate();
  const accepted = useAccepted();
  const { session, realm } = useRealm();
  const [adding, setAdding] = useState(false);
  const [icons, setIcons] = useState(false);
  const put = (p: Partial<Questline>) => void alter('questlines', q.id, () => p);
  const move = (id: string, by: number) =>
    void alter('questlines', q.id, ({ shows }) => {
      const at = shows.findIndex((s) => s.podcast.id === id);
      if (at < 0 || !shows[at + by]) return {};
      const moved = shows.slice();
      [moved[at], moved[at + by]] = [moved[at + by], moved[at]];
      return { shows: moved };
    });
  const annotate = (id: string, note: string) => void alter('questlines', q.id, ({ shows }) => ({ shows: shows.map((s) => (s.podcast.id === id ? { ...s, note: note || undefined } : s)) }));
  const hidden = q.visibility === 'private' ? 'Only you can see it. Choose who else may, then share it.' : !session ? 'Others can see it once you have an account.' : realm.info.kind !== 'cloud' ? 'The practice realm has no other people in it.' : '';
  return (
    <>
      <div className="parchment v1 stack qhead">
        <i className="nail gold" />
        <div className="row" style={{ gap: 10 }}>
          <button className="iconbtn emblem" aria-label="Choose another emblem" onClick={() => setIcons(!icons)}>
            <Icon name={q.icon} />
          </button>
          <Jotting className="input title grow" rows={1} maxLength={60} required value={q.name} save={(name) => put({ name })} aria-label="Questline name" />
        </div>
        {icons && (
          <div className="row wrap" style={{ gap: 4 }}>
            {QUESTLINE_ICONS.map((i) => (
              <button key={i} className="iconbtn" aria-label={i.replace(/-/g, ' ')} aria-pressed={i === q.icon} onClick={() => (put({ icon: i }), setIcons(false))}>
                <Icon name={i} style={{ width: 30, height: 30 }} />
              </button>
            ))}
          </div>
        )}
        <Jotting className="area" rows={2} maxLength={2000} placeholder="What holds these stories together? (optional)" value={q.about} save={(about) => put({ about })} aria-label="About this questline" />
        <Audience value={q.visibility} set={(visibility) => put({ visibility })} />
        <div className="row wrap" style={{ gap: 10 }}>
          <button className="btn wax" disabled={q.shows.length >= MOST_SHOWS} onClick={() => setAdding(true)}>
            <Ui name="plus" />
            Add shows
          </button>
          <button className="btn" onClick={() => (hidden ? say('Not on the wall yet', hidden, 'padlock') : void syncNow().then(() => shareQuestline(q)))}>
            <Ui name="share" />
            Share
          </button>
          <AcceptAll shows={q.shows} />
          <Danger
            className="btn ghost"
            ask="Take it down for good?"
            onYes={() => {
              void erase('questlines', q.id);
              void go('/journal?tab=questlines');
            }}
          >
            Delete
          </Danger>
        </div>
      </div>
      {q.shows.length ? (
        <div className="panel eplist" style={{ padding: '4px 10px', marginTop: 16 }}>
          {q.shows.map((s, i) => (
            <Row
              key={s.podcast.id}
              s={s}
              n={i + 1}
              accepted={accepted.has(s.podcast.id)}
              note={<Jotting className="input why" maxLength={400} placeholder="Why is it in here?" value={s.note ?? ''} save={(note) => annotate(s.podcast.id, note)} aria-label={`Note on ${s.podcast.title}`} />}
              tools={
                <>
                  <button className="iconbtn" disabled={!i} onClick={() => move(s.podcast.id, -1)} aria-label={`Move ${s.podcast.title} up`}>
                    <Ui name="up" />
                  </button>
                  <button className="iconbtn" disabled={i === q.shows.length - 1} onClick={() => move(s.podcast.id, 1)} aria-label={`Move ${s.podcast.title} down`}>
                    <Ui name="down" />
                  </button>
                  <button className="iconbtn" onClick={() => void place(q.id, s.podcast, false)} aria-label={`Take ${s.podcast.title} out`}>
                    <Ui name="close" />
                  </button>
                </>
              }
            />
          ))}
        </div>
      ) : (
        <Empty icon="treasure-map" title="An empty map">
          <p>Add shows here, or press “Questlines” on the page of any show.</p>
        </Empty>
      )}
      {adding && <AddShows q={q} close={() => setAdding(false)} />}
    </>
  );
}

function Theirs({ q, house }: { q: SharedQuestline; house?: boolean }) {
  const go = useNavigate();
  const accepted = useAccepted();
  const names = useNames();
  return (
    <>
      <Newcomer />
      <div className="parchment v1 stack qhead">
        <i className="nail gold" />
        <div className="row" style={{ alignItems: 'start', gap: 14 }}>
          <Icon name={q.icon} style={{ width: 58, height: 58 }} />
          <div className="grow stack" style={{ gap: 4 }}>
            <h1>{q.name}</h1>
            <span className="small" style={{ color: 'var(--ink-dim)' }}>
              {plural(q.shows.length, 'show')}
              {house ? ', gathered by the innkeeper' : ''}
            </span>
          </div>
        </div>
        {q.about && <Prose text={q.about} />}
        <div className="row wrap" style={{ gap: 10 }}>
          <AcceptAll shows={q.shows} />
          <button className="btn" onClick={() => void newQuestline({ name: q.name, about: q.about, icon: q.icon, shows: q.shows, visibility: 'private' }).then((id) => (say('Copied into your quest log', 'Change it as you like. Only you can see it.', 'treasure-map'), void go(`/questline/${id}`)))}>
            <Ui name="plus" />
            Keep a copy
          </button>
          {!house && (
            <>
              <button className="btn" onClick={() => void shareQuestline(q)}>
                <Ui name="share" />
                Share
              </button>
              <Cheer kind="questline" id={q.id} count={q.cheers} on={q.cheered} />
            </>
          )}
        </div>
      </div>
      {!house && (
        <div className="panel row" style={{ marginTop: 12 }}>
          <span className="grow">
            <Byline who={q.author} at={q.at} />
          </span>
          <NeedsHero>
            <PostMenu kind="questline" id={q.id} mine={false} author={q.author} done={() => void go('/explore')} />
          </NeedsHero>
        </div>
      )}
      <div className="panel eplist" style={{ padding: '4px 10px', marginTop: 12 }} aria-label={names('questlines')}>
        {q.shows.map((s, i) => (
          <Row
            key={s.podcast.id}
            s={s}
            n={i + 1}
            accepted={accepted.has(s.podcast.id)}
            tools={
              !accepted.has(s.podcast.id) && (
                <button className="btn small" onClick={() => (sfx.stamp(), void accept(toPodcast(s.podcast)))} aria-label={`Accept ${s.podcast.title}`}>
                  <Icon name="wax-seal" />
                  Accept
                </button>
              )
            }
          />
        ))}
      </div>
    </>
  );
}

export function QuestlinePage() {
  const { id = '' } = useParams();
  const { realm, session, ready } = useRealm();
  const profile = useHero((s) => s.profile);
  const catalog = useCatalog();
  const own = useLiveQuery(async () => (await db.questlines.get(id)) ?? null, [id]);
  const mine = own && !own.deleted ? own : undefined;
  const theirs = useAsync(async () => (own === null && ready ? realm.questline(id) : null), [realm, id, own === null, ready, session?.userId]);
  const house = id.startsWith('house-') ? houseLists(catalog?.shows ?? []).find((q) => q.id === id) : undefined;
  const back = (
    <Link to={mine ? '/journal?tab=questlines' : '/explore'} className="row dim" style={{ marginBottom: 12 }}>
      <Ui name="left" />
      {mine ? 'All questlines' : 'Explore'}
    </Link>
  );
  if (mine)
    return (
      <>
        {back}
        <Mine q={mine} />
      </>
    );
  const shown: SharedQuestline | null | undefined =
    theirs.data ?? (house && { ...house, author: { id: 'house', username: '', displayName: 'The innkeeper', avatar: profile?.avatar ?? { kind: 'image', url: '' }, xp: 0 }, visibility: 'public', at: 0, cheers: 0, cheered: false, mine: false });
  if (shown)
    return (
      <>
        {back}
        <Theirs q={shown} house={!theirs.data} />
      </>
    );
  if (own === undefined || !ready || theirs.loading || (id.startsWith('house-') && !catalog)) return <div className="skeleton" style={{ height: 320 }} />;
  return (
    <Empty icon="burning-book" title={theirs.error ? theirs.error.message : 'This questline leads nowhere'}>
      <p>{theirs.error ? 'Try again in a moment.' : 'Whoever drew it has taken it down, or only shows it to companions.'}</p>
      <Link className="btn" to="/explore">
        Find another road
      </Link>
    </Empty>
  );
}

/** Chips to look at one questline at a time in the quest log. */
export function QuestlineFilter({ value, set, lists }: { value?: string; set: (id?: string) => void; lists: Questline[] }) {
  if (!lists.length) return null;
  return (
    <div className="chips">
      <button className="chip" aria-pressed={!value} onClick={() => set(undefined)}>
        Everything
      </button>
      {lists.map((q) => (
        <button key={q.id} className="chip" aria-pressed={value === q.id} onClick={() => set(value === q.id ? undefined : q.id)}>
          <Icon name={q.icon} />
          {q.name} <span className="dim">{fmtNum(q.shows.length)}</span>
        </button>
      ))}
    </div>
  );
}
