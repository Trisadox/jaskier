import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { type BoardState, boardState, castFate, REROLL_COST, rollsToday, useHero } from '../game/engine';
import { type Bounty, showOfTheWeek } from '../game/bounties';
import { streakFrom, STREAK_SECONDS } from '../game/stats';
import { alive, db } from '../lib/db';
import { guildListings, type Listing, storyOrder, toTrack } from '../lib/directory';
import { GUILDS, guildById } from '../lib/guilds';
import { recommend } from '../lib/recs';
import { useSettings } from '../lib/settings';
import { episodePath, podcastPath } from '../lib/share';
import { dayKey, fmtNum, fmtSpan, hash32, rng, shuffle } from '../lib/util';
import { usePlayer } from '../player/store';
import { useRealm } from '../realm';
import { Art, Empty, Icon, Section, Sheet, Ui } from '../ui/bits';
import { Notice, PlayDisc, Shelf, ShowCard, TrackRow } from '../ui/cards';
import { useAccepted, useAsync, useCatalog, useFestival, useFreshCounts, useSubs } from '../ui/hooks';
import { D20 } from '../ui/magic';
import { useNames } from '../ui/names';
import { sfx } from '../ui/sfx';

const NONE: string[] = [];

function greeting(name: string): string {
  const h = new Date().getHours();
  const hail = h < 5 ? 'Still awake' : h < 12 ? 'Good morning' : h < 18 ? 'Good day' : 'Good evening';
  return `${hail}, ${name}`;
}

/** A hero without an account lives on one device. Say so once, where it will be seen. */
function SignInvitation() {
  const { realm, session, ready } = useRealm();
  const { signLater, set } = useSettings();
  if (!ready || session || signLater || realm.info.kind !== 'cloud') return null;
  return (
    <div className="callout" style={{ marginBottom: 24, flexWrap: 'wrap', alignItems: 'center' }}>
      <Icon name="scroll-quill" />
      <span style={{ flex: '1 1 26ch' }}>
        <b>This hero lives on this device only.</b> A free account keeps them safe and brings them along to your phone and the web.
      </span>
      <span className="row">
        <Link className="btn primary small" to="/account?new=1&then=/">
          Make an account
        </Link>
        <Link className="btn small" to="/account?then=/">
          Sign in
        </Link>
        <button className="iconbtn" aria-label="Not now" onClick={() => set({ signLater: true })}>
          <Ui name="close" />
        </button>
      </span>
    </div>
  );
}

export function BountyCard({ b, i = 0 }: { b: Bounty & { progress: number; done: boolean }; i?: number }) {
  const show = (n: number) => (b.unit === 'time' ? fmtSpan(n) : String(Math.floor(n)));
  return (
    <div className={`parchment v${(i % 3) + 1} bounty${b.done ? ' done' : ''}`}>
      <Icon name={b.icon} />
      <b>{b.title}</b>
      <p>{b.text}</p>
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={b.goal} aria-valuenow={Math.round(b.progress)} aria-label={b.title}>
        <i style={{ width: `${(b.progress / b.goal) * 100}%` }} />
      </div>
      <div className="foot">
        <span>
          {show(b.progress)} of {show(b.goal)}
        </span>
        <span className="gold">
          {b.xp} XP, {b.coins} crowns
        </span>
      </div>
    </div>
  );
}

export const useBoardState = (): BoardState | undefined => {
  const profile = useHero((s) => s.profile?.id);
  return useLiveQuery(async () => boardState(), [profile, dayKey()]);
};

/* ---------------------------------------------------------------- fate die */

const VERDICT: [number, string][] = [
  [1, 'A natural one. Fate has thrown you in at the deep end.'],
  [5, 'The road is muddy, but it is a road.'],
  [10, 'A fair omen. Pack a lunch.'],
  [15, 'The stars approve.'],
  [19, 'So close to glory you can smell the ink.'],
  [20, 'NATURAL TWENTY. Double XP from this show until midnight.'],
];

