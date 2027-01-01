import { useLiveQuery } from 'dexie-react-hooks';
import { type ChangeEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BADGES, badgeById, RARITY } from '../game/badges';
import { newProfile, randomCrest, setProfile, useHero } from '../game/engine';
import { CHARGES, FIELDS, itemById, ITEMS, milesFrom, ROAD, TINCTURES } from '../game/items';
import { CLASSES, classById, RANKS, standing } from '../game/ranks';
import { alive, db, setKV } from '../lib/db';
import { toRef } from '../lib/directory';
import { guildById } from '../lib/guilds';
import { shareHero } from '../lib/share';
import type { Crest as CrestData, PodcastRef, Profile, PublicBadge, Showcase, ShowcaseKind } from '../lib/types';
import { addDays, dayKey, dayToDate, fmtDate, fmtNum, fmtSpan, plural, uid } from '../lib/util';
import { publicProfile, realm as theRealm, useRealm } from '../realm';
import { Art, Crest, Danger, Empty, Icon, Prose, RankTag, Section, Sheet, Stars, Ui, XpBar } from '../ui/bits';
import { ShowCard } from '../ui/cards';
import { Avatar, Scene } from '../ui/heraldry';
import { useAsync, useOwns, useSubs } from '../ui/hooks';
import { complain, say } from '../ui/store';
import { HeroQuestlines } from './Questline';
import { Byline, NeedsHero, PostMenu } from './Tavern';

/* ------------------------------------------------------------------ pieces */

export function Medal({ badge, title, artwork, tier, earnedAt, locked, progress, onClick }: Partial<PublicBadge> & { badge: string; locked?: boolean; progress?: string; onClick?: () => void }) {
  const b = badgeById.get(badge);
  const colour = badge === 'completionist' ? '#d9a036' : b ? RARITY[b.rarity].colour : '#8a6a3a';
  const name = badge === 'completionist' ? (title ?? 'Completionist') : (b?.name ?? 'Forgotten honour');
  const hint = badge === 'completionist' ? `Completionist${tier && tier > 1 ? `, told ${tier} times` : ''}` : (b?.how ?? '');
  const body = (
    <>
      <span className="disc">{artwork ? <Art src={artwork} size={160} /> : <Icon name={locked && b?.secret ? 'perspective-dice-six-faces-six' : (b?.icon ?? 'laurels')} />}</span>
      <span className="clamp2">{locked && b?.secret ? 'A secret' : name}</span>
      {progress && <span className="tiny dim">{progress}</span>}
      {!!tier && tier > 1 && <span className="tiny gold">×{tier}</span>}
    </>
  );
  const props = { className: `medal${locked ? ' locked' : ''}`, style: { '--rc': colour } as React.CSSProperties, title: `${hint}${earnedAt ? `. Earned ${fmtDate(earnedAt)}` : ''}` };
  return onClick ? (
    <button {...props} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div {...props}>{body}</div>
  );
}

export function Heatmap({ days, weeks = 26 }: { days: Record<string, number>; weeks?: number }) {
  const today = dayKey();
  const start = addDays(today, -(weeks * 7 - 1) - ((dayToDate(today).getDay() + 6) % 7) + 6);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today);
  const shade = (m: number) => (m <= 0 ? 'rgba(140,110,70,.16)' : `color-mix(in srgb, var(--gold) ${Math.min(100, 26 + (m / 120) * 74)}%, transparent)`);
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'repeat(7,1fr)', gridAutoFlow: 'column', gridAutoColumns: '1fr', gap: 3 }} role="img" aria-label={`Listening on ${Object.values(days).filter((m) => m > 0).length} days`}>
      {cells.map((d) => (
        <i key={d} title={`${fmtDate(dayToDate(d).getTime(), { weekday: 'short', day: 'numeric', month: 'short' })}: ${fmtSpan((days[d] ?? 0) * 60)}`} style={{ aspectRatio: 1, borderRadius: 3, background: shade(days[d] ?? 0) }} />
      ))}
    </div>
  );
}

const STATS: Record<string, { label: string; get: (p: Profile) => string }> = {
  hours: { label: 'hours heard', get: (p) => fmtNum(p.stats.seconds / 3600) },
  episodes: { label: 'chapters finished', get: (p) => fmtNum(p.stats.episodes) },
  shows: { label: 'whole shows finished', get: (p) => fmtNum(p.stats.shows) },
  accepted: { label: 'quests accepted', get: (p) => fmtNum(p.stats.accepted) },
  streak: { label: 'day streak', get: (p) => fmtNum(p.stats.streak) },
  best: { label: 'longest streak', get: (p) => fmtNum(p.stats.bestStreak) },
  bounties: { label: 'bounties claimed', get: (p) => fmtNum(p.stats.bounties) },
  reviews: { label: 'reviews written', get: (p) => fmtNum(p.stats.reviews) },
  miles: { label: 'miles walked', get: (p) => fmtNum(p.stats.journey ?? milesFrom(p.stats.seconds)) },
  badges: { label: 'badges earned', get: (p) => fmtNum(p.badges.length) },
};

