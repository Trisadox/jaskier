import { useLiveQuery } from 'dexie-react-hooks';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { completeTrack, markHeard } from '../game/engine';
import { chapterXp, showCoins, showXp, XP_PER_MINUTE } from '../game/ranks';
import { alive, db, save } from '../lib/db';
import type { Listing } from '../lib/directory';
import { guildFor } from '../lib/guilds';
import { episodePath, shareTrack } from '../lib/share';
import type { EpisodeState, PodcastRef, Track } from '../lib/types';
import { fmtAgo, fmtClock, fmtDate, fmtNum, fmtSpan, plural } from '../lib/util';
import { dequeue, download, enqueue, newId, playTrack, removeDownload, toggle, usePlayer } from '../player/store';
import { Art, Icon, Seal, Sheet, Tilt, Ui } from './bits';
import { say } from './store';

/** Roughly what a whole show is worth, for the notice's reward line. */
export function rewardFor(l: Pick<Listing, 'hours' | 'episodeCount'>): { xp: number; coins: number } | undefined {
  const n = l.episodeCount;
  if (!n) return undefined;
  const hours = l.hours || n * 0.5;
  const each = chapterXp((hours * 3600) / n);
  return { xp: Math.round((hours * 60 * XP_PER_MINUTE + n * each + showXp(n)) / 100) * 100, coins: showCoins(n) + n * 4 };
}

export function errand(hours?: number): string {
  if (!hours) return 'A tale of unknown length';
  if (hours < 4) return "An evening's errand";
  if (hours < 14) return 'A few days on the road';
  if (hours < 45) return "A season's campaign";
  if (hours < 140) return 'A grand crusade';
  return "A lifetime's devotion";
}

const KINDS = ['Contract', 'Bounty', 'Wanted', 'Rumour', 'Summons', 'Plea for aid', 'Commission'];
const kindOf = (ref: string) => KINDS[[...ref].reduce((t, c) => t + c.charCodeAt(0), 0) % KINDS.length];

/** A podcast, pinned to the board as a quest notice. */
export function Notice({ show, i = 0, accepted, note, decree }: { show: Listing; i?: number; accepted?: boolean; note?: ReactNode; decree?: string }) {
  const guild = guildFor(show);
  const reward = rewardFor(show);
  const v = (show.ref.charCodeAt(show.ref.length - 1) % 3) + 1;
  const style = { ...Tilt(show.ref), '--i': i } as CSSProperties;
  const facts = (
    <div className="foot">
      <div>
        {show.episodeCount ? plural(show.episodeCount, 'chapter') : 'Chapters unknown'}
        {show.hours ? `, ${fmtNum(show.hours)}h` : ''}
      </div>
      {reward ? (
        <div>
          Reward <b>{fmtNum(reward.xp)} XP</b>
        </div>
      ) : (
        <div>{fmtAgo(show.lastEpisodeAt ?? Date.now())}</div>
      )}
    </div>
  );
  const head = (
    <>
      <i className={`nail${decree ? ' gold' : ''}`} />
      <div className="kind">
        <span>{decree ?? kindOf(show.ref)}</span>
        <span>{guild.plain}</span>
      </div>
    </>
  );
  if (decree)
    return (
      <Link to={`/podcast/${show.ref}`} className={`parchment v${v} notice decree`} style={style}>
        {head}
        <div className="inner">
          <div className="cover">
            <Art src={show.artwork} size={400} />
            {accepted && <span className="stamp">Accepted</span>}
          </div>
          <div className="stack" style={{ gap: 7, alignContent: 'start' }}>
            <h3>{show.title}</h3>
            <p className="blurb">{show.note ?? show.blurb}</p>
            {show.note && show.blurb && <p className="small wide-only clamp5">{show.blurb}</p>}
            {note}
          </div>
        </div>
        {facts}
        <Seal icon={guild.icon} hue={guild.hue} title={guild.plain} />
      </Link>
    );
  return (
    <Link to={`/podcast/${show.ref}`} className={`parchment v${v} notice`} style={style}>
      {head}
      <div className="cover">
        <Art src={show.artwork} size={300} />
        {accepted && <span className="stamp">Accepted</span>}
      </div>
      <h3 className="clamp3">{show.title}</h3>
      {note ?? (show.note || show.blurb ? <p className="blurb clamp3">{show.note ?? show.blurb}</p> : <p className="by">{show.author}</p>)}
      {facts}
      <Seal icon={guild.icon} hue={guild.hue} title={guild.plain} />
    </Link>
  );
}

