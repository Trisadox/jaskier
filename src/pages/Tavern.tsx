import { useLiveQuery } from 'dexie-react-hooks';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { itemById } from '../game/items';
import { RANKS, standing } from '../game/ranks';
import { deed } from '../game/engine';
import { db } from '../lib/db';
import { resolveShow, toRef } from '../lib/directory';
import { useSettings } from '../lib/settings';
import type { PodcastRef } from '../lib/types';
import { fmtAgo, fmtNum, plural } from '../lib/util';
import { useRealm } from '../realm';
import { BOARDS, type CheerKind, type Person, type PostKind, RULES, type Thread } from '../realm/types';
import { Danger, Empty, Icon, Prose, RankTag, Section, Sheet, Ui } from '../ui/bits';
import { Embed } from '../ui/cards';
import { Avatar } from '../ui/heraldry';
import { type Async, useAsync, useSubs } from '../ui/hooks';
import { useNames } from '../ui/names';
import { directRef } from '../lib/links';
import { sfx } from '../ui/sfx';
import { complain, say } from '../ui/store';

/* ------------------------------------------------------------------ people */

export const personLink = (p: Person) => (p.username ? `/hero/${p.username}` : '#');

export function Byline({ who, at, size = 42 }: { who: Person; at?: number; size?: number }) {
  const s = standing(who.xp);
  return (
    <Link to={personLink(who)} className="row" style={{ minWidth: 0 }}>
      <Avatar avatar={who.avatar} frame={who.frame} size={size} />
      <span style={{ minWidth: 0 }}>
        <span className="row" style={{ gap: 6 }}>
          <b className="ell">{who.displayName}</b>
          {who.npc && (
            <span className="tag" title="A scripted character of the practice realm">
              NPC
            </span>
          )}
        </span>
        <span className="tiny dim ell" style={{ display: 'block' }}>
          {who.username ? `${s.rank.name}, level ${s.level}` : 'Keeps to the shadows'}
          {at ? `, ${fmtAgo(at)}` : ''}
        </span>
      </span>
    </Link>
  );
}

export const PersonRow = ({ who, children }: { who: Person; children?: ReactNode }) => (
  <div className="row" style={{ padding: '9px 0', borderBottom: '1px solid var(--line)' }}>
    <span className="grow">
      <Byline who={who} />
      {who.title && itemById.get(who.title) && <span className="sr">{itemById.get(who.title)!.name}</span>}
    </span>
    {children}
  </div>
);

/* ------------------------------------------------------------------- gates */

