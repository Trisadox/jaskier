import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { alive, db, erase, save } from '../lib/db';
import { refOf, storyOrder, toTrack } from '../lib/directory';
import { isNative } from '../lib/http';
import { refreshAll } from '../lib/subs';
import type { EpisodeState, Playlist, Subscription, Track } from '../lib/types';
import { dayKey, fmtBytes, fmtClock, fmtDate, fmtSpan, plural } from '../lib/util';
import { enqueueMany, newId, playTrack, removeDownload } from '../player/store';
import { Art, Danger, Empty, Icon, Section, Ui } from '../ui/bits';
import { ShowCard, TrackRow } from '../ui/cards';
import { useFreshCounts, useSubs } from '../ui/hooks';
import { useNames } from '../ui/names';
import { QueueList } from '../ui/player';
import { complain, say } from '../ui/store';

type SortKey = 'fresh' | 'recent' | 'name' | 'accepted' | 'near';

function Quests() {
  const names = useNames();
  const subs = useSubs();
  const fresh = useFreshCounts();
  const [sort, setSort] = useState<SortKey>('recent');
  const [folder, setFolder] = useState<string>();
  const [busy, setBusy] = useState(false);
  const progress = useLiveQuery(async () => {
    const out = new Map<string, { heard: number; total: number; last: number }>();
    for (const s of alive(await db.subs.toArray())) {
      const [eps, states] = await Promise.all([db.episodes.where('podcastId').equals(s.id).toArray(), db.states.where('podcastId').equals(s.id).toArray()]);
      const heard = new Set(states.filter((x) => x.completed && !x.deleted).map((x) => x.id));
      const full = eps.filter((e) => e.kind === 'full');
      out.set(s.id, { heard: full.filter((e) => heard.has(e.id)).length, total: full.length, last: Math.max(0, ...states.map((x) => x.lastPlayedAt ?? 0)) });
    }
    return out;
  }, []);
  if (!subs) return <div className="skeleton" style={{ height: 300 }} />;
  if (!subs.length)
    return (
      <Empty icon="tied-scroll" title="No quests accepted yet">
        <p>Take a notice from the board, search for a show you love, or bring your list from another app.</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <Link className="btn primary" to="/">
            {names('board')}
          </Link>
          <Link className="btn" to="/settings?tab=data">
            Import from another app
          </Link>
        </div>
      </Empty>
    );
  const folders = [...new Set(subs.map((s) => s.folder).filter((f): f is string => !!f))].sort();
  const part = (id: string) => {
    const p = progress?.get(id);
    return p?.total ? p.heard / p.total : 0;
  };
  const sorters: Record<SortKey, (a: Subscription, b: Subscription) => number> = {
    recent: (a, b) => (progress?.get(b.id)?.last ?? 0) - (progress?.get(a.id)?.last ?? 0) || b.acceptedAt - a.acceptedAt,
    fresh: (a, b) => (b.podcast.lastEpisodeAt ?? 0) - (a.podcast.lastEpisodeAt ?? 0),
    name: (a, b) => a.podcast.title.localeCompare(b.podcast.title),
    accepted: (a, b) => b.acceptedAt - a.acceptedAt,
    near: (a, b) => (part(b.id) === 1 ? -1 : part(b.id)) - (part(a.id) === 1 ? -1 : part(a.id)),
  };
  const list = subs.filter((s) => !folder || s.folder === folder).sort(sorters[sort]);
  return (
    <>
      <div className="row wrap" style={{ marginBottom: 14 }}>
        <select className="select" style={{ width: 'auto' }} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          <option value="recent">Last heard</option>
          <option value="fresh">Newest chapter</option>
          <option value="near">Nearest to finished</option>
          <option value="name">Name</option>
          <option value="accepted">Date accepted</option>
        </select>
        {folders.length > 0 && (
          <select className="select" style={{ width: 'auto' }} value={folder ?? ''} onChange={(e) => setFolder(e.target.value || undefined)} aria-label="Folder">
            <option value="">Every folder</option>
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        )}
        <span className="grow" />
        <button
          className="btn ghost small"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            refreshAll(true)
              .then((n) => say(n ? `New chapters in ${plural(n, 'show')}` : 'No fresh ink today', undefined, 'quill-ink'), (e) => complain('The couriers are lost', e))
              .finally(() => setBusy(false));
          }}
        >
          <Ui name="refresh" />
          {busy ? 'Asking the couriers' : 'Check for new chapters'}
        </button>
      </div>
      <div className="grid-shows">
        {list.map((s) => {
          const p = progress?.get(s.id);
          return (
            <div key={s.id}>
              <ShowCard show={{ ref: refOf(s.podcast), title: s.podcast.title, author: s.podcast.author, artwork: s.podcast.artwork }} count={fresh.get(s.id)} sub={p?.total ? (p.heard === p.total ? 'All heard' : `${p.heard} of ${p.total} heard`) : s.podcast.author} />
              {!!p?.total && (
                <div className="bar" style={{ marginTop: 5 }}>
                  <i style={{ width: `${(p.heard / p.total) * 100}%` }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** The next chapter of every story you are in the middle of, sized to the time you have. */
function NextChapters() {
  const [limit, setLimit] = useState(0);
  const rows = useLiveQuery(async () => {
    const out: { track: Track; state?: EpisodeState; last: number }[] = [];
    for (const s of alive(await db.subs.toArray())) {
      const [eps, states] = await Promise.all([db.episodes.where('podcastId').equals(s.id).toArray(), db.states.where('podcastId').equals(s.id).toArray()]);
      const by = new Map(states.map((x) => [x.id, x]));
      const order = storyOrder(eps.filter((e) => e.kind === 'full'));
      const lastHeard = order.findLastIndex((e) => by.get(e.id)?.completed);
      const begun = order.find((e) => !by.get(e.id)?.completed && (by.get(e.id)?.position ?? 0) > 20);
      const next = begun ?? (s.settings.order === 'newest' ? order.findLast((e) => !by.get(e.id)?.completed) : (order.slice(lastHeard + 1).find((e) => !by.get(e.id)?.completed) ?? order.find((e) => !by.get(e.id)?.completed)));
      if (next) out.push({ track: toTrack(next, (await db.podcasts.get(s.id)) ?? s.podcast), state: by.get(next.id), last: Math.max(0, ...states.map((x) => x.lastPlayedAt ?? 0)) });
    }
    return out.sort((a, b) => b.last - a.last);
  }, []);
  const left = (r: { track: Track; state?: EpisodeState }) => Math.max(0, r.track.duration - (r.state?.position ?? 0));
  const shown = (rows ?? []).filter((r) => !limit || (left(r) > 0 && left(r) <= limit * 60));
  return (
    <>
      <p className="sub">The next chapter of every story you have accepted. How long do you have?</p>
      <div className="chips">
        {[0, 15, 30, 45, 60, 90].map((m) => (
          <button key={m} className="chip" aria-pressed={limit === m} onClick={() => setLimit(m)}>
            {m ? `${m} minutes` : 'All the time in the world'}
          </button>
        ))}
      </div>
      {shown.length ? (
        <>
          <div className="panel eplist" style={{ padding: '4px 10px' }}>
            {shown.map((r) => (
              <TrackRow key={r.track.id} track={r.track} state={r.state} showArt showName />
            ))}
          </div>
          <button className="btn" style={{ marginTop: 14 }} onClick={() => void enqueueMany(shown.map((r) => r.track)).then(() => say('Added to Up Next', plural(shown.length, 'chapter'), 'path-distance'))}>
            Queue all of these
          </button>
        </>
      ) : (
        <Empty icon="hourglass" title={rows?.length ? 'Nothing that short' : 'No stories in progress'} />
      )}
    </>
  );
}

function Satchel() {
  const rows = useLiveQuery(async () => {
    const all = (await db.downloads.toArray()).sort((a, b) => b.at - a.at);
    const states = await db.states.bulkGet(all.map((d) => d.id));
    return Promise.all(
      all.map(async (d, i) => {
        const ep = states[i] ? undefined : await db.episodes.get(d.id);
        const podcast = ep && (await db.podcasts.get(ep.podcastId));
        return { d, state: states[i], track: states[i]?.track ?? (ep && podcast ? toTrack(ep, podcast) : undefined) };
      }),
    );
  }, []);
  const total = (rows ?? []).reduce((t, r) => t + (r.d.status === 'done' ? r.d.total || r.d.bytes : 0), 0);
  if (!rows?.length)
    return (
      <Empty icon="knapsack" title="Your satchel is empty">
        <p>{isNative ? 'Download chapters from their menu, or open a show’s settings to keep the next few packed for you.' : 'Some shows can be saved in the browser. For reliable offline listening, the Android app is the better mule.'}</p>
        {!isNative && (
          <Link className="btn" to="/download">
            Get the Android app
          </Link>
        )}
      </Empty>
    );
  return (
    <>
      <div className="row small dim" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span>
          {plural(rows.length, 'chapter')}, {fmtBytes(total)}
        </span>
        <Danger ask="Empty the satchel?" onYes={() => void Promise.all(rows.map((r) => removeDownload(r.d.id)))}>
          Remove all
        </Danger>
      </div>
      <div className="panel eplist" style={{ padding: '4px 10px' }}>
        {rows.map((r) =>
          r.track ? (
            <TrackRow
              key={r.d.id}
              track={r.track}
              state={r.state}
              showArt
              showName
              action={
                <button className="iconbtn" aria-label="Remove download" onClick={() => void removeDownload(r.d.id)}>
                  <Ui name="trash" />
                </button>
              }
            />
          ) : null,
        )}
      </div>
    </>
  );
}

function Moments() {
  const rows = useLiveQuery(async () => alive(await db.bookmarks.orderBy('createdAt').reverse().toArray()), []);
  if (!rows?.length)
    return (
      <Empty icon="bookmark" title="No moments pressed yet">
        <p>Tap the ribbon in the player when something stops you in your tracks.</p>
      </Empty>
    );
  return (
    <div className="stack">
      {rows.map((m) => (
        <article key={m.id} className="panel row" style={{ alignItems: 'start' }}>
          <Art src={m.track.artwork} size={120} className="thumb-s" />
          <div className="grow">
            <p style={{ fontSize: '1.12rem', fontStyle: m.note ? undefined : 'italic' }}>{m.note || 'A moment worth keeping'}</p>
            <p className="small dim">
              {m.track.title}, {m.track.podcastTitle}
            </p>
          </div>
          <button className="btn small" onClick={() => void playTrack(m.track, { from: Math.max(0, m.time - 5) })}>
            <Ui name="play" />
            {fmtClock(m.time)}
          </button>
          <Danger ask="Remove?" onYes={() => void erase('bookmarks', m.id)}>
            <Ui name="trash" />
          </Danger>
        </article>
      ))}
    </div>
  );
}

function History() {
  const [limit, setLimit] = useState(60);
  const [stars, setStars] = useState(false);
  const rows = useLiveQuery(async () => {
    const all = alive(await db.states.orderBy('lastPlayedAt').reverse().limit(stars ? 5000 : limit).toArray());
    return (stars ? all.filter((s) => s.starred) : all.filter((s) => s.lastPlayedAt)).slice(0, limit);
  }, [limit, stars]);
  const days = useMemo(() => {
    const out = new Map<string, EpisodeState[]>();
    for (const s of rows ?? []) out.set(dayKey(s.lastPlayedAt ?? 0), [...(out.get(dayKey(s.lastPlayedAt ?? 0)) ?? []), s]);
    return [...out];
  }, [rows]);
  return (
    <>
      <div className="chips">
        <button className="chip" aria-pressed={!stars} onClick={() => setStars(false)}>
          Everything heard
        </button>
        <button className="chip" aria-pressed={stars} onClick={() => setStars(true)}>
          Favourite chapters
        </button>
      </div>
      {!rows?.length && <Empty icon="footprint" title={stars ? 'No favourites yet' : 'No footprints yet'} />}
      {days.map(([d, list]) => (
        <Section key={d} title={d === dayKey() ? 'Today' : fmtDate(list[0].lastPlayedAt ?? 0, { weekday: 'long', day: 'numeric', month: 'long' })}>
          <div className="panel eplist" style={{ padding: '4px 10px' }}>
            {list.map((s) => (
              <TrackRow key={s.id} track={s.track} state={s} showArt showName />
            ))}
          </div>
        </Section>
      ))}
      {(rows?.length ?? 0) >= limit && (
        <div className="stack center" style={{ marginTop: 16 }}>
          <button className="btn" onClick={() => setLimit(limit + 100)}>
            Further back
          </button>
        </div>
      )}
    </>
  );
}

const LIST_ICONS = ['lyre', 'campfire', 'night-sleep', 'walking-boot', 'hearts', 'haunting', 'coffee-cup', 'compass'];

function Lists() {
  const go = useNavigate();
  const [name, setName] = useState('');
  const rows = useLiveQuery(async () => alive(await db.playlists.toArray()).sort((a, b) => b.updatedAt - a.updatedAt), []);
  return (
    <>
      <form
        className="row"
        style={{ marginBottom: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const id = newId();
          void save('playlists', { id, name: name.trim(), icon: LIST_ICONS[(rows?.length ?? 0) % LIST_ICONS.length], tracks: [], createdAt: Date.now() }).then(() => void go(`/list/${id}`));
        }}
      >
        <input className="input" maxLength={60} placeholder="Name a new songbook" value={name} onChange={(e) => setName(e.target.value)} aria-label="Playlist name" />
        <button className="btn primary">Create</button>
      </form>
      <div className="halls">
        {rows?.map((p) => (
          <Link key={p.id} to={`/list/${p.id}`} className="hall plain">
            <Icon name={p.icon} />
            <span>
              <b>{p.name}</b>
              <small>
                {plural(p.tracks.length, 'chapter')}, {fmtSpan(p.tracks.reduce((t, x) => t + x.duration, 0))}
              </small>
            </span>
          </Link>
        ))}
      </div>
      {rows && !rows.length && (
        <Empty icon="lyre" title="No songbooks yet">
          <p>Gather chapters from any shows into one list: bedtime tales, long drives, stories for the bath.</p>
        </Empty>
      )}
    </>
  );
}

export function ListPage() {
  const { id = '' } = useParams();
  const go = useNavigate();
  const list = useLiveQuery(() => db.playlists.get(id), [id]);
  const states = useLiveQuery(async () => (list ? new Map((await db.states.bulkGet(list.tracks.map((t) => t.id))).filter((s) => !!s).map((s) => [s.id, s])) : new Map<string, EpisodeState>()), [list]);
  if (!list || list.deleted) return <Empty icon="burning-book" title="That songbook is gone" />;
  const put = (p: Partial<Playlist>) => save('playlists', { ...list, ...p });
  const move = (i: number, d: number) => {
    const tracks = list.tracks.slice();
    [tracks[i], tracks[i + d]] = [tracks[i + d], tracks[i]];
    void put({ tracks });
  };
  return (
    <>
      <div className="pagehead">
        <Link to="/journal?tab=lists" className="row dim">
          <Ui name="left" />
          All songbooks
        </Link>
        <input className="input title" style={{ background: 'none', border: 0, padding: 0 }} maxLength={60} defaultValue={list.name} onBlur={(e) => e.target.value.trim() && void put({ name: e.target.value.trim() })} aria-label="Playlist name" />
        <div className="row wrap">
          <button className="btn primary" disabled={!list.tracks.length} onClick={() => void playTrack(list.tracks[0]).then(() => enqueueMany(list.tracks.slice(1)))}>
            <Ui name="play" />
            Play all
          </button>
          <button className="btn" disabled={!list.tracks.length} onClick={() => void enqueueMany(list.tracks).then(() => say('Added to Up Next', list.name, 'path-distance'))}>
            Add to Up Next
          </button>
          <Danger
            className="btn ghost"
            ask="Burn this songbook?"
            onYes={() => {
              void erase('playlists', id);
              void go('/journal?tab=lists');
            }}
          >
            Delete
          </Danger>
        </div>
      </div>
      {list.tracks.length ? (
        <div className="panel eplist" style={{ padding: '4px 10px' }}>
          {list.tracks.map((t, i) => (
            <TrackRow
              key={t.id}
              track={t}
              state={states?.get(t.id)}
              showArt
              showName
              action={
                <>
                  <button className="iconbtn" disabled={!i} onClick={() => move(i, -1)} aria-label="Move up">
                    <Ui name="up" />
                  </button>
                  <button className="iconbtn" onClick={() => void put({ tracks: list.tracks.filter((x) => x.id !== t.id) })} aria-label="Remove from list">
                    <Ui name="close" />
                  </button>
                </>
              }
            />
          ))}
        </div>
      ) : (
        <Empty icon="lyre" title="Blank pages">
          <p>Open the menu beside any chapter and choose “Add to a songbook”.</p>
        </Empty>
      )}
    </>
  );
}

export function JournalPage() {
  const names = useNames();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'quests';
  const tabs: [string, string][] = [
    ['quests', names('quests')],
    ['next', 'Next chapters'],
    ['road', names('road')],
    ['satchel', names('satchel')],
    ['lists', names('lists')],
    ['moments', names('moments')],
    ['history', names('history')],
  ];
  return (
    <>
      <div className="pagehead" style={{ marginBottom: 0 }}>
        <h1 className="title">{names('journal')}</h1>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'quests' ? {} : { tab: id }, { replace: true })}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'quests' && <Quests />}
      {tab === 'next' && <NextChapters />}
      {tab === 'road' && <QueueList />}
      {tab === 'satchel' && <Satchel />}
      {tab === 'lists' && <Lists />}
      {tab === 'moments' && <Moments />}
      {tab === 'history' && <History />}
    </>
  );
}