export function ShowCard({ show, why, count, sub }: { show: Pick<Listing, 'ref' | 'title' | 'author' | 'artwork'>; why?: string; count?: number; sub?: string }) {
  return (
    <Link to={`/podcast/${show.ref}`} className="show">
      <div className="cover">
        <Art src={show.artwork} size={300} />
        {!!count && <span className="badge-new">{count > 99 ? '99+' : count}</span>}
      </div>
      <b className="clamp2">{show.title}</b>
      <span className={`clamp2${why ? ' why' : ''}`}>{why ?? sub ?? show.author}</span>
    </Link>
  );
}

export const Shelf = ({ children }: { children: ReactNode }) => <div className="shelf">{children}</div>;

export const Embed = ({ podcast }: { podcast: PodcastRef }) => (
  <Link className="embed" to={`/podcast/${podcast.appleId ? `a${podcast.appleId}` : podcast.id}`}>
    <Art src={podcast.artwork} size={160} />
    <div>
      <div className="tiny dim">Quest</div>
      <b className="clamp2">{podcast.title}</b>
      <div className="small dim ell">{podcast.author}</div>
    </div>
  </Link>
);

/** Tags that steer the seasons and sorting, but say nothing to a reader. */
const HIDDEN_TAGS = new Set(['complete', 'winter', 'halloween', 'valentine', 'serial', 'long']);

export const Tags = ({ tags }: { tags?: string[] }) =>
  tags?.length ? (
    <div className="row wrap" style={{ gap: 6 }}>
      {tags
        .filter((t) => !HIDDEN_TAGS.has(t))
        .map((t) => (
          <span className="tag" key={t}>
            {t === 'lgbtq' ? 'LGBTQ+' : t.replace(/-/g, ' ')}
          </span>
        ))}
    </div>
  ) : null;

/* ---------------------------------------------------------------- chapters */

