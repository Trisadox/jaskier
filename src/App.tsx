import { App as CapApp } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Component, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router';
import { useHero } from './game/engine';
import { isNative } from './lib/http';
import { pathOf } from './lib/links';
import { useSettings } from './lib/settings';
import { refreshAll } from './lib/subs';
import { fmtNum } from './lib/util';
import { gatherNews, refreshDownloads, syncLedger, usePlayer } from './player/store';
import { openLetter, useRealm } from './realm';
import { Empty, Icon, RankTag, XpBar } from './ui/bits';
import { Ceremonies, Toasts } from './ui/ceremony';
import { Avatar } from './ui/heraldry';
import { useFestival } from './ui/hooks';
import { Garland, Particles } from './ui/magic';
import { type NameKey, plainOf, useNames } from './ui/names';
import { FullPlayer, MiniPlayer } from './ui/player';
import { ui, useUi } from './ui/store';
import { Board } from './pages/Board';
import { Explore } from './pages/Explore';
import { EpisodePage, PodcastPage } from './pages/Podcast';
import { JournalPage, ListPage } from './pages/Journal';
import { QuestlinePage } from './pages/Questline';
import { AccountPage } from './pages/Account';
import { DownloadPage, PrivacyPage, SettingsPage, WelcomePage } from './pages/Settings';

const tavern = () => import('./pages/Tavern');
const TavernPage = lazy(async () => ({ default: (await tavern()).TavernPage }));
const BoardPage = lazy(async () => ({ default: (await tavern()).BoardPage }));
const ThreadPage = lazy(async () => ({ default: (await tavern()).ThreadPage }));
const HallPage = lazy(async () => ({ default: (await tavern()).HallPage }));
const CompanionsPage = lazy(async () => ({ default: (await tavern()).CompanionsPage }));
const RavensPage = lazy(async () => ({ default: (await import('./pages/Ravens')).RavensPage }));
const RavenPage = lazy(async () => ({ default: (await import('./pages/Ravens')).RavenPage }));
const HeroPage = lazy(async () => ({ default: (await import('./pages/Hero')).HeroPage }));
const HeroEditor = lazy(async () => ({ default: (await import('./pages/Hero')).HeroEditor }));
const RanksPage = lazy(async () => ({ default: (await import('./pages/Hero')).RanksPage }));
const deeds = () => import('./pages/Deeds');
const TrophiesPage = lazy(async () => ({ default: (await deeds()).TrophiesPage }));
const RoadPage = lazy(async () => ({ default: (await deeds()).RoadPage }));
const MerchantPage = lazy(async () => ({ default: (await deeds()).MerchantPage }));
const FestivalPage = lazy(async () => ({ default: (await deeds()).FestivalPage }));
const ChroniclePage = lazy(async () => ({ default: (await import('./pages/Chronicle')).ChroniclePage }));
const BalladPage = lazy(async () => ({ default: (await import('./pages/Chronicle')).BalladPage }));

class Guard extends Component<{ children: ReactNode; reset: string }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError = (error: Error) => ({ error });
  componentDidUpdate(before: { reset: string }) {
    if (before.reset !== this.props.reset && this.state.error) this.setState({ error: undefined });
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // A deploy while the app is open removes old page chunks. A fresh load picks up the new ones.
    const stale = /dynamically imported module|Importing a module script failed/i.test(error.message);
    return (
      <Empty icon="broken-wall" title={stale ? 'The inn has been renovated' : 'A floorboard gave way'}>
        <p>{stale ? 'A new version is ready. Reload to step inside.' : error.message}</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Reload
        </button>
      </Empty>
    );
  }
}

const NAV: [to: string, icon: string, name: NameKey, short: NameKey][] = [
  ['/', 'nails', 'board', 'boardNav'],
  ['/explore', 'spyglass', 'explore', 'explore'],
  ['/journal', 'tied-scroll', 'journal', 'journalNav'],
  ['/tavern', 'beer-stein', 'tavern', 'tavern'],
  ['/hero', 'crested-helmet', 'hero', 'hero'],
];
const MORE: [to: string, icon: string, name: NameKey][] = [
  ['/trophies', 'laurels', 'trophies'],
  ['/road', 'treasure-map', 'longRoad'],
  ['/festival', 'party-popper', 'festivals'],
  ['/merchant', 'two-coins', 'merchant'],
  ['/chronicle', 'abacus', 'chronicle'],
  ['/settings', 'gears', 'workshop'],
];