export const SHOWCASES: Record<ShowcaseKind, { name: string; icon: string; line: string }> = {
  now: { name: 'Now listening', icon: 'headphones', line: 'What is playing, or what played last' },
  favourite: { name: 'Favourite tale', icon: 'hearts', line: 'One show, and why it matters to you' },
  trophies: { name: 'Trophy case', icon: 'laurels-trophy', line: 'Badges of your choosing' },
  completionist: { name: 'Finished tales', icon: 'laurels', line: 'Medallions of shows you completed' },
  shelf: { name: 'The shelf', icon: 'bookshelf', line: 'Up to twelve covers you want seen' },
  review: { name: 'Featured review', icon: 'scroll-quill', line: 'Your best verdict' },
  stats: { name: 'By the numbers', icon: 'abacus', line: 'Statistics of your choosing' },
  heatmap: { name: 'Listening calendar', icon: 'calendar', line: 'Half a year at a glance' },
  journey: { name: 'The Long Road', icon: 'treasure-map', line: 'How far you have walked' },
  ballad: { name: 'Free verse', icon: 'quill-ink', line: 'Your own words under your own title' },
  moments: { name: 'Pressed flowers', icon: 'bookmark', line: 'Moments you saved' },
  companions: { name: 'My party', icon: 'three-friends', line: 'The people you travel with' },
};

const link = (p: PodcastRef) => ({ ref: p.appleId ? `a${p.appleId}` : p.id, title: p.title, author: p.author, artwork: p.artwork });

function ShowcaseBody({ s, p, own }: { s: Showcase; p: Profile; own: boolean }): ReactNode {
  const realm = useRealm((x) => x.realm);
  const session = useRealm((x) => x.session);
  const reviews = useAsync(async () => (s.kind === 'review' ? realm.reviews({ author: p.id }) : []), [realm, s.kind, p.id]);
  const friends = useAsync(async () => (s.kind === 'companions' && own && session ? (await realm.companions()).friends : []), [realm, s.kind, own, session?.userId]);
  const marks = useLiveQuery(async () => (s.kind === 'moments' && own ? alive(await db.bookmarks.orderBy('createdAt').reverse().limit(30).toArray()).filter((m) => m.note).slice(0, 4) : []), [s.kind, own]);
  const hollow = (text: string) => <p className="dim">{own ? text : 'Nothing here yet.'}</p>;

  switch (s.kind) {
    case 'now': {
      const n = p.nowPlaying;
      return n ? (
        <Link to={n.podcast ? `/podcast/${link(n.podcast).ref}` : '#'} className="row" style={{ gap: 14 }}>
          <Art src={n.artwork} size={200} className="cover-s" />
          <span className="grow">
            <span className="small gold">{Date.now() - n.at < 15 * 60e3 ? 'Listening right now' : 'Last heard'}</span>
            <b className="clamp2" style={{ fontSize: '1.2rem' }}>
              {n.title}
            </b>
            <span className="dim">{n.podcastTitle}</span>
          </span>
          <Icon name="sound-waves" className="gold" style={{ width: 34, height: 34 }} />
        </Link>
      ) : (
        hollow('Press play on anything and it appears here.')
      );
    }
    case 'favourite': {
      const f = s.podcasts?.[0];
      return f ? (
        <div className="row" style={{ gap: 16, alignItems: 'start' }}>
          <Link to={`/podcast/${link(f).ref}`} style={{ width: 'min(36%,170px)', flex: 'none' }}>
            <span className="cover" style={{ display: 'block' }}>
              <Art src={f.artwork} size={400} />
            </span>
          </Link>
          <div className="grow stack" style={{ gap: 6 }}>
            <b style={{ font: '400 1.45rem/1.1 var(--head)' }}>{f.title}</b>
            <span className="small dim">{f.author}</span>
            {s.text && <Prose text={s.text} />}
          </div>
        </div>
      ) : (
        hollow('Edit your page to choose the show you would save from a fire.')
      );
    }
    case 'trophies': {
      const chosen = s.badges?.length ? p.badges.filter((b) => s.badges!.includes(b.badge) || (b.badge === 'completionist' && s.badges!.includes(b.title ?? ''))) : p.badges.slice().sort((a, b) => rank(b) - rank(a)).slice(0, 8);
      return chosen.length ? (
        <div className="medals">
          {chosen.slice(0, 12).map((b) => (
            <Medal key={b.badge + b.title} {...b} />
          ))}
        </div>
      ) : (
        hollow('Badges you earn are shown here, rarest first.')
      );
    }
    case 'completionist': {
      const done = p.badges.filter((b) => b.badge === 'completionist');
      return done.length ? (
        <>
          <p className="small dim" style={{ marginBottom: 12 }}>
            {plural(done.length, 'show')} heard from first word to last.
          </p>
          <div className="medals">
            {done.slice(0, 16).map((b) => (
              <Medal key={b.title} {...b} />
            ))}
          </div>
        </>
      ) : (
        hollow('Finish every chapter of a show to hang its medallion here.')
      );
    }
    case 'shelf':
      return s.podcasts?.length ? (
        <div className="grid-shows">
          {s.podcasts.map((x) => (
            <ShowCard key={x.id} show={link(x)} />
          ))}
        </div>
      ) : (
        hollow('Edit your page to fill this shelf.')
      );
    case 'review': {
      const r = reviews.data?.find((x) => x.id === s.reviewId) ?? reviews.data?.[0];
      return r ? (
        <div className="stack" style={{ gap: 8 }}>
          <Link to={`/podcast/${link(r.podcast).ref}?tab=reviews`} className="row">
            <Art src={r.podcast.artwork} size={120} className="thumb-s" />
            <b>{r.podcast.title}</b>
          </Link>
          <Stars value={r.stars} />
          <Prose text={r.text || 'No words, only stars.'} />
        </div>
      ) : reviews.loading ? (
        <div className="skeleton" style={{ height: 80 }} />
      ) : (
        hollow('Write a review and your best one takes the stage.')
      );
    }
    case 'stats':
      return (
        <div className="stats">
          {(s.stats?.length ? s.stats : ['hours', 'episodes', 'shows', 'streak']).filter((k) => STATS[k]).map((k) => (
            <div className="stat" key={k}>
              <b>{STATS[k].get(p)}</b>
              <span>{STATS[k].label}</span>
            </div>
          ))}
        </div>
      );
    case 'heatmap':
      return p.stats.heatmap && Object.keys(p.stats.heatmap).length ? <Heatmap days={p.stats.heatmap} /> : hollow('Your listening days will light up here.');
    case 'journey': {
      const miles = p.stats.journey ?? milesFrom(p.stats.seconds);
      const at = ROAD.findLast((w) => w.miles <= miles)!;
      const next = ROAD.find((w) => w.miles > miles);
      return (
        <div className="row" style={{ gap: 16 }}>
          <Icon name={at.icon} className="gold" style={{ width: 58, height: 58 }} />
          <div className="grow">
            <b style={{ font: '400 1.35rem/1.1 var(--head)' }}>{at.name}</b>
            <p className="small dim">
              {fmtNum(miles)} miles walked.{next ? ` ${fmtNum(next.miles - miles)} more to ${next.name}.` : ' There is nowhere further to go.'}
            </p>
            {next && (
              <div className="bar" style={{ marginTop: 8 }}>
                <i style={{ width: `${((miles - at.miles) / (next.miles - at.miles)) * 100}%` }} />
              </div>
            )}
          </div>
        </div>
      );
    }
    case 'ballad':
      return s.text ? <Prose text={s.text} /> : hollow('Edit your page to write something here.');
    case 'moments':
      return own && marks?.length ? (
        <div className="stack" style={{ gap: 10 }}>
          {marks.map((m) => (
            <blockquote key={m.id} style={{ margin: 0, borderLeft: '3px solid var(--gold)', paddingLeft: 12 }}>
              <Prose text={m.note} />
              <span className="small dim">{m.track.podcastTitle}</span>
            </blockquote>
          ))}
        </div>
      ) : s.text ? (
        <Prose text={s.text} />
      ) : (
        hollow('Save a moment with a note while listening.')
      );
    case 'companions':
      return friends.data?.length ? (
        <div className="row wrap" style={{ gap: 14 }}>
          {friends.data.slice(0, 12).map((f) => (
            <Byline key={f.id} who={f} />
          ))}
        </div>
      ) : (
        hollow('Companions you travel with gather here.')
      );
  }
}
const rank = (b: PublicBadge) => (b.badge === 'completionist' ? 2.5 : ['common', 'uncommon', 'rare', 'very-rare', 'legendary'].indexOf(badgeById.get(b.badge)?.rarity ?? 'common'));

