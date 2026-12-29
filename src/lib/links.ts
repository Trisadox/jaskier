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

/** What shows that somebody can open a mailbox: the code they typed from a letter, or what its link carried. */
export type Proof = { email: string; code: string } | { hash: string } | { access: string; refresh: string };

/** The proof in the link of a password letter, or 'stale' when the link was used before or has run out. */
export function proofIn(url: string): Proof | 'stale' | undefined {
  // It is all behind the #, which servers never see. Our own pages live there too, but always begin with a slash.
  const q = new URLSearchParams(/#([^/].*)$/.exec(url)?.[1] ?? '');
  if (q.get('type') === 'recovery') {
    const hash = q.get('token_hash');
    if (hash) return { hash };
    // Supabase's standard letter, from a realm that does not use ours.
    const access = q.get('access_token');
    const refresh = q.get('refresh_token');
    if (access && refresh) return { access, refresh };
  }
  return q.has('error_code') ? 'stale' : undefined;
}

/** The page inside the app that an opened website or jaskier:// link leads to. */
export function pathOf(url: string): string | undefined {
  const inner = /#(\/.*)$/.exec(url)?.[1] ?? /^jaskier:\/\/(?:open(?=\/|$))?\/?(.*)$/i.exec(url)?.[1];
  if (inner !== undefined) return inner.startsWith('/') ? inner : `/${inner}`;
  const page = SHARE_PAGE.exec(url)?.[1];
  return page && `/podcast/a${page}`;
}
