import { useLiveQuery } from 'dexie-react-hooks';
import { Reorder, useDragControls } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { deed, useHero } from '../game/engine';
import { db, save } from '../lib/db';
import type { Cue } from '../lib/formats';
import { loadTranscript, pickTranscript } from '../lib/formats';
import { isNative } from '../lib/http';
import { useSettings } from '../lib/settings';
import { episodePath, podcastPath, shareTrack } from '../lib/share';
import type { Track } from '../lib/types';
import { fmtClock, fmtNum, fmtSpan } from '../lib/util';
import { clearQueue, dequeue, newId, playNext, playTrack, reorderQueue, seek, seekBy, setPlayback, setSleep, stop, toggle, usePlayer } from '../player/store';
import { Art, Empty, Icon, Notes, Sheet, Slider, Switch, Ui } from './bits';
import { finishNow } from './cards';
import { useNames } from './names';
import { say, ui, useUi } from './store';

const SPEEDS = [0.8, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5, 3];

function Skip({ dir }: { dir: -1 | 1 }) {
  const n = useSettings((s) => (dir < 0 ? s.skipBack : s.skipForward));
  return (
    <button className="skip" onClick={() => seekBy(dir * n)} aria-label={dir < 0 ? `Back ${n} seconds` : `Forward ${n} seconds`}>
      <Ui name={dir < 0 ? 'back' : 'forward'} />
      <span>{n}</span>
    </button>
  );
}