/* -------------------------------------------------------------------- page */

function Wall({ p, own }: { p: Profile; own: boolean }) {
  const { realm, session } = useRealm();
  const [text, setText] = useState('');
  const notes = useAsync(() => realm.wall(p.id), [realm, p.id, session?.userId]);
  return (
    <Section icon="stabbed-note" title="Notes on the door">
      <div className="panel stack">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            realm.signWall(p.id, text.trim()).then(
              () => {
                setText('');
                notes.reload();
              },
              (err) => complain('The nail would not hold', err),
            );
          }}
        >
          <input className="input" maxLength={600} placeholder={own ? 'Leave yourself a note' : `Leave ${p.displayName} a note`} value={text} onChange={(e) => setText(e.target.value)} aria-label="Leave a note" />
          <NeedsHero>
            <button className="btn">Pin it</button>
          </NeedsHero>
        </form>
        {notes.data?.map((n) => (
          <div key={n.id} className="post" style={{ paddingBottom: 12 }}>
            <Avatar avatar={n.author.avatar} frame={n.author.frame} size={40} />
            <div>
              <div className="row small">
                <Link to={`/hero/${n.author.username}`}>
                  <b>{n.author.displayName}</b>
                </Link>
                <span className="dim">{fmtDate(n.at)}</span>
                <span className="grow" />
                <PostMenu kind="wall" id={n.id} mine={n.mine} author={n.author} done={notes.reload} />
              </div>
              <Prose text={n.text} />
            </div>
          </div>
        ))}
        {notes.data && !notes.data.length && <p className="dim small">No notes yet. The door looks lonely.</p>}
      </div>
    </Section>
  );
}

