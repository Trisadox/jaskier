import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { deed, markHeard, useHero } from '../game/engine';
import { db, save, type StoredEpisode } from '../lib/db';
import { listingToPodcast, refreshShow, resolveShow, storyOrder, toListing, toRef, toTrack } from '../lib/directory';
import { guildFor } from '../lib/guilds';
import { isNative } from '../lib/http';
import { recommend } from '../lib/recs';
import { useSettings } from '../lib/settings';
import { episodePath, podcastPath, sharePodcast, shareTrack } from '../lib/share';
import { abandon, accept, tuneShow } from '../lib/subs';
import type { EpisodeState, Podcast } from '../lib/types';
import { fmtBytes, fmtClock, fmtDate, fmtNum, fmtSpan, plural } from '../lib/util';
import { downloadMany, enqueueMany, freeSpace, playTrack, removeDownloads, seek, usePlayer } from '../player/store';
import { announce, useRealm } from '../realm';
import { Art, Danger, Empty, Icon, Notes, Prose, Seal, Section, Sheet, Stars, Switch, Ui } from '../ui/bits';
import { errand, PlayDisc, rewardFor, Shelf, ShowCard, Tags, TrackMenu, TrackRow } from '../ui/cards';
import { useAccepted, useAsync, useCatalog, useShowStates, useSubs } from '../ui/hooks';
import { useNames } from '../ui/names';
import { sfx } from '../ui/sfx';
import { complain, say } from '../ui/store';
import { FoundIn, GatherSheet } from './Questline';
import { Byline, Cheer, NeedsHero, PostMenu, ThreadList, ThreadComposer } from './Tavern';

/** Someone arrived from a shared link: say hello, offer the app, get out of the way. */
export function Newcomer() {
  const profile = useHero((s) => s.profile);
  const [gone, setGone] = useState(false);
  const here = location.hash.slice(1);
  if (profile || gone || isNative) return null;
  return (
    <div className="panel fancy newcomer">
      <Icon name="tavern-sign" />
      <div className="grow">
        <b>Someone thought you would like this tale.</b>
        <p className="small dim">You can listen right here. Make a hero to earn XP, keep your place and talk about it.</p>
      </div>
      <div className="row wrap">
        <Link className="btn primary small" to={`/welcome?then=${encodeURIComponent(here)}`}>
          Create your hero
        </Link>
        <a className="btn small" href={`intent://open${here}#Intent;scheme=jaskier;package=io.github.trisadox.jaskier;S.browser_fallback_url=${encodeURIComponent(new URL('#/download', location.href).href)};end`}>
          Open in the app
        </a>
        <button className="iconbtn" aria-label="Dismiss" onClick={() => setGone(true)}>
          <Ui name="close" />
        </button>
      </div>
    </div>
  );
}

