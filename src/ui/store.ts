import { create } from 'zustand';
import type { Rank } from '../game/ranks';
import type { Badge } from '../game/badges';
import type { Item } from '../game/items';
import type { Podcast } from '../lib/types';
import { uid } from '../lib/util';

export interface Toast {
  id: string;
  icon: string;
  title: string;
  text?: string;
  xp?: number;
  coins?: number;
  tone?: 'plain' | 'gold' | 'bad';
  /** Where tapping it leads. */
  to?: string;
  /** What tapping it does. */
  act?: { label: string; run: () => void };
}

export type Ceremony =
  | { kind: 'rank'; rank: Rank; index: number; items: Item[] }
  | { kind: 'badge'; badge: Badge }
  | { kind: 'show'; podcast: Pick<Podcast, 'id' | 'title' | 'artwork' | 'author' | 'complete'>; chapters: number; tier: number; xp: number; coins: number }
  | { kind: 'festival'; name: string; icon: string; item?: Item };

interface UiStore {
  toasts: Toast[];
  ceremonies: Ceremony[];
  playerOpen: boolean;
  toast: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: string) => void;
  celebrate: (c: Ceremony) => void;
  nextCeremony: () => void;
  openPlayer: (open: boolean) => void;
}

export const useUi = create<UiStore>((set, get) => ({
  toasts: [],
  ceremonies: [],
  playerOpen: false,
  toast: (t) => {
    const toast = { ...t, id: uid() };
    set({ toasts: [...get().toasts.slice(-3), toast] });
    setTimeout(() => get().dismiss(toast.id), t.tone === 'bad' || t.act ? 7000 : 4600);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  celebrate: (c) => set({ ceremonies: [...get().ceremonies, c] }),
  nextCeremony: () => set({ ceremonies: get().ceremonies.slice(1) }),
  openPlayer: (playerOpen) => set({ playerOpen }),
}));

export const ui = () => useUi.getState();
export const say = (title: string, text?: string, icon = 'scroll-unfurled') => ui().toast({ icon, title, text });
export const complain = (title: string, error?: unknown) =>
  ui().toast({ icon: 'cracked-shield', title, text: error instanceof Error ? error.message : typeof error === 'string' ? error : undefined, tone: 'bad' });
