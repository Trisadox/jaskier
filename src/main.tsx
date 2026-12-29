import '@fontsource-variable/grenze-gotisch/wght.css';
import '@fontsource-variable/alegreya/wght.css';
import '@fontsource-variable/alegreya/wght-italic.css';
import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/im-fell-english/400.css';
import '@fontsource/im-fell-english/400-italic.css';
import '@fontsource/im-fell-english-sc/400.css';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadHero } from './game/engine';
import { isNative } from './lib/http';
import './lib/install';
import { refreshAll } from './lib/subs';
import { startPlayer } from './player/store';
import { openLetter, startRealm } from './realm';

// Before the router starts, because it would take the pass for a page. No other pass may stay in the address either.
if (openLetter(location.href) || location.hash.includes('access_token=')) history.replaceState(null, '', `${location.pathname}#/account`);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void (async () => {
  await loadHero();
  await startPlayer().catch((e) => console.warn('player', e));
  void navigator.storage?.persist?.();
  await startRealm().catch((e) => console.warn('realm', e));
  await refreshAll().catch(() => undefined);
})();

if (!isNative && import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => undefined);