import { useLiveQuery } from 'dexie-react-hooks';
import { Reorder, useDragControls } from 'motion/react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { deed, useHero } from '../game/engine';
import { db, save } from '../lib/db';
import type { Cue } from '../lib/formats';
import { loadTranscript, pickTranscript } from '../lib/formats';
import { isNative } from '../lib/http';
import { isNoted, type Mark, markOf } from '../lib/marks';
import { useSettings } from '../lib/settings';
import { episodePath, podcastPath, shareTrack } from '../lib/share';
import type { Track } from '../lib/types';
import { fmtClock, fmtNum, fmtSpan, plural } from '../lib/util';
import { careChanged, clearQueue, dequeue, endHere, lastEnding, newId, playNext, playTrack, reorderQueue, restOfShow, seek, seekBy, setOutro, setPlayback, setSkips, setSleep, stop, stopsShort, toggle, undoEnding, usePlayer } from '../player/store';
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
  const { position, duration, chapters, adverts, credits } = usePlayer();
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
        {duration > 0 && (
          <>
            {adverts.map(([from, to]) => (
              <i key={from} className="span advert" title="Adverts" style={{ left: `${(from / duration) * 100}%`, width: `${((to - from) / duration) * 100}%` }} />
            ))}
            {credits !== null && <i className="span credits" title="Credits" style={{ left: `${(credits / duration) * 100}%`, right: 0 }} />}
            {chapters.slice(1).map((c) => (
              <i key={c.start} className="span" style={{ left: `${(c.start / duration) * 100}%` }} />
            ))}
          </>
        )}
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
  const { speed, trimSilence, volume, sealed, track } = usePlayer();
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
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
        <span className="dim">Loudness</span>
        <b className="gold" style={{ fontSize: '1.5rem' }}>
          {Math.round(volume * 100)}%
        </b>
      </div>
      <Slider label="Loudness" value={volume} min={1} max={4} step={0.1} set={(n) => void setPlayback({ volume: n })} />
      <p className="small dim">
        {sealed && volume > 1
          ? 'This host does not let a browser touch its recordings, so they cannot be made louder here. The Android app can.'
          : 'For recordings that stay quiet at full volume. Whispers are lifted, shouts are held back so that nothing crackles.'}
      </p>
      <div>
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

function Undoable({ undo, children }: { undo: () => void; children: ReactNode }) {
  return (
    <div className="callout" style={{ alignItems: 'center' }}>
      <Icon name="theater-curtains" />
      <span className="grow">{children}</span>
      <button className="btn small" onClick={undo}>
        Undo
      </button>
    </div>
  );
}

