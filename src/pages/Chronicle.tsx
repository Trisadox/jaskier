import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { recentLedger, useHero } from '../game/engine';
import { type DayTotals, mergeDays, streakFrom, STREAK_SECONDS } from '../game/stats';
import { alive, db } from '../lib/db';
import { GUILDS } from '../lib/guilds';
import { handOver } from '../lib/share';
import type { Podcast } from '../lib/types';
import { addDays, dayKey, dayToDate, fmtAgo, fmtDate, fmtNum, fmtSpan, plural, sum } from '../lib/util';
import { Art, Empty, Icon, Section, Ui } from '../ui/bits';
import { useNames } from '../ui/names';
import { complain } from '../ui/store';
import { Heatmap } from './Hero';

type Show = Pick<Podcast, 'id' | 'title' | 'artwork' | 'appleId'>;

function useHistory() {
  return useLiveQuery(async () => {
    const [days, states, subs] = await Promise.all([db.days.toArray(), db.states.toArray(), db.subs.toArray()]);
    const shows = new Map<string, Show>();
    for (const s of states) shows.set(s.podcastId, { id: s.podcastId, title: s.track.podcastTitle, artwork: s.track.artwork, appleId: s.track.appleId });
    for (const s of subs) shows.set(s.id, s.podcast);
    return { days: mergeDays(alive(days)), states: alive(states), shows };
  }, []);
}

const totals = (days: DayTotals[], key: 'podcasts' | 'genres') => {
  const out = new Map<string, number>();
  for (const d of days) for (const [k, v] of Object.entries(d[key])) if (!k.startsWith('~')) out.set(k, (out.get(k) ?? 0) + v);
  return [...out].sort((a, b) => b[1] - a[1]);
};

