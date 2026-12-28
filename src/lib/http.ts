import { Capacitor } from '@capacitor/core';
import { JaskierNative } from '../player/native';

export const isNative = Capacitor.isNativePlatform();

export interface TextResponse {
  status: number;
  body: string;
  finalUrl: string;
  etag?: string;
  lastModified?: string;
}

/** Fetch text. On Android this goes through native code, so CORS never applies. */
export async function fetchText(
  url: string,
  opts: { timeout?: number; etag?: string; lastModified?: string } = {},
): Promise<TextResponse> {
  if (!/^https?:\/\//i.test(url)) throw new Error('Only web links can be opened.');
  if (isNative) return JaskierNative.fetchFeed({ url, etag: opts.etag, lastModified: opts.lastModified });
  const r = await fetch(url, { signal: AbortSignal.timeout(opts.timeout ?? 20000), credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`The server answered ${r.status}.`);
  const buf = await r.arrayBuffer();
  const head = new TextDecoder('ascii').decode(buf.slice(0, 200));
  const charset =
    /charset=["']?([\w-]+)/i.exec(r.headers.get('content-type') ?? '')?.[1] ?? /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? 'utf-8';
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  return { status: r.status, body: decoder.decode(buf), finalUrl: r.url || url };
}

export async function fetchJson<T>(url: string, timeout = 15000): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), credentials: 'omit' });
  if (!r.ok) throw new Error(`The server answered ${r.status}.`);
  return (await r.json()) as T;
}
