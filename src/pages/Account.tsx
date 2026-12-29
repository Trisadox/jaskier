import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useHero } from '../game/engine';
import { arrived, syncNow, useRealm } from '../realm';
import { Danger, Icon } from '../ui/bits';
import { complain, say } from '../ui/store';

/** Up: make an account. In: sign in. Lost: ask for a new password. Code and renew: an email is on its way for one of those. */
type Step = 'up' | 'in' | 'lost' | 'code' | 'renew';

const HEAD: Record<Step, [icon: string, title: string, line?: string]> = {
  up: ['scroll-quill', 'Sign the register', 'One hero, on your phone and on the web.'],
  in: ['scroll-quill', 'Welcome back', 'The fire is lit and your seat is free.'],
  lost: ['key', 'Lost your key?', 'We will email you a way to make a new one.'],
  code: ['envelope', 'Check your email'],
  renew: ['envelope', 'Check your email'],
};
const TROUBLE: Record<Step, string> = {
  up: 'The register would not take your name',
  in: 'The gate stays shut',
  lost: 'That email was not sent',
  code: 'That did not open the gate',
  renew: 'That did not take',
};
const DO: Record<Step, string> = { up: 'Create my hero', in: 'Come in', lost: 'Email me', code: 'Confirm', renew: 'Set it' };

const codeOf = (e: unknown) => (e as { code?: string }).code;

function Head({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="center stack" style={{ gap: 4 }}>
      <Icon name={icon} className="gold" style={{ width: 64, height: 64 }} />
      <h1 className="title">{title}</h1>
      <p className="sub">{children}</p>
    </div>
  );
}

function PasswordField({ label, value, set, fresh }: { label: string; value: string; set: (v: string) => void; fresh?: boolean }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input" type="password" required minLength={8} placeholder={fresh ? 'At least 8 characters' : undefined} value={value} onChange={(e) => set(e.target.value)} autoComplete={fresh ? 'new-password' : 'current-password'} />
    </label>
  );
}

const PAUSE = 60_000;

