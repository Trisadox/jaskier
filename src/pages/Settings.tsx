import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { FESTIVALS } from '../game/bounties';
import { newProfile, randomCrest, setProfile, useHero } from '../game/engine';
import { itemById, ITEMS } from '../game/items';
import { CLASSES, RANKS } from '../game/ranks';
import { alive, db } from '../lib/db';
import { writeOpml } from '../lib/formats';
import { GUILDS } from '../lib/guilds';
import { isNative } from '../lib/http';
import { install, useInstall } from '../lib/install';
import type { Pass } from '../lib/links';
import { COUNTRIES, DEFAULTS, useSettings } from '../lib/settings';
import { handOver } from '../lib/share';
import { briefSoon, importOpml } from '../lib/subs';
import type { Profile } from '../lib/types';
import { dayKey, fmtAgo, plural } from '../lib/util';
import { JaskierNative } from '../player/native';
import { arrived, exportSave, importSave, saveConfig, savedConfig, syncNow, useRealm } from '../realm';
import { Danger, Icon, RankTag, Section, Switch, Ui } from '../ui/bits';
import { useAsync, useOwns } from '../ui/hooks';
import { useNames } from '../ui/names';
import { sfx } from '../ui/sfx';
import { complain, say } from '../ui/store';
import { CrestMaker } from './Hero';
import { PersonRow } from './Tavern';

export const REPO = 'https://github.com/Trisadox/jaskier';
/** The website carries its own copy of the app. Other builds point at the latest release. */
export const APK: string = import.meta.env.VITE_APK ?? `${REPO}/releases/latest/download/jaskier.apk`;

/* ---------------------------------------------------------------- settings */