export function FateSheet({ close }: { close: () => void }) {
  const catalog = useCatalog();
  const accepted = useAccepted();
  const skin = useSettings((s) => s.dice ?? 'dice-bone');
  const coins = useHero((s) => s.coins);
  const [value, setValue] = useState<number | null>(null);
  const [landed, setLanded] = useState(false);
  const [show, setShow] = useState<Listing>();
  const used = useLiveQuery(rollsToday, []) ?? 0;

  const roll = async () => {
    const n = (crypto.getRandomValues(new Uint32Array(1))[0] % 20) + 1;
    const pool = (catalog?.shows ?? []).filter((s) => !accepted.has(s.ref) && !s.tags?.includes('adult'));
    // Low rolls lead somewhere strange, high rolls to a curator's favourite.
    const pick = n <= 4 ? pool.filter((s) => s.tags?.some((t) => ['surreal', 'improv', 'monologue', 'found-footage'].includes(t))) : n >= 15 ? pool.filter((s) => s.note) : pool;
    const from = pick.length ? pick : pool;
    const target = from[Math.floor(Math.random() * from.length)];
    if (!target || !(await castFate(target, n))) return;
    setLanded(false);
    setShow(target);
    setValue(n);
  };

  return (
    <Sheet title="Roll for adventure" close={close}>
      <div className="stack center">
        <D20 value={value} skin={skin} size={230} onLand={() => (setLanded(true), value === 20 ? sfx.fanfare() : sfx.strum())} />
        {landed && value && show ? (
          <div className="stack rise" style={{ width: '100%', justifyItems: 'center', textAlign: 'center' }}>
            <p>{VERDICT.findLast(([n]) => value >= n)![1]}</p>
            <div style={{ width: 'min(250px, 78vw)', paddingTop: 14 }}>
              <Notice show={show} />
            </div>
          </div>
        ) : (
          <p className="dim">{value ? 'The table holds its breath.' : 'Let the die choose your next tale. Roll a twenty and it pays double XP all day.'}</p>
        )}
        {(!value || landed) && (
          <button className="btn primary" data-autofocus disabled={!catalog?.shows.length || (used > 0 && coins < REROLL_COST)} onClick={() => void roll()}>
            <Icon name="rolling-dices" />
            {used ? `Roll again (${REROLL_COST} crowns)` : 'Roll the die'}
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* --------------------------------------------------------------- the board */

function Continue() {
  const playing = usePlayer((s) => s.track?.id);
  const recent = useLiveQuery(async () => {
    const rows = alive(await db.states.orderBy('lastPlayedAt').reverse().limit(60).toArray());
    const shows = new Set<string>();
    const out: { track: (typeof rows)[number]['track']; state?: (typeof rows)[number]; next?: boolean }[] = [];
    for (const s of rows) {
      if (!s.lastPlayedAt || shows.has(s.podcastId)) continue;
      if (!s.completed && s.position > 20) {
        shows.add(s.podcastId);
        out.push({ track: s.track, state: s });
      } else if (s.completed) {
        shows.add(s.podcastId);
        const podcast = await db.podcasts.get(s.podcastId);
        const order = storyOrder((await db.episodes.where('podcastId').equals(s.podcastId).toArray()).filter((e) => e.kind === 'full'));
        const heard = new Set(alive(await db.states.where('podcastId').equals(s.podcastId).toArray()).filter((x) => x.completed).map((x) => x.id));
        const next = order.slice(order.findIndex((e) => e.id === s.id) + 1).find((e) => !heard.has(e.id));
        if (podcast && next) out.push({ track: toTrack(next, podcast), next: true });
      }
      if (out.length >= 6) break;
    }
    return out;
  }, []);
  if (!recent?.length) return null;
  const [first, ...rest] = recent;
  const left = first.state ? Math.max(0, (first.state.duration || first.track.duration) - first.state.position) : first.track.duration;
  return (
    <Section icon="open-book" title="Continue the tale">
      <div className="cols side">
        <div className="parchment wide nowcard">
          <Link to={podcastPath(first.track)} className="cover">
            <Art src={first.track.artwork} size={300} />
          </Link>
          <Link to={episodePath(first.track)} className="stack" style={{ gap: 6 }}>
            <span className="small" style={{ color: 'var(--ink-dim)' }}>
              {first.track.podcastTitle}
            </span>
            <h3 className="clamp3">
              {first.track.title}
            </h3>
            <span className="small" style={{ color: 'var(--ink-dim)' }}>
              {first.next ? `Next chapter, ${fmtSpan(left)}` : `${fmtSpan(left)} left`}
            </span>
            {first.state && (
              <div className="bar">
                <i style={{ width: `${(first.state.position / (first.state.duration || first.track.duration || 1)) * 100}%` }} />
              </div>
            )}
          </Link>
          <PlayDisc track={first.track} big />
        </div>
        {rest.length > 0 && (
          <div className="panel" style={{ padding: '6px 10px' }}>
            {rest.slice(0, 3).map((r) => (
              <Link key={r.track.id} to={episodePath(r.track)} className="row" style={{ padding: '7px 0' }}>
                <Art src={r.track.artwork} size={100} className="thumb-s" />
                <span className="grow">
                  <b className="ell" style={{ display: 'block', fontSize: '1rem' }}>
                    {r.track.title}
                  </b>
                  <span className="small dim ell" style={{ display: 'block' }}>
                    {r.track.podcastTitle}
                  </span>
                </span>
                {playing !== r.track.id && <PlayDisc track={r.track} />}
              </Link>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

function FreshInk() {
  const names = useNames();
  const fresh = useLiveQuery(async () => {
    const subs = alive(await db.subs.toArray());
    const since = Date.now() - 21 * 86400e3;
    const rows = await Promise.all(
      subs.map(async (s) => {
        const podcast = (await db.podcasts.get(s.id)) ?? s.podcast;
        return (await db.episodes.where('[podcastId+publishedAt]').between([s.id, since], [s.id, Infinity]).toArray()).map((e) => toTrack(e, podcast));
      }),
    );
    const tracks = rows.flat().sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 12);
    const states = await db.states.bulkGet(tracks.map((t) => t.id));
    return tracks.map((track, i) => ({ track, state: states[i] })).filter((x) => !x.state?.completed).slice(0, 6);
  }, []);
  if (!fresh?.length) return null;
  return (
    <Section icon="quill-ink" title="Fresh ink" action={<Link to="/journal">{names('journal')}</Link>}>
      <div className="panel eplist" style={{ padding: '6px 12px' }}>
        {fresh.map((f) => (
          <TrackRow key={f.track.id} track={f.track} state={f.state} showArt showName />
        ))}
      </div>
    </Section>
  );
}

function StreakPanel() {
  const names = useNames();
  const standing = useHero((s) => s.standing);
  const s = useLiveQuery(async () => {
    const by = new Map<string, number>();
    for (const d of alive(await db.days.toArray())) by.set(d.day, (by.get(d.day) ?? 0) + d.seconds);
    return { streak: streakFrom([...by].filter(([, n]) => n >= STREAK_SECONDS).map(([d]) => d)), today: by.get(dayKey()) ?? 0 };
  }, []);
  if (!s) return null;
  const rested = Math.max(0, 1200 - s.today);
  return (
    <div className="panel fancy stack" style={{ gap: 14 }}>
      <div className="stats" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
        <div className="stat">
          <b>{s.streak.current}</b>
          <span>day streak</span>
        </div>
        <div className="stat">
          <b>{fmtSpan(s.today)}</b>
          <span>heard today</span>
        </div>
        <div className="stat">
          <b>{standing.level}</b>
          <span>{standing.rank.name}</span>
        </div>
      </div>
      <div className="callout">
        <Icon name={rested ? 'campfire' : 'walking-boot'} />
        <span>
          {rested ? `Well rested: the next ${Math.ceil(rested / 60)} minutes earn double XP.` : 'Rested bonus spent. The road still pays, and tomorrow begins fresh.'}
          {s.streak.rests > 0 && <span className="dim"> {s.streak.rests === 1 ? 'One long rest is' : 'Two long rests are'} banked to cover a missed day.</span>}
        </span>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <Link to="/road" className="btn ghost small">
          <Icon name="path-distance" />
          {names('longRoad')}
        </Link>
        <Link to="/trophies" className="btn ghost small">
          <Icon name="laurels" />
          {names('trophies')}
        </Link>
      </div>
    </div>
  );
}

export function Board() {
  const names = useNames();
  const go = useNavigate();
  const profile = useHero((s) => s.profile);
  const catalog = useCatalog();
  const accepted = useAccepted();
  const festival = useFestival();
  const fresh = useFreshCounts();
  const subs = useSubs();
  const board = useBoardState();
  const country = useSettings((s) => s.country);
  const tastes = useSettings((s) => s.tastes) ?? NONE;
  const [guildId, setGuild] = useState('all');
  const [fate, setFate] = useState(false);
  const [more, setMore] = useState(18);
  const today = dayKey();

  const week = useMemo(() => showOfTheWeek(catalog?.shows ?? [], today), [catalog, today]);
  const corner = useAsync(async () => (guildId === 'all' ? [] : guildListings(guildById(guildId)!, country)), [guildId, country]);

  /** The main board: tastes first, reshuffled daily so there is always something new pinned up. */
  const pinned = useMemo(() => {
    const shows = (catalog?.shows ?? []).filter((s) => s.ref !== week?.ref && !s.tags?.includes('adult'));
    const liked = new Set(tastes.flatMap((t) => guildById(t)?.tags ?? []));
    const seed = rng(`${today}|${profile?.id ?? ''}`);
    return shuffle(shows, seed)
      .map((s) => ({ s, w: (accepted.has(s.ref) ? -4 : 0) + (s.tags?.filter((t) => liked.has(t)).length ?? 0) * 1.4 + (hash32(today + s.ref) % 100) / 34 }))
      .sort((a, b) => b.w - a.w)
      .map((x) => x.s);
  }, [catalog, today, tastes, week, profile?.id, accepted.size]);

  const because = useLiveQuery(async () => {
    if (!catalog?.shows.length) return undefined;
    const heard = alive(await db.states.orderBy('lastPlayedAt').reverse().limit(200).toArray());
    const by = new Map<string, number>();
    for (const s of heard) by.set(s.podcastId, (by.get(s.podcastId) ?? 0) + (s.completed ? 2 : 1));
    const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const pick = top[hash32(today) % Math.max(1, top.length)];
    const show = pick && (await db.podcasts.get(pick[0]));
    if (!show) return undefined;
    const ids = heard.filter((s) => s.podcastId === show.id).map((s) => s.id);
    const eps = (await db.episodes.bulkGet(ids)).filter((e) => !!e);
    return { show, list: recommend([{ show, heard: eps }], catalog.shows, { exclude: accepted, limit: 12, jitter: today }) };
  }, [catalog, accepted.size, today]);

  const shown = guildId === 'all' ? pinned : (corner.data ?? []);
  const feast = festival && catalog ? shuffle(catalog.shows.filter((s) => s.tags?.some((t) => festival.tags.includes(t))), rng(`${festival.id}${today}`)).slice(0, 14) : [];

  return (
    <>
      <div className="pagehead">
        <div className="row wrap">
          <div className="grow">
            <h1 className="title">{greeting(profile?.displayName ?? 'traveller')}</h1>
            <p className="sub">{festival ? festival.greeting : subs?.length ? 'The board has been freshly pinned. Mind the nails.' : 'Every notice here is a real podcast. Pick one and accept the quest.'}</p>
          </div>
          <button className="btn" onClick={() => setFate(true)}>
            <Icon name="dice-twenty-faces-twenty" />
            Roll for adventure
          </button>
        </div>
      </div>

      <SignInvitation />
      {festival && (
        <Link to="/festival" className="festbanner">
          <Icon name={festival.icon} />
          <div className="grow">
            <h2>{festival.name}</h2>
            <p className="clamp2">{festival.blurb}</p>
          </div>
          {board?.festival && (
            <span className="pill" style={{ flex: 'none' }}>
              {board.festival.tasks.filter((t) => t.done).length}/{board.festival.tasks.length}
            </span>
          )}
          <Ui name="right" />
        </Link>
      )}

      <Continue />

      <div className="cols side" style={{ marginTop: 6 }}>
        <Section icon="tied-scroll" title={names('bounties')}>
          <div className="bounties">
            {board ? [...board.daily, board.weekly].map((b, i) => <BountyCard key={b.key} b={b} i={i} />) : [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 130 }} />)}
          </div>
        </Section>
        <Section icon="campfire" title="Around the camp">
          <StreakPanel />
        </Section>
      </div>

      <FreshInk />

      <Section icon="nails" title={names('board')}>
        <div className="chips" role="toolbar" aria-label="Guilds">
          <button className="chip" aria-pressed={guildId === 'all'} onClick={() => setGuild('all')}>
            <Icon name="tavern-sign" />
            Everything
          </button>
          {GUILDS.map((g) => (
            <button
              key={g.id}
              className="chip"
              aria-pressed={guildId === g.id}
              onClick={() => {
                setGuild(g.id);
                setMore(18);
                sfx.page();
              }}
            >
              <Icon name={g.icon} />
              {g.plain}
            </button>
          ))}
        </div>
        {guildId !== 'all' && (
          <p className="sub" style={{ margin: '6px 0 4px' }}>
            <b className="gold">{guildById(guildId)!.name}.</b> {guildById(guildId)!.blurb}.
          </p>
        )}
        {corner.error && guildId !== 'all' && !shown.length ? (
          <Empty icon="folded-paper" title="The notices blew away">
            <p>{corner.error.message}</p>
            <button className="btn" onClick={corner.reload}>
              Try again
            </button>
          </Empty>
        ) : (
          <div className="board" key={guildId}>
            {guildId === 'all' && week && <Notice show={week} decree="Royal decree: show of the week" accepted={accepted.has(week.ref)} note={<p className="small">Listening pays 50% extra XP until Sunday night.</p>} />}
            {shown.length
              ? shown.slice(0, more).map((s, i) => <Notice key={s.ref} show={s} i={i + 1} accepted={accepted.has(s.ref)} />)
              : Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" style={{ height: 300 }} />)}
          </div>
        )}
        {shown.length > more && (
          <div className="stack center" style={{ marginTop: 24 }}>
            <button className="btn" onClick={() => setMore(more + 24)}>
              Look behind these notices
            </button>
          </div>
        )}
      </Section>

      {because && because.list.length > 2 && (
        <Section icon="footprint" title={`Because you walked with ${because.show.title}`}>
          <Shelf>
            {because.list.map((r) => (
              <ShowCard key={r.show.ref} show={r.show} why={r.because[0] && r.because[0][0].toUpperCase() + r.because[0].slice(1)} />
            ))}
          </Shelf>
        </Section>
      )}

      {feast.length > 0 && festival && (
        <Section icon={festival.icon} title={`From the ${festival.plain === 'Halloween' ? 'haunted' : 'feast'} table`} action={<Link to="/festival">See the festival</Link>}>
          <Shelf>
            {feast.map((s) => (
              <ShowCard key={s.ref} show={s} />
            ))}
          </Shelf>
        </Section>
      )}

      {!!subs?.length && (
        <Section icon="tied-scroll" title={names('quests')} action={<button onClick={() => void go('/journal')}>See all {fmtNum(subs.length)}</button>}>
          <Shelf>
            {subs
              .slice()
              .sort((a, b) => (fresh.get(b.id) ?? 0) - (fresh.get(a.id) ?? 0) || b.acceptedAt - a.acceptedAt)
              .slice(0, 20)
              .map((s) => (
                <ShowCard key={s.id} show={{ ref: podcastPath(s.podcast).split('/')[2], title: s.podcast.title, author: s.podcast.author, artwork: s.podcast.artwork }} count={fresh.get(s.id)} />
              ))}
          </Shelf>
        </Section>
      )}

      {fate && <FateSheet close={() => setFate(false)} />}
    </>
  );
}