/** One address gets one letter a minute at most. */
function SendAgain({ since, send }: { since: number; send: () => Promise<void> }) {
  const [sent, setSent] = useState(since);
  const [now, setNow] = useState(Date.now);
  const wait = Math.ceil((sent + PAUSE - now) / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const again = () =>
    send().then(
      () => {
        setSent(Date.now());
        say('Another email is on its way', 'Only the newest one works.', 'envelope');
      },
      (e) => complain(TROUBLE.lost, e),
    );
  return (
    <button type="button" className="link" disabled={wait > 0} onClick={() => void again()}>
      {wait > 0 ? `Send it again in ${wait}s` : 'Send it again'}
    </button>
  );
}

export function AccountPage() {
  const go = useNavigate();
  const [params] = useSearchParams();
  const { realm, session, letter } = useRealm();
  const hero = useHero((s) => s.profile);
  const cloud = realm.info.kind === 'cloud';
  const [step, setStep] = useState<Step>(params.has('new') || (hero && !cloud) ? 'up' : 'in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState(hero && !hero.username.startsWith('traveller_') ? hero.username : '');
  const [free, setFree] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  /** When the last letter went out, or 0 for one that was asked for at some other time. */
  const [sent, setSent] = useState(0);
  /** The names just typed to sign up. */
  const [wish, setWish] = useState<{ username: string; displayName: string }>();
  const then = params.get('then') ?? '/hero';
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  useEffect(() => {
    if (letter === 'stale') setStep('lost');
  }, [letter]);
  useEffect(() => {
    setFree(undefined);
    if (step !== 'up' || !/^[a-z0-9_]{3,20}$/.test(username)) return;
    const t = setTimeout(() => void realm.usernameFree(username).then(setFree, () => undefined), 350);
    return () => clearTimeout(t);
  }, [username, step, realm]);

  const turnTo = (next: Step, about = '') => {
    setNote(about);
    setCode('');
    setStep(next);
    useRealm.setState({ letter: undefined });
  };
  /** Signed in. Wait until their things are here, then go where they were headed. */
  const enter = async () => {
    useRealm.setState({ letter: undefined });
    await arrived();
    if (here.current) void go(then);
  };

  const act: Record<Step, () => Promise<void>> = {
    up: async () => {
      const names = { username, displayName: hero?.displayName && hero.displayName !== 'Nameless Traveller' ? hero.displayName : username };
      const { confirmEmail } = await realm.signUp({ email, password, ...names });
      if (!confirmEmail) return enter();
      setWish(names);
      setSent(Date.now());
      turnTo('code');
    },
    in: async () => {
      try {
        await realm.signIn({ email, password });
      } catch (e) {
        if (codeOf(e) !== 'email_not_confirmed') throw e;
        setWish(undefined);
        setSent(0);
        return turnTo('code', 'This address has not been confirmed yet. If you no longer have the email, send it again.');
      }
      await enter();
    },
    lost: async () => {
      await realm.resetPassword(email);
      setSent(Date.now());
      setPassword('');
      turnTo('renew');
    },
    code: async () => {
      await realm.confirm({ email, password, code, ...wish });
      await enter();
    },
    renew: async () => {
      await realm.redeem({ email, code }, password);
      if (session) await realm.signOut();
      say('New password set', 'Use it on your other devices too.', 'key');
      await act.in();
    },
  };
  const attempt = async (what: string, job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (e) {
      complain(what, e);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent, what: string, job: () => Promise<void>) => {
    e.preventDefault();
    void attempt(what, job);
  };

  const callout = (note || letter === 'stale') && (
    <div className="callout">
      <Icon name="envelope" />
      <span>
        {note || (
          <>
            <b>That link no longer opens anything.</b> Each one works once, and only for an hour. Ask for a new one here.
          </>
        )}
      </span>
    </div>
  );

  if (letter && letter !== 'stale') {
    const answer = async () => {
      try {
        setEmail(await realm.redeem(letter, password));
      } catch (e) {
        if (codeOf(e) !== 'otp_expired') throw e;
        return useRealm.setState({ letter: 'stale' });
      }
      if (session) await realm.signOut();
      turnTo('in', 'Your new password is set. Come in with it here, and on your other devices.');
    };
    return (
      <form className="panel fancy stack" style={{ maxWidth: 460, margin: '8vh auto' }} onSubmit={(e) => submit(e, TROUBLE.renew, answer)}>
        <h1 className="title">A new password</h1>
        <p className="dim">Every device signed in to this hero will have to come in again with the new one.</p>
        <PasswordField label="New password" value={password} set={setPassword} fresh />
        <button className="btn primary" disabled={busy || !cloud}>
          {busy ? 'One moment' : DO.renew}
        </button>
      </form>
    );
  }

  const waiting = step === 'code' || step === 'renew';
  if (session && !busy && !waiting)
    return (
      <div className="stack" style={{ maxWidth: 620, margin: '0 auto' }}>
        <h1 className="title">Your account</h1>
        {callout}
        <div className="panel stack">
          <p>
            Signed in as <b>@{session.username}</b>
            {session.email ? <span className="dim"> ({session.email})</span> : null} in {realm.info.name.toLowerCase()}.
          </p>
          <div className="row wrap">
            <Link className="btn primary" to="/hero">
              See my page
            </Link>
            {cloud && session.email && (
              <button
                className="btn"
                onClick={() => {
                  const mine = session.email!;
                  void attempt(TROUBLE.lost, async () => {
                    await realm.resetPassword(mine);
                    setEmail(mine);
                    setPassword('');
                    setSent(Date.now());
                    turnTo('renew');
                  });
                }}
              >
                Change my password
              </button>
            )}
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

  const [icon, title, line] = HEAD[step];
  return (
    <div style={{ maxWidth: 480, margin: '2vh auto' }} className="stack">
      <Head icon={icon} title={title}>
        {line ?? (
          <>
            {step === 'code' || session ? 'We wrote to ' : 'If a hero belongs to '}
            <b>{email}</b>
            {step === 'code' || session ? '. ' : ', an email is on its way. '}
            {step === 'code' ? 'Type the code from that email here.' : 'Type its code here with a new password, or press the button in it.'}
          </>
        )}
      </Head>
      {!cloud && (
        <div className="callout">
          <Icon name="wooden-sign" />
          <span>
            <b>Practice realm.</b> This hero lives on this device only, so no email or password is needed. <Link className="link" to="/settings?tab=realm">Connect a shared realm</Link> to sync between devices.
          </span>
        </div>
      )}
      {callout}
      <form className="panel fancy stack" onSubmit={(e) => submit(e, TROUBLE[step], act[step])}>
        {step === 'up' && (
          <label className="field">
            <span>Hero name, used in your page’s address</span>
            <input className="input" required pattern="[a-z0-9_]{3,20}" placeholder="quiet_fox" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20))} autoComplete="username" autoCapitalize="none" />
            {free !== undefined && <span style={{ color: free ? 'var(--good)' : 'var(--bad)' }}>{free ? 'That name is free' : 'That name is taken'}</span>}
          </label>
        )}
        {cloud && !waiting && (
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value.trim())} autoComplete="email" />
          </label>
        )}
        {waiting && (
          <label className="field">
            <span>Code from the email</span>
            <input className="input code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" placeholder="········" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))} />
          </label>
        )}
        {cloud && (step === 'up' || step === 'in' || step === 'renew') && <PasswordField label={step === 'renew' ? 'New password' : 'Password'} value={password} set={setPassword} fresh={step !== 'in'} />}
        <button className="btn primary wide" disabled={busy || (step === 'up' && free === false)}>
          {busy ? 'One moment' : DO[step]}
        </button>
        {step === 'renew' && <p className="small dim">Every device signed in to this hero will have to come in again.</p>}
        {waiting && <p className="small dim">Nothing there after a minute? Look among the spam.</p>}
        <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
          {waiting ? (
            <>
              <SendAgain key={step} since={sent} send={() => (step === 'code' ? realm.resend(email) : realm.resetPassword(email))} />
              <button type="button" className="link" onClick={() => turnTo(step === 'code' ? 'up' : 'in')}>
                {step === 'code' ? 'Use another address' : 'Back'}
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => turnTo(step === 'in' ? 'up' : 'in')}>
              {step === 'in' ? 'I am new here' : step === 'up' ? 'I already have a hero' : 'Back'}
            </button>
          )}
          {cloud && step === 'in' && (
            <button type="button" className="link" onClick={() => turnTo('lost')}>
              Forgot my password
            </button>
          )}
        </div>
      </form>
    </div>
  );
}