function Sidebar() {
  const names = useNames();
  const { profile, standing, coins } = useHero();
  const { unread, asking } = useRealm();
  return (
    <aside className="sidebar">
      <NavLink to="/" className="brand" aria-label="Jaskier, home">
        <img src="./icons/icon-192.png" alt="" />
        Jaskier
      </NavLink>
      <nav className="stack" style={{ gap: 3 }}>
        {[...NAV, null, ...MORE].map((n, i) =>
          n ? (
            <NavLink key={n[0]} to={n[0]} end={n[0] === '/'} title={plainOf(n[2])} className={`navlink${i > NAV.length ? ' minor' : ''}`}>
              <Icon name={n[1]} />
              <span>
                <b>{names(n[2])}</b>
                {names(n[2]) !== plainOf(n[2]) && <small>{plainOf(n[2])}</small>}
              </span>
              {n[0] === '/tavern' && unread + asking > 0 && (
                <span className="badge-new" style={{ position: 'static', marginLeft: 'auto' }}>
                  {unread + asking}
                </span>
              )}
            </NavLink>
          ) : (
            <hr key={i} />
          ),
        )}
      </nav>
      <NavLink to="/hero" className="panel push stack" style={{ padding: 12, gap: 9 }}>
        <span className="row">
          <Avatar avatar={profile?.avatar} frame={profile?.frame} size={46} />
          <span className="grow">
            <b className="ell" style={{ display: 'block' }}>
              {profile?.displayName ?? 'New arrival'}
            </b>
            <span className="tiny dim ell" style={{ display: 'block' }}>
              Level {standing.level}, {fmtNum(coins)} crowns
            </span>
          </span>
          <RankTag rank={standing.rank} index={standing.index} size={24} />
        </span>
        <XpBar s={standing} label={false} />
      </NavLink>
    </aside>
  );
}

function Topbar() {
  const { standing, coins, profile } = useHero();
  const [open, setOpen] = useState(false);
  const names = useNames();
  const here = useLocation();
  useEffect(() => setOpen(false), [here]);
  return (
    <>
      <header className="topbar">
        <NavLink to="/" className="brand" aria-label="Jaskier, home">
          <img src="./icons/icon-192.png" alt="" />
          Jaskier
        </NavLink>
        <span className="spacer" />
        <NavLink to="/merchant" className="pill" aria-label={`${fmtNum(coins)} crowns`}>
          <Icon name="two-coins" />
          {fmtNum(coins)}
        </NavLink>
        <button className="row" style={{ gap: 7 }} aria-expanded={open} aria-label="More places" onClick={() => setOpen(!open)}>
          <Avatar avatar={profile?.avatar} frame={profile?.frame} size={38} />
          <RankTag rank={standing.rank} index={standing.index} size={20} />
        </button>
      </header>
      {open && (
        <div className="panel morebox rise">
          <div style={{ padding: '4px 10px 12px' }}>
            <XpBar s={standing} />
          </div>
          {MORE.map(([to, icon, name]) => (
            <NavLink key={to} to={to} className="navlink">
              <Icon name={icon} />
              <span>
                <b>{names(name)}</b>
                {names(name) !== plainOf(name) && <small>{plainOf(name)}</small>}
              </span>
            </NavLink>
          ))}
        </div>
      )}
    </>
  );
}