export function usePodcast(ref: string) {
  const [id, setId] = useState<string>();
  const [error, setError] = useState<Error>();
  const [busy, setBusy] = useState(true);
  const [stub, setStub] = useState<Podcast>();
  useEffect(() => {
    let live = true;
    setId(undefined);
    setStub(undefined);
    setError(undefined);
    setBusy(true);
    void (async () => {
      try {
        const show = await resolveShow(ref);
        if (!live) return;
        setStub(show);
        setId(show.id);
        await refreshShow(show);
      } catch (e) {
        if (live) setError(e as Error);
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [ref]);
  const stored = useLiveQuery(() => (id ? db.podcasts.get(id) : undefined), [id]);
  const episodes = useLiveQuery(async () => (id ? db.episodes.where('podcastId').equals(id).toArray() : undefined), [id]);
  return { podcast: stored ?? stub, episodes, error, busy, id };
}

/* ----------------------------------------------------------------- reviews */

function ReviewForm({ podcast, mine, done }: { podcast: Podcast; mine?: { stars: number; text: string }; done: () => void }) {
  const [stars, setStars] = useState(mine?.stars ?? 0);
  const [text, setText] = useState(mine?.text ?? '');
  const [busy, setBusy] = useState(false);
  const realm = useRealm((s) => s.realm);
  return (
    <form
      className="parchment v3 stack"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        realm
          .saveReview(toRef(podcast), stars, text.trim())
          .then(async () => {
            await deed('review', podcast.id, `Reviewed ${podcast.title}`);
            void announce(`review:${podcast.id}`, { kind: 'review', text: `gave ${podcast.title} ${plural(stars, 'star')}`, podcast: toRef(podcast) });
            sfx.stamp();
            say('Your verdict is posted', podcast.title, 'scroll-quill');
            done();
          })
          .catch((err) => complain('The review would not stick', err))
          .finally(() => setBusy(false));
      }}
    >
      <b style={{ font: '400 1.3rem var(--head)' }}>{mine ? 'Revise your verdict' : 'Your verdict'}</b>
      <Stars value={stars} onPick={setStars} />
      <textarea className="area" maxLength={4000} placeholder="What should another traveller know? Hide story details in ||double bars||." value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn wax" disabled={!stars || busy}>
        Seal it
      </button>
    </form>
  );
}

function Reviews({ podcast }: { podcast: Podcast }) {
  const { realm, session } = useRealm();
  const [writing, setWriting] = useState(false);
  const { data, error, reload } = useAsync(() => realm.reviews({ podcastId: podcast.id }), [realm, podcast.id, session?.userId]);
  if (error) return <Empty icon="broken-wall" title={error.message} />;
  const mine = data?.find((r) => r.mine);
  const avg = data?.length ? data.reduce((t, r) => t + r.stars, 0) / data.length : 0;
  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        {data?.length ? (
          <span className="row">
            <b className="gold" style={{ font: '700 2rem var(--display)' }}>
              {avg.toFixed(1)}
            </b>
            <Stars value={avg} />
            <span className="dim">{plural(data.length, 'review')}</span>
          </span>
        ) : (
          <span className="dim">No one has reviewed this quest here yet.</span>
        )}
        <NeedsHero>
          <button className="btn" onClick={() => setWriting(!writing)}>
            <Icon name="scroll-quill" />
            {mine ? 'Revise my review' : 'Write a review'}
          </button>
        </NeedsHero>
      </div>
      {writing && (
        <ReviewForm
          podcast={podcast}
          mine={mine}
          done={() => {
            setWriting(false);
            reload();
          }}
        />
      )}
      {data?.map((r) => (
        <article className="panel stack" key={r.id} style={{ gap: 9 }}>
          <div className="row">
            <Byline who={r.author} at={r.at} />
            <span className="grow" />
            <PostMenu kind="review" id={r.id} mine={r.mine} author={r.author} done={reload} />
          </div>
          <Stars value={r.stars} />
          {r.text && <Prose text={r.text} />}
          <Cheer kind="review" id={r.id} count={r.cheers} on={r.cheered} />
        </article>
      ))}
    </div>
  );
}

/* --------------------------------------------------------- show settings */

const LOUDNESS = [1, 1.5, 2, 2.5, 3, 4];

function TuneSheet({ podcast, close, gather }: { podcast: Podcast; close: () => void; gather: () => void }) {
  const sub = useSubs()?.find((s) => s.id === podcast.id);
  const base = useSettings();
  if (!sub) return null;
  const s = sub.settings;
  const set = (settings: typeof s) => void tuneShow(podcast.id, { settings });
  /** Follow the usual setting, or have a rule of its own. */
  const rule = (label: string, key: 'skipAds' | 'skipCredits' | 'removeWhenDone', usual: boolean) => (
    <label className="field">
      <span>{label}</span>
      <select className="select" value={s[key] === undefined ? '' : String(s[key])} onChange={(e) => set({ [key]: e.target.value ? e.target.value === 'true' : undefined })}>
        <option value="">Usual ({usual ? 'yes' : 'no'})</option>
        <option value="true">Always</option>
        <option value="false">Never</option>
      </select>
    </label>
  );
  return (
    <Sheet title={`Settings for ${podcast.title}`} close={close}>
      <div>
        <Switch title="Tell me about new chapters" on={s.notify !== false} set={(v) => set({ notify: v })} />
        <Switch title="Trim silence" disabled={!isNative} hint={isNative ? undefined : 'Available in the Android app.'} on={isNative && (s.trimSilence ?? base.trimSilence)} set={(v) => set({ trimSilence: v })} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 12 }}>
        <label className="field">
          <span>Speed</span>
          <select className="select" value={s.speed ?? ''} onChange={(e) => set({ speed: e.target.value ? Number(e.target.value) : undefined })}>
            <option value="">Usual ({base.speed}x)</option>
            {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5, 3].map((n) => (
              <option key={n} value={n}>
                {n}x
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Loudness</span>
          <select className="select" value={s.volume ?? (s.boost ? 2 : '')} onChange={(e) => set({ volume: e.target.value ? Number(e.target.value) : undefined, boost: undefined })}>
            <option value="">Usual ({Math.round(base.volume * 100)}%)</option>
            {[...new Set([...LOUDNESS, ...(s.volume ? [s.volume] : [])])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>
                {Math.round(n * 100)}%
              </option>
            ))}
          </select>
        </label>
        {rule('Skip adverts', 'skipAds', base.skipAds)}
        {rule('Skip the credits', 'skipCredits', base.skipCredits)}
        <label className="field">
          <span>Skip intro (seconds)</span>
          <input className="input" type="number" min={0} max={600} value={s.skipIntro ?? 0} onChange={(e) => set({ skipIntro: Math.max(0, Number(e.target.value)) })} />
        </label>
        <label className="field">
          <span>Skip ending (seconds)</span>
          <input className="input" type="number" min={0} max={600} value={s.skipOutro ?? 0} onChange={(e) => set({ skipOutro: Math.max(0, Number(e.target.value)) })} />
        </label>
        <label className="field">
          <span>Order</span>
          <select className="select" value={s.order ?? 'story'} onChange={(e) => set({ order: e.target.value as 'story' | 'newest' })}>
            <option value="story">Story order</option>
            <option value="newest">Newest first</option>
          </select>
        </label>
        <label className="field">
          <span>Keep downloaded</span>
          <select className="select" disabled={!isNative} value={s.autoDownload ?? 0} onChange={(e) => set({ autoDownload: Number(e.target.value) })}>
            {[0, 1, 2, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n ? `Next ${n}` : isNative ? 'Nothing' : 'Android app only'}
              </option>
            ))}
          </select>
        </label>
        {rule('Delete downloads once heard', 'removeWhenDone', base.removeWhenDone)}
      </div>
      <button className="btn" onClick={gather}>
        <Icon name="treasure-map" />
        Put it in a questline
      </button>
      <Danger
        className="btn ghost"
        ask="Yes, abandon it"
        onYes={() => {
          void abandon(podcast.id);
          say('Quest abandoned', 'Your progress and XP are kept.', 'tied-scroll');
          close();
        }}
      >
        Abandon this quest
      </Danger>
    </Sheet>
  );
}

