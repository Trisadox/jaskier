import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { deed } from '../game/engine';
import { JaskierNative } from '../player/native';
import { complain, say } from '../ui/store';
import { loadCatalog, refOf, SITE } from './directory';
import type { Podcast, PodcastRef, Track } from './types';
import { slugify } from './util';

export const podcastPath = (p: { appleId?: number; feedUrl?: string }) => `/podcast/${refOf(p)}`;
export const episodePath = (t: { appleId?: number; feedUrl?: string; id: string }) => `/podcast/${refOf(t)}/${t.id}`;

const base = () => (Capacitor.isNativePlatform() || location.hostname === 'localhost' ? SITE : new URL('.', location.href.split('#')[0]).href);

/** Links always point at the website, which previews the show and offers the app. */
export const linkTo = (path: string) => `${base()}#${path}`;

export const slugFor = (p: Pick<Podcast, 'title' | 'appleId'>) => `${slugify(p.title).slice(0, 60)}-${p.appleId}`;

async function send(title: string, text: string, url: string): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({ title, text, url, dialogTitle: 'Pass it on' });
      return true;
    }
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title, text, url });
      return true;
    }
    await navigator.clipboard.writeText(url);
    say('Link copied', 'Paste it anywhere. It opens this quest on the website.', 'linked-rings');
    return true;
  } catch (e) {
    const name = (e as Error).name;
    const gone = name === 'AbortError' || /cancel/i.test((e as Error).message);
    if (!gone) complain('The link would not copy', url);
    return false;
  }
}

export async function sharePodcast(p: Podcast | PodcastRef): Promise<void> {
  // Catalogue shows have a page of their own that unfolds nicely in chats. The app link works for everything else.
  const listed = p.appleId ? (await loadCatalog()).shows.find((s) => s.appleId === p.appleId) : undefined;
  const url = listed && !import.meta.env.DEV ? `${base()}p/${slugFor(listed)}/` : linkTo(podcastPath(p));
  if (await send(p.title, `I think you would like ${p.title}. Take up the quest:`, url)) await deed('share', `${p.id}:${Date.now()}`, `Shared ${p.title}`);
}

export async function shareTrack(t: Track, at?: number): Promise<void> {
  const url = linkTo(`${episodePath(t)}${at ? `?t=${Math.floor(at)}` : ''}`);
  if (await send(t.title, `${t.title}, from ${t.podcastTitle}:`, url)) await deed('share', `${t.id}:${Date.now()}`, `Shared ${t.title}`);
}

export async function shareQuestline(q: { id: string; name: string }): Promise<void> {
  if (await send(q.name, `${q.name}, a questline on Jaskier:`, linkTo(`/questline/${q.id}`))) await deed('share', `${q.id}:${Date.now()}`, `Shared ${q.name}`);
}

export async function shareHero(username: string, name: string): Promise<void> {
  await send(name, `${name} on Jaskier`, linkTo(`/hero/${username}`));
}

/** Save or share a generated file. */
export async function handOver(name: string, mime: string, data: Blob): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const base64 = await new Promise<string>((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1]);
      r.onerror = () => fail(r.error ?? new Error('The file could not be read.'));
      r.readAsDataURL(data);
    });
    await JaskierNative.shareFile({ name, mime, base64 });
    return;
  }
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