/** Anything social needs a hero and a promise to keep the house rules. Reading never does. */
export function NeedsHero({ children }: { children: ReactNode }) {
  const session = useRealm((s) => s.session);
  const ok = useSettings((s) => s.rulesOk);
  const [ask, setAsk] = useState(false);
  const go = useNavigate();
  if (session && ok) return <>{children}</>;
  return (
    <>
      <span
        style={{ display: 'contents' }}
        onClickCapture={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setAsk(true);
        }}
      >
        {children}
      </span>
      {ask && (
        <Sheet title={session ? 'House rules' : 'Sign the guild register'} close={() => setAsk(false)}>
          {session ? (
            <>
              <ol className="stack" style={{ gap: 8, listStyle: 'decimal', paddingLeft: 22 }}>
                {RULES.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ol>
              <p className="small dim">Posts that break these are removed, and repeat offenders lose their seat. You can report or block anyone from the menu beside what they wrote.</p>
              <button
                className="btn primary"
                data-autofocus
                onClick={() => {
                  useSettings.getState().set({ rulesOk: true });
                  sfx.stamp();
                  setAsk(false);
                }}
              >
                I will keep them
              </button>
            </>
          ) : (
            <>
              <p>You can read everything without an account. To speak, you need a hero.</p>
              <button className="btn primary" data-autofocus onClick={() => void go(`/account?then=${encodeURIComponent(location.hash.slice(1))}`)}>
                Sign in or create a hero
              </button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

export function PracticeNote() {
  const kind = useRealm((s) => s.realm.info.kind);
  if (kind === 'cloud') return null;
  return (
    <div className="callout" style={{ marginBottom: 18 }}>
      <Icon name="wooden-sign" />
      <span>
        <b>Practice realm.</b> What you write stays on this device, and the regulars marked NPC are scripted characters. <Link className="link" to="/settings?tab=realm">Connect a shared realm</Link> to meet real people.
      </span>
    </div>
  );
}

const REASONS = ['Hateful or harassing', 'Sexual or violent content', 'Unmarked spoilers', 'Spam or a scam', 'Piracy', 'Something else'];

export function PostMenu({ kind, id, mine, author, done }: { kind: PostKind; id: string; mine: boolean; author: Person; done: () => void }) {
  const realm = useRealm((s) => s.realm);
  const session = useRealm((s) => s.session);
  const [open, setOpen] = useState(false);
  const act = (job: Promise<unknown>, title: string, text?: string) =>
    job.then(
      () => {
        say(title, text);
        setOpen(false);
        done();
      },
      (e) => complain('That did not work', e),
    );
  if (!session) return null;
  return (
    <>
      <button className="iconbtn" aria-label="More" onClick={() => setOpen(true)}>
        <Ui name="more" />
      </button>
      {open && (
        <Sheet title={mine ? 'Your words' : `About ${author.displayName}`} close={() => setOpen(false)}>
          {mine ? (
            <Danger className="btn ghost" ask="Burn it for good?" onYes={() => void act(realm.removePost(kind, id), 'Burned')}>
              <Ui name="trash" />
              Remove this
            </Danger>
          ) : (
            <>
              <p className="dim">Report this to the realm’s moderators:</p>
              <div className="row wrap">
                {REASONS.map((r) => (
                  <button key={r} className="chip" onClick={() => void act(realm.report(kind, id, r), 'Reported', 'Thank you. A moderator will look at it.')}>
                    {r}
                  </button>
                ))}
              </div>
              <Danger className="btn ghost" ask={`Block ${author.displayName}?`} onYes={() => void act(realm.block(author.id), 'Blocked', 'You will not see each other any more. Undo it in Settings.')}>
                <Icon name="broken-shield" />
                Block {author.displayName}
              </Danger>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

export function Cheer({ kind, id, count, on }: { kind: CheerKind; id: string; count: number; on: boolean }) {
  const realm = useRealm((s) => s.realm);
  const [state, setState] = useState({ count, on });
  useEffect(() => setState({ count, on }), [count, on]);
  return (
    <NeedsHero>
      <button
        className={`chip${state.on ? ' on' : ''}`}
        style={{ justifySelf: 'start' }}
        aria-pressed={state.on}
        aria-label={state.count ? `Cheers, ${fmtNum(state.count)}` : 'Cheers'}
        onClick={() => {
          const next = { on: !state.on, count: state.count + (state.on ? -1 : 1) };
          setState(next);
          if (next.on) sfx.coin();
          realm.cheer(kind, id, next.on).catch((e) => {
            setState(state);
            complain('The toast fell flat', e);
          });
        }}
      >
        <Icon name="beer-stein" />
        {state.count ? fmtNum(state.count) : 'Cheers'}
      </button>
    </NeedsHero>
  );
}

/* ----------------------------------------------------------------- threads */

/** Hides talk about chapters you have not heard. */
function useWard(t: Thread | undefined): string | undefined {
  const wards = useSettings((s) => s.spoilerWards);
  const session = useRealm((s) => s.session);
  const state = useLiveQuery(() => (t?.episode ? db.states.get(t.episode.id) : undefined), [t?.episode?.id]);
  if (!t || !wards || (t.mine && session)) return undefined;
  if (t.episode) return state?.completed ? undefined : `This is about “${t.episode.title}”, which you have not finished.`;
  return t.ward ? 'The author says this gives story away.' : undefined;
}

export function ThreadList({ data, empty, compact }: { data: Async<Thread[]>; empty: string; compact?: boolean }) {
  if (data.error) return <Empty icon="broken-wall" title={data.error.message} />;
  if (!data.data) return <div className="skeleton" style={{ height: 150 }} />;
  if (!data.data.length) return <Empty icon="table" title={empty} />;
  return (
    <div className="panel" style={{ padding: '4px 14px' }}>
      {data.data.map((t) => (
        <Link key={t.id} to={`/tavern/thread/${t.id}`} className="row" style={{ padding: '12px 0', borderBottom: '1px solid var(--line)', alignItems: 'start' }}>
          <Avatar avatar={t.author.avatar} frame={t.author.frame} size={compact ? 34 : 46} />
          <span className="grow">
            <b style={{ fontSize: '1.08rem' }}>
              {(t.ward || t.episode) && <Icon name="magic-shield" className="gold" style={{ display: 'inline', verticalAlign: '-4px', marginRight: 5 }} />}
              {t.title}
            </b>
            <span className="small dim" style={{ display: 'block' }}>
              {t.author.displayName}
              {t.author.npc ? ' (NPC)' : ''}, {fmtAgo(t.lastAt)}
              {!compact && t.podcast ? `, about ${t.podcast.title}` : ''}
            </span>
          </span>
          <span className="small dim" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            {plural(t.replies, 'reply', 'replies')}
            <br />
            {t.cheers ? plural(t.cheers, 'cheer') : ''}
          </span>
        </Link>
      ))}
    </div>
  );
}

async function linkedShow(text: string): Promise<PodcastRef | undefined> {
  const link = /https?:\/\/\S+/.exec(text)?.[0];
  const ref = link && directRef(link);
  // Only attach things we recognise as podcasts, not every link someone writes.
  if (!ref || ref.startsWith('f')) return undefined;
  const p = await resolveShow(ref).catch(() => undefined);
  return p?.title ? toRef(p) : undefined;
}

export function ThreadComposer({ board, podcast, episode, done }: { board: string; podcast?: PodcastRef; episode?: { id: string; title: string }; done: (id: string) => void }) {
  const realm = useRealm((s) => s.realm);
  const subs = useSubs();
  const [where, setWhere] = useState(board);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [ward, setWard] = useState(false);
  const [show, setShow] = useState<PodcastRef | undefined>(podcast);
  const [busy, setBusy] = useState(false);
  const post = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const id = await realm.openThread({ board: where, title: title.trim(), text: text.trim(), podcast: show ?? (await linkedShow(text)), episode, ward });
      await deed('thread', id, `Told the tavern: ${title.trim().slice(0, 60)}`);
      sfx.stamp();
      done(id);
    } catch (err) {
      complain('The tale went untold', err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="parchment v2 stack" onSubmit={(e) => void post(e)}>
      <input className="input" required minLength={3} maxLength={140} placeholder="A title worth turning round for" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
      <textarea className="area" required maxLength={8000} placeholder="Tell it. **Bold**, *italic*, ||spoilers|| and podcast links all work." value={text} onChange={(e) => setText(e.target.value)} aria-label="Your post" />
      {!podcast && (
        <div className="row wrap">
          <select className="select" style={{ flex: '1 1 160px' }} value={where} onChange={(e) => setWhere(e.target.value)} aria-label="Board">
            {BOARDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ flex: '1 1 160px' }}
            value={show?.id ?? ''}
            aria-label="Attach a podcast"
            onChange={(e) => {
              const s = subs?.find((x) => x.id === e.target.value);
              setShow(s && toRef(s.podcast));
            }}
          >
            <option value="">No podcast attached</option>
            {subs?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.podcast.title}
              </option>
            ))}
          </select>
        </div>
      )}
      {!episode && (
        <label className="row">
          <input type="checkbox" checked={ward} onChange={(e) => setWard(e.target.checked)} style={{ width: 20, height: 20 }} />
          This gives story away. Raise a spoiler ward.
        </label>
      )}
      <button className="btn wax" disabled={busy}>
        Tell the room
      </button>
    </form>
  );
}

/* ------------------------------------------------------------------- pages */

export function TavernPage() {
  const names = useNames();
  const go = useNavigate();
  const { realm, session, unread, asking } = useRealm();
  const boards = useAsync(() => realm.boards(), [realm, session?.userId]);
  const latest = useAsync(() => realm.threads({}), [realm, session?.userId]);
  const rumours = useAsync(() => realm.rumours(), [realm, session?.userId]);
  const [writing, setWriting] = useState(false);
  return (
    <>
      <div className="pagehead">
        <div className="row wrap">
          <div className="grow">
            <h1 className="title">{names('tavern')}</h1>
            <p className="sub">Warm fire, sticky tables, strong opinions about season two.</p>
          </div>
          <NeedsHero>
            <button className="btn primary" onClick={() => setWriting(!writing)}>
              <Icon name="quill-ink" />
              Start a tale
            </button>
          </NeedsHero>
        </div>
      </div>
      <PracticeNote />
      {writing && (
        <div style={{ marginBottom: 20 }}>
          <ThreadComposer board="hearth" done={(id) => void go(`/tavern/thread/${id}`)} />
        </div>
      )}
      <div className="halls" style={{ marginBottom: 6 }}>
        {(
          [
            ['/ravens', 'raven', 'ravens', unread ? `${unread} unread` : 'Private talk'],
            ['/companions', 'three-friends', 'companions', asking ? `${asking} waiting for an answer` : 'Your party'],
            ['/hall', 'laurels-trophy', 'hall', 'Who has listened furthest'],
          ] as const
        ).map(([to, icon, name, line]) => (
          <Link key={to} to={to} className="hall plain">
            <Icon name={icon} />
            <span>
              <b>{names(name)}</b>
              <small>{line}</small>
            </span>
          </Link>
        ))}
      </div>
      <div className="cols side">
        <div>
          <Section icon="table" title="Tables">
            <div className="panel" style={{ padding: '4px 14px' }}>
              {(boards.data ?? BOARDS.map((b) => ({ ...b, threads: 0, lastAt: undefined }))).map((b) => (
                <Link key={b.id} to={`/tavern/${b.id}`} className="row" style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
                  <Icon name={b.icon} className="gold" style={{ width: 34, height: 34 }} />
                  <span className="grow">
                    <b style={{ font: '400 1.2rem/1.1 var(--head)' }}>{b.name}</b>
                    <span className="small dim" style={{ display: 'block' }}>
                      {b.plain}. {b.blurb}
                    </span>
                  </span>
                  <span className="small dim" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {b.threads ? plural(b.threads, 'tale') : ''}
                    <br />
                    {b.lastAt ? fmtAgo(b.lastAt) : ''}
                  </span>
                </Link>
              ))}
            </div>
          </Section>
          <Section icon="campfire" title="Being talked about">
            <ThreadList data={{ ...latest, data: latest.data?.slice(0, 8) }} empty="Not a soul in here yet" />
          </Section>
        </div>
        <Section icon="talk" title="Rumours">
          <div className="panel stack" style={{ gap: 14 }}>
            {rumours.data?.slice(0, 12).map((r) => (
              <div key={r.id} className="row" style={{ alignItems: 'start' }}>
                <Link to={personLink(r.author)}>
                  <Avatar avatar={r.author.avatar} frame={r.author.frame} size={36} />
                </Link>
                <span className="small grow">
                  <b>{r.author.displayName}</b> {r.text}
                  {r.podcast && r.kind === 'show' ? ` of ${r.podcast.title}` : ''}. <span className="dim">{fmtAgo(r.at)}</span>
                </span>
              </div>
            ))}
            {rumours.data && !rumours.data.length && <p className="dim small">Nothing yet. When companions finish shows or earn ranks, word reaches you here.</p>}
          </div>
        </Section>
      </div>
    </>
  );
}

export function BoardPage() {
  const { board = '' } = useParams();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const { realm, session } = useRealm();
  const info = BOARDS.find((b) => b.id === board);
  const threads = useAsync(() => realm.threads({ board }), [realm, board, session?.userId]);
  const writing = params.has('new');
  if (!info) return <Empty icon="table" title="There is no such table here" />;
  return (
    <>
      <div className="pagehead">
        <Link to="/tavern" className="row dim">
          <Ui name="left" />
          Back to the bar
        </Link>
        <div className="row wrap">
          <div className="grow">
            <h1 className="title">{info.name}</h1>
            <p className="sub">{info.blurb}</p>
          </div>
          <NeedsHero>
            <button className="btn primary" onClick={() => setParams(writing ? {} : { new: '1' })}>
              <Icon name="quill-ink" />
              Start a tale
            </button>
          </NeedsHero>
        </div>
      </div>
      <PracticeNote />
      {writing && (
        <div style={{ marginBottom: 20 }}>
          <ThreadComposer board={board} done={(id) => void go(`/tavern/thread/${id}`)} />
        </div>
      )}
      <ThreadList data={threads} empty="An empty table and a full jug. Go on, start something." />
    </>
  );
}

export function ThreadPage() {
  const { id = '' } = useParams();
  const go = useNavigate();
  const { realm, session } = useRealm();
  const { data, error, loading, reload } = useAsync(() => realm.thread(id), [realm, id, session?.userId]);
  const [lifted, setLifted] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ward = useWard(data?.thread);
  useEffect(() => realm.watchThread(id, reload), [realm, id, reload, session?.userId]);

  if (error) return <Empty icon="broken-wall" title={error.message} />;
  if (!data) return loading ? <div className="skeleton" style={{ height: 260 }} /> : <Empty icon="burning-book" title="That tale is no longer told here" />;
  const t = data.thread;
  const hidden = ward && !lifted;
  const board = BOARDS.find((b) => b.id === t.board);

  return (
    <>
      <Link to={`/tavern/${t.board}`} className="row dim" style={{ marginBottom: 12 }}>
        <Ui name="left" />
        {board?.name ?? 'The tavern'}
      </Link>
      <article className="panel fancy stack">
        <div className="row">
          <Byline who={t.author} at={t.at} />
          <span className="grow" />
          <PostMenu kind="thread" id={t.id} mine={t.mine} author={t.author} done={() => void go(`/tavern/${t.board}`)} />
        </div>
        <h1 style={{ font: '400 clamp(1.5rem,5vw,2.1rem)/1.1 var(--head)' }} className="gold">
          {t.title}
        </h1>
        {hidden ? (
          <div className="stack center ward">
            <Icon name="magic-shield" />
            <b>Spoiler ward</b>
            <p className="small dim">{ward}</p>
            <button className="btn ghost small" onClick={() => setLifted(true)}>
              Lift the ward
            </button>
          </div>
        ) : (
          <Prose text={t.text} />
        )}
        {t.podcast && <Embed podcast={t.podcast} />}
        <Cheer kind="thread" id={t.id} count={t.cheers} on={t.cheered} />
      </article>
      {!hidden && (
        <>
          <Section icon="beer-stein" title={plural(data.replies.length, 'reply', 'replies')}>
            {data.replies.map((r) => (
              <div className="post" key={r.id}>
                <Link to={personLink(r.author)}>
                  <Avatar avatar={r.author.avatar} frame={r.author.frame} size={44} />
                </Link>
                <div className="stack" style={{ gap: 7 }}>
                  <div className="row small">
                    <Link to={personLink(r.author)}>
                      <b>{r.author.displayName}</b>
                    </Link>
                    {r.author.npc && <span className="tag">NPC</span>}
                    <span className="dim">{fmtAgo(r.at)}</span>
                    <span className="grow" />
                    <PostMenu kind="reply" id={r.id} mine={r.mine} author={r.author} done={reload} />
                  </div>
                  <Prose text={r.text} />
                  <Cheer kind="reply" id={r.id} count={r.cheers} on={r.cheered} />
                </div>
              </div>
            ))}
          </Section>
          <form
            className="stack"
            style={{ marginTop: 18 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              setBusy(true);
              realm
                .reply(t.id, text.trim())
                .then(async () => {
                  setText('');
                  await deed('reply', `${t.id}:${Date.now()}`, `Replied to ${t.title}`);
                  reload();
                })
                .catch((err) => complain('Your words were lost in the noise', err))
                .finally(() => setBusy(false));
            }}
          >
            <textarea className="area" maxLength={4000} placeholder="Lean in and add to it. Hide spoilers in ||double bars||." value={text} onChange={(e) => setText(e.target.value)} aria-label="Reply" />
            <NeedsHero>
              <button className="btn primary" disabled={busy} style={{ justifySelf: 'start' }}>
                Reply
              </button>
            </NeedsHero>
          </form>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------- hall and companions */

export function HallPage() {
  const names = useNames();
  const [span, setSpan] = useState<'week' | 'all'>('all');
  const { realm, session } = useRealm();
  const { data, error } = useAsync(() => realm.legends(span), [realm, span, session?.userId]);
  return (
    <>
      <div className="pagehead">
        <h1 className="title">{names('hall')}</h1>
        <p className="sub">Not a race. But since you asked.</p>
      </div>
      <PracticeNote />
      <div className="chips">
        <button className="chip" aria-pressed={span === 'all'} onClick={() => setSpan('all')}>
          All time
        </button>
        <button className="chip" aria-pressed={span === 'week'} onClick={() => setSpan('week')}>
          This week
        </button>
      </div>
      {error && <Empty icon="broken-wall" title={error.message} />}
      <div className="panel" style={{ padding: '4px 14px' }}>
        {data?.map((p, i) => {
          const s = standing(p.xp);
          return (
            <Link key={p.id} to={personLink(p)} className="row" style={{ padding: '10px 0', borderBottom: '1px solid var(--line)', background: p.id === session?.userId ? 'var(--panel-2)' : undefined }}>
              <b className="gold" style={{ width: 34, textAlign: 'center', font: '700 1.5rem/1 var(--display)' }}>
                {i + 1}
              </b>
              <span className="grow">
                <Byline who={p} />
              </span>
              <b>{fmtNum(p.score)} XP</b>
              <RankTag rank={RANKS[s.index]} index={s.index} size={26} />
            </Link>
          );
        })}
        {data && !data.length && <Empty icon="laurels-trophy" title="The plinths are bare" />}
      </div>
    </>
  );
}

export function CompanionsPage() {
  const names = useNames();
  const go = useNavigate();
  const { realm, session } = useRealm();
  const [q, setQ] = useState('');
  const all = useAsync(() => (session ? realm.companions() : Promise.resolve({ friends: [], incoming: [], outgoing: [] })), [realm, session?.userId]);
  const found = useAsync(async () => (q.trim().length > 1 ? realm.search(q) : []), [realm, q]);
  const [party, setParty] = useState<Set<string>>();
  const act = (job: Promise<unknown>, title: string) => job.then(() => (say(title, undefined, 'three-friends'), all.reload()), (e) => complain('That did not work', e));
  const talk = (ids: string[], name?: string) => realm.converse(ids, name).then((id) => void go(`/ravens/${id}`), (e) => complain('No raven would carry that', e));
  const known = new Set([...(all.data?.friends ?? []), ...(all.data?.outgoing ?? []), ...(all.data?.incoming ?? [])].map((p) => p.id));
  return (
    <>
      <div className="pagehead">
        <h1 className="title">{names('companions')}</h1>
        <p className="sub">Their triumphs reach you as rumours. Yours reach them.</p>
      </div>
      <PracticeNote />
      <div className="searchbox">
        <Ui name="search" />
        <input className="input" type="search" placeholder={realm.info.kind === 'practice' ? 'Find a hero. Try “marta”' : 'Find a hero by name'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find people" />
      </div>
      {!!found.data?.length && (
        <div className="panel" style={{ marginTop: 14 }}>
          {found.data
            .filter((p) => p.id !== session?.userId)
            .map((p) => (
              <PersonRow key={p.id} who={p}>
                {known.has(p.id) ? (
                  <span className="dim small">Known to you</span>
                ) : (
                  <NeedsHero>
                    <button className="btn small" onClick={() => void act(realm.befriend(p.id), 'Invitation sent')}>
                      Invite
                    </button>
                  </NeedsHero>
                )}
              </PersonRow>
            ))}
        </div>
      )}
      {!!all.data?.incoming.length && (
        <Section icon="shaking-hands" title="Asking to travel with you">
          <div className="panel">
            {all.data.incoming.map((p) => (
              <PersonRow key={p.id} who={p}>
                <button className="btn primary small" onClick={() => void act(realm.befriend(p.id), `${p.displayName} joins your party`)}>
                  Welcome
                </button>
                <button className="btn ghost small" onClick={() => void act(realm.unfriend(p.id), 'Declined quietly')}>
                  Decline
                </button>
              </PersonRow>
            ))}
          </div>
        </Section>
      )}
      <Section
        icon="three-friends"
        title="Your party"
        action={(all.data?.friends.length ?? 0) > 1 ? <button onClick={() => setParty(party ? undefined : new Set())}>{party ? 'Cancel' : 'Gather a group'}</button> : undefined}
      >
        {all.data?.friends.length ? (
          <div className="panel">
            {all.data.friends.map((p) => (
              <PersonRow key={p.id} who={p}>
                {party ? (
                  <input type="checkbox" aria-label={`Include ${p.displayName}`} style={{ width: 22, height: 22 }} checked={party.has(p.id)} onChange={() => setParty(new Set(party.has(p.id) ? [...party].filter((x) => x !== p.id) : [...party, p.id]))} />
                ) : (
                  <>
                    <button className="btn small" onClick={() => void talk([p.id])}>
                      <Icon name="raven" />
                      Write
                    </button>
                    <Danger ask="Part ways?" onYes={() => void act(realm.unfriend(p.id), 'You part ways at the crossroads')}>
                      <Ui name="close" />
                    </Danger>
                  </>
                )}
              </PersonRow>
            ))}
            {party && (
              <button className="btn primary wide" style={{ marginTop: 12 }} disabled={party.size < 2} onClick={() => void talk([...party], prompt('Name this party (optional)') ?? undefined)}>
                Start a party of {party.size + 1}
              </button>
            )}
          </div>
        ) : (
          <Empty icon="camping-tent" title="You travel alone, for now">
            <p>Search for a friend’s name above, or share your profile link so they can find you.</p>
          </Empty>
        )}
      </Section>
      {!!all.data?.outgoing.length && (
        <Section icon="envelope" title="Waiting for an answer">
          <div className="panel">
            {all.data.outgoing.map((p) => (
              <PersonRow key={p.id} who={p}>
                <button className="btn ghost small" onClick={() => void act(realm.unfriend(p.id), 'Invitation withdrawn')}>
                  Withdraw
                </button>
              </PersonRow>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