/* --------------------------------------------------------------- downloads */

/** Speech at the usual 128 kbit/s, for feeds that do not say how large their files are. */
const sizeOf = (e: StoredEpisode) => (e.bytes && e.bytes > 100_000 ? e.bytes : e.duration * 16_000);

/** Pack a whole show for the road, or what is still unheard of it. */
function PackSheet({ podcast, story, states, close }: { podcast: Podcast; story: StoredEpisode[]; states: Map<string, EpisodeState>; close: () => void }) {
  const names = useNames();
  const base = useSettings();
  const sub = useSubs()?.find((s) => s.id === podcast.id);
  const packed = useLiveQuery(() => db.downloads.where('podcastId').equals(podcast.id).toArray(), [podcast.id]);
  const space = useAsync(freeSpace, []);
  const [which, setWhich] = useState<'unheard' | 'next' | 'all'>('unheard');
  const newestFirst = sub?.settings.order === 'newest';
  const have = new Map((packed ?? []).filter((d) => d.status !== 'failed').map((d) => [d.id, d]));
  const missing = story.filter((e) => !have.has(e.id));
  const unheard = missing.filter((e) => !states.get(e.id)?.completed);
  const choices = { unheard, next: newestFirst ? unheard.slice(-10) : unheard.slice(0, 10), all: missing };
  const picked = choices[which];
  const size = picked.reduce((t, e) => t + sizeOf(e), 0);
  const free = space.data;
  const tight = free !== undefined && size > free - 200e6;
  const done = [...have.values()].filter((d) => d.status === 'done');
  const moving = [...have.values()].filter((d) => d.status !== 'done');
  const waiting = moving.find((d) => d.reason)?.reason;
  const remove = sub?.settings.removeWhenDone ?? base.removeWhenDone;
  const setRemove = (v: boolean) => (sub ? void tuneShow(podcast.id, { settings: { removeWhenDone: v } }) : base.set({ removeWhenDone: v }));
  return (
    <Sheet title={`Download ${podcast.title}`} close={close}>
      {moving.length > 0 && (
        <div className="callout">
          <Icon name="knapsack" />
          <div className="grow stack" style={{ gap: 6 }}>
            <span>
              {done.length} of {plural(have.size, 'chapter')} packed. {waiting ?? 'You can leave this page, the packing goes on.'}
            </span>
            <div className="bar">
              <i style={{ width: `${((done.length + moving.reduce((t, d) => t + d.progress, 0)) / have.size) * 100}%` }} />
            </div>
          </div>
          <button className="btn small" onClick={() => void removeDownloads(moving.map((d) => d.id))}>
            Stop
          </button>
        </div>
      )}
      {missing.length ? (
        <>
          <div className="stack" role="radiogroup" aria-label="Which chapters" style={{ gap: 6 }}>
            {(
              [
                ['unheard', 'Everything I have not heard'],
                ['next', 'The next ten'],
                ['all', 'Every chapter, heard or not'],
              ] as const
            )
              .filter(([id]) => choices[id].length && (id !== 'next' || unheard.length > 10) && (id !== 'all' || missing.length > unheard.length))
              .map(([id, label]) => (
                <button key={id} role="radio" aria-checked={which === id} className={`chip${which === id ? ' on' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => setWhich(id)}>
                  <span>{label}</span>
                  <span>{fmtNum(choices[id].length)}</span>
                </button>
              ))}
          </div>
          <div>
            <Switch title="Delete each one once I have heard it" hint={sub ? 'Only for this show.' : undefined} on={remove} set={setRemove} />
            {isNative && <Switch title="Only on Wi-Fi" on={base.wifiOnly} set={(wifiOnly) => base.set({ wifiOnly })} />}
          </div>
          <p className="small dim">
            {picked.length ? `${plural(picked.length, names('chapter'))}, about ${fmtBytes(size)}.` : 'Nothing left to pack.'}
            {free !== undefined && ` ${fmtBytes(Math.max(0, free))} free on this device.`}
            {!isNative && ' Not every host lets a browser download, the Android app always can.'}
          </p>
          {tight && picked.length > 0 && (
            <div className="callout">
              <Icon name="cracked-shield" />
              <span>That is more than fits. Pack the next ten, or make room first.</span>
            </div>
          )}
          <button
            className="btn primary"
            disabled={!picked.length || tight}
            onClick={() => {
              const tracks = picked.map((e) => toTrack(e, podcast));
              void downloadMany(newestFirst ? tracks.reverse() : tracks).catch((e) => complain('The satchel would not open', e));
              say('Packing your satchel', plural(picked.length, 'chapter'), 'knapsack');
            }}
          >
            <Ui name="download" />
            Download {fmtNum(picked.length)}
          </button>
        </>
      ) : (
        <p className="dim">Every chapter is in your satchel.</p>
      )}
      {done.length > 0 && (
        <Danger className="btn ghost" ask={`Delete ${plural(done.length, 'download')}?`} onYes={() => void removeDownloads(done.map((d) => d.id))}>
          Delete the {fmtNum(done.length)} on this device ({fmtBytes(done.reduce((t, d) => t + (d.total || d.bytes), 0))})
        </Danger>
      )}
    </Sheet>
  );
}


/* ------------------------------------------------------------------- show */

const STATUS = (p: Podcast, n: number) => {
  const quiet = p.lastEpisodeAt ? (Date.now() - p.lastEpisodeAt) / 86400e3 : 0;
  if (p.complete) return `Complete story, ${plural(n, 'chapter')}`;
  if (quiet > 540) return `Resting since ${new Date(p.lastEpisodeAt!).getFullYear()}, ${plural(n, 'chapter')}`;
  return `Still being told, ${plural(n, 'chapter')}`;
};

export function PodcastPage() {
  const { ref = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const names = useNames();
  const { podcast, episodes, error, busy } = usePodcast(ref);
  const states = useShowStates(podcast?.id);
  const sub = useSubs()?.find((s) => s.id === podcast?.id);
  const medal = useLiveQuery(() => (podcast ? db.badges.get(`show:${podcast.id}`) : undefined), [podcast?.id]);
  const catalog = useCatalog();
  const accepted = useAccepted();
  const current = usePlayer((s) => s.track?.podcastId === podcast?.id && s.playing);
  const tab = params.get('tab') ?? 'chapters';
  const [order, setOrder] = useState<'story' | 'newest'>();
  const [season, setSeason] = useState<number | 'all'>('all');
  const [extras, setExtras] = useState(false);
  const [unheard, setUnheard] = useState(false);
  const [find, setFind] = useState('');
  const [sheet, setSheet] = useState<'tune' | 'pack' | 'gather'>();
  const [more, setMore] = useState(60);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    if (sub) void save('subs', { ...sub, seenAt: Math.max(sub.seenAt, podcast?.lastEpisodeAt ?? 0) });
  }, [sub?.id, podcast?.lastEpisodeAt]);

  const story = useMemo(() => storyOrder((episodes ?? []).filter((e) => e.kind === 'full')), [episodes]);
  const numbers = useMemo(() => new Map(story.map((e, i) => [e.id, i + 1])), [story]);
  const seasons = useMemo(() => [...new Set(story.map((e) => e.season).filter((n): n is number => !!n))].sort((a, b) => a - b), [story]);
  const how = order ?? sub?.settings.order ?? 'story';
  const listed = useMemo(() => {
    const t = find.trim().toLowerCase();
    let all = storyOrder(episodes ?? []).filter((e) => (extras || t ? true : e.kind === 'full') && (season === 'all' || e.season === season) && (!t || `${e.title} ${e.summary}`.toLowerCase().includes(t)) && (!unheard || !states.get(e.id)?.completed));
    if (how === 'newest') all = all.reverse();
    return all;
  }, [episodes, extras, season, find, how, unheard, states]);

  const similar = useMemo(() => {
    if (!podcast?.title || !catalog?.shows.length) return [];
    const heard = story.filter((e) => states.has(e.id));
    return recommend([{ show: podcast, heard }], catalog.shows, { exclude: new Set([podcast.id, ref, podcast.appleId ? `a${podcast.appleId}` : '']), limit: 18 });
  }, [podcast?.id, podcast?.fetchedAt, catalog, states.size]);

  if (error && !episodes?.length)
    return (
      <Empty icon="broken-wall" title="This notice cannot be read">
        <p>{error.message}</p>
        <Link className="btn" to="/explore">
          Find another quest
        </Link>
      </Empty>
    );
  if (!podcast?.title)
    return (
      <div className="stack">
        <div className="skeleton" style={{ height: 300 }} />
        <div className="skeleton" style={{ height: 60 }} />
        <div className="skeleton" style={{ height: 60 }} />
      </div>
    );

  const guild = guildFor(podcast);
  const heard = story.filter((e) => states.get(e.id)?.completed).length;
  const begun = story.find((e) => !states.get(e.id)?.completed && (states.get(e.id)?.position ?? 0) > 20);
  const lastHeard = story.findLast((e) => states.get(e.id)?.completed);
  const next = begun ?? (lastHeard ? story.slice(story.indexOf(lastHeard) + 1).find((e) => !states.get(e.id)?.completed) : undefined) ?? story.find((e) => !states.get(e.id)?.completed) ?? story[0];
  const hours = story.reduce((t, e) => t + e.duration, 0) / 3600;
  const reward = rewardFor({ hours, episodeCount: story.length });
  const tabs: [string, string][] = [
    ['chapters', names('chapters')],
    ['about', 'About'],
    ['reviews', 'Reviews'],
    ['talk', names('tavern')],
    ['similar', 'More like this'],
  ];
  const tracks = listed.map((e) => toTrack(e, podcast));

  return (
    <>
      <Newcomer />
      <div className="parchment v1 showhead">
        <i className="nail gold" />
        <div className="cover">
          <Art src={podcast.artwork} size={600} alt={`Cover of ${podcast.title}`} />
          {sub && <span className="stamp">{names('accepted')}</span>}
        </div>
        <div className="stack" style={{ gap: 9 }}>
          <span className="small" style={{ color: 'var(--ink-dim)' }}>
            {guild.name}
          </span>
          <h1>{podcast.title}</h1>
          <p className="small">{podcast.author}</p>
          <Tags tags={podcast.tags ?? podcast.genres.slice(0, 4)} />
          <p className={`blurb${wide ? '' : ' clamp3'}`} onClick={() => setWide(!wide)} style={{ cursor: 'pointer' }}>
            {podcast.description}
          </p>
          <div className="row wrap" style={{ gap: 10, marginTop: 4 }}>
            {next && (
              <button className="btn wax" onClick={() => void playTrack(toTrack(next, podcast))}>
                <Ui name={current ? 'pause' : 'play'} />
                {begun ? 'Continue' : heard && heard < story.length ? `Play chapter ${numbers.get(next.id)}` : heard ? 'Hear it again' : 'Begin at the beginning'}
              </button>
            )}
            {sub ? (
              <button className="btn" onClick={() => setSheet('tune')}>
                <Ui name="gear" />
                Settings
              </button>
            ) : (
              <button
                className="btn primary"
                onClick={() => {
                  sfx.stamp();
                  void accept(podcast);
                }}
              >
                <Icon name="wax-seal" />
                {names('accept')}
              </button>
            )}
            <button className="btn" onClick={() => void sharePodcast(podcast)}>
              <Ui name="share" />
              Share
            </button>
            <button className="btn" disabled={!story.length} onClick={() => setSheet('pack')}>
              <Ui name="download" />
              Download
            </button>
            <button className="btn" onClick={() => setSheet('gather')}>
              <Icon name="treasure-map" />
              {names('questlines')}
            </button>
            {podcast.funding?.[0] && (
              <a className="btn" href={podcast.funding[0].url} target="_blank" rel="noopener noreferrer" title={podcast.funding[0].text}>
                <Icon name="two-coins" />
                Toss a coin
              </a>
            )}
          </div>
        </div>
        <Seal icon={guild.icon} hue={guild.hue} title={guild.plain} />
      </div>

      <div className="panel questbar">
        <div className="stat">
          <b>
            {heard}/{story.length}
          </b>
          <span>{names('chapters').toLowerCase()} heard</span>
        </div>
        <div className="stat">
          <b>{fmtNum(hours)}h</b>
          <span>{errand(hours)}</span>
        </div>
        {reward && (
          <div className="stat">
            <b>{fmtNum(reward.xp)}</b>
            <span>XP in all</span>
          </div>
        )}
        <div className="grow stack" style={{ gap: 7, minWidth: 190 }}>
          <div className="row small" style={{ justifyContent: 'space-between' }}>
            <span>{STATUS(podcast, story.length)}</span>
            {medal ? (
              <span className="gold row" style={{ gap: 5 }}>
                <Icon name="laurels" />
                {medal.tier && medal.tier > 1 ? `Completed ×${medal.tier}` : podcast.complete ? 'Completed' : 'Caught up'}
              </span>
            ) : (
              <span className="dim">{story.length ? Math.round((heard / story.length) * 100) : 0}% to the medallion</span>
            )}
          </div>
          <div className="bar" style={{ height: 9 }}>
            <i style={{ width: `${story.length ? (heard / story.length) * 100 : 0}%` }} />
          </div>
        </div>
      </div>
      {podcast.partial && (
        <div className="callout" style={{ marginTop: 12 }}>
          <Icon name="folded-paper" />
          <span>This show’s host does not open its feed to websites, so only the latest {episodes?.length} chapters are listed. The Android app shows them all.</span>
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'chapters' ? {} : { tab: id }, { replace: true })}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'chapters' && (
        <>
          <div className="chips">
            <button className="chip on" onClick={() => setOrder(how === 'story' ? 'newest' : 'story')}>
              <Ui name="sort" />
              {how === 'story' ? 'Story order' : 'Newest first'}
            </button>
            <button className="chip" aria-pressed={unheard} onClick={() => setUnheard(!unheard)}>
              Unheard only
            </button>
            <button className="chip" aria-pressed={extras} onClick={() => setExtras(!extras)}>
              Trailers and extras
            </button>
            {seasons.length > 1 && (
              <>
                <button className="chip" aria-pressed={season === 'all'} onClick={() => setSeason('all')}>
                  All seasons
                </button>
                {seasons.map((n) => (
                  <button key={n} className="chip" aria-pressed={season === n} onClick={() => setSeason(n)}>
                    Season {n}
                  </button>
                ))}
              </>
            )}
          </div>
          <div className="row" style={{ marginBottom: 8 }}>
            <input className="input" type="search" placeholder={`Search ${podcast.title}`} value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search chapters" />
            <button className="btn ghost small" disabled={!listed.length} onClick={() => void enqueueMany(tracks.filter((t) => !states.get(t.id)?.completed).slice(0, 100)).then(() => say('The road is long now', 'Unheard chapters were added to Up Next.', 'path-distance'))}>
              Queue all
            </button>
          </div>
          <div className="panel eplist" style={{ padding: '4px 10px' }}>
            {tracks.slice(0, more).map((t) => (
              <TrackRow key={t.id} track={t} state={states.get(t.id)} i={numbers.get(t.id)} />
            ))}
            {!listed.length && (busy ? <div className="skeleton" style={{ height: 240, margin: 8 }} /> : <Empty icon="empty-hourglass" title={find ? 'No chapter mentions that' : 'Nothing left unheard here'} />)}
          </div>
          {listed.length > more && (
            <div className="stack center" style={{ marginTop: 16 }}>
              <button className="btn" onClick={() => setMore(more + 200)}>
                Show more ({fmtNum(listed.length - more)} left)
              </button>
            </div>
          )}
          {story.length > 1 && heard < story.length && (
            <p className="small dim" style={{ marginTop: 14 }}>
              Already heard some of this elsewhere?{' '}
              <Danger className="link" ask="Tick them all, without XP?" onYes={() => void markHeard(story.map((e) => toTrack(e, podcast)), true)}>
                Mark every chapter as heard
              </Danger>
              , or use the menu on a single chapter.
            </p>
          )}
        </>
      )}
      {tab === 'about' && <About podcast={podcast} episodes={episodes ?? []} />}
      {tab === 'reviews' && <Reviews podcast={podcast} />}
      {tab === 'talk' && <ShowTalk podcast={podcast} />}
      {tab === 'similar' && (
        <div className="stack">
          <p className="sub">
            {states.size ? `Chosen from the ${plural(states.size, 'chapter')} you have opened here, what they were about, and the show’s own themes.` : 'Chosen from this show’s themes. Listen to a few chapters and these will follow what you actually heard.'} This is worked out on your device.
          </p>
          {similar.length ? (
            <div className="grid-shows">
              {similar.map((r) => (
                <ShowCard key={r.show.ref} show={r.show} why={r.because.slice(0, 2).map((b) => b[0].toUpperCase() + b.slice(1)).join('. ')} />
              ))}
            </div>
          ) : (
            <Empty icon="crystal-ball" title="The mists are thick">
              <p>Nothing close enough yet.</p>
            </Empty>
          )}
          <FoundIn podcastId={podcast.id} />
          <Podroll podcast={podcast} />
        </div>
      )}
      {tab !== 'similar' && similar.length > 3 && (
        <Section icon="footprint" title={accepted.has(podcast.id) ? 'When this road ends' : 'Travellers on similar roads'}>
          <Shelf>
            {similar.slice(0, 10).map((r) => (
              <ShowCard key={r.show.ref} show={r.show} why={r.because[0] && r.because[0][0].toUpperCase() + r.because[0].slice(1)} />
            ))}
          </Shelf>
        </Section>
      )}
      {sheet === 'tune' && <TuneSheet podcast={podcast} close={() => setSheet(undefined)} gather={() => setSheet('gather')} />}
      {sheet === 'pack' && <PackSheet podcast={podcast} story={story} states={states} close={() => setSheet(undefined)} />}
      {sheet === 'gather' && <GatherSheet podcast={toRef(podcast)} close={() => setSheet(undefined)} />}
    </>
  );
}

function Podroll({ podcast }: { podcast: Podcast & { podroll?: { feedUrl?: string }[] } }) {
  const found = useAsync(
    async () =>
      Promise.all(
        (podcast.podroll ?? []).slice(0, 8).map(async (r) => {
          const p = listingToPodcast({ ref: '', feedUrl: r.feedUrl, title: '', author: '', artwork: '', genres: [] });
          return toListing(await refreshShow(p).catch(() => p));
        }),
      ),
    [podcast.id],
  );
  const shows = found.data?.filter((s) => s.title);
  if (!shows?.length) return null;
  return (
    <Section icon="shaking-hands" title="The makers also recommend">
      <Shelf>
        {shows.map((s) => (
          <ShowCard key={s.ref} show={s} />
        ))}
      </Shelf>
    </Section>
  );
}

function About({ podcast, episodes }: { podcast: Podcast; episodes: StoredEpisode[] }) {
  const span = episodes.length ? `${fmtDate(Math.min(...episodes.map((e) => e.publishedAt || Infinity)))} to ${fmtDate(podcast.lastEpisodeAt ?? 0)}` : '';
  const rows: [string, React.ReactNode][] = [
    ['Told between', span],
    ['Language', podcast.language ? (new Intl.DisplayNames(undefined, { type: 'language', fallback: 'code' }).of(podcast.language.split('-')[0]) ?? podcast.language) : ''],
    ['Kind', podcast.serial ? 'One continuing story' : 'Separate episodes'],
    ['Content', podcast.explicit ? 'Marked explicit by its makers' : ''],
    ['Website', podcast.link && /^https?:/i.test(podcast.link) ? <a className="link" href={podcast.link} target="_blank" rel="noopener noreferrer">{podcast.link.replace(/^https?:\/\/(www\.)?/, '')}</a> : ''],
  ];
  return (
    <div className="cols side">
      <div className="panel">
        <div className="notes" style={{ whiteSpace: 'pre-line' }}>
          {podcast.description}
        </div>
        {!!podcast.people?.length && (
          <>
            <hr />
            <div className="row wrap" style={{ gap: 14 }}>
              {podcast.people.map((p) => (
                <Link key={p.name + p.role} to={`/explore?q=${encodeURIComponent(p.name)}`} className="row">
                  {p.img && <Art src={p.img} size={90} className="thumb-s" />}
                  <span>
                    <b>{p.name}</b>
                    <span className="small dim" style={{ display: 'block', textTransform: 'capitalize' }}>
                      {p.role ?? 'host'}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
      <dl className="panel stack">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt className="small dim">{k}</dt>
              <dd style={{ overflowWrap: 'anywhere' }}>{v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function ShowTalk({ podcast }: { podcast: Podcast }) {
  const { realm, session } = useRealm();
  const [writing, setWriting] = useState(false);
  const threads = useAsync(() => realm.threads({ podcastId: podcast.id }), [realm, podcast.id, session?.userId]);
  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <p className="sub">Talk about {podcast.title}. Threads about a chapter stay warded until you have heard it.</p>
        <NeedsHero>
          <button className="btn" onClick={() => setWriting(!writing)}>
            <Icon name="quill-ink" />
            Start a tale
          </button>
        </NeedsHero>
      </div>
      {writing && <ThreadComposer board="tales" podcast={toRef(podcast)} done={() => (setWriting(false), threads.reload())} />}
      <ThreadList data={threads} empty="No one has spoken of this show yet. Be the first." />
    </div>
  );
}

/* ----------------------------------------------------------------- chapter */

export function EpisodePage() {
  const { ref = '', episode = '' } = useParams();
  const [params] = useSearchParams();
  const names = useNames();
  const { podcast, episodes, error } = usePodcast(ref);
  const ep = episodes?.find((e) => e.id === episode);
  const state = useLiveQuery(() => db.states.get(episode), [episode]);
  const marks = useLiveQuery(() => db.bookmarks.where('episodeId').equals(episode).toArray(), [episode]);
  const { realm, session } = useRealm();
  const wards = useSettings((s) => s.spoilerWards);
  const [lifted, setLifted] = useState(false);
  const [menu, setMenu] = useState(false);
  const [writing, setWriting] = useState(false);
  const mine = usePlayer((s) => s.track?.id === episode);
  const threads = useAsync(async () => (podcast ? (await realm.threads({ podcastId: podcast.id })).filter((t) => t.episode?.id === episode) : []), [realm, podcast?.id, episode, session?.userId]);
  const story = useMemo(() => storyOrder((episodes ?? []).filter((e) => e.kind === 'full')), [episodes]);

  if (!ep || !podcast)
    return error || (episodes?.length && !ep) ? (
      <Empty icon="folded-paper" title="That chapter is missing">
        <p>{error?.message ?? 'It may have been withdrawn by its makers, or it is older than this browser can reach.'}</p>
        <Link className="btn" to={`/podcast/${ref}`}>
          See the whole show
        </Link>
      </Empty>
    ) : (
      <div className="skeleton" style={{ height: 340 }} />
    );

  const track = toTrack(ep, podcast);
  const at = Number(params.get('t')) || undefined;
  const i = story.findIndex((e) => e.id === ep.id);
  const warded = wards && !state?.completed && !lifted;
  const jump = (sec: number) => (mine ? seek(sec) : void playTrack(track, { from: sec }));

  return (
    <>
      <Newcomer />
      <div className="row dim" style={{ marginBottom: 12 }}>
        <Link to={podcastPath(podcast)} className="row">
          <Ui name="left" />
          {podcast.title}
        </Link>
      </div>
      <div className="cols side">
        <div className="stack" style={{ gap: 18 }}>
          <div className="parchment v2 stack">
            <i className="nail" />
            <div className="row" style={{ alignItems: 'start', gap: 16 }}>
              <div className="cover" style={{ width: 'min(28vw,130px)', flex: 'none' }}>
                <Art src={track.artwork} size={300} />
              </div>
              <div className="stack grow" style={{ gap: 6 }}>
                <span className="small" style={{ color: 'var(--ink-dim)' }}>
                  {ep.kind === 'full' ? `${i >= 0 ? `Chapter ${i + 1} of ${story.length}` : 'Chapter'}${ep.season ? `, season ${ep.season}` : ''}` : ep.kind === 'trailer' ? 'Trailer' : 'Extra'}
                </span>
                <h1 style={{ font: '400 clamp(1.4rem,4.6vw,2.1rem)/1.08 var(--head)' }}>{ep.title}</h1>
                <span className="small" style={{ color: 'var(--ink-dim)' }}>
                  {fmtDate(ep.publishedAt)}
                  {ep.duration ? `, ${fmtSpan(ep.duration)}` : ''}
                  {state?.completed ? `, heard ${fmtDate(state.completedAt ?? 0)}` : ''}
                </span>
              </div>
            </div>
            <div className="row wrap">
              <PlayDisc track={track} big from={at && !mine ? at : undefined} />
              {at && <span className="gold">Shared from {fmtClock(at)}</span>}
              <span className="grow" />
              <button className="btn" onClick={() => void shareTrack(track)}>
                <Ui name="share" />
                Share
              </button>
              <button className="btn" onClick={() => setMenu(true)}>
                <Ui name="more" />
                More
              </button>
            </div>
          </div>
          {!!marks?.filter((m) => !m.deleted).length && (
            <Section icon="bookmark" title={names('moments')}>
              {marks
                .filter((m) => !m.deleted)
                .sort((a, b) => a.time - b.time)
                .map((m) => (
                  <button key={m.id} className="cue row" onClick={() => jump(m.time)}>
                    <small style={{ width: 60 }}>{fmtClock(m.time)}</small>
                    <span className="grow">{m.note || 'A moment worth keeping'}</span>
                  </button>
                ))}
            </Section>
          )}
          <Section icon="scroll-unfurled" title="Notes">
            <div className="panel">{ep.html ? <Notes html={ep.html} onSeek={jump} /> : <p className="dim">{ep.summary || 'The makers left no notes.'}</p>}</div>
          </Section>
        </div>
        <div>
          <Section icon="beer-stein" title="Talk of this chapter">
            {warded ? (
              <div className="panel stack center ward">
                <Icon name="magic-shield" />
                <b>Spoiler ward</b>
                <p className="small dim">Finish this chapter and the ward lifts by itself. {threads.data?.length ? `${plural(threads.data.length, 'conversation')} behind it.` : ''}</p>
                <button className="btn ghost small" onClick={() => setLifted(true)}>
                  Lift it anyway
                </button>
              </div>
            ) : (
              <div className="stack">
                <NeedsHero>
                  <button className="btn wide" onClick={() => setWriting(!writing)}>
                    <Icon name="quill-ink" />
                    Say something
                  </button>
                </NeedsHero>
                {writing && <ThreadComposer board="theories" podcast={toRef(podcast)} episode={{ id: ep.id, title: ep.title }} done={() => (setWriting(false), threads.reload())} />}
                <ThreadList data={threads} compact empty="Quiet so far." />
              </div>
            )}
          </Section>
          <Section icon="path-distance" title="On this road">
            <div className="panel" style={{ padding: '4px 10px' }}>
              {story.slice(Math.max(0, i - 1), i + 4).map((e) => (
                <Link key={e.id} to={episodePath(toTrack(e, podcast))} className={`cue${e.id === ep.id ? ' now' : ''}`}>
                  <small>{story.indexOf(e) + 1} </small>
                  {e.title}
                </Link>
              ))}
            </div>
          </Section>
        </div>
      </div>
      {menu && <TrackMenu track={track} state={state} close={() => setMenu(false)} />}
    </>
  );
}