export function PlayDisc({ track, big, from }: { track: Track; big?: boolean; from?: number }) {
  const live = usePlayer((s) => s.track?.id === track.id && s.playing);
  const mine = usePlayer((s) => s.track?.id === track.id);
  return (
    <button
      className={`playdisc${big ? ' big' : ''}`}
      aria-label={live ? `Pause ${track.title}` : `Play ${track.title}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (mine && from === undefined) toggle();
        else void playTrack(track, { from });
      }}
    >
      <Ui name={live ? 'pause' : 'play'} />
    </button>
  );
}

export function TrackMenu({ track, state, close, extra }: { track: Track; state?: EpisodeState; close: () => void; extra?: ReactNode }) {
  const go = useNavigate();
  const packed = useLiveQuery(() => db.downloads.get(track.id), [track.id]);
  const queued = usePlayer((s) => s.queue.some((t) => t.id === track.id));
  const [pick, setPick] = useState(false);
  const lists = useLiveQuery(async () => (pick ? alive(await db.playlists.toArray()) : []), [pick]);
  const item = (icon: string, label: string, run: () => unknown) => (
    <button
      className="navlink"
      key={label}
      onClick={() => {
        if (label !== 'Add to a songbook') close();
        void run();
      }}
    >
      <Ui name={icon} />
      <span>{label}</span>
    </button>
  );
  const patch = async (p: Partial<EpisodeState>) =>
    save('states', { ...(state ?? { id: track.id, podcastId: track.podcastId, position: 0, duration: track.duration, completed: false, plays: 0, track }), ...p });
  if (pick)
    return (
      <Sheet title="Which songbook?" close={close}>
        <div className="stack" style={{ gap: 2 }}>
          {lists?.map((l) => (
            <button
              key={l.id}
              className="navlink"
              onClick={() => {
                close();
                void save('playlists', { ...l, tracks: [...l.tracks.filter((t) => t.id !== track.id), track] }).then(() => say(`Added to ${l.name}`, track.title, l.icon));
              }}
            >
              <Icon name={l.icon} />
              <span>
                <b>{l.name}</b>
                <small>{plural(l.tracks.length, 'chapter')}</small>
              </span>
            </button>
          ))}
          {lists && !lists.length && <p className="dim">You have no songbooks yet.</p>}
          <button
            className="btn"
            onClick={() => {
              const id = newId();
              close();
              void save('playlists', { id, name: 'New songbook', icon: 'lyre', tracks: [track], createdAt: Date.now() }).then(() => void go(`/list/${id}`));
            }}
          >
            <Ui name="plus" />
            Start a new one
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet title={track.title} close={close}>
      <div className="stack" style={{ gap: 2 }}>
        {item('play', 'Play now', () => playTrack(track))}
        {item('next', 'Play next', () => enqueue(track, 'next'))}
        {queued ? item('minus', 'Remove from Up Next', () => dequeue(track.id)) : item('list', 'Add to the end of Up Next', () => enqueue(track, 'last'))}
        {packed ? item('trash', packed.status === 'done' ? 'Remove download' : 'Cancel download', () => removeDownload(track.id)) : item('download', 'Download', () => download(track))}
        {item('mark', 'Add to a songbook', () => setPick(true))}
        {item('star', state?.starred ? 'Remove from favourites' : 'Add to favourites', () => patch({ starred: !state?.starred }))}
        {state?.completed ? item('refresh', 'Mark as unheard', () => markHeard([track], false)) : item('check', 'Mark as heard (no XP)', () => markHeard([track], true))}
        {item('share', 'Share', () => shareTrack(track))}
        {item('quote', 'Details and discussion', () => go(episodePath(track)))}
        {extra}
      </div>
    </Sheet>
  );
}

export function TrackRow({ track, state, showArt, showName, action, i, hideIndex }: { track: Track; state?: EpisodeState; showArt?: boolean; showName?: boolean; action?: ReactNode; i?: number; hideIndex?: boolean }) {
  const [menu, setMenu] = useState(false);
  const current = usePlayer((s) => s.track?.id === track.id);
  const packed = useLiveQuery(() => db.downloads.get(track.id), [track.id]);
  const left = state && !state.completed && state.position > 20 ? Math.max(0, (state.duration || track.duration) - state.position) : 0;
  return (
    <div className={`ep${state?.completed ? ' heard' : ''}${current ? ' playing' : ''}`}>
      {showArt ? (
        <Link to={episodePath(track)} tabIndex={-1} aria-hidden="true">
          <Art src={track.artwork} size={120} className="thumb" />
        </Link>
      ) : hideIndex ? (
        <span />
      ) : (
        <span className="no">{state?.completed ? <Ui name="check" /> : track.kind === 'full' ? (i ?? track.number ?? '') : <Icon name={track.kind === 'trailer' ? 'megaphone' : 'present'} style={{ opacity: 0.7 }} />}</span>
      )}
      <Link to={episodePath(track)} className="grow">
        <h4 className="clamp2">{track.title}</h4>
        <div className="meta">
          {showName && <span className="ell" style={{ maxWidth: '100%' }}>{track.podcastTitle}</span>}
          {track.kind !== 'full' && <span className="tag">{track.kind === 'trailer' ? 'Trailer' : 'Extra'}</span>}
          {track.publishedAt > 0 && <span>{fmtDate(track.publishedAt)}</span>}
          {left ? <span className="gold">{fmtSpan(left)} left</span> : track.duration > 0 && <span>{fmtSpan(track.duration)}</span>}
          {packed && <span>{packed.status === 'done' ? 'Packed' : packed.status === 'failed' ? 'Download failed' : `Packing ${Math.round(packed.progress * 100)}%`}</span>}
          {state?.starred && <Ui name="star" className="gold" />}
        </div>
        {left > 0 && (
          <div className="bar" style={{ marginTop: 6, maxWidth: 260 }}>
            <i style={{ width: `${(state!.position / (state!.duration || track.duration || 1)) * 100}%` }} />
          </div>
        )}
      </Link>
      <div className="acts">
        {action}
        <button className="iconbtn" aria-label={`More for ${track.title}`} onClick={() => setMenu(true)}>
          <Ui name="more" />
        </button>
        <PlayDisc track={track} />
      </div>
      {menu && <TrackMenu track={track} state={state} close={() => setMenu(false)} />}
    </div>
  );
}

/** Finish by ear: the last stretch was heard, only the credits are left. */
export function finishNow(track: Track, position: number, duration: number) {
  if (duration && position / duration > 0.9) return completeTrack(track);
  say('Not quite', `Hear at least nine tenths of a chapter to claim it. ${fmtClock(Math.max(0, duration * 0.9 - position))} to go.`, 'hourglass');
  return Promise.resolve();
}
