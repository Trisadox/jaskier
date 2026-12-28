import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { deed } from '../game/engine';
import { fmtAgo } from '../lib/util';
import { pause, playTrack, resume, seek, usePlayer } from '../player/store';
import { useRealm } from '../realm';
import type { Camp, CampState, Conversation } from '../realm/types';
import { Art, Empty, Icon, Prose, Section, Ui } from '../ui/bits';
import { Avatar } from '../ui/heraldry';
import { useAsync } from '../ui/hooks';
import { useNames } from '../ui/names';
import { complain, say } from '../ui/store';
import { NeedsHero, personLink, PostMenu, PracticeNote } from './Tavern';

const others = (c: Conversation, me?: string) => c.members.filter((m) => m.id !== me);
const nameOf = (c: Conversation, me?: string) => c.name ?? (others(c, me).map((m) => m.displayName).join(', ') || 'Just you');

export function RavensPage() {
  const names = useNames();
  const { realm, session } = useRealm();
  const talks = useAsync(() => (session ? realm.conversations() : Promise.resolve([])), [realm, session?.userId]);
  useEffect(() => realm.watchRavens(talks.reload), [realm, talks.reload]);
  return (
    <>
      <div className="pagehead">
        <h1 className="title">{names('ravens')}</h1>
        <p className="sub">Private letters, carried by birds with excellent memories.</p>
      </div>
      <PracticeNote />
      {!session ? (
        <Empty icon="raven" title="The birds do not know you yet">
          <NeedsHero>
            <button className="btn primary">Sign in to write</button>
          </NeedsHero>
        </Empty>
      ) : talks.data?.length ? (
        <div className="panel" style={{ padding: '4px 14px' }}>
          {talks.data.map((c) => {
            const them = others(c, session.userId);
            return (
              <Link key={c.id} to={`/ravens/${c.id}`} className="row" style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
                {them[0] ? <Avatar avatar={them[0].avatar} frame={them[0].frame} size={50} /> : <Icon name="raven" />}
                <span className="grow">
                  <b className="ell" style={{ display: 'block' }}>
                    {nameOf(c, session.userId)}
                    {them.length === 1 && them[0].npc ? ' (NPC)' : ''}
                  </b>
                  <span className="small dim ell" style={{ display: 'block' }}>
                    {c.last ? `${c.last.mine ? 'You: ' : ''}${c.last.text}` : 'No letters yet'}
                  </span>
                </span>
                <span className="small dim">{c.last ? fmtAgo(c.last.at) : ''}</span>
                {c.unread > 0 && (
                  <span className="badge-new" style={{ position: 'static' }}>
                    {c.unread}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ) : (
        <Empty icon="raven" title="The rookery is quiet">
          <p>Open any hero’s page and send them a raven.</p>
          <Link className="btn" to="/companions">
            Find someone
          </Link>
        </Empty>
      )}
    </>
  );
}

/** Listen together. The host's player leads and everyone else's follows. */
function Campfire({ conversation }: { conversation: string }) {
  const { realm, session } = useRealm();
  const [camp, setCamp] = useState<Camp>();
  const [people, setPeople] = useState<string[]>([]);
  const [led, setLed] = useState<CampState>();
  const [hosting, setHosting] = useState(false);
  const player = usePlayer();
  const host = useRef(false);
  host.current = hosting;

  useEffect(() => () => camp?.leave(), [camp]);
  useEffect(() => {
    if (!camp || !hosting || !player.track || !session) return;
    const tell = () => {
      const p = usePlayer.getState();
      if (p.track) camp.tell({ host: session.userId, hostName: session.username, track: p.track, position: p.position, playing: p.playing, speed: p.speed });
    };
    tell();
    const t = setInterval(tell, 5000);
    return () => clearInterval(t);
  }, [camp, hosting, player.track?.id, player.playing, player.speed]);

  if (!realm.camp || !session) return null;
  const join = () =>
    realm.camp!(conversation, {
      people: setPeople,
      state: (s) => {
        if (host.current) return;
        setLed(s);
        const p = usePlayer.getState();
        if (p.track?.id !== s.track.id) void playTrack(s.track, { from: s.position, autoplay: s.playing });
        else {
          if (Math.abs(p.position - s.position) > 4) seek(s.position);
          if (s.playing !== p.playing) (s.playing ? resume : pause)();
        }
      },
    }).then(setCamp, (e) => complain('The campfire would not light', e));

  return (
    <div className="panel fancy stack" style={{ marginBottom: 14 }}>
      <div className="row wrap">
        <Icon name="campfire" className="gold" style={{ width: 34, height: 34 }} />
        <span className="grow">
          <b>Campfire</b>
          <span className="small dim" style={{ display: 'block' }}>
            {camp ? `${people.join(', ') || 'You'} by the fire${led && !hosting ? `. ${led.hostName} is choosing.` : ''}` : 'Listen to the same chapter at the same moment.'}
          </span>
        </span>
        {camp ? (
          <>
            {!hosting && (
              <button className="btn small" disabled={!player.track} onClick={() => (setHosting(true), say('You are leading the tale', player.track?.title, 'campfire'))}>
                Lead with mine
              </button>
            )}
            <button
              className="btn ghost small"
              onClick={() => {
                setCamp(undefined);
                setHosting(false);
                setLed(undefined);
              }}
            >
              Leave
            </button>
          </>
        ) : (
          <button className="btn primary small" onClick={() => void join()}>
            Sit down
          </button>
        )}
      </div>
      {led && !hosting && (
        <div className="embed" style={{ margin: 0 }}>
          <Art src={led.track.artwork} size={160} />
          <div>
            <b className="clamp2">{led.track.title}</b>
            <div className="small dim">{led.track.podcastTitle}</div>
          </div>
        </div>
      )}
    </div>
  );
}

export function RavenPage() {
  const { id = '' } = useParams();
  const { realm, session } = useRealm();
  const talks = useAsync(() => realm.conversations(), [realm, session?.userId]);
  const { data, reload } = useAsync(() => realm.messages(id), [realm, id, session?.userId]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const talk = talks.data?.find((c) => c.id === id);

  useEffect(() => realm.watchRavens(reload), [realm, reload]);
  useEffect(() => {
    if (!data) return;
    end.current?.scrollIntoView({ block: 'end' });
    if (data.at(-1) && !data.at(-1)!.mine) void realm.markRead(id).catch(() => undefined);
  }, [data?.length]);

  if (!session) return <Empty icon="raven" title="Sign in to read your letters" />;
  const them = talk ? others(talk, session.userId) : [];
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <Link to="/ravens" className="iconbtn" aria-label="All ravens">
          <Ui name="left" />
        </Link>
        {them[0] && (
          <Link to={them.length === 1 ? personLink(them[0]) : '/companions'}>
            <Avatar avatar={them[0].avatar} frame={them[0].frame} size={46} />
          </Link>
        )}
        <div className="grow">
          <h1 style={{ font: '400 1.45rem/1.1 var(--head)' }} className="gold ell">
            {talk ? nameOf(talk, session.userId) : 'A letter'}
          </h1>
          {them.some((t) => t.npc) && <span className="small dim">NPC. Scripted replies, on this device only.</span>}
        </div>
      </div>
      <Campfire conversation={id} />
      <div className="stack" style={{ gap: 8, minHeight: '38vh', alignContent: 'end' }}>
        {data?.map((m, i) => (
          <div key={m.id} style={{ display: 'contents' }}>
            {(!i || m.at - data[i - 1].at > 3600e3) && (
              <span className="tiny dim" style={{ justifySelf: 'center', marginTop: 8 }}>
                {new Date(m.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
              </span>
            )}
            <div className={`bubble${m.mine ? ' mine' : ''}`}>
              {!m.mine && them.length > 1 && <b className="small gold">{m.author.displayName}</b>}
              <Prose text={m.text} />
            </div>
          </div>
        ))}
        {data && !data.length && (
          <Section title="A blank page">
            <p className="dim">Say hello, or ask what they are listening to.</p>
          </Section>
        )}
        <div ref={end} />
      </div>
      <form
        className="row composer"
        onSubmit={(e) => {
          e.preventDefault();
          const body = text.trim();
          if (!body) return;
          setText('');
          realm.send(id, body).then(
            async () => {
              reload();
              await deed('message', `${id}:${Date.now()}`, '');
            },
            (err) => {
              setText(body);
              complain('The raven turned back', err);
            },
          );
        }}
      >
        <input className="input" maxLength={4000} placeholder="Write a letter" value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" autoComplete="off" />
        <NeedsHero>
          <button className="playdisc" aria-label="Send">
            <Ui name="send" />
          </button>
        </NeedsHero>
        {them.length === 1 && !them[0].npc && <PostMenu kind="profile" id={them[0].id} mine={false} author={them[0]} done={() => undefined} />}
      </form>
    </>
  );
}
