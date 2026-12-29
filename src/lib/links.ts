import { b64url } from './util';

const SHARE_PAGE = /\/jaskier\/p\/[a-z0-9-]*-(\d+)\/?(?:[?#].*)?$/;

/** Turn a pasted Jaskier link, Apple Podcasts link or RSS address into a podcast reference. */
export function directRef(text: string): string | undefined {
  const t = text.trim();
  const shared = /#\/podcast\/([\w-]+)/.exec(t)?.[1];
  if (shared) return shared;
  const page = SHARE_PAGE.exec(t)?.[1];
  const apple = /(?:podcasts?|itunes)\.apple\.com\/.*\/id(\d+)/.exec(t)?.[1];
  if (page ?? apple) return `a${page ?? apple}`;
  const feed = t.replace(/^(feed|itpc|pcast|podcast):(\/\/)?(?=https?:)/i, '').replace(/^(feed|itpc|pcast|podcast):\/\//i, 'https://');
  return /^https?:\/\/[^\s]+\.[^\s]+$/i.test(feed) ? `f${b64url.encode(feed)}` : undefined;
}

/** What a password letter lets its reader do: choose a new password, once. */
export interface Pass {
  access: string;
  refresh: string;
}

/** The pass in a link from one of the realm's letters, or 'stale' when the link was used before or has run out. */
export function passIn(url: string): Pass | 'stale' | undefined {
  // The realm answers after the #, where our own pages live. Those always begin with a slash.
  const q = new URLSearchParams(/#([^/].*)$/.exec(url)?.[1] ?? '');
  const access = q.get('access_token');
  const refresh = q.get('refresh_token');
  if (access && refresh && q.get('type') === 'recovery') return { access, refresh };
  return q.has('error_code') ? 'stale' : undefined;
}

/** The page inside the app that an opened website or jaskier:// link leads to. */
export function pathOf(url: string): string | undefined {
  const inner = /#(\/.*)$/.exec(url)?.[1] ?? /^jaskier:\/\/(?:open(?=\/|$))?\/?(.*)$/i.exec(url)?.[1];
  if (inner !== undefined) return inner.startsWith('/') ? inner : `/${inner}`;
  const page = SHARE_PAGE.exec(url)?.[1];
  return page && `/podcast/a${page}`;
}