export function HeroPage() {
  const { username } = useParams();
  const go = useNavigate();
  const { realm, session } = useRealm();
  const me = useHero((s) => s.profile);
  const own = !username || username === me?.username;
  const { data: p, error, loading } = useAsync(() => (own ? publicProfile() : realm.profile(username!)), [realm, own ? me?.updatedAt : username, session?.userId]);
  const people = useAsync(async () => (session && !own ? realm.companions() : undefined), [realm, session?.userId, own]);

  if (error) return <Empty icon="broken-wall" title={error.message} />;
  if (!p)
    return loading ? (
      <div className="skeleton" style={{ height: 420 }} />
    ) : (
      <Empty icon="hood" title="No hero by that name">
        <p>They may keep their page private, or have left the guild.</p>
      </Empty>
    );

  const s = standing(p.xp);
  const cls = classById(p.heroClass);
  const title = p.title && itemById.get(p.title)?.name;
  const slots = s.rank.showcases;
  const bond = people.data?.friends.some((f) => f.id === p.id) ? 'friend' : people.data?.outgoing.some((f) => f.id === p.id) ? 'asked' : people.data?.incoming.some((f) => f.id === p.id) ? 'asks' : 'none';

  return (
    <div style={p.accent ? ({ '--gold': p.accent, '--gold-2': `color-mix(in srgb, ${p.accent} 62%, #fff)` } as React.CSSProperties) : undefined}>
      <header className="herohead">
        <Scene banner={p.banner} />
        <div className="in">
          <div className="row wrap" style={{ alignItems: 'end', gap: 20 }}>
            <Avatar avatar={p.avatar} frame={p.frame} size={148} />
            <div className="grow" style={{ minWidth: 200 }}>
              <h1>{p.displayName}</h1>
              <p style={{ fontStyle: 'italic', fontSize: '1.15rem' }}>{title}</p>
              <p className="small dim row wrap" style={{ gap: 7, marginTop: 5 }}>
                <Icon name={cls.icon} />
                {cls.name}
                <span>@{p.username}</span>
                {p.npc && <span className="tag">NPC</span>}
                <span>In the guild since {fmtDate(p.createdAt, { month: 'long', year: 'numeric' })}</span>
              </p>
            </div>
            <Link to={own ? '/ranks' : '#'} className="row" style={{ gap: 14 }}>
              <span className="stat" style={{ textAlign: 'right' }}>
                <b style={{ fontSize: '2.6rem' }}>{s.level}</b>
                <span>{s.rank.name}</span>
              </span>
              <RankTag rank={s.rank} index={s.index} size={64} />
            </Link>
          </div>
          <XpBar s={s} label={own} />
          <div className="row wrap">
            {own ? (
              <>
                <Link className="btn primary" to="/hero/edit">
                  <Ui name="edit" />
                  Decorate this page
                </Link>
                {session && realm.info.kind === 'cloud' && (
                  <button className="btn" onClick={() => void shareHero(p.username, p.displayName)}>
                    <Ui name="share" />
                    Share
                  </button>
                )}
                <Link className="btn" to="/chronicle">
                  <Icon name="abacus" />
                  Chronicle
                </Link>
                {realm.info.kind === 'cloud' && (
                  <Link className="btn" to={session ? '/account' : '/account?new=1'}>
                    <Icon name="scroll-quill" />
                    {session ? 'Account' : 'Make an account'}
                  </Link>
                )}
              </>
            ) : (
              <NeedsHero>
                <button
                  className={bond === 'none' || bond === 'asks' ? 'btn primary' : 'btn'}
                  disabled={bond === 'asked' || bond === 'friend'}
                  onClick={() => realm.befriend(p.id).then(() => (say(bond === 'asks' ? `${p.displayName} joins your party` : 'Invitation sent', undefined, 'three-friends'), people.reload()), (e) => complain('That did not work', e))}
                >
                  <Icon name="three-friends" />
                  {{ friend: 'In your party', asked: 'Invited', asks: 'Accept invitation', none: 'Invite to my party' }[bond]}
                </button>
                <button className="btn" onClick={() => realm.converse([p.id]).then((id) => void go(`/ravens/${id}`), (e) => complain('No raven would carry that', e))}>
                  <Icon name="raven" />
                  Send a raven
                </button>
                <PostMenu kind="profile" id={p.id} mine={false} author={{ ...p, avatar: p.avatar }} done={() => undefined} />
              </NeedsHero>
            )}
          </div>
        </div>
      </header>

      <div className="cols side" style={{ marginTop: 22 }}>
        <div>
          {p.bio && (
            <div className="panel" style={{ fontSize: '1.1rem' }}>
              <Prose text={p.bio} />
            </div>
          )}
          {p.showcases.slice(0, slots).map((x) => (
            <Section key={x.id} icon={SHOWCASES[x.kind]?.icon} title={x.title || SHOWCASES[x.kind]?.name || 'Showcase'}>
              <div className="panel fancy" style={{ padding: 20 }}>
                <ShowcaseBody s={x} p={p} own={own} />
              </div>
            </Section>
          ))}
          {own && p.showcases.length < slots && (
            <Link to="/hero/edit?tab=showcases" className="hall plain" style={{ marginTop: 20 }}>
              <Ui name="plus" />
              <span>
                <b>Room for {plural(slots - p.showcases.length, 'more showcase', 'more showcases')}</b>
                <small>Higher ranks unlock more of them</small>
              </span>
            </Link>
          )}
          <HeroQuestlines id={p.id} own={own} />
          <Wall p={p} own={own} />
        </div>
        <aside>
          <Section icon="abacus" title="Deeds">
            <div className="panel stack" style={{ gap: 10 }}>
              {['hours', 'episodes', 'shows', 'accepted', 'streak', 'best', 'bounties', 'miles'].map((k) => (
                <div key={k} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="dim">{STATS[k].label}</span>
                  <b>{STATS[k].get(p)}</b>
                </div>
              ))}
            </div>
          </Section>
          <Section icon="laurels" title={`Badges (${p.badges.length})`} action={own ? <Link to="/trophies">All</Link> : undefined}>
            <div className="panel">
              {p.badges.length ? (
                <div className="medals" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
                  {p.badges.slice(0, 9).map((b) => (
                    <Medal key={b.badge + b.title} {...b} />
                  ))}
                </div>
              ) : (
                <p className="dim small">None yet.</p>
              )}
            </div>
          </Section>
          {!!p.stats.topGenres.length && (
            <Section icon="castle" title="Favourite halls">
              <div className="panel stack" style={{ gap: 8 }}>
                {p.stats.topGenres.map((g) => guildById(g)).filter((g) => !!g).map((g) => (
                  <Link key={g.id} to={`/explore?guild=${g.id}`} className="row">
                    <Icon name={g.icon} className="gold" />
                    {g.plain}
                  </Link>
                ))}
              </div>
            </Section>
          )}
        </aside>
      </div>
    </div>
  );
}