/** What to leave out, and what is known about this chapter. */
function SkipSheet({ close }: { close: () => void }) {
  const { track, skipAds, skipCredits, adverts, credits, sealed, duration } = usePlayer();
  const sub = useLiveQuery(() => (track ? db.subs.get(track.podcastId) : undefined), [track?.podcastId]);
  const last = useLiveQuery(lastEnding);
  const [mark, setMark] = useState<Mark>();
  const [noted, setNoted] = useState(false);
  useEffect(() => {
    setMark(undefined);
    setNoted(false);
    if (!track) return;
    let here = true;
    void markOf(track).then((m) => here && setMark(m));
    void isNoted(track.podcastId).then((n) => here && setNoted(n));
    return () => void (here = false);
  }, [track?.id]);
  if (!track) return null;
  const mine = sub && !sub.deleted ? sub : undefined;
  const own = mine?.settings.skipOutro;
  const fresh = last?.track.podcastId === track.podcastId && last.rule?.outro === own;
  const rest = restOfShow();
  // Then the switch is all it takes, unless it is on and the credits have begun without being recognized.
  const known = credits !== null || (!sealed && !!mark && (!skipCredits || rest > mark[0] - 5));
  const early = rest < 2 || rest > duration / 2;
  const stops = (seconds: number) => stopsShort(seconds, skipCredits && noted);
  const found = adverts.reduce((t, [from, to]) => t + to - from, 0);
  return (
    <Sheet title="Only the story" close={close}>
      <div>
        <Switch
          title="Skip adverts"
          hint="Leaves out whatever a host put into the recording. A sponsor message that the makers read out themselves cannot be told from the story, so it stays."
          on={skipAds}
          set={(v) => void setSkips({ skipAds: v })}
        />
        <Switch title="Skip the credits" hint="Goes on to the next chapter where the story ends, before the cast list, the thanks and the plugs." on={skipCredits} set={(v) => void setSkips({ skipCredits: v })} />
      </div>
      {sealed ? (
        <div className="callout">
          <Icon name="padlock" />
          <span>This host does not let a browser look into its recordings, so nothing can be skipped here. The Android app can.</span>
        </div>
      ) : (
        <ul className="stack small" style={{ gap: 6 }}>
          {found > 0 && <li>{`${plural(adverts.length, 'advert break')} found in this chapter, ${fmtSpan(found)} in all.`}</li>}
          {credits !== null ? (
            <li>
              The story ends at {fmtClock(credits)}, {fmtClock(duration - credits)} before the recording does.{!skipCredits && ' Turn on “Skip the credits” to leave out the rest.'}
            </li>
          ) : mark ? (
            <li>It is known where this story ends. {skipCredits ? 'The exact moment shows up here once that part of the recording has been loaded.' : 'Turn on “Skip the credits” to leave out the rest.'}</li>
          ) : (
            skipCredits && !own && <li>Nobody has noted yet where this story ends.</li>
          )}
        </ul>
      )}
      {last && (
        <Undoable
          undo={() => {
            close();
            void undoEnding();
          }}
        >
          You ended <b>{last.track.title}</b> at {fmtClock(last.position)}.{own && fresh ? ` Since then every chapter of this show ${stops(own)}.` : ''}
        </Undoable>
      )}
      {own && !fresh && <Undoable undo={() => void setOutro(track.podcastId).then(careChanged)}>As set here or in its settings, every chapter of this show {stops(own)}.</Undoable>}
      {!known && (
        <div className="stack" style={{ gap: 6 }}>
          <button
            className="btn"
            disabled={early}
            onClick={() => {
              close();
              void endHere();
            }}
          >
            <Icon name="theater-curtains" />
            The tale ends here
          </button>
          <p className="small dim">
            For the moment when the credits begin.{' '}
            {early
              ? 'It can only be pressed in the second half of a chapter.'
              : mine
                ? `This ends the chapter, and from then on every chapter of ${track.podcastTitle} ${stops(rest)}. You can undo that.`
                : 'This ends the chapter. The others only stop at the same place if you accept the quest first.'}
          </p>
        </div>
      )}
      <p className="small dim">{mine?.settings.skipAds !== undefined || mine?.settings.skipCredits !== undefined ? `${track.podcastTitle} has rules of its own. Change them in its settings.` : 'The switches count for every show. In the settings of a show you can make an exception.'}</p>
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

/** What happens when Up Next is empty. */
function ByItself() {
  const { track, queue, upcoming } = usePlayer();
  const { autoAdvance, autoContinue, set } = useSettings();
  const on = autoAdvance && autoContinue;
  return (
    <div style={{ marginTop: 14 }}>
      <Switch
        title="Carry on with the story"
        hint={on ? `${queue.length ? 'After that' : 'When this chapter ends'}, the next one from the same show begins by itself.` : autoAdvance ? 'Playback stops when nothing is left in Up Next.' : 'Playback stops after every chapter.'}
        on={on}
        set={(v) => set(v ? { autoAdvance: true, autoContinue: true } : { autoContinue: false })}
      />
      {on && upcoming.length > 0 && (
        <div className="eplist">
          {upcoming.slice(0, 3).map((t) => (
            <button key={t.id} className="cue row" onClick={() => void playTrack(t)}>
              <Ui name="play" />
              <span className="grow">
                {t.title} <small>{t.duration > 0 && fmtSpan(t.duration)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {on && track && !upcoming.length && !queue.length && <p className="small dim">This is the last chapter so far. A new one will follow it as soon as it is out.</p>}
    </div>
  );
}

export function QueueList() {
  const queue = usePlayer((s) => s.queue);
  const playing = usePlayer((s) => !!s.track);
  const [local, setLocal] = useState(queue);
  useEffect(() => setLocal(queue), [queue]);
  const total = queue.reduce((t, x) => t + x.duration, 0);
  if (!queue.length)
    return (
      <>
        <Empty icon="path-distance" title="The road ahead is clear">
          <p>Add chapters here to choose what comes next yourself.</p>
        </Empty>
        {playing && <ByItself />}
      </>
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
      {playing && <ByItself />}
    </>
  );
}

/** One line under the buttons, so that nobody has to wonder. */
function NextLine({ open }: { open: () => void }) {
  const next = usePlayer((s) => s.queue[0] ?? (s.upcoming[0] as Track | undefined));
  const last = usePlayer((s) => s.sleep.mode === 'episode' && s.sleep.episodesLeft <= 1);
  const { autoAdvance, autoContinue } = useSettings();
  const queued = usePlayer((s) => s.queue.length > 0);
  const goes = autoAdvance && !last && (queued || autoContinue);
  return (
    <button className="nextline small dim" onClick={open}>
      {goes && next ? (
        <>
          <Ui name="next" />
          <span className="ell">Next: {next.title}</span>
        </>
      ) : (
        <span>{goes ? 'The last chapter so far' : 'Stops after this chapter'}</span>
      )}
    </button>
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
  const { track, playing, buffering, chapters, sleep, speed, volume, skipAds, skipCredits, position, duration, error } = usePlayer();
  const [sheet, setSheet] = useState<'speed' | 'sleep' | 'mark' | 'skip' | null>(null);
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
          <NextLine open={() => setPane('queue')} />
          <div className="tools">
            <button className={`tool${speed !== 1 || volume > 1 ? ' on' : ''}`} onClick={() => setSheet('speed')}>
              <Ui name="gauge" />
              {speed}x{volume > 1 ? `, ${Math.round(volume * 100)}%` : ''}
            </button>
            <button className={`tool${skipAds || skipCredits ? ' on' : ''}`} onClick={() => setSheet('skip')}>
              <Ui name="cut" />
              Skips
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
      {sheet === 'skip' && <SkipSheet close={() => setSheet(null)} />}
      {sheet === 'sleep' && <SleepSheet close={() => setSheet(null)} />}
      {sheet === 'mark' && <BookmarkSheet close={() => setSheet(null)} />}
    </div>
  );
}
