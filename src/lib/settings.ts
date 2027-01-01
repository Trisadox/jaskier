import { create } from 'zustand';
import type { Settings } from './types';

const KEY = 'jaskier.settings';

export const DEFAULTS: Settings = {
  speed: 1,
  // Off by default: in audio drama the silence is part of the performance.
  trimSilence: false,
  volume: 1,
  skipAds: false,
  skipCredits: false,
  skipBack: 15,
  skipForward: 30,
  autoAdvance: true,
  autoContinue: true,
  theme: 'skin-tavern',
  season: 'auto',
  plainNames: false,
  motion: 'full',
  sfx: true,
  spoilerWards: true,
  wifiOnly: true,
  notifyNew: true,
  checkEveryHours: 6,
  country: 'US',
  removeWhenDone: true,
};

const COUNTRIES = 'US GB CA AU IE NZ ZA DE FR ES IT NL BE SE NO DK FI PL PT BR MX AR CL CO IN JP KR PH SG AT CH CZ GR HU RO TR IL'.split(' ');

function guessCountry(): string {
  const region = navigator.language?.split('-')[1]?.toUpperCase();
  return region && COUNTRIES.includes(region) ? region : 'US';
}

function load(): Settings {
  let saved: Partial<Settings> & { boost?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as typeof saved;
    if (saved.boost) saved.volume ??= 2;
    delete saved.boost;
  } catch {
    /* a damaged entry falls back to defaults */
  }
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return { ...DEFAULTS, country: guessCountry(), motion: calm ? 'calm' : 'full', ...saved };
}

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...load(),
  set: (patch) => {
    set(patch);
    const { set: _set, ...plain } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify(plain));
    } catch {
      /* private browsing: settings last for this visit */
    }
  },
}));

export const settings = () => useSettings.getState();
export { COUNTRIES };
