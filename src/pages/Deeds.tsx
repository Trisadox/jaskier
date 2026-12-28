import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { type Badge, BADGES, RARITY } from '../game/badges';
import { FESTIVALS, festivalById, festivalSpan } from '../game/bounties';
import { buy, setProfile, useHero } from '../game/engine';
import { type Item, itemById, merchantStock, milesFrom, ROAD } from '../game/items';
import { RANKS } from '../game/ranks';
import { computeStats } from '../game/stats';
import { alive, db } from '../lib/db';
import { searchPodcasts } from '../lib/directory';
import { useSettings } from '../lib/settings';
import { addDays, dayKey, dayToDate, fmtDate, fmtNum, fmtSpan, plural, rng, shuffle, weekKey } from '../lib/util';
import { Icon, Section, Sheet, Ui } from '../ui/bits';
import { Notice } from '../ui/cards';
import { Avatar, Scene } from '../ui/heraldry';
import { useAccepted, useAsync, useCatalog, useFestival, useOwns } from '../ui/hooks';
import { D20 } from '../ui/magic';
import { useNames } from '../ui/names';
import { sfx } from '../ui/sfx';
import { say } from '../ui/store';
import { BountyCard, useBoardState } from './Board';
import { Medal } from './Hero';

/* ---------------------------------------------------------------- trophies */