function Chrome() {
  const names = useNames();
  const { unread, asking } = useRealm();
  return (
    <nav className="bottomnav" aria-label="Main">
      {NAV.map(([to, icon, , short]) => (
        <NavLink key={to} to={to} end={to === '/'}>
          <Icon name={icon} />
          {names(short)}
          {to === '/tavern' && unread + asking > 0 && <span className="dot" style={{ top: 8, left: '50%' }}>{unread + asking}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

function Seasons() {
  const festival = useFestival();
  const { theme, motion } = useSettings();
  const { pathname } = useLocation();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.skin = theme;
    root.dataset.motion = motion;
    root.toggleAttribute('data-festive', !!festival);
    root.style.setProperty('--fest', festival?.accent ?? '#c0392b');
    root.style.setProperty('--fest-glow', festival?.glow ?? '#ffd98a');
    const light = theme === 'skin-table';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#d9c79c' : '#1c110a');
    if (isNative) void SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => undefined);
  }, [theme, motion, festival]);
  if (!festival) return null;
  return (
    <>
      <Garland kind={festival.garland} high={pathname === '/welcome'} />
      {motion === 'full' && <Particles kind={festival.particles} />}
    </>
  );
}

/** Android's back gesture: close whatever is on top, then go back, then leave politely. */
function useHardware() {
  const go = useNavigate();
  useEffect(() => {
    if (!isNative) return;
    const subs = [
      CapApp.addListener('backButton', () => {
        // The WebView's own canGoBack skips pages that were opened without a tap, such as shared links.
        const deep = ((history.state as { idx?: number } | null)?.idx ?? 0) > 0;
        if (useUi.getState().ceremonies.length) ui().nextCeremony();
        else if (document.querySelector('.scrim')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        else if (useUi.getState().playerOpen) ui().openPlayer(false);
        else if (document.querySelector('[data-back]')) document.querySelector<HTMLElement>('[data-back]')?.click();
        else if (deep) void go(-1);
        else void CapApp.minimizeApp();
      }),
      CapApp.addListener('appUrlOpen', ({ url }) => {
        const path = openLetter(url) ? '/account' : pathOf(url);
        if (!path) return;
        ui().openPlayer(false);
        void go(path);
      }),
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) return;
        void gatherNews();
        void refreshDownloads();
        void syncLedger().then(() => refreshAll());
      }),
    ];
    return () => subs.forEach((s) => void s.then((h) => h.remove()));
  }, [go]);
}

function Shell() {
  const { pathname, key } = useLocation();
  const kind = useNavigationType();
  const hero = useHero();
  const track = usePlayer((s) => !!s.track);
  const go = useNavigate();
  useHardware();
  useEffect(() => {
    if (kind !== 'POP') scrollTo(0, 0);
  }, [key]);
  useEffect(() => {
    // First visit to the front door. Shared links go straight to the show instead.
    if (hero.ready && !hero.profile && pathname === '/') void go('/welcome', { replace: true });
  }, [hero.ready, hero.profile, pathname]);
  useEffect(() => {
    document.documentElement.style.setProperty('--mini-h', track ? (innerWidth >= 960 ? '80px' : '74px') : '0px');
  }, [track]);

  const page = (
    <Guard reset={pathname}>
      <Suspense fallback={<div className="skeleton" style={{ height: '60vh' }} />}>
        <Routes>
          <Route path="/" element={<Board />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/podcast/:ref" element={<PodcastPage />} />
          <Route path="/podcast/:ref/:episode" element={<EpisodePage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/list/:id" element={<ListPage />} />
          <Route path="/questline/:id" element={<QuestlinePage />} />
          <Route path="/tavern" element={<TavernPage />} />
          <Route path="/tavern/thread/:id" element={<ThreadPage />} />
          <Route path="/tavern/:board" element={<BoardPage />} />
          <Route path="/ravens" element={<RavensPage />} />
          <Route path="/ravens/:id" element={<RavenPage />} />
          <Route path="/companions" element={<CompanionsPage />} />
          <Route path="/hall" element={<HallPage />} />
          <Route path="/hero" element={<HeroPage />} />
          <Route path="/hero/edit" element={<HeroEditor />} />
          <Route path="/hero/:username" element={<HeroPage />} />
          <Route path="/ranks" element={<RanksPage />} />
          <Route path="/trophies" element={<TrophiesPage />} />
          <Route path="/road" element={<RoadPage />} />
          <Route path="/merchant" element={<MerchantPage />} />
          <Route path="/festival" element={<FestivalPage />} />
          <Route path="/chronicle" element={<ChroniclePage />} />
          <Route path="/chronicle/:year" element={<BalladPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/download" element={<DownloadPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route
            path="*"
            element={
              <Empty icon="direction-signs" title="The signpost points nowhere">
                <NavLink className="btn" to="/">
                  Back to the board
                </NavLink>
              </Empty>
            }
          />
        </Routes>
      </Suspense>
    </Guard>
  );

  // Hold the front door until we know whether this is a first visit, so the board does not flash past.
  if (pathname === '/' && !hero.ready) return null;
  if (pathname === '/welcome')
    return (
      <>
        <main className="main">{page}</main>
        <Ceremonies />
        <Toasts />
      </>
    );
  return (
    <>
      <div className="shell">
        <Sidebar />
        <Topbar />
        <main className="main">{page}</main>
      </div>
      <MiniPlayer />
      <Chrome />
      <FullPlayer />
      <Ceremonies />
      <Toasts />
    </>
  );
}

export function App() {
  return (
    <HashRouter>
      <div className="backdrop" />
      <div className="vignette" />
      <Seasons />
      <Shell />
    </HashRouter>
  );
}