function Bars({ values, labels, unit = fmtSpan, tall = 150 }: { values: number[]; labels: (string | undefined)[]; unit?: (n: number) => string; tall?: number }) {
  const max = Math.max(1, ...values);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${values.length},1fr)`, gap: values.length > 20 ? 3 : 7, alignItems: 'end' }}>
      {values.map((v, i) => (
        <div key={i} style={{ display: 'grid', gap: 5, justifyItems: 'center' }} title={`${labels[i] ?? ''} ${unit(v)}`}>
          <div style={{ height: tall, width: '100%', display: 'flex', alignItems: 'end' }}>
            <i style={{ display: 'block', width: '100%', height: `${Math.max(v ? 3 : 1, (v / max) * 100)}%`, borderRadius: '5px 5px 2px 2px', background: v ? 'linear-gradient(var(--gold-2),var(--gold))' : 'var(--line)' }} />
          </div>
          <span className="tiny dim" style={{ whiteSpace: 'nowrap', height: 14 }}>
            {labels[i]}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Tastes drawn as a character sheet's ability wheel. */
function Wheel({ genres }: { genres: [string, number][] }) {
  const top = genres.slice(0, 6);
  if (top.length < 3) return <p className="dim">Listen across three or more guilds to draw your wheel.</p>;
  const max = top[0][1];
  const pt = (i: number, r: number) => {
    const a = (i / top.length) * Math.PI * 2 - Math.PI / 2;
    return [150 + Math.cos(a) * r, 128 + Math.sin(a) * r];
  };
  const ring = (r: number) => top.map((_, i) => pt(i, r).join(' ')).join('L');
  return (
    <svg viewBox="-62 0 424 262" style={{ width: '100%', maxWidth: 470, margin: '0 auto' }} role="img" aria-label="Your most-heard guilds">
      {[30, 60, 90].map((r) => (
        <path key={r} d={`M${ring(r)}Z`} fill="none" stroke="var(--line)" />
      ))}
      {top.map((_, i) => (
        <path key={i} d={`M150 128L${pt(i, 90).join(' ')}`} stroke="var(--line)" />
      ))}
      <path d={`M${top.map(([, v], i) => pt(i, 18 + (v / max) * 72).join(' ')).join('L')}Z`} fill="var(--gold)" fillOpacity=".38" stroke="var(--gold-2)" strokeWidth="2.500" strokeLinejoin="round" />
      {top.map(([id, v], i) => {
        const [x, y] = pt(i, 108);
        const g = GUILDS.find((q) => q.id === id);
        return (
          <text key={id} x={x} y={y} textAnchor={Math.abs(x - 150) < 12 ? 'middle' : x > 150 ? 'start' : 'end'} fontFamily="var(--ui)" fontSize="11.500" fill="var(--text)">
            <tspan>{g?.plain}</tspan>
            <tspan x={x} dy="13" fill="var(--dim)">
              {fmtSpan(v)}
            </tspan>
          </text>
        );
      })}
    </svg>
  );
}

const SPANS = [
  ['week', 'Seven days', 7],
  ['month', 'Thirty days', 30],
  ['year', 'A year', 365],
  ['all', 'All time', 99999],
] as const;

export function ChroniclePage() {
  const names = useNames();
  const data = useHistory();
  const [span, setSpan] = useState<(typeof SPANS)[number][0]>('month');
  const ledger = useLiveQuery(() => recentLedger(24), []);
  const today = dayKey();
  const n = SPANS.find((s) => s[0] === span)![2];
  const from = n > 9999 ? '0000' : addDays(today, -(n - 1));

  const view = useMemo(() => {
    if (!data) return undefined;
    const all = [...data.days.values()];
    const days = all.filter((d) => d.day >= from);
    const prev = n > 9999 ? [] : all.filter((d) => d.day < from && d.day >= addDays(from, -n));
    const seconds = sum(days.map((d) => d.seconds));
    const before = sum(prev.map((d) => d.seconds));
    const hours = Array.from({ length: 24 }, (_, h) => sum(days.map((d) => d.hours[h])));
    const week = [1, 2, 3, 4, 5, 6, 0].map((w) => sum(days.filter((d) => dayToDate(d.day).getDay() === w).map((d) => d.seconds)));
    const done = data.states.filter((s) => s.completed && s.completedAt && dayKey(s.completedAt) >= from);
    const begun = data.states.filter((s) => s.lastPlayedAt && dayKey(s.lastPlayedAt) >= from);
    const content = sum(days.map((d) => d.content));
    let bars: { v: number; label?: string }[];
    if (n <= 30) bars = Array.from({ length: n }, (_, i) => addDays(from, i)).map((d, i) => ({ v: data.days.get(d)?.seconds ?? 0, label: n === 7 ? fmtDate(dayToDate(d).getTime(), { weekday: 'short' }) : i % 5 === 0 ? String(dayToDate(d).getDate()) : undefined }));
    else {
      const months = new Map<string, number>();
      for (let i = 11; i >= 0; i--) {
        const d = new Date();
        months.set(dayKey(new Date(d.getFullYear(), d.getMonth() - i, 1)).slice(0, 7), 0);
      }
      for (const d of all) if (months.has(d.day.slice(0, 7))) months.set(d.day.slice(0, 7), months.get(d.day.slice(0, 7))! + d.seconds);
      bars = [...months].map(([m, v]) => ({ v, label: fmtDate(dayToDate(`${m}-01`).getTime(), { month: 'narrow' }) }));
    }
    return { days, seconds, before, hours, week, done, begun, content, bars, shows: totals(days, 'podcasts'), genres: totals(days, 'genres'), heard: days.filter((d) => d.seconds >= STREAK_SECONDS).length };
  }, [data, from, n]);

  if (!data || !view) return <div className="skeleton" style={{ height: 400 }} />;
  if (!data.days.size)
    return (
      <>
        <h1 className="title">{names('chronicle')}</h1>
        <Empty icon="open-book" title="The pages are blank">
          <p>Listen for a few minutes and the chronicler will start writing.</p>
          <Link className="btn primary" to="/">
            To the board
          </Link>
        </Empty>
      </>
    );

  const streak = streakFrom([...data.days.values()].filter((d) => d.seconds >= STREAK_SECONDS).map((d) => d.day));
  const change = view.before ? Math.round(((view.seconds - view.before) / view.before) * 100) : undefined;
  const peak = view.hours.indexOf(Math.max(...view.hours));
  const saved = view.content - view.seconds;
  const year = new Date().getFullYear();
  const years = [...new Set([...data.days.keys()].map((d) => d.slice(0, 4)))].sort().reverse();
  const heat = Object.fromEntries([...data.days].map(([d, t]) => [d, t.seconds / 60]));

  return (
    <>
      <div className="pagehead">
        <div className="row wrap">
          <div className="grow">
            <h1 className="title">{names('chronicle')}</h1>
            <p className="sub">Your listening, faithfully recorded and seen by nobody but you.</p>
          </div>
          {years.map((y) => (
            <Link key={y} className="btn primary" to={`/chronicle/${y}`}>
              <Icon name="lyre" />
              Ballad of {y}
            </Link>
          ))}
        </div>
      </div>
      <div className="chips">
        {SPANS.map(([id, label]) => (
          <button key={id} className="chip" aria-pressed={span === id} onClick={() => setSpan(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="panel fancy" style={{ padding: 22 }}>
        <div className="stats">
          {(
            [
              [fmtSpan(view.seconds), change === undefined ? 'heard' : `heard, ${change >= 0 ? 'up' : 'down'} ${Math.abs(change)}%`],
              [fmtNum(view.done.length), 'chapters finished'],
              [fmtNum(view.shows.length), 'shows visited'],
              [fmtNum(view.heard), 'days with a tale'],
              [view.heard ? fmtSpan(view.seconds / view.heard) : '0m', 'on a typical day'],
              [fmtNum(streak.current), `day streak, best ${streak.best}`],
              [view.begun.length ? `${Math.round((view.done.length / Math.max(view.begun.length, view.done.length)) * 100)}%` : '0%', 'of chapters begun were finished'],
              ...(saved > 60 ? [[fmtSpan(saved), 'saved by a brisk pace']] : []),
            ] as [string, string][]
          ).map(([v, l]) => (
            <div key={l} className="stat">
              <b>{v}</b>
              <span>{l}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="cols" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,430px),1fr))' }}>
        <Section icon="histogram" title={n <= 30 ? 'Day by day' : 'Month by month'}>
          <div className="panel">
            <Bars values={view.bars.map((b) => b.v)} labels={view.bars.map((b) => b.label)} />
          </div>
        </Section>
        <Section icon="hourglass" title="Hours of the day">
          <div className="panel">
            <Bars values={view.hours} labels={view.hours.map((_, h) => (h % 6 === 0 ? `${h}:00` : undefined))} />
            <p className="small dim" style={{ marginTop: 10 }}>
              You listen most around {peak}:00. {peak >= 22 || peak < 5 ? 'The candles have noticed.' : peak < 9 ? 'An early bird with good taste.' : 'A civilised hour.'}
            </p>
          </div>
        </Section>
        <Section icon="shield" title="Your nature">
          <div className="panel">
            <Wheel genres={view.genres} />
          </div>
        </Section>
        <Section icon="calendar" title="Days of the week">
          <div className="panel">
            <Bars values={view.week} labels={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']} />
          </div>
        </Section>
      </div>

      <Section icon="candle-flame" title="Half a year of evenings">
        <div className="panel">
          <Heatmap days={heat} />
        </div>
      </Section>

      <div className="cols" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,430px),1fr))' }}>
        <Section icon="laurels" title="Most-heard shows">
          <div className="panel stack" style={{ gap: 12 }}>
            {view.shows.slice(0, 8).map(([id, s], i) => {
              const show = data.shows.get(id);
              return (
                <Link key={id} to={`/podcast/${show?.appleId ? `a${show.appleId}` : id}`} className="row">
                  <b className="gold" style={{ width: 22, font: '700 1.2rem var(--display)' }}>
                    {i + 1}
                  </b>
                  <Art src={show?.artwork} size={100} className="thumb-s" />
                  <span className="grow">
                    <b className="ell" style={{ display: 'block' }}>
                      {show?.title ?? 'A forgotten show'}
                    </b>
                    <span className="bar" style={{ display: 'block', marginTop: 5 }}>
                      <i style={{ width: `${(s / view.shows[0][1]) * 100}%` }} />
                    </span>
                  </span>
                  <span className="small dim">{fmtSpan(s)}</span>
                </Link>
              );
            })}
          </div>
        </Section>
        <Section icon="upgrade" title="Ledger of deeds">
          <div className="panel stack" style={{ gap: 9 }}>
            {ledger?.map((l) => (
              <div key={l.id} className="row small">
                <span className="grow ell">{l.kind === 'listen' ? `Listening, ${fmtDate(dayToDate(l.day).getTime(), { weekday: 'long' })}` : l.label}</span>
                <span className="gold" style={{ whiteSpace: 'nowrap' }}>
                  {l.xp ? `+${fmtNum(l.xp)} XP` : ''} {l.coins ? `${l.coins > 0 ? '+' : ''}${l.coins}c` : ''}
                </span>
                <span className="dim" style={{ width: 74, textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {fmtAgo(l.at)}
                </span>
              </div>
            ))}
          </div>
        </Section>
      </div>
      <p className="small dim" style={{ marginTop: 20 }}>
        Figures count real listening time, not skipped audio. {year} is still being written.
      </p>
    </>
  );
}

/* ------------------------------------------------------ the year in a song */

export function BalladPage() {
  const { year = String(new Date().getFullYear()) } = useParams();
  const data = useHistory();
  const hero = useHero();
  const badges = useLiveQuery(async () => alive(await db.badges.toArray()), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState(false);

  const y = useMemo(() => {
    if (!data) return undefined;
    const days = [...data.days.values()].filter((d) => d.day.startsWith(year));
    const seconds = sum(days.map((d) => d.seconds));
    const months = Array.from({ length: 12 }, (_, m) => sum(days.filter((d) => Number(d.day.slice(5, 7)) === m + 1).map((d) => d.seconds)));
    const biggest = days.slice().sort((a, b) => b.seconds - a.seconds)[0];
    const done = data.states.filter((s) => s.completed && s.completedAt && dayKey(s.completedAt).startsWith(year)).length;
    const late = sum(days.map((d) => sum(d.hours.slice(22)) + sum(d.hours.slice(0, 5)))) / (seconds || 1);
    return { days, seconds, months, biggest, done, late, shows: totals(days, 'podcasts').slice(0, 5), genres: totals(days, 'genres').slice(0, 3), streak: streakFrom(days.filter((d) => d.seconds >= STREAK_SECONDS).map((d) => d.day), `${year}-12-31`).best };
  }, [data, year]);

  if (!y || !data) return <div className="skeleton" style={{ height: 420 }} />;
  if (!y.seconds) return <Empty icon="lyre" title={`No songs were written of ${year}`} />;
  const name = hero.profile?.displayName ?? 'A traveller';
  const top = data.shows.get(y.shows[0]?.[0]);
  const earned = badges?.filter((b) => String(new Date(b.earnedAt).getFullYear()) === year).length ?? 0;
  const best = y.months.indexOf(Math.max(...y.months));
  const monthName = (m: number) => fmtDate(new Date(2024, m, 15).getTime(), { month: 'long' });
  const guild = GUILDS.find((g) => g.id === y.genres[0]?.[0]);

  const verses: [string, string, string][] = [
    ['walking-boot', `${fmtSpan(y.seconds)} on the road`, `That is ${fmtNum((y.seconds / 3600) * 3)} miles of story at a walking pace, spread over ${plural(y.days.length, 'day')}.`],
    ['open-book', `${plural(y.done, 'chapter')} finished`, y.done > 100 ? 'Whole shelves emptied. The dust never had a chance to settle.' : 'Each one closed properly, with a small sigh.'],
    ...(guild ? [[guild.icon, `Most at home in ${guild.name}`, `${guild.plain} held you for ${fmtSpan(y.genres[0][1])}.`] as [string, string, string]] : []),
    ['candle-flame', y.late > 0.3 ? 'A creature of candlelight' : 'A friend of daylight', y.late > 0.3 ? `${Math.round(y.late * 100)}% of it happened when sensible people were asleep.` : `Only ${Math.round(y.late * 100)}% of it after ten at night. Very sensible.`],
    ['sun', `${monthName(best)} was the high season`, `${fmtSpan(y.months[best])} in one month.${y.biggest ? ` Your longest day was ${fmtDate(dayToDate(y.biggest.day).getTime(), { day: 'numeric', month: 'long' })}: ${fmtSpan(y.biggest.seconds)}.` : ''}`],
    ['laurels', `${plural(earned, 'badge')}, and a streak of ${y.streak}`, `You close the book as ${hero.standing.rank.name}, level ${hero.standing.level}.`],
  ];

  const card = async () => {
    setBusy(true);
    try {
      await document.fonts.ready;
      const c = canvas.current!;
      const g = c.getContext('2d')!;
      const W = (c.width = 1080);
      const H = (c.height = 1350);
      const bg = g.createRadialGradient(W / 2, 380, 60, W / 2, 600, 1000);
      bg.addColorStop(0, '#6b3a1a');
      bg.addColorStop(0.6, '#2b160b');
      bg.addColorStop(1, '#120904');
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = '#d8a13a';
      g.lineWidth = 4;
      g.strokeRect(36, 36, W - 72, H - 72);
      g.lineWidth = 1.5;
      g.strokeRect(52, 52, W - 104, H - 104);
      g.textAlign = 'center';
      const text = (t: string, x: number, yy: number, font: string, colour: string, max = 900) => {
        g.font = font;
        g.fillStyle = colour;
        g.fillText(t, x, yy, max);
      };
      text(`The Ballad of ${name}`, W / 2, 170, "700 86px 'Grenze Gotisch Variable'", '#ffdc85');
      text(`${year}, as told by Jaskier`, W / 2, 226, "italic 34px 'IM Fell English'", '#d9c08f');
      text(fmtSpan(y.seconds), W / 2, 450, "700 170px 'Grenze Gotisch Variable'", '#fff0c8');
      text('of stories heard', W / 2, 506, "38px 'IM Fell English SC'", '#e2ad4c');
      const cells: [string, string][] = [
        [fmtNum(y.done), 'chapters'],
        [fmtNum((y.seconds / 3600) * 3), 'miles walked'],
        [String(y.streak), 'day streak'],
        [String(earned), 'badges'],
      ];
      cells.forEach(([v, l], i) => {
        const x = 180 + i * 240;
        text(v, x, 640, "700 74px 'Grenze Gotisch Variable'", '#ffdc85', 210);
        text(l, x, 682, "28px 'Alegreya Sans'", '#c9ad7f', 210);
      });
      text('Most-heard tales', W / 2, 800, "42px 'IM Fell English SC'", '#e2ad4c');
      y.shows.forEach(([id, s], i) => {
        const yy = 872 + i * 66;
        g.textAlign = 'left';
        text(`${i + 1}.  ${data.shows.get(id)?.title ?? 'A forgotten show'}`, 130, yy, "600 38px 'Alegreya Variable'", '#f6ead2', 660);
        g.textAlign = 'right';
        text(fmtSpan(s), W - 130, yy, "32px 'Alegreya Sans'", '#c9ad7f', 180);
      });
      g.textAlign = 'center';
      text(`${hero.standing.rank.name} rank, level ${hero.standing.level}`, W / 2, 1238, "italic 36px 'IM Fell English'", '#ffdc85');
      text('trisadox.github.io/jaskier', W / 2, 1284, "26px 'Alegreya Sans'", '#a88c61');
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
      if (blob) await handOver(`jaskier-ballad-${year}.png`, 'image/png', blob);
    } catch (e) {
      complain('The painter dropped the brush', e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Link to="/chronicle" className="row dim">
        <Ui name="left" />
        Chronicle
      </Link>
      <div className="parchment v1 stack center" style={{ maxWidth: 720, margin: '18px auto', gap: 22, paddingBottom: 10 }}>
        <i className="nail gold" />
        <div>
          <p style={{ fontStyle: 'italic' }}>A song of the year {year}</p>
          <h1 style={{ font: '700 clamp(2.4rem,9vw,4rem)/0.95 var(--display)', color: '#7d1a10' }}>The Ballad of {name}</h1>
        </div>
        {top && (
          <div className="stack center" style={{ gap: 8 }}>
            <div className="cover" style={{ width: 200 }}>
              <Art src={top.artwork} size={400} />
            </div>
            <p style={{ fontSize: '1.2rem' }}>
              Above all others, you listened to <b>{top.title}</b>,<br />
              {fmtSpan(y.shows[0][1])} in its company.
            </p>
          </div>
        )}
        {verses.map(([icon, head, line]) => (
          <div key={head} className="row rise" style={{ gap: 18, width: '100%', textAlign: 'left' }}>
            <Icon name={icon} style={{ width: 50, height: 50, color: '#7d1a10' }} />
            <div className="grow">
              <b style={{ font: '400 1.4rem/1.1 var(--head)' }}>{head}</b>
              <p>{line}</p>
            </div>
          </div>
        ))}
        <ol style={{ width: '100%', textAlign: 'left' }} className="stack">
          {y.shows.map(([id, s], i) => (
            <li key={id} className="row">
              <b style={{ width: 24, color: '#7d1a10' }}>{i + 1}</b>
              <span className="grow">{data.shows.get(id)?.title}</span>
              <span className="small">{fmtSpan(s)}</span>
            </li>
          ))}
        </ol>
        <button className="btn wax" disabled={busy} onClick={() => void card()}>
          <Ui name="share" />
          {busy ? 'Painting' : 'Save as a picture'}
        </button>
      </div>
      <canvas ref={canvas} style={{ display: 'none' }} />
    </>
  );
}
