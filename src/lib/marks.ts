import { getKV, setKV } from './db';
import { inCatalog } from './directory';
import { fetchJson } from './http';
import type { Track } from './types';

/**
 * Where a story ends and its makers begin to speak, as noted by the scribe (scripts/scribe): how many seconds of the
 * show follow, and the fingerprint by which the player finds the moment.
 */
export type Mark = [length: number, print: number];

interface Notes {
  at: number;
  marks: Record<string, Mark | 0>;
}

const KEEP = 12 * 3600e3;
const PATIENCE = 2500;
const asked = new Map<string, Promise<Notes['marks']>>();

async function notesOn(podcastId: string): Promise<Notes['marks']> {
  const key = `marks:${podcastId}`;
  const kept = await getKV<Notes | null>(key, null);
  if (kept && Date.now() - kept.at < KEEP) return kept.marks;
  try {
    const { marks } = await fetchJson<Notes>(inCatalog(`marks/${podcastId}.json`), 8000);
    await setKV(key, { at: Date.now(), marks });
    return marks;
  } catch (e) {
    // Most shows have no notes. That is worth remembering too, being offline is not.
    if (/ 404\b/.test((e as Error).message)) await setKV(key, { at: Date.now(), marks: {} });
    return kept?.marks ?? {};
  }
}

/** Nobody waits long for this: without the note, the credits are simply heard. */
async function marksOf(podcastId: string): Promise<Notes['marks']> {
  if (!asked.has(podcastId)) asked.set(podcastId, notesOn(podcastId).finally(() => asked.delete(podcastId)));
  return Promise.race([asked.get(podcastId)!, new Promise<Notes['marks']>((ok) => setTimeout(ok, PATIENCE, {}))]);
}

export async function markOf(track: Pick<Track, 'id' | 'podcastId'>): Promise<Mark | undefined> {
  return (await marksOf(track.podcastId))[track.id] || undefined;
}

/** Whether it is known of any chapter of this show where its story ends. */
export async function isNoted(podcastId: string): Promise<boolean> {
  return Object.values(await marksOf(podcastId)).some(Boolean);
}