export function RanksPage() {
  const s = useHero((x) => x.standing);
  return (
    <>
      <div className="pagehead">
        <h1 className="title">Guild ranks</h1>
        <p className="sub">Ten tags, from kiln-fresh porcelain to the metal of legends. Listening earns 10 XP a minute, doubled for the first twenty minutes of each day.</p>
      </div>
      <div className="panel fancy" style={{ marginBottom: 18 }}>
        <XpBar s={s} />
      </div>
      <div className="stack" style={{ gap: 10 }}>
        {RANKS.map((r, i) => (
          <div key={r.id} className="panel row" style={{ gap: 18, opacity: i > s.index ? 0.72 : 1, borderColor: i === s.index ? 'var(--gold)' : undefined }}>
            <RankTag rank={r} index={i} size={46} />
            <div className="grow">
              <b style={{ font: '700 1.5rem/1 var(--display)' }} className="gold">
                {r.name}
              </b>
              <p style={{ fontStyle: 'italic' }}>{r.epithet}</p>
              <p className="small dim">
                {r.perk}. {plural(r.showcases, 'profile showcase')}.
              </p>
            </div>
            <span className="small dim" style={{ textAlign: 'right' }}>
              {i <= s.index ? 'Earned' : `${fmtNum(r.at - s.xp)} XP away`}
              <br />
              {fmtNum(r.at)} XP
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ editor */

/** Shrink and crop a picture on the device before it goes anywhere. */
async function prepare(file: File, w: number, h: number): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.max(w / bmp.width, h / bmp.height);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(bmp, (w - bmp.width * k) / 2, (h - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  bmp.close();
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('That picture could not be read.'))), 'image/webp', 0.86));
}

function Upload({ kind, done, label }: { kind: 'avatar' | 'banner'; done: (url: string) => void; label: string }) {
  const [busy, setBusy] = useState(false);
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      done(await theRealm().upload(kind, await prepare(f, kind === 'avatar' ? 320 : 1500, kind === 'avatar' ? 320 : 640)));
    } catch (err) {
      complain('That picture would not hang', err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <NeedsHero>
      <label className="btn ghost" aria-disabled={busy}>
        <Ui name="image" />
        {busy ? 'Hanging it up' : label}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr" onChange={(e) => void pick(e)} />
      </label>
    </NeedsHero>
  );
}

export function CrestMaker({ crest, set }: { crest: CrestData; set: (c: CrestData) => void }) {
  const swatches = (key: 'tinctureA' | 'tinctureB' | 'tinctureC', label: string) => (
    <div className="field">
      <span>{label}</span>
      <div className="row wrap" style={{ gap: 7 }}>
        {TINCTURES.map((t) => (
          <button key={t.id} type="button" aria-label={t.name} aria-pressed={crest[key] === t.id} title={t.name} onClick={() => set({ ...crest, [key]: t.id })} style={{ width: 32, height: 32, borderRadius: '50%', background: t.hex, border: crest[key] === t.id ? '3px solid var(--gold-2)' : '2px solid rgba(0,0,0,.5)' }} />
        ))}
      </div>
    </div>
  );
  return (
    <div className="crestmaker">
      <div className="stack center" style={{ alignContent: 'start' }}>
        <div style={{ width: 170 }}>
          <Crest crest={crest} />
        </div>
        <button type="button" className="btn ghost small" onClick={() => set(randomCrest())}>
          <Icon name="rolling-dices" />
          Surprise me
        </button>
      </div>
      <div className="stack">
        <div className="field">
          <span>Pattern</span>
          <div className="row wrap" style={{ gap: 7 }}>
            {FIELDS.map((f) => (
              <button key={f.id} type="button" aria-label={f.name} aria-pressed={crest.field === f.id} title={f.name} onClick={() => set({ ...crest, field: f.id })} style={{ width: 38, height: 46, padding: 3, borderRadius: 6, background: crest.field === f.id ? 'var(--gold)' : 'var(--panel-2)' }}>
                <svg viewBox="0 0 100 120" width="100%" height="100%">
                  <rect width="100" height="120" fill={TINCTURES.find((t) => t.id === crest.tinctureA)?.hex} />
                  <path d={f.path} fill={TINCTURES.find((t) => t.id === crest.tinctureB)?.hex} />
                </svg>
              </button>
            ))}
          </div>
        </div>
        {swatches('tinctureA', 'Field')}
        {swatches('tinctureB', 'Pattern colour')}
        {swatches('tinctureC', 'Emblem colour')}
        <div className="field">
          <span>Emblem</span>
          <div className="row wrap" style={{ gap: 5 }}>
            {CHARGES.map((c) => (
              <button key={c} type="button" aria-label={c.replace(/-/g, ' ')} aria-pressed={crest.charge === c} onClick={() => set({ ...crest, charge: c })} style={{ padding: 6, borderRadius: 7, background: crest.charge === c ? 'var(--gold)' : 'var(--panel-2)', color: crest.charge === c ? '#2a1706' : undefined }}>
                <Icon name={c} style={{ width: 28, height: 28 }} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PodcastPicker({ picked, set, max }: { picked: PodcastRef[]; set: (p: PodcastRef[]) => void; max: number }) {
  const subs = useSubs();
  const all = new Map([...picked, ...(subs ?? []).map((s) => toRef(s.podcast))].map((p) => [p.id, p]));
  const on = new Set(picked.map((p) => p.id));
  if (!all.size) return <p className="dim small">Accept a few quests first, then choose from them here.</p>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(74px,1fr))', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
      {[...all.values()].map((p) => (
        <button key={p.id} type="button" title={p.title} aria-label={p.title} aria-pressed={on.has(p.id)} onClick={() => set(on.has(p.id) ? picked.filter((x) => x.id !== p.id) : max === 1 ? [p] : [...picked, p].slice(-max))} style={{ borderRadius: 7, overflow: 'hidden', outline: on.has(p.id) ? '3px solid var(--gold-2)' : undefined, opacity: on.has(p.id) ? 1 : 0.62 }}>
          <Art src={p.artwork} size={160} alt={p.title} />
        </button>
      ))}
    </div>
  );
}

function ShowcaseEditor({ s, set, close, badges }: { s: Showcase; set: (s: Showcase) => void; close: () => void; badges: PublicBadge[] }) {
  const reviews = useAsync(async () => (s.kind === 'review' ? theRealm().reviews({ author: useHero.getState().profile?.id }) : []), [s.kind]);
  const toggle = (list: string[] | undefined, x: string, max: number) => (list?.includes(x) ? list.filter((y) => y !== x) : [...(list ?? []), x].slice(-max));
  return (
    <Sheet title={SHOWCASES[s.kind].name} close={close} wide>
      <label className="field">
        <span>Heading</span>
        <input className="input" maxLength={80} placeholder={SHOWCASES[s.kind].name} value={s.title ?? ''} onChange={(e) => set({ ...s, title: e.target.value })} />
      </label>
      {(s.kind === 'favourite' || s.kind === 'shelf') && <PodcastPicker picked={s.podcasts ?? []} max={s.kind === 'favourite' ? 1 : 12} set={(podcasts) => set({ ...s, podcasts })} />}
      {(s.kind === 'favourite' || s.kind === 'ballad') && (
        <label className="field">
          <span>{s.kind === 'favourite' ? 'Why this one?' : 'Your words'}</span>
          <textarea className="area" maxLength={2000} value={s.text ?? ''} onChange={(e) => set({ ...s, text: e.target.value })} />
        </label>
      )}
      {s.kind === 'trophies' && (
        <>
          <p className="small dim">Choose up to twelve, or none to show your rarest.</p>
          <div className="medals">
            {badges.map((b) => {
              const key = b.badge === 'completionist' ? (b.title ?? '') : b.badge;
              return (
                <div key={key} style={{ outline: s.badges?.includes(key) ? '2px solid var(--gold-2)' : undefined, borderRadius: 8, padding: 4 }}>
                  <Medal {...b} onClick={() => set({ ...s, badges: toggle(s.badges, key, 12) })} />
                </div>
              );
            })}
          </div>
        </>
      )}
      {s.kind === 'stats' && (
        <div className="row wrap">
          {Object.entries(STATS).map(([k, v]) => (
            <button key={k} className="chip" aria-pressed={!!s.stats?.includes(k)} onClick={() => set({ ...s, stats: toggle(s.stats, k, 8) })}>
              {v.label}
            </button>
          ))}
        </div>
      )}
      {s.kind === 'review' && (
        <div className="stack" style={{ gap: 6 }}>
          {reviews.data?.map((r) => (
            <button key={r.id} className={`cue row${s.reviewId === r.id ? ' now' : ''}`} onClick={() => set({ ...s, reviewId: r.id })}>
              <b className="grow">{r.podcast.title}</b>
              <Stars value={r.stars} />
            </button>
          ))}
          {reviews.data && !reviews.data.length && <p className="dim">You have not reviewed anything yet.</p>}
        </div>
      )}
      <button className="btn primary" onClick={close}>
        Done
      </button>
    </Sheet>
  );
}

const ACCENTS = ['', '#e2ad4c', '#d95f4b', '#5fa2e0', '#57b87c', '#b285ea', '#e07ba0', '#4fbdb5', '#d8dde3'];

export function HeroEditor() {
  const go = useNavigate();
  const stored = useHero((s) => s.profile);
  const st = useHero((s) => s.standing);
  const owns = useOwns();
  const [p, setP] = useState<Profile>(() => stored ?? newProfile());
  const [tab, setTab] = useState(new URLSearchParams(location.hash.split('?')[1]).get('tab') ?? 'look');
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const pub = useAsync(publicProfile, []);
  const dirty = useMemo(() => JSON.stringify(p) !== JSON.stringify(stored), [p, stored]);
  const put = (patch: Partial<Profile>) => setP((x) => ({ ...x, ...patch }));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async () => {
    await setProfile({ ...p, displayName: p.displayName.trim() || 'Nameless Traveller' });
    if (p.avatar.kind === 'crest') await setKV('crestMade', true);
    say('Your page is hung', 'Everyone who may see it will.', 'stabbed-note');
    void go('/hero');
  };
  const crest = p.avatar.kind === 'crest' ? p.avatar.crest : randomCrest(p.id);
  const slots = st.rank.showcases;
  const move = (i: number, d: number) => {
    const next = p.showcases.slice();
    [next[i], next[i + d]] = [next[i + d], next[i]];
    put({ showcases: next });
  };
  const wares = (kind: 'frame' | 'scene' | 'title') => ITEMS.filter((i) => i.kind === kind);
  const lock = (id: string) => {
    const i = itemById.get(id)!;
    return i.price ? `${i.price} crowns from the merchant` : i.rank !== undefined ? `Unlocks at ${RANKS[i.rank].name}` : 'Earned at a festival';
  };

  return (
    <>
      <div className="herohead" style={{ paddingTop: 120 }}>
        <Scene banner={p.banner} />
        <div className="in row" style={{ display: 'flex', alignItems: 'end' }}>
          <Avatar avatar={p.avatar} frame={p.frame} size={116} />
          <div className="grow">
            <h1>{p.displayName || 'Nameless'}</h1>
            <p style={{ fontStyle: 'italic' }}>{p.title && itemById.get(p.title)?.name}</p>
          </div>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {[
          ['look', 'Portrait'],
          ['words', 'Name and story'],
          ['scene', 'Backdrop'],
          ['showcases', 'Showcases'],
          ['privacy', 'Who may look'],
        ].map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'look' && (
        <div className="stack" style={{ gap: 20 }}>
          <div className="panel stack">
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <b>Coat of arms</b>
              <Upload kind="avatar" label="Use a picture instead" done={(url) => put({ avatar: { kind: 'image', url } })} />
            </div>
            <CrestMaker crest={crest} set={(c) => put({ avatar: { kind: 'crest', crest: c } })} />
          </div>
          <div className="panel stack">
            <b>Frame</b>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(92px,1fr))', gap: 14 }}>
              {wares('frame').map((i) => (
                <button key={i.id} className="stack center small" disabled={!owns(i)} title={owns(i) ? i.blurb : lock(i.id)} aria-pressed={p.frame === i.id} onClick={() => put({ frame: i.id })} style={{ gap: 6, opacity: owns(i) ? 1 : 0.42, padding: 8, borderRadius: 9, background: p.frame === i.id ? 'var(--panel-2)' : undefined, textAlign: 'center' }}>
                  <Avatar avatar={p.avatar} frame={i.id} size={66} />
                  <span className="tiny">{owns(i) ? i.name : lock(i.id)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'words' && (
        <div className="panel stack">
          <label className="field">
            <span>Name</span>
            <input className="input" maxLength={40} value={p.displayName} onChange={(e) => put({ displayName: e.target.value })} />
          </label>
          <label className="field">
            <span>Title</span>
            <select className="select" value={p.title ?? ''} onChange={(e) => put({ title: e.target.value || undefined })}>
              <option value="">None</option>
              {wares('title').map((i) => (
                <option key={i.id} value={i.id} disabled={!owns(i)}>
                  {i.name}
                  {owns(i) ? '' : ` (${lock(i.id)})`}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Class</span>
            <div className="halls">
              {CLASSES.map((c) => (
                <button key={c.id} type="button" className="hall plain" aria-pressed={p.heroClass === c.id} onClick={() => put({ heroClass: c.id })}>
                  <Icon name={c.icon} />
                  <span>
                    <b>{c.name}</b>
                    <small>{c.perk}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Your story. **Bold**, *italic*, links and ||spoilers|| work.</span>
            <textarea className="area" style={{ minHeight: 170 }} maxLength={2000} value={p.bio} onChange={(e) => put({ bio: e.target.value })} />
          </label>
        </div>
      )}

      {tab === 'scene' && (
        <div className="panel stack">
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <b>Backdrop</b>
            <Upload kind="banner" label="Use a picture instead" done={(url) => put({ banner: { kind: 'image', url } })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 14 }}>
            {wares('scene').map((i) => {
              const on = p.banner.kind === 'scene' && p.banner.id === i.id;
              return (
                <button key={i.id} disabled={!owns(i)} aria-pressed={on} onClick={() => put({ banner: { kind: 'scene', id: i.id } })} style={{ opacity: owns(i) ? 1 : 0.5 }}>
                  <span style={{ position: 'relative', display: 'block', height: 104, borderRadius: 8, overflow: 'hidden', outline: on ? '3px solid var(--gold-2)' : '1px solid var(--line)' }}>
                    <Scene banner={{ kind: 'scene', id: i.id }} />
                  </span>
                  <span className="small">{i.name}</span>
                  {!owns(i) && <span className="tiny dim" style={{ display: 'block' }}>{lock(i.id)}</span>}
                </button>
              );
            })}
          </div>
          <div className="field">
            <span>Accent colour</span>
            <div className="row wrap">
              {ACCENTS.map((c) => (
                <button key={c || 'none'} aria-label={c || 'Realm default'} aria-pressed={(p.accent ?? '') === c} onClick={() => put({ accent: c || undefined })} style={{ width: 36, height: 36, borderRadius: '50%', background: c || 'conic-gradient(#e2ad4c,#d95f4b,#b285ea,#5fa2e0,#57b87c,#e2ad4c)', border: (p.accent ?? '') === c ? '3px solid var(--text)' : '2px solid rgba(0,0,0,.4)' }} />
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'showcases' && (
        <div className="stack">
          <p className="sub">
            You have room for {slots}. {st.next ? `${st.next.name} rank brings ${st.next.showcases}.` : 'No hero has more.'}
          </p>
          {p.showcases.map((x, i) => (
            <div key={x.id} className="panel row" style={{ opacity: i < slots ? 1 : 0.5 }}>
              <Icon name={SHOWCASES[x.kind].icon} className="gold" style={{ width: 32, height: 32 }} />
              <span className="grow">
                <b>{x.title || SHOWCASES[x.kind].name}</b>
                <span className="small dim" style={{ display: 'block' }}>
                  {SHOWCASES[x.kind].line}
                </span>
              </span>
              <button className="iconbtn" disabled={!i} onClick={() => move(i, -1)} aria-label="Move up">
                <Ui name="up" />
              </button>
              <button className="iconbtn" disabled={i === p.showcases.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                <Ui name="down" />
              </button>
              <button className="iconbtn" onClick={() => setEditing(x.id)} aria-label="Edit">
                <Ui name="edit" />
              </button>
              <Danger ask="Remove?" onYes={() => put({ showcases: p.showcases.filter((y) => y.id !== x.id) })}>
                <Ui name="trash" />
              </Danger>
            </div>
          ))}
          <button className="btn" disabled={p.showcases.length >= slots} onClick={() => setAdding(true)}>
            <Ui name="plus" />
            Add a showcase
          </button>
        </div>
      )}

      {tab === 'privacy' && (
        <div className="panel stack">
          <label className="field">
            <span>Who may open this page</span>
            <select className="select" value={p.visibility ?? 'public'} onChange={(e) => put({ visibility: e.target.value as Profile['visibility'] })}>
              <option value="public">Anyone</option>
              <option value="companions">Only my companions</option>
              <option value="private">Only me</option>
            </select>
          </label>
          <label className="field">
            <span>Who may send me ravens</span>
            <select className="select" value={p.ravens ?? 'everyone'} onChange={(e) => put({ ravens: e.target.value as Profile['ravens'] })}>
              <option value="everyone">Any hero I have not blocked</option>
              <option value="companions">Only my companions</option>
            </select>
          </label>
          <p className="small dim">Your name and portrait always appear beside things you post. Hidden pages stay off the leaderboard.</p>
        </div>
      )}

      <div className="savebar">
        <button className="btn ghost" onClick={() => void go('/hero')}>
          Cancel
        </button>
        <button className="btn primary" disabled={!dirty} onClick={() => void save()}>
          Hang it up
        </button>
      </div>

      {editing && p.showcases.some((x) => x.id === editing) && (
        <ShowcaseEditor s={p.showcases.find((x) => x.id === editing)!} badges={pub.data?.badges ?? []} set={(s) => put({ showcases: p.showcases.map((x) => (x.id === s.id ? s : x)) })} close={() => setEditing(undefined)} />
      )}
      {adding && (
        <Sheet title="Choose a showcase" close={() => setAdding(false)} wide>
          <div className="halls">
            {(Object.keys(SHOWCASES) as ShowcaseKind[]).map((k) => (
              <button
                key={k}
                className="hall plain"
                onClick={() => {
                  const id = uid().slice(0, 8);
                  put({ showcases: [...p.showcases, { id, kind: k }] });
                  setAdding(false);
                  if (!['now', 'completionist', 'heatmap', 'journey', 'companions', 'moments'].includes(k)) setEditing(id);
                }}
              >
                <Icon name={SHOWCASES[k].icon} />
                <span>
                  <b>{SHOWCASES[k].name}</b>
                  <small>{SHOWCASES[k].line}</small>
                </span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

export const totalBadges = BADGES.length;
