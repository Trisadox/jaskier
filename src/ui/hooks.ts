import { useLiveQuery } from 'dexie-react-hooks';
import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { useHero } from '../game/engine';
import { festivalById, festivalOn } from '../game/bounties';
import { isUnlocked, type Item } from '../game/items';
import { alive, db } from '../lib/db';
import { type Catalog, loadCatalog } from '../lib/directory';
import { useSettings } from '../lib/settings';
import type { EpisodeState } from '../lib/types';
import { dayKey } from '../lib/util';

export interface Async<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => void;
}

/** Load something, ignoring answers that arrive after the question has changed. */
export function useAsync<T>(job: () => Promise<T>, deps: DependencyList): Async<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const turn = useRef(0);
  const run = useCallback((fresh: boolean) => {
    const mine = ++turn.current;
    setState((s) => ({ data: fresh ? undefined : s.data, loading: true }));
    job().then(
      (data) => mine === turn.current && setState({ data, loading: false }),
      (e: unknown) => mine === turn.current && setState((s) => ({ data: s.data, error: e instanceof Error ? e : new Error(String(e)), loading: false })),
    );
    // The caller lists what the job depends on.
  }, deps);
  useEffect(() => {
    run(true);
    return () => void turn.current++;
  }, [run]);
  return { data: state.data, error: state.error, loading: state.loading, reload: useCallback(() => run(false), [run]) };
}

export const useSubs = () => useLiveQuery(async () => alive(await db.subs.toArray()), []);
export function useAccepted(): Set<string> {
  const subs = useSubs();
  return new Set((subs ?? []).flatMap((s) => [s.id, s.podcast.appleId ? `a${s.podcast.appleId}` : s.id]));
}

export const useShowStates = (podcastId?: string): Map<string, EpisodeState> =>
  useLiveQuery(async () => new Map(podcastId ? alive(await db.states.where('podcastId').equals(podcastId).toArray()).map((s) => [s.id, s]) : []), [podcastId]) ?? new Map();

export const useCatalog = (): Catalog | undefined => useAsync(loadCatalog, []).data;

/** Unheard episodes that arrived since a show was last opened. */
export const useFreshCounts = (): Map<string, number> =>
  useLiveQuery(async () => {
    const out = new Map<string, number>();
    for (const s of alive(await db.subs.toArray())) {
      const n = await db.episodes.where('[podcastId+publishedAt]').between([s.id, s.seenAt + 1], [s.id, Infinity]).count();
      if (n) out.set(s.id, n);
    }
    return out;
  }, []) ?? new Map();

export function useFestival() {
  const season = useSettings((s) => s.season);
  if (season === 'off') return undefined;
  return season === 'auto' ? festivalOn(dayKey()) : festivalById(season);
}

export function useOwns(): (i: Item) => boolean {
  const owned = useHero((s) => s.owned);
  const rank = useHero((s) => s.standing.index);
  return (i) => isUnlocked(i, owned, rank);
}

export function useTick(ms: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