function Scrubber() {
  const { position, duration, chapters } = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);
  const at = drag ?? position;
  return (
    <div>
      <div style={{ position: 'relative' }}>
        <input
          type="range"
          aria-label="Position"
          aria-valuetext={`${fmtClock(at)} of ${fmtClock(duration)}`}
          min={0}
          max={Math.max(1, duration)}
          step={1}
          value={Math.min(at, duration || 0)}
          style={{ '--p': `${duration ? (at / duration) * 100 : 0}%` } as React.CSSProperties}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={() => {
            if (drag !== null) seek(drag);
            setDrag(null);
          }}
          onKeyUp={() => {
            if (drag !== null) seek(drag);
            setDrag(null);
          }}
        />
        {duration > 0 &&
          chapters.slice(1).map((c) => <i key={c.start} style={{ position: 'absolute', pointerEvents: 'none', top: 9, left: `${(c.start / duration) * 100}%`, width: 2, height: 8, background: 'var(--gold-2)', opacity: 0.8 }} />)}
      </div>
      <div className="row tiny dim" style={{ justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
        <span>{fmtClock(at)}</span>
        <span>-{fmtClock(Math.max(0, duration - at))}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- mini player */

export function MiniPlayer() {
  const { track, playing, buffering, position, duration } = usePlayer();
  if (!track) return null;
  const disc = (
    <button className="playdisc" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
      {buffering ? <Icon name="hourglass" className="gold" style={{ color: '#2b1704', animation: 'spin 2s linear infinite' }} /> : <Ui name={playing ? 'pause' : 'play'} />}
    </button>
  );
  return (
    <div className="mini" role="region" aria-label="Now playing">
      <button className="row grow" style={{ gridColumn: '1 / span 2', minWidth: 0 }} onClick={() => ui().openPlayer(true)} aria-label={`Open player for ${track.title}`}>
        <Art src={track.artwork} size={120} className="thumb" />
        <span className="grow">
          <b className="ell" style={{ display: 'block' }}>
            {track.title}
          </b>
          <span className="small dim ell" style={{ display: 'block' }}>
            {track.podcastTitle}
          </span>
        </span>
      </button>
      <div className="phone">{disc}</div>
      <div className="desk row">
        <Skip dir={-1} />
        {disc}
        <Skip dir={1} />
        <button className="iconbtn" onClick={() => void playNext()} aria-label="Next">
          <Ui name="next" />
        </button>
        <div style={{ width: 'min(30vw, 420px)' }}>
          <Scrubber />
        </div>
      </div>
      <div className="desk row">
        <SessionXp />
        <button className="iconbtn" onClick={() => ui().openPlayer(true)} aria-label="Open player">
          <Ui name="up" />
        </button>
      </div>
      <div className="bar track-bar">
        <i style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

function SessionXp() {
  const xp = useHero((s) => s.sessionXp);
  const bonus = usePlayer((s) => s.bonus);
  return (
    <span className="pill" title="XP earned from this chapter so far">
      <Icon name="upgrade" />+{fmtNum(xp)} XP
      {bonus > 0 && <span className="dim tiny">+{Math.round(bonus * 100)}%</span>}
    </span>
  );
}

/* ------------------------------------------------------------ player sheets */

function SpeedSheet({ close }: { close: () => void }) {
  const { speed, trimSilence, boost, track } = usePlayer();
  const sub = useLiveQuery(() => (track ? db.subs.get(track.podcastId) : undefined), [track?.podcastId]);
  return (
    <Sheet title="Pace and voice" close={close}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="dim">Speed</span>
        <b className="gold" style={{ fontSize: '1.5rem' }}>
          {speed.toFixed(2).replace(/0$/, '')}x
        </b>
      </div>
      <Slider label="Speed" value={speed} min={0.5} max={3} step={0.05} set={(n) => void setPlayback({ speed: n })} />
      <div className="row wrap" style={{ gap: 6 }}>
        {SPEEDS.map((s) => (
          <button key={s} className={`chip${Math.abs(speed - s) < 0.01 ? ' on' : ''}`} onClick={() => void setPlayback({ speed: s })}>
            {s}x
          </button>
        ))}
      </div>
      <div>
        <Switch title="Boost voices" hint="Lifts quiet recordings above the noise of the road." on={boost} set={(v) => void setPlayback({ boost: v })} />
        <Switch
          title="Trim silence"
          hint={isNative ? 'Shortens gaps. Leave it off for drama, where the pause is part of the performance.' : 'Available in the Android app.'}
          disabled={!isNative}
          on={isNative && trimSilence}
          set={(v) => void setPlayback({ trimSilence: v })}
        />
      </div>
      <p className="small dim">{sub && !sub.deleted ? `Remembered for ${track?.podcastTitle}.` : 'Used for every show. Accept this quest to give it settings of its own.'}</p>
    </Sheet>
  );
}

function SleepSheet({ close }: { close: () => void }) {
  const sleep = usePlayer((s) => s.sleep);
  const pick = (o: { minutes?: number; episodes?: number }, text: string) => {
    setSleep(o);
    say(text, undefined, 'night-sleep');
    close();
  };
  return (
    <Sheet title="Long rest" close={close}>
      <p className="dim">The tale will fade out and wait for you.</p>
      <div className="row wrap">
        {[5, 10, 15, 30, 45, 60, 90].map((m) => (
          <button key={m} className="chip" onClick={() => pick({ minutes: m }, `Resting in ${m} minutes`)}>
            {m} min
          </button>
        ))}
        <button className="chip" onClick={() => pick({ episodes: 1 }, 'Resting when this chapter ends')}>
          End of this chapter
        </button>
        <button className="chip" onClick={() => pick({ episodes: 2 }, 'Resting after the next chapter')}>
          After the next one
        </button>
      </div>
      {sleep.mode !== 'off' && (
        <button className="btn wax" onClick={() => pick({}, 'Rest cancelled')}>
          Cancel the timer
        </button>
      )}
    </Sheet>
  );
}

function BookmarkSheet({ close }: { close: () => void }) {
  const { track, position } = usePlayer();
  const [time] = useState(position);
  const [note, setNote] = useState('');
  if (!track) return null;
  return (
    <Sheet title={`Mark ${fmtClock(time)}`} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const id = newId();
          void save('bookmarks', { id, episodeId: track.id, podcastId: track.podcastId, time, note: note.trim(), createdAt: Date.now(), track }).then(() => deed('bookmark', id, `Marked a moment in ${track.title}`));
          say('Moment saved', track.title, 'bookmark');
          close();
        }}
      >
        <textarea className="area" data-autofocus maxLength={500} placeholder="What happened here? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn primary">Save this moment</button>
      </form>
    </Sheet>
  );
}

/* --------------------------------------------------------- lower half panes */

function QueueRow({ t }: { t: Track }) {
  const drag = useDragControls();
  return (
    <Reorder.Item value={t} dragListener={false} dragControls={drag} className="ep" style={{ position: 'relative' }}>
      <button className="iconbtn" style={{ cursor: 'grab', touchAction: 'none' }} onPointerDown={(e) => drag.start(e)} aria-label={`Drag to reorder ${t.title}`}>
        <Ui name="grip" />
      </button>
      <button className="grow" onClick={() => void playTrack(t)}>
        <h4 className="clamp2">{t.title}</h4>
        <div className="meta">
          <span>{t.podcastTitle}</span>
          {t.duration > 0 && <span>{fmtSpan(t.duration)}</span>}
        </div>
      </button>
      <button className="iconbtn" onClick={() => void dequeue(t.id)} aria-label={`Remove ${t.title}`}>
        <Ui name="close" />
      </button>
    </Reorder.Item>
  );
}

export function QueueList() {
  const queue = usePlayer((s) => s.queue);
  const [local, setLocal] = useState(queue);
  useEffect(() => setLocal(queue), [queue]);
  const total = queue.reduce((t, x) => t + x.duration, 0);
  if (!queue.length)
    return (
      <Empty icon="path-distance" title="The road ahead is clear">
        <p>Add chapters to Up Next, or simply keep walking: when this one ends the story carries on with the next.</p>
      </Empty>
    );
  return (
    <>
      <div className="row small dim" style={{ justifyContent: 'space-between' }}>
        <span>
          {queue.length} waiting, {fmtSpan(total)}
        </span>
        <button className="link" onClick={() => void clearQueue()}>
          Clear
        </button>
      </div>
      <Reorder.Group axis="y" values={local} onReorder={setLocal} onPointerUp={() => local !== queue && void reorderQueue(local)} className="eplist">
        {local.map((t) => (
          <QueueRow key={t.id} t={t} />
        ))}
      </Reorder.Group>
    </>
  );
}

function TranscriptPane({ track }: { track: Track }) {
  const [data, setData] = useState<{ cues: Cue[]; plain?: string } | null>(null);
  const [failed, setFailed] = useState('');
  const [find, setFind] = useState('');
  const position = usePlayer((s) => s.position);
  const box = useRef<HTMLDivElement>(null);
  const ref = pickTranscript(track.transcripts);
  useEffect(() => {
    if (!ref) return;
    let live = true;
    setData(null);
    setFailed('');
    loadTranscript(ref).then(
      (d) => live && setData(d),
      () => live && setFailed('This transcript could not be opened here. Its host may only allow the Android app.'),
    );
    return () => {
      live = false;
    };
  }, [ref?.url]);
  const cues = data?.cues ?? [];
  const now = useMemo(() => cues.findLastIndex((c) => c.start <= position + 0.3), [cues, position]);
  useEffect(() => {
    if (!find) box.current?.querySelector('.now')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [now, find]);
  if (failed) return <Empty icon="broken-wall" title={failed} />;
  if (!data) return <div className="skeleton" style={{ height: 180 }} />;
  if (!cues.length) return <div className="prose">{data.plain}</div>;
  const shown = cues.map((c, i) => ({ c, i })).filter(({ c }) => !find || `${c.speaker} ${c.text}`.toLowerCase().includes(find.toLowerCase()));
  return (
    <>
      <input className="input" type="search" placeholder="Find words in this chapter" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search transcript" />
      <div ref={box} style={{ maxHeight: '58vh', overflowY: 'auto', marginTop: 10 }}>
        {shown.map(({ c, i }) => (
          <button key={i} className={`cue${i === now ? ' now' : ''}`} onClick={() => seek(c.start)}>
            {c.speaker && <small>{c.speaker} </small>}
            {c.text}
          </button>
        ))}
      </div>
    </>
  );
}

function ChaptersPane() {
  const { chapters, position } = usePlayer();
  const now = chapters.findLastIndex((c) => c.start <= position + 0.5);
  return (
    <div>
      {chapters.map((c, i) => (
        <button key={`${c.start}${c.title}`} className={`cue row${i === now ? ' now' : ''}`} onClick={() => seek(c.start)}>
          <small style={{ width: 58 }}>{fmtClock(c.start)}</small>
          <span className="grow">{c.title}</span>
          {i === now && <Icon name="sound-waves" className="gold" />}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- full player */

export function FullPlayer() {
  const open = useUi((s) => s.playerOpen);
  const { track, playing, buffering, chapters, sleep, speed, boost, position, duration, error } = usePlayer();
  const [sheet, setSheet] = useState<'speed' | 'sleep' | 'mark' | null>(null);
  const [pane, setPane] = useState('queue');
  const names = useNames();
  const here = useLocation();
  const episode = useLiveQuery(() => (track ? db.episodes.get(track.id) : undefined), [track?.id]);
  const close = () => ui().openPlayer(false);

  useEffect(() => ui().openPlayer(false), [here]);
  useEffect(() => {
    if (!open) return;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.scrim') && close();
    addEventListener('keydown', esc);
    return () => {
      document.body.style.overflow = overflow;
      removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!open || !track) return null;
  const chapter = chapters.findLast((c) => c.start <= position + 0.5);
  const full = { ...track, transcripts: track.transcripts ?? episode?.transcripts };
  const panes: [string, string][] = [['queue', names('road')]];
  if (chapters.length) panes.push(['chapters', 'Scenes']);
  if (full.transcripts?.length) panes.push(['transcript', 'Transcript']);
  if (episode?.html) panes.push(['notes', 'Notes']);
  const shown = panes.some(([id]) => id === pane) ? pane : 'queue';
  const resting = sleep.mode === 'time' ? `${Math.max(1, Math.ceil((sleep.endsAt - Date.now()) / 60e3))} min` : sleep.mode === 'episode' ? (sleep.episodesLeft > 1 ? `${sleep.episodesLeft} chapters` : 'This chapter') : 'Rest';

  return (
    <div className="player rise" role="dialog" aria-modal="true" aria-label="Player">
      <div className="wash">
        <Art src={chapter?.img ?? track.artwork} size={300} />
      </div>
      <div className="body">
        <div className="left stack" style={{ gap: 16 }}>
          <div className="row">
            <button className="iconbtn" onClick={close} aria-label="Close player">
              <Ui name="down" />
            </button>
            <span className="grow small dim" style={{ textAlign: 'center' }}>
              Now telling
            </span>
            <button className="iconbtn" onClick={() => void shareTrack(track, position)} aria-label="Share from this moment">
              <Ui name="share" />
            </button>
          </div>
          <div className="frame">
            <Art src={chapter?.img ?? track.artwork} size={600} />
          </div>
          <div className="stack center" style={{ gap: 4 }}>
            <h1>
              <Link to={episodePath(track)}>{track.title}</Link>
            </h1>
            <Link to={podcastPath(track)} className="gold">
              {track.podcastTitle}
            </Link>
            {chapter && <span className="small dim">{chapter.title}</span>}
          </div>
          {error && (
            <div className="callout">
              <Icon name="cracked-shield" />
              <span className="grow">{error}</span>
            </div>
          )}
          <Scrubber />
          <div className="transport">
            <button className="iconbtn" onClick={() => setSheet('mark')} aria-label="Save this moment">
              <Ui name="mark" />
            </button>
            <Skip dir={-1} />
            <button className="playdisc big" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
              {buffering ? <Icon name="hourglass" style={{ width: 34, height: 34, animation: 'spin 2s linear infinite' }} /> : <Ui name={playing ? 'pause' : 'play'} />}
            </button>
            <Skip dir={1} />
            <button className="iconbtn" onClick={() => void playNext()} aria-label="Next">
              <Ui name="next" />
            </button>
          </div>
          <div className="tools">
            <button className={`tool${speed !== 1 || boost ? ' on' : ''}`} onClick={() => setSheet('speed')}>
              <Ui name="gauge" />
              {speed}x
            </button>
            <button className={`tool${sleep.mode !== 'off' ? ' on' : ''}`} onClick={() => setSheet('sleep')}>
              <Ui name="moon" />
              {resting}
            </button>
            {duration > 0 && position / duration > 0.9 && (
              <button className="tool" onClick={() => void finishNow(track, position, duration)}>
                <Ui name="check" />
                Claim
              </button>
            )}
            <button className="tool" onClick={() => void stop()}>
              <Ui name="close" />
              Stop
            </button>
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            <SessionXp />
          </div>
        </div>
        <div>
          <div className="tabs" role="tablist" style={{ marginTop: 4 }}>
            {panes.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={shown === id} onClick={() => setPane(id)}>
                {label}
              </button>
            ))}
          </div>
          {shown === 'queue' && <QueueList />}
          {shown === 'chapters' && <ChaptersPane />}
          {shown === 'transcript' && <TranscriptPane track={full} />}
          {shown === 'notes' && episode?.html && <Notes html={episode.html} onSeek={seek} />}
        </div>
      </div>
      {sheet === 'speed' && <SpeedSheet close={() => setSheet(null)} />}
      {sheet === 'sleep' && <SleepSheet close={() => setSheet(null)} />}
      {sheet === 'mark' && <BookmarkSheet close={() => setSheet(null)} />}
    </div>
  );
}