const Choice = <T extends string | number>({ label, value, set, options, hint }: { label: string; value: T; set: (v: T) => void; options: [T, string][]; hint?: string }) => (
  <label className="switch">
    <div>
      <b>{label}</b>
      {hint && <div className="small dim">{hint}</div>}
    </div>
    <select className="select" style={{ width: 'auto', maxWidth: '54%' }} value={value} onChange={(e) => set((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  </label>
);

function Listening() {
  const s = useSettings();
  return (
    <div className="panel">
      <Choice label="Usual speed" value={s.speed} set={(speed) => s.set({ speed })} options={[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5, 3].map((n) => [n, `${n}x`])} />
      <Choice label="Skip back" value={s.skipBack} set={(skipBack) => s.set({ skipBack })} options={[5, 10, 15, 30, 45, 60].map((n) => [n, `${n} seconds`])} />
      <Choice label="Skip forward" value={s.skipForward} set={(skipForward) => s.set({ skipForward })} options={[10, 15, 30, 45, 60, 90].map((n) => [n, `${n} seconds`])} />
      <Switch title="Play the next chapter automatically" on={s.autoAdvance} set={(autoAdvance) => s.set({ autoAdvance })} />
      <Switch title="Carry on with the story" hint="When Up Next is empty, continue with the next chapter of the same show." on={s.autoContinue} set={(autoContinue) => s.set({ autoContinue })} />
      <Switch title="Boost voices" on={s.boost} set={(boost) => s.set({ boost })} />
      <Switch title="Trim silence" disabled={!isNative} hint={isNative ? 'Off by default, because in drama the silence is part of the performance.' : 'Available in the Android app.'} on={isNative && s.trimSilence} set={(trimSilence) => s.set({ trimSilence })} />
      <Switch title="Unpack finished chapters" hint="Delete downloads once you have heard them." on={s.removeWhenDone} set={(removeWhenDone) => s.set({ removeWhenDone })} />
      {isNative && (
        <>
          <Switch title="Download on Wi-Fi only" on={s.wifiOnly} set={(wifiOnly) => (s.set({ wifiOnly }), briefSoon())} />
          <Switch
            title="Announce new chapters"
            on={s.notifyNew}
            set={(notifyNew) => {
              s.set({ notifyNew });
              if (notifyNew) void JaskierNative.requestNotifications();
              briefSoon();
            }}
          />
          <Choice label="Look for new chapters every" value={s.checkEveryHours} set={(checkEveryHours) => (s.set({ checkEveryHours }), briefSoon())} options={[1, 3, 6, 12, 24].map((n) => [n, plural(n, 'hour')])} />
        </>
      )}
      <Choice label="Charts and search from" value={s.country} set={(country) => s.set({ country })} options={COUNTRIES.map((c) => [c, new Intl.DisplayNames(undefined, { type: 'region' }).of(c) ?? c])} />
    </div>
  );
}

function Looks() {
  const s = useSettings();
  const owns = useOwns();
  return (
    <div className="panel">
      <Choice
        label="Realm skin"
        value={s.theme}
        set={(theme) => s.set({ theme })}
        options={ITEMS.filter((i) => i.kind === 'skin').map((i) => [i.id, owns(i) ? i.name : `${i.name} (${i.price ? 'from the merchant' : `${RANKS[i.rank!].name} rank`})`] as [string, string]).filter(([id]) => owns(itemById.get(id)!))}
        hint="More are unlocked by rank or sold by the merchant."
      />
      <Choice label="Festival decorations" value={s.season} set={(season) => s.set({ season })} options={[['auto', 'Follow the calendar'], ['off', 'None'], ...FESTIVALS.map((f) => [f.id, `Always ${f.name}`] as [string, string])]} />
      <Switch title="Calm motion" hint="No drifting snow, tumbling dice or flickering light." on={s.motion === 'calm'} set={(v) => s.set({ motion: v ? 'calm' : 'full' })} />
      <Switch title="Sound effects" hint="A plucked lute, a wax stamp, the clink of coin." on={s.sfx} set={(v) => (s.set({ sfx: v }), v && sfx.strum())} />
      <Switch title="Speak the common tongue" hint="Use everyday names: Library instead of Quest Log, Downloads instead of Satchel." on={s.plainNames} set={(plainNames) => s.set({ plainNames })} />
      <Switch title="Spoiler wards" hint="Hide talk about a chapter until you have finished it." on={s.spoilerWards} set={(spoilerWards) => s.set({ spoilerWards })} />
    </div>
  );
}

function pickFile(e: ChangeEvent<HTMLInputElement>, use: (text: string) => Promise<void>) {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) void f.text().then(use).catch((err) => complain('That file could not be used', err));
}

function Data() {
  const [note, setNote] = useState('');
  return (
    <div className="stack">
      <div className="panel stack">
        <b>Bring your podcasts from another app</b>
        <p className="small dim">Pocket Casts, AntennaPod, Podcast Addict, Player FM and most others can export an OPML file. Choose it here and every show becomes an accepted quest.</p>
        <div className="row wrap">
          <label className="btn">
            <Ui name="download" />
            Import OPML
            <input
              type="file"
              accept=".opml,.xml,text/xml,text/x-opml,application/xml"
              className="sr"
              onChange={(e) =>
                pickFile(e, async (text) => {
                  setNote('Reading the list');
                  const r = await importOpml(text, (d, t) => setNote(`${d} of ${t}`));
                  setNote('');
                  say(`${plural(r.added, 'quest')} accepted`, r.failed.length ? `${plural(r.failed.length, 'feed')} did not answer and will be tried again later.` : undefined, 'tied-scroll');
                })
              }
            />
          </label>
          <button className="btn ghost" onClick={() => void db.subs.toArray().then((s) => handOver('jaskier-quests.opml', 'text/x-opml', new Blob([writeOpml(alive(s).map((x) => x.podcast))], { type: 'text/x-opml' })))}>
            <Ui name="share" />
            Export OPML
          </button>
          {note && <span className="dim">{note}</span>}
        </div>
      </div>
      <div className="panel stack">
        <b>Your whole story in one file</b>
        <p className="small dim">Progress, XP, badges, bookmarks, history and playlists. Yours to keep, whatever happens to any app. Importing merges and never overwrites newer progress.</p>
        <div className="row wrap">
          <button className="btn" onClick={() => void exportSave().then((b) => handOver(`jaskier-${dayKey()}.json`, 'application/json', b))}>
            <Ui name="share" />
            Save a copy
          </button>
          <label className="btn ghost">
            <Ui name="download" />
            Restore a copy
            <input type="file" accept="application/json,.json" className="sr" onChange={(e) => pickFile(e, async (text) => say('Restored', plural(await importSave(text), 'record'), 'spell-book'))} />
          </label>
        </div>
      </div>
      <div className="panel stack">
        <b>Start again</b>
        <p className="small dim">Erases everything on this device. If you are signed in to a shared realm, your copy there is untouched.</p>
        <Danger
          ask="Erase this device?"
          onYes={() => {
            void useRealm
              .getState()
              .realm.signOut()
              .catch(() => undefined)
              .then(() => db.delete())
              .then(() => {
                localStorage.clear();
                location.hash = '#/';
                location.reload();
              });
          }}
        >
          Erase this device
        </Danger>
      </div>
    </div>
  );
}

function RealmSettings() {
  const { realm, session, syncing, syncedAt, syncError } = useRealm();
  const saved = savedConfig();
  const [url, setUrl] = useState(saved?.url ?? '');
  const [key, setKey] = useState(saved?.key ?? '');
  const blocked = useAsync(() => (session ? realm.blocked() : Promise.resolve([])), [realm, session?.userId]);
  const connect = (e: FormEvent) => {
    e.preventDefault();
    try {
      saveConfig({ url, key });
      location.reload();
    } catch (err) {
      complain('That realm cannot be joined', err);
    }
  };
  return (
    <div className="stack">
      <div className="panel stack">
        <div className="row">
          <Icon name={realm.info.kind === 'cloud' ? 'castle' : 'camping-tent'} className="gold" style={{ width: 38, height: 38 }} />
          <div className="grow">
            <b>{realm.info.name}</b>
            <p className="small dim">
              {realm.info.kind === 'cloud'
                ? session
                  ? syncing
                    ? 'Exchanging letters'
                    : syncError
                      ? `Last attempt failed: ${syncError}`
                      : syncedAt
                        ? `In step as of ${fmtAgo(syncedAt)}`
                        : 'Waiting for the first exchange'
                  : 'Connected. Sign in to sync.'
                : 'Everything is kept on this device. Nothing is shared or synced.'}
            </p>
          </div>
          {session && realm.info.kind === 'cloud' && (
            <button className="btn small" disabled={syncing} onClick={() => void syncNow()}>
              Sync now
            </button>
          )}
          <Link className="btn small" to="/account">
            Account
          </Link>
        </div>
      </div>
      <details className="panel" open={!!saved || realm.info.kind !== 'cloud'}>
        <summary>
          <b>Use a realm of your own</b>
        </summary>
      <form className="stack" style={{ marginTop: 12 }} onSubmit={connect}>
        <p className="small dim">
          For people who run their own copy. Create a free Supabase project, run the setup in <a className="link" href={`${REPO}/blob/main/docs/CLOUD-SETUP.md`} target="_blank" rel="noopener noreferrer">the cloud guide</a>, then paste its address and publishable key. Do the same on your phone and the two will sync.
        </p>
        <label className="field">
          <span>Project address</span>
          <input className="input" inputMode="url" placeholder="https://yourproject.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="field">
          <span>Publishable key</span>
          <input className="input" placeholder="sb_publishable_..." value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <div className="row wrap">
          <button className="btn primary" disabled={!url || !key}>
            Connect
          </button>
          {saved && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                saveConfig(null);
                location.reload();
              }}
            >
              Forget it
            </button>
          )}
        </div>
      </form>
      </details>
      {!!blocked.data?.length && (
        <Section title="Blocked">
          <div className="panel">
            {blocked.data.map((p) => (
              <PersonRow key={p.id} who={p}>
                <button className="btn ghost small" onClick={() => void realm.unblock(p.id).then(blocked.reload)}>
                  Unblock
                </button>
              </PersonRow>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

export function SettingsPage() {
  const names = useNames();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'listening';
  return (
    <>
      <div className="pagehead" style={{ marginBottom: 0 }}>
        <h1 className="title">{names('workshop')}</h1>
      </div>
      <div className="tabs" role="tablist">
        {[
          ['listening', 'Listening'],
          ['looks', 'Looks and sounds'],
          ['data', 'Import and backup'],
          ['realm', 'Realm and sync'],
          ['about', 'About'],
        ].map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'listening' ? {} : { tab: id }, { replace: true })}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'listening' && <Listening />}
      {tab === 'looks' && <Looks />}
      {tab === 'data' && <Data />}
      {tab === 'realm' && <RealmSettings />}
      {tab === 'about' && <About />}
    </>
  );
}

function About() {
  const native = useAsync(async () => (isNative ? JaskierNative.getInfo() : undefined), []);
  const row = (what: string, who: string, href: string) => (
    <li key={what}>
      <a className="link" href={href} target="_blank" rel="noopener noreferrer">
        {what}
      </a>
      <span className="dim">. {who}</span>
    </li>
  );
  return (
    <div className="stack">
      <div className="panel stack">
        <div className="row" style={{ gap: 16 }}>
          <img src="./icons/icon-192.png" width={72} height={72} alt="" />
          <div>
            <b style={{ font: '700 2rem/1 var(--display)' }} className="gold">
              Jaskier
            </b>
            <p className="dim">
              Version {native.data?.version ?? __APP_VERSION__}
              {native.data ? `, Android ${native.data.sdk}` : ', website'}. Every podcast is a quest.
            </p>
          </div>
        </div>
        <p>
          Jaskier is a free, independent listening app and is not affiliated with, or endorsed by, the makers of any game, book or series it tips its feathered hat to. All artwork, music and characters here were made for Jaskier. The name is the Polish word for buttercup, which is why there is one in the lute.
        </p>
        <p className="small dim">Podcasts belong to their makers and stream straight from their own hosts, so every listen counts for them. If you love a show, toss it a coin.</p>
        <div className="row wrap">
          <a className="btn ghost small" href={REPO} target="_blank" rel="noopener noreferrer">
            Source code
          </a>
          <a className="btn ghost small" href={`${REPO}/issues`} target="_blank" rel="noopener noreferrer">
            Report a problem
          </a>
          <Link className="btn ghost small" to="/privacy">
            Privacy
          </Link>
        </div>
      </div>
      <div className="panel stack">
        <b>With thanks</b>
        <ul className="stack small" style={{ gap: 6 }}>
          {row('Game-icons.net', 'Icons by Lorc, Delapouite and contributors, CC BY 3.0', 'https://game-icons.net')}
          {row('Grenze Gotisch', 'Omnibus-Type, SIL Open Font Licence', 'https://fonts.google.com/specimen/Grenze+Gotisch')}
          {row('IM Fell types', 'Igino Marini, SIL Open Font Licence', 'https://iginomarini.com/fell/')}
          {row('Alegreya', 'Juan Pablo del Peral, SIL Open Font Licence', 'https://fonts.google.com/specimen/Alegreya')}
          {row('Apple Podcasts directory', 'Search and charts', 'https://performance-partners.apple.com/search-api')}
          {row('Podcasting 2.0', 'Chapters, transcripts, credits and funding tags', 'https://podcasting2.org')}
        </ul>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- account */

export function AccountPage() {
  const go = useNavigate();
  const [params] = useSearchParams();
  const { realm, session, pass } = useRealm();
  const hero = useHero((s) => s.profile);
  const cloud = realm.info.kind === 'cloud';
  const [mode, setMode] = useState<'up' | 'in' | 'lost'>(pass ? 'lost' : params.has('new') || (hero && !cloud) ? 'up' : 'in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState(hero && !hero.username.startsWith('traveller_') ? hero.username : '');
  const [free, setFree] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [letter, setLetter] = useState('');
  const then = params.get('then') ?? '/hero';
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  useEffect(() => {
    setFree(undefined);
    if (mode !== 'up' || !/^[a-z0-9_]{3,20}$/.test(username)) return;
    const t = setTimeout(() => void realm.usernameFree(username).then(setFree, () => undefined), 350);
    return () => clearTimeout(t);
  }, [username, mode, realm]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === 'lost') {
        await realm.resetPassword(email);
        return setLetter('If that address has a hero, a letter is on its way with a link to choose a new password.');
      }
      if (mode === 'up') {
        const r = await realm.signUp({ email, password, username, displayName: hero?.displayName && hero.displayName !== 'Nameless Traveller' ? hero.displayName : username });
        if (r.confirmEmail) return setLetter('Almost there. Open the letter we sent to your email and follow its link, then sign in.');
      } else await realm.signIn({ email, password });
      await arrived();
      if (here.current) void go(then);
    } catch (err) {
      complain(mode === 'up' ? 'The register would not take your name' : 'The gate stays shut', err);
    } finally {
      setBusy(false);
    }
  };

  const renew = async (e: FormEvent, key: Pass) => {
    e.preventDefault();
    setBusy(true);
    try {
      await realm.redeem(key, password);
      if (session) await realm.signOut();
      useRealm.setState({ pass: undefined });
      setPassword('');
      setMode('in');
      say('New password set', 'Come in with it here, and on your other devices.', 'key');
    } catch (err) {
      complain('That did not take', err);
    } finally {
      setBusy(false);
    }
  };

  if (pass && pass !== 'stale')
    return (
      <form className="panel fancy stack" style={{ maxWidth: 460, margin: '8vh auto' }} onSubmit={(e) => void renew(e, pass)}>
        <h1 className="title">A new password</h1>
        <p className="dim">Every device signed in to this hero will have to come in again with the new one.</p>
        <input className="input" type="password" minLength={8} required autoComplete="new-password" placeholder="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="New password" />
        <button className="btn primary" disabled={busy || !cloud}>
          Set it
        </button>
      </form>
    );

  if (session && !busy)
    return (
      <div className="stack" style={{ maxWidth: 620, margin: '0 auto' }}>
        <h1 className="title">Your account</h1>
        <div className="panel stack">
          <p>
            Signed in as <b>@{session.username}</b>
            {session.email ? <span className="dim"> ({session.email})</span> : null} in {realm.info.name.toLowerCase()}.
          </p>
          <div className="row wrap">
            <Link className="btn primary" to="/hero">
              See my page
            </Link>
            <button className="btn" onClick={() => void syncNow().then(() => realm.signOut()).then(() => say('Signed out', 'Your progress stays on this device.'))}>
              Sign out
            </button>
          </div>
        </div>
        <div className="panel stack">
          <b>Delete this account</b>
          <p className="small dim">{cloud ? 'Removes your hero, posts, letters, reviews, pictures and synced progress from the realm for good. What is on this device stays until you erase it.' : 'Clears your practice posts and letters.'} There is no undo.</p>
          <Danger ask="Delete everything?" onYes={() => void realm.deleteAccount().then(() => (say('Your account is gone', 'Safe roads, friend.'), void go('/')), (e) => complain('That did not work', e))}>
            Delete my account
          </Danger>
        </div>
      </div>
    );

  return (
    <div style={{ maxWidth: 480, margin: '2vh auto' }} className="stack">
      <div className="center stack" style={{ gap: 4 }}>
        <Icon name="scroll-quill" className="gold" style={{ width: 64, height: 64 }} />
        <h1 className="title">{mode === 'up' ? 'Sign the register' : mode === 'in' ? 'Welcome back' : 'Lost your key?'}</h1>
        <p className="sub">{mode === 'up' ? 'One hero, on your phone and on the web.' : mode === 'in' ? 'The fire is lit and your seat is free.' : 'We will send a letter with a new one.'}</p>
      </div>
      {!cloud && (
        <div className="callout">
          <Icon name="wooden-sign" />
          <span>
            <b>Practice realm.</b> This hero lives on this device only, so no email or password is needed. <Link className="link" to="/settings?tab=realm">Connect a shared realm</Link> to sync between devices.
          </span>
        </div>
      )}
      {pass === 'stale' && !letter && (
        <div className="callout">
          <Icon name="envelope" />
          <span>
            <b>That link no longer opens anything.</b> Each one works once, and only for an hour. Ask for a fresh letter here.
          </span>
        </div>
      )}
      {letter ? (
        <div className="panel stack center">
          <Icon name="envelope" className="gold" style={{ width: 60, height: 60 }} />
          <p>{letter}</p>
          <button className="btn" onClick={() => (setLetter(''), setMode('in'))}>
            Back to the gate
          </button>
        </div>
      ) : (
        <form className="panel fancy stack" onSubmit={(e) => void submit(e)}>
          {mode === 'up' && (
            <label className="field">
              <span>Hero name, used in your page’s address</span>
              <input className="input" required pattern="[a-z0-9_]{3,20}" placeholder="quiet_fox" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20))} autoComplete="username" autoCapitalize="none" />
              {free !== undefined && <span style={{ color: free ? 'var(--good)' : 'var(--bad)' }}>{free ? 'That name is free' : 'That name is taken'}</span>}
            </label>
          )}
          {cloud && (
            <label className="field">
              <span>Email</span>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
          )}
          {cloud && mode !== 'lost' && (
            <label className="field">
              <span>Password</span>
              <input className="input" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} />
            </label>
          )}
          <button className="btn primary wide" disabled={busy || (mode === 'up' && free === false)}>
            {busy ? 'One moment' : mode === 'up' ? 'Create my hero' : mode === 'in' ? 'Come in' : 'Send the letter'}
          </button>
          <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
            <button type="button" className="link" onClick={() => setMode(mode === 'up' ? 'in' : 'up')}>
              {mode === 'up' ? 'I already have a hero' : 'I am new here'}
            </button>
            {cloud && mode === 'in' && (
              <button type="button" className="link" onClick={() => setMode('lost')}>
                Forgot my password
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- welcome */

export function WelcomePage() {
  const go = useNavigate();
  const [params] = useSearchParams();
  const cloud = useRealm((s) => s.realm.info.kind === 'cloud');
  const { set, tastes } = useSettings();
  const [step, setStep] = useState(0);
  useEffect(() => {
    scrollTo(0, 0);
  }, [step]);
  const [p, setP] = useState<Profile>(() => useHero.getState().profile ?? newProfile({ displayName: '' }));
  const [likes, setLikes] = useState<string[]>(tastes ?? []);
  const crest = p.avatar.kind === 'crest' ? p.avatar.crest : randomCrest(p.id);
  const finish = async () => {
    set({ tastes: likes });
    const handle = p.displayName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20);
    await setProfile({ ...p, displayName: p.displayName.trim() || 'Nameless Traveller', username: handle.length >= 3 ? handle : p.username });
    sfx.fanfare();
    if (isNative) void JaskierNative.requestNotifications();
    void go(params.get('then') ?? '/', { replace: true });
  };
  const steps = [
    <div key="0" className="stack center">
      <img src="./icons/jaskier.svg" width={190} height={190} alt="A lute with a buttercup for its rosette" />
      <h1 className="title" style={{ fontSize: 'clamp(3rem,13vw,5rem)' }}>
        Jaskier
      </h1>
      <p style={{ fontSize: '1.25rem', maxWidth: '34ch', textAlign: 'center' }}>Every podcast is a quest. Listen, rise through the guild, and tell the tavern about it.</p>
      <button className="btn primary" style={{ fontSize: '1.2rem', padding: '12px 30px' }} onClick={() => setStep(1)}>
        Enter the inn
      </button>
      {cloud && (
        <Link className="btn" to={`/account?then=${encodeURIComponent(params.get('then') ?? '/')}`}>
          I already have a hero
        </Link>
      )}
      <button className="link dim" onClick={() => void finish()}>
        Skip this and just let me listen
      </button>
    </div>,
    <div key="1" className="stack">
      <h1 className="title">What do they call you?</h1>
      <input className="input" data-autofocus maxLength={40} placeholder="A name for the ledger" value={p.displayName} onChange={(e) => setP({ ...p, displayName: e.target.value })} style={{ fontSize: '1.3rem' }} aria-label="Your name" />
      <CrestMaker crest={crest} set={(c) => setP({ ...p, avatar: { kind: 'crest', crest: c } })} />
      <button className="btn primary" onClick={() => setStep(2)}>
        That is me
      </button>
    </div>,
    <div key="2" className="stack">
      <h1 className="title">Choose your calling</h1>
      <p className="sub">It gives a little extra XP for the stories you already love. Change it whenever you like.</p>
      <div className="halls">
        {CLASSES.map((c) => (
          <button key={c.id} className="hall plain" aria-pressed={p.heroClass === c.id} onClick={() => (setP({ ...p, heroClass: c.id }), sfx.page())}>
            <Icon name={c.icon} />
            <span>
              <b>{c.name}</b>
              <small>{c.blurb}</small>
              <small className="gold">{c.perk}</small>
            </span>
          </button>
        ))}
      </div>
      <button className="btn primary" onClick={() => setStep(3)}>
        So be it
      </button>
    </div>,
    <div key="3" className="stack">
      <h1 className="title">Which halls call to you?</h1>
      <p className="sub">Choose a few and the board will be pinned to suit.</p>
      <div className="halls">
        {GUILDS.slice(0, 16).map((g) => (
          <button key={g.id} className="hall" aria-pressed={likes.includes(g.id)} style={{ '--h': g.hue } as React.CSSProperties} onClick={() => setLikes(likes.includes(g.id) ? likes.filter((x) => x !== g.id) : [...likes, g.id])}>
            <Icon name={g.icon} />
            <span>
              <b>{g.plain}</b>
              <small>{g.name}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="panel fancy row" style={{ gap: 16 }}>
        <RankTag rank={RANKS[0]} index={0} size={50} />
        <p className="grow">
          The clerk slides a <b>porcelain tag</b> across the counter. “Do not lose it, and try not to break it.”
        </p>
      </div>
      <button className="btn wax" style={{ fontSize: '1.15rem' }} onClick={() => void finish()}>
        <Icon name="wax-seal" />
        Put on the tag
      </button>
    </div>,
  ];
  return (
    <div className="welcome">
      {step > 0 && (
        <button className="row dim" data-back onClick={() => setStep(step - 1)} style={{ marginBottom: 14 }}>
          <Ui name="left" />
          Back
        </button>
      )}
      <div className="rise" key={step}>
        {steps[step]}
      </div>
    </div>
  );
}

/* ---------------------------------------------------- download and privacy */

export function DownloadPage() {
  const offer = useInstall((s) => s.offer);
  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }} className="stack">
      <div className="parchment v1 stack center">
        <i className="nail gold" />
        <img src="./icons/icon-512.png" width={130} height={130} alt="" />
        <h1 style={{ font: '700 clamp(2.4rem,9vw,3.8rem)/0.95 var(--display)', color: '#7d1a10' }}>Jaskier for Android</h1>
        <p style={{ fontSize: '1.15rem', maxWidth: '46ch' }}>Plays with the screen off, answers your headphones, packs chapters for the road and tells you when a new one is posted.</p>
        <a className="btn wax" style={{ fontSize: '1.25rem', padding: '13px 30px' }} href={APK}>
          <Ui name="download" />
          Download the app
        </a>
        <p style={{ maxWidth: '40ch' }}>
          Your browser may warn that the file might be harmful. Choose <b>Download anyway</b>, or it will never finish.
        </p>
        <p className="small">Android 8 or newer. A test release, so it is not in the Play Store yet.</p>
      </div>
      <div className="callout">
        <Icon name="hourglass" />
        <span>
          <b>Stuck at the full size?</b> The file has arrived, but your browser is holding it until you answer that warning. If the warning has gone, tap <b>Download the app</b> again. If you are told that the file already exists, choose <b>Download</b>.
        </span>
      </div>
      <Section icon="scroll-unfurled" title="How to install it">
        <ol className="panel stack" style={{ listStyle: 'decimal', paddingLeft: 40 }}>
          <li>
            On your phone, tap <b>Download the app</b>, then <b>Download anyway</b>. Browsers ask this about apps from sites they have only just met.
          </li>
          <li>
            Tap <b>Open</b> when it has finished. You can also find the file under Downloads in your browser’s menu.
          </li>
          <li>
            The first time, Android says your browser is not allowed to install apps. Tap <b>Settings</b> and switch on <b>Allow from this source</b>.
          </li>
          <li>
            Tap <b>Install</b>, then <b>Open</b>. If Play Protect offers to scan the app first, let it.
          </li>
        </ol>
      </Section>
      <Section icon="compass" title="Without a download">
        <div className="panel stack">
          <p>You can put this website on your home screen instead. It opens like an app and uses the same account. New-chapter alerts, the widget and silence trimming need the real app, and so do downloads for many shows.</p>
          {offer ? (
            <button className="btn" style={{ alignSelf: 'start' }} onClick={() => void install()}>
              <Ui name="plus" />
              Add it to my home screen
            </button>
          ) : (
            <p className="small dim">
              Choose <b>Add to Home screen</b> in your browser’s menu. On an iPhone it is under Share.
            </p>
          )}
        </div>
      </Section>
    </div>
  );
}
export function PrivacyPage() {
  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }} className="stack">
      <h1 className="title">Privacy, plainly</h1>
      <div className="panel stack">
        <p>
          <b>Without an account,</b> everything you do stays in this browser or phone. There are no adverts, trackers or analytics services in Jaskier.
        </p>
        <p>
          <b>With an account on a shared realm,</b> your email, profile, posts, letters and listening progress are stored by that realm’s operator so your devices can sync. Your page shows only what you put on it, plus totals such as hours and badges, and you choose who may see it. On this website, that operator is the owner of <a className="link" href={REPO} target="_blank" rel="noopener noreferrer">the Jaskier project on GitHub</a>, and Supabase keeps the data in Frankfurt, Germany.
        </p>
        <p>
          <b>Who else hears from you.</b> Playing or opening a podcast contacts that podcast’s own host, exactly as any podcast app does. Searches and charts go to Apple’s podcast directory. Cover art comes from the host or from Apple.
        </p>
        <p>
          <b>Private feeds</b> such as Patreon links never go to a third-party service. On a shared realm, the website may ask the realm’s own server to fetch a feed that browsers are not allowed to read.
        </p>
        <p>
          <b>Leaving.</b> Save a copy of everything under Settings, and delete your account under <Link className="link" to="/account">Account</Link>. Deletion is immediate.
        </p>
      </div>
    </div>
  );
}

export { DEFAULTS };