export function TrophiesPage() {
  const names = useNames();
  const [open, setOpen] = useState<Badge>();
  const [only, setOnly] = useState<'all' | 'earned' | 'near'>('all');
  const earned = useLiveQuery(async () => alive(await db.badges.toArray()), []) ?? [];
  const stats = useLiveQuery(() => computeStats(), []);
  const by = new Map(earned.map((b) => [b.id, b]));
  const medals = earned.filter((b) => b.podcast).sort((a, b) => b.earnedAt - a.earnedAt);
  const count = BADGES.filter((b) => by.has(b.id)).length;
  const part = (b: Badge) => Math.min(1, (stats ? b.value(stats) : 0) / b.goal);
  const show = (b: Badge, n: number) => (b.goal >= 600 && b.how.match(/hour|minute/) ? fmtSpan(n) : fmtNum(n));
  const groups = [...new Set(BADGES.map((b) => b.group))];
  const pick = (b: Badge) => (only === 'all' ? true : only === 'earned' ? by.has(b.id) : !by.has(b.id) && !b.secret && part(b) >= 0.4);

  return (
    <>
      <div className="pagehead">
        <h1 className="title">{names('trophies')}</h1>
        <p className="sub">
          {count} of {BADGES.length} badges, and {plural(medals.length, 'completionist medallion')}.
        </p>
      </div>
      <div className="chips">
        {(
          [
            ['all', 'Every badge'],
            ['earned', 'Earned'],
            ['near', 'Within reach'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className="chip" aria-pressed={only === id} onClick={() => setOnly(id)}>
            {label}
          </button>
        ))}
      </div>
      {only !== 'near' && (
        <Section icon="laurels" title="Finished tales">
          <div className="panel">
            {medals.length ? (
              <div className="medals">
                {medals.map((m) => (
                  <Link key={m.id} to={`/podcast/${m.podcast!.appleId ? `a${m.podcast!.appleId}` : m.podcast!.id}`}>
                    <Medal badge="completionist" earnedAt={m.earnedAt} title={m.podcast!.title} artwork={m.podcast!.artwork} tier={m.tier} />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="dim">Hear every chapter of a show and its medallion hangs here for good. Hear it all again and it gains a second star.</p>
            )}
          </div>
        </Section>
      )}
      {groups.map((g) => {
        const rows = BADGES.filter((b) => b.group === g && pick(b));
        return rows.length ? (
          <Section key={g} title={g}>
            <div className="panel">
              <div className="medals">
                {rows.map((b) => (
                  <Medal key={b.id} badge={b.id} locked={!by.has(b.id)} progress={by.has(b.id) || b.secret || b.goal === 1 ? undefined : `${Math.floor(part(b) * 100)}%`} onClick={() => setOpen(b)} />
                ))}
              </div>
            </div>
          </Section>
        ) : null;
      })}
      {open && (
        <Sheet title={open.secret && !by.has(open.id) ? 'A secret' : open.name} close={() => setOpen(undefined)}>
          <div className="stack center">
            <div style={{ transform: 'scale(1.5)', margin: '22px 0 30px' }}>
              <Medal badge={open.id} locked={!by.has(open.id)} />
            </div>
            <p style={{ color: RARITY[open.rarity].glow }}>{RARITY[open.rarity].name}</p>
            {open.secret && !by.has(open.id) ? (
              <p>You will know it when it happens.</p>
            ) : (
              <>
                <p>
                  <b>{open.how}.</b>
                </p>
                <p style={{ fontStyle: 'italic' }}>{open.flavour}</p>
                {by.has(open.id) ? (
                  <p className="dim small">Earned {fmtDate(by.get(open.id)!.earnedAt)}</p>
                ) : (
                  <div style={{ width: '100%' }}>
                    <div className="bar" style={{ height: 9 }}>
                      <i style={{ width: `${part(open) * 100}%` }} />
                    </div>
                    <p className="small dim" style={{ marginTop: 6 }}>
                      {show(open, stats ? Math.min(open.goal, open.value(stats)) : 0)} of {show(open, open.goal)}
                    </p>
                  </div>
                )}
              </>
            )}
            <p className="small dim">
              Worth {fmtNum(RARITY[open.rarity].xp)} XP and {RARITY[open.rarity].coins} crowns
            </p>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* --------------------------------------------------------- the Long Road map */

const MW = 1000;
const STEP = 190;
const MH = ROAD.length * STEP + 210;
const POINTS = ROAD.map((_, i) => ({ x: 500 + Math.sin(i * 1.13 + 0.4) * 290 + Math.sin(i * 2.7) * 60, y: 250 + i * STEP }));

function curve(a: number, b: number): string {
  let d = '';
  for (let i = a; i < b; i++) {
    const p0 = POINTS[Math.max(0, i - 1)];
    const p1 = POINTS[i];
    const p2 = POINTS[i + 1];
    const p3 = POINTS[Math.min(POINTS.length - 1, i + 2)];
    if (i === a) d += `M${p1.x} ${p1.y}`;
    d += `C${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6} ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6} ${p2.x} ${p2.y}`;
  }
  return d;
}

function along(i: number, t: number) {
  const p0 = POINTS[Math.max(0, i - 1)];
  const p1 = POINTS[i];
  const p2 = POINTS[Math.min(POINTS.length - 1, i + 1)];
  const p3 = POINTS[Math.min(POINTS.length - 1, i + 2)];
  const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
  const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
  const u = 1 - t;
  const mix = (k: 'x' | 'y') => u ** 3 * p1[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * p2[k];
  return { x: mix('x'), y: mix('y') };
}

function Scenery() {
  const marks = useMemo(() => {
    const r = rng('the long road');
    const road = Array.from({ length: (ROAD.length - 1) * 8 }, (_, i) => along(Math.floor(i / 8), (i % 8) / 8));
    const out: { x: number; y: number; kind: number; s: number }[] = [];
    for (let tries = 0; tries < 1500 && out.length < 230; tries++) {
      const x = 40 + r() * (MW - 80);
      const y = 180 + r() * (MH - 270);
      if (road.some((p) => Math.hypot(p.x - x, p.y - y) < 86) || out.some((p) => Math.hypot(p.x - x, p.y - y) < 44)) continue;
      if (POINTS.some((p) => Math.abs(p.y - y) < 46 && (p.x < 500 ? x > p.x && x < p.x + 380 : x < p.x && x > p.x - 380))) continue;
      const band = Math.floor(y / 520) % 5;
      out.push({ x, y, kind: [1, 0, 2, 0, 3][band] === 3 && r() > 0.4 ? 3 : r() > 0.72 ? 1 : [1, 0, 2, 0, 3][band], s: 0.7 + r() * 0.7 });
    }
    return out.sort((a, b) => a.y - b.y);
  }, []);
  return (
    <g fill="none" stroke="#6b431c" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" opacity=".62">
      {marks.map((m, i) => (
        <g key={i} transform={`translate(${m.x} ${m.y}) scale(${m.s})`}>
          {m.kind === 0 && <path d="M-34 14L-8-26L6-6L16-20L36 14M-8-26L-12-8L-4 0M16-20L14-6M-22 6L-18 12M24 4L20 12" fill="#dcc18b" fillOpacity=".65" />}
          {m.kind === 1 && <path d="M0 16V6M0 6C-14 6-16-6-8-10C-8-22 8-22 8-10C16-6 14 6 0 6Z" fill="#b9b472" fillOpacity=".5" />}
          {m.kind === 2 && <path d="M-26 0Q-20-8-13 0T0 0T13 0T26 0M-16 12Q-10 4-3 12T10 12T23 12" stroke="#3f6675" />}
          {m.kind === 3 && <path d="M0 18V8M0 8L-13 8L-4-6H-10L0-24L10-6H4L13 8Z" fill="#8fa06a" fillOpacity=".5" />}
        </g>
      ))}
    </g>
  );
}

export function RoadPage() {
  const names = useNames();
  const profile = useHero((s) => s.profile);
  const [open, setOpen] = useState<number>();
  const seconds = useLiveQuery(async () => alive(await db.days.toArray()).reduce((t, d) => t + d.seconds, 0), []) ?? 0;
  const miles = milesFrom(seconds);
  const at = ROAD.findLastIndex((w) => w.miles <= miles);
  const next = ROAD[at + 1];
  const part = next ? (miles - ROAD[at].miles) / (next.miles - ROAD[at].miles) : 0;
  const here = along(at, part);
  const view = open === undefined ? undefined : ROAD[open];
  // The map scales with the screen, so small screens need larger lettering.
  const k = innerWidth < 700 ? 1.42 : 1;
  return (
    <>
      <div className="pagehead">
        <h1 className="title">{names('longRoad')}</h1>
        <p className="sub">Every hour you listen carries you three miles. You have walked {miles < 10 ? miles.toFixed(1) : fmtNum(miles)}.</p>
      </div>
      <div className="panel fancy row" style={{ marginBottom: 20, gap: 16 }}>
        <Icon name={ROAD[at].icon} className="gold" style={{ width: 46, height: 46 }} />
        <div className="grow">
          <b style={{ font: '400 1.3rem/1.1 var(--head)' }}>{ROAD[at].name}</b>
          <p className="small dim">{next ? `${(next.miles - miles).toFixed(1)} miles to ${next.name}, about ${fmtSpan(((next.miles - miles) / 3) * 3600)} of listening` : 'The end of every road.'}</p>
          <div className="bar" style={{ marginTop: 8 }}>
            <i style={{ width: `${part * 100}%` }} />
          </div>
        </div>
      </div>
      <div className="parchment v1" style={{ maxWidth: 820, margin: '0 auto' }}>
        <div style={{ position: 'relative' }}>
          <svg viewBox={`0 0 ${MW} ${MH}`} style={{ width: '100%', height: 'auto' }}>
            <g fill="none" stroke="#6b431c" strokeWidth="3" opacity=".75">
              <path d="M300 34H700Q716 34 716 50V92Q716 108 700 108H300Q284 108 284 92V50Q284 34 300 34Z" fill="#e4cd98" />
              <path d="M284 46L236 56L258 74L236 94L284 100M716 46L764 56L742 74L764 94L716 100" />
            </g>
            <text x="500" y="86" textAnchor="middle" fontFamily="var(--display)" fontWeight="700" fontSize="46" fill="#5a2a0e">
              The Long Road
            </text>
            <Scenery />
            <path d={curve(0, ROAD.length - 1)} fill="none" stroke="#6b431c" strokeWidth="5" strokeDasharray="2 17" strokeLinecap="round" opacity=".8" />
            {at > 0 && <path d={curve(0, at)} fill="none" stroke="#a3261b" strokeWidth="7" strokeDasharray="22 13" strokeLinecap="round" />}
            {next && part > 0.02 && <path d={`M${POINTS[at].x} ${POINTS[at].y}L${Array.from({ length: 12 }, (_, i) => along(at, (part * (i + 1)) / 12)).map((p) => `${p.x} ${p.y}`).join('L')}`} fill="none" stroke="#a3261b" strokeWidth="7" strokeDasharray="22 13" strokeLinecap="round" />}
            {ROAD.map((w, i) => {
              const p = POINTS[i];
              const left = p.x >= 500;
              const seen = i <= at;
              return (
                <g key={w.miles} transform={`translate(${p.x} ${p.y})`} onClick={() => setOpen(i)} style={{ cursor: 'pointer' }} role="button" tabIndex={0} aria-label={seen ? w.name : `Unknown place, ${w.miles} miles`} onKeyDown={(e) => e.key === 'Enter' && setOpen(i)}>
                  <circle r="38" fill={seen ? '#f3e1b4' : '#d9c08a'} stroke={seen ? '#a3261b' : '#8a6536'} strokeWidth="4" />
                  <svg x="-23" y="-23" width="46" height="46" viewBox="0 0 512 512" opacity={seen ? 1 : 0.4}>
                    <use href={`./icons/sprite.svg#${w.icon}`} fill={seen ? '#7d1a10' : '#6b4a2a'} />
                  </svg>
                  <text x={left ? -52 : 52} y="0" textAnchor={left ? 'end' : 'start'} fontFamily="var(--head)" fontSize={33 * k} fill="#3a1f0c">
                    {seen || i === at + 1 ? w.name : 'Here be stories'}
                  </text>
                  <text x={left ? -52 : 52} y={30 * k} textAnchor={left ? 'end' : 'start'} fontFamily="var(--ui)" fontSize={22 * k} fill="#7a5630">
                    {w.miles ? `${fmtNum(w.miles)} miles` : 'Where it begins'}
                  </text>
                </g>
              );
            })}
          </svg>
          <span style={{ position: 'absolute', left: `${(here.x / MW) * 100}%`, top: `${(here.y / MH) * 100}%`, transform: 'translate(-50%,-112%)', pointerEvents: 'none', filter: 'drop-shadow(0 6px 5px rgba(60,30,10,.6))' }}>
            <Avatar avatar={profile?.avatar} frame={profile?.frame} size={54} />
          </span>
        </div>
      </div>
      {view && (
        <Sheet title={open! <= at + 1 ? view.name : 'Here be stories'} close={() => setOpen(undefined)}>
          <div className="stack center">
            <Icon name={open! <= at ? view.icon : 'fog'} className="gold" style={{ width: 92, height: 92 }} />
            <p style={{ fontStyle: 'italic', fontSize: '1.12rem' }}>{open! <= at ? view.tale : 'The map is blank past the next bend. Keep listening.'}</p>
            <p className="small dim">
              {fmtNum(view.miles)} miles. {view.xp ? `Worth ${fmtNum(view.xp)} XP and ${view.coins} crowns.` : ''}
            </p>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- merchant */

const PATTER = ['Everything here fell off the back of a perfectly reputable dragon.', 'No refunds, no curses. Well. No refunds.', 'You have the look of someone with crowns to spare.', 'I came by these honestly, mostly, on a Tuesday.', 'Touch what you like. Not that. That one bites.'];
const SWATCH: Record<string, string[]> = {
  'skin-tavern': ['#2a1a10', '#6d4a2b', '#e2ad4c', '#a83232'],
  'skin-table': ['#e6d3a9', '#fbf2dc', '#8b2a1b', '#2f1c10'],
  'skin-frost': ['#141b22', '#465059', '#b4d0e2', '#3f7298'],
  'skin-witch': ['#11160f', '#38422c', '#cdb970', '#9d1b22'],
  'skin-hollow': ['#180e26', '#52327a', '#c096f4', '#23807b'],
  'skin-grove': ['#091c21', '#285c5c', '#98d9c2', '#2d7f6b'],
};

function Preview({ item }: { item: Item }) {
  const p = useHero((s) => s.profile);
  switch (item.kind) {
    case 'frame':
      return <Avatar avatar={p?.avatar} frame={item.id} size={104} />;
    case 'scene':
      return (
        <span style={{ position: 'relative', width: '100%', height: 110, borderRadius: 6, overflow: 'hidden', display: 'block' }}>
          <Scene banner={{ kind: 'scene', id: item.id }} />
        </span>
      );
    case 'dice':
      return <D20 value={null} skin={item.id} size={112} />;
    case 'skin':
      return (
        <span style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', width: '100%', height: 92, borderRadius: 6, overflow: 'hidden', boxShadow: '0 0 0 2px rgba(60,32,12,.6)' }}>
          {SWATCH[item.id]?.map((c) => <i key={c} style={{ background: c }} />)}
        </span>
      );
    default:
      return (
        <span style={{ font: 'italic 400 1.35rem/1.15 var(--old)', padding: '26px 6px', textAlign: 'center' }}>
          {p?.displayName ?? 'You'}, {item.name}
        </span>
      );
  }
}

export function MerchantPage() {
  const names = useNames();
  const coins = useHero((s) => s.coins);
  const rank = useHero((s) => s.standing.index);
  const owns = useOwns();
  const { theme, dice } = useSettings();
  const profile = useHero((s) => s.profile);
  const today = dayKey();
  const stock = merchantStock(today);
  const line = PATTER[dayToDate(today).getDate() % PATTER.length];
  const using = (i: Item) => (i.kind === 'skin' ? theme === i.id : i.kind === 'dice' ? (dice ?? 'dice-bone') === i.id : i.kind === 'frame' ? profile?.frame === i.id : i.kind === 'title' ? profile?.title === i.id : profile?.banner.kind === 'scene' && profile.banner.id === i.id);
  const use = (i: Item) => {
    if (i.kind === 'skin') useSettings.getState().set({ theme: i.id });
    else if (i.kind === 'dice') useSettings.getState().set({ dice: i.id });
    else void setProfile(i.kind === 'frame' ? { frame: i.id } : i.kind === 'title' ? { title: i.id } : { banner: { kind: 'scene', id: i.id } });
    sfx.page();
  };
  const kinds: [Item['kind'], string, string][] = [
    ['frame', 'Portrait frames', 'griffin-shield'],
    ['scene', 'Backdrops', 'mountaintop'],
    ['title', 'Titles', 'quill-ink'],
    ['dice', 'Dice', 'rolling-dices'],
    ['skin', 'Realm skins', 'castle'],
  ];
  const days = Math.round((dayToDate(addDays(weekKey(today), 7)).getTime() - dayToDate(today).getTime()) / 86400e3);
  return (
    <>
      <div className="pagehead">
        <div className="row wrap">
          <div className="grow">
            <h1 className="title">{names('merchant')}</h1>
            <p className="sub">“{line}”</p>
          </div>
          <span className="pill" style={{ fontSize: '1.2rem' }}>
            <Icon name="two-coins" />
            {fmtNum(coins)} {names('crowns')}
          </span>
        </div>
      </div>
      <div className="callout">
        <Icon name="wooden-sign" />
        <span>
          Crowns come only from listening, bounties and badges. There is nothing here to buy with real money. Frames, backdrops and titles change in {plural(days, 'day')}.{rank < 1 ? ' Reach Obsidian rank and he will trade with you.' : ''}
        </span>
      </div>
      {kinds.map(([kind, label, icon]) => (
        <Section key={kind} icon={icon} title={label}>
          <div className="board">
            {stock
              .filter((i) => i.kind === kind)
              .map((i, n) => (
                <div key={i.id} className={`parchment v${(n % 3) + 1} notice`} style={{ '--i': n } as React.CSSProperties}>
                  <i className="nail" />
                  <div style={{ display: 'grid', placeItems: 'center', minHeight: 112 }}>
                    <Preview item={i} />
                  </div>
                  <h3>{i.name}</h3>
                  <p className="blurb">{i.blurb}</p>
                  {owns(i) ? (
                    <button className="btn small" disabled={using(i)} onClick={() => use(i)}>
                      {using(i) ? 'In use' : 'Use it'}
                    </button>
                  ) : (
                    <button
                      className="btn wax small"
                      disabled={coins < i.price! || rank < 1}
                      onClick={() =>
                        void buy(i).then((ok) => {
                          if (!ok) return;
                          sfx.coin();
                          say('A fine choice', `${i.name} is yours.`, 'two-coins');
                        })
                      }
                    >
                      <Icon name="two-coins" />
                      {fmtNum(i.price!)} crowns
                    </button>
                  )}
                </div>
              ))}
          </div>
        </Section>
      ))}
      <Section icon="laurels" title="Not for sale">
        <div className="panel stack" style={{ gap: 9 }}>
          {[...itemById.values()]
            .filter((i) => i.rank !== undefined || i.festival)
            .map((i) => (
              <div key={i.id} className="row">
                <Ui name={owns(i) ? 'check' : 'star'} className={owns(i) ? 'gold' : 'dim'} />
                <span className="grow">{i.name}</span>
                <span className="small dim">{i.rank !== undefined ? `${RANKS[i.rank].name} rank` : festivalById(i.festival!)?.name}</span>
                {owns(i) && (
                  <button className="btn ghost small" disabled={using(i)} onClick={() => use(i)}>
                    {using(i) ? 'In use' : 'Use'}
                  </button>
                )}
              </div>
            ))}
        </div>
      </Section>
    </>
  );
}

/* --------------------------------------------------------------- festivals */

export function FestivalPage() {
  const festival = useFestival();
  const board = useBoardState();
  const catalog = useCatalog();
  const accepted = useAccepted();
  const { season, set, country } = useSettings();
  const today = dayKey();
  const wide = useAsync(async () => (festival ? searchPodcasts(festival.term, country).catch(() => []) : []), [festival?.id, country]);
  const picks = festival && catalog ? shuffle(catalog.shows.filter((s) => s.tags?.some((t) => festival.tags.includes(t))), rng(`${festival.id}${today}`)) : [];
  const extra = (wide.data ?? []).filter((s) => !picks.some((p) => p.ref === s.ref)).slice(0, 10);
  const live = board?.festival && festival?.id === board.festival.id ? board.festival : undefined;
  const left = live ? Math.round((dayToDate(live.end).getTime() - dayToDate(today).getTime()) / 86400e3) + 1 : 0;
  const upcoming = FESTIVALS.map((f) => ({ f, span: festivalSpan(f, today) })).sort((a, b) => a.span.start.localeCompare(b.span.start));
  return (
    <>
      {festival ? (
        <>
          <div className="festbanner" style={{ padding: '26px 22px' }}>
            <Icon name={festival.icon} style={{ width: 76, height: 76 }} />
            <div className="grow">
              <h1 style={{ font: '700 clamp(2rem,6vw,3rem)/1 var(--display)', color: 'var(--fest-glow)' }}>{festival.name}</h1>
              <p style={{ fontSize: '1.1rem', maxWidth: '60ch' }}>{festival.blurb}</p>
              <p className="small" style={{ opacity: 0.85, marginTop: 6 }}>
                {live ? `${plural(left, 'day')} left. Shows from the feast table earn 50% extra XP.` : 'You are previewing these decorations. Its quests open when the festival begins.'}
              </p>
            </div>
          </div>
          {live && (
            <Section icon="tied-scroll" title="Festival quests">
              <div className="bounties">
                {live.tasks.map((t, i) => (
                  <BountyCard key={t.key} b={t} i={i} />
                ))}
              </div>
              <div className="callout" style={{ marginTop: 14, alignItems: 'center' }}>
                {itemById.get(festival.reward)?.kind === 'frame' ? <Avatar avatar={useHero.getState().profile?.avatar} frame={festival.reward} size={66} /> : <Icon name="open-treasure-chest" />}
                <span>
                  Finish all {live.tasks.length} for 1,000 XP, 150 crowns and <b className="gold">{itemById.get(festival.reward)?.name}</b>, a keepsake that is never sold.
                </span>
              </div>
            </Section>
          )}
          <Section icon="hot-meal" title="The feast table">
            <div className="board">
              {[...picks.slice(0, 12), ...extra].map((s, i) => (
                <Notice key={s.ref} show={s} i={i} accepted={accepted.has(s.ref)} />
              ))}
            </div>
          </Section>
        </>
      ) : (
        <div className="pagehead">
          <h1 className="title">Festivals</h1>
          <p className="sub">The guild is between celebrations. Someone is already up a ladder with the bunting.</p>
        </div>
      )}
      <Section icon="calendar" title="The year in festivals">
        <div className="panel" style={{ padding: '4px 14px' }}>
          {upcoming.map(({ f, span }) => {
            const on = span.start <= today;
            return (
              <div key={f.id} className="row" style={{ padding: '11px 0', borderBottom: '1px solid var(--line)' }}>
                <Icon name={f.icon} className="gold" style={{ width: 32, height: 32 }} />
                <span className="grow">
                  <b>{f.name}</b>
                  <span className="small dim" style={{ display: 'block' }}>
                    {f.plain}. {fmtDate(dayToDate(span.start).getTime(), { day: 'numeric', month: 'long' })} to {fmtDate(dayToDate(span.end).getTime(), { day: 'numeric', month: 'long' })}
                  </span>
                </span>
                {on ? (
                  <span className="pill">Now</span>
                ) : (
                  <button className="btn ghost small" onClick={() => set({ season: season === f.id ? 'auto' : f.id })}>
                    {season === f.id ? 'Stop preview' : 'Preview'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <p className="small dim" style={{ marginTop: 10 }}>
          Decorations follow the calendar. Turn them off, or keep one up all year, under Settings.
        </p>
      </Section>
    </>
  );
}
