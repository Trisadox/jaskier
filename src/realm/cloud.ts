import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { newProfile } from '../game/engine';
import { getKV, setKV } from '../lib/db';
import { SITE } from '../lib/directory';
import { isNative } from '../lib/http';
import type { Proof } from '../lib/links';
import type { Avatar, Banner, PodcastRef, Profile, Showcase } from '../lib/types';
import { BOARDS, type Camp, type CampState, type CheerKind, type Conversation, type Message, type NewThread, type Person, type PostKind, type Realm, type Reply, type Review, type Rumour, type Session, type SharedQuestline, type SyncRow, type Thread, type WallNote } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const ref = (p: Row): PodcastRef => ({ id: text(p.id, 60), title: text(p.title, 200), author: text(p.author, 200), artwork: webLink(p.artwork), feedUrl: text(p.feedUrl, 2000), appleId: Number(p.appleId) || undefined });

const at = (s: string) => Date.parse(s);
const text = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
const webLink = (x: unknown) => (typeof x === 'string' && /^https:\/\//i.test(x) ? x.slice(0, 2000) : '');

const PLAIN: Record<string, string> = {
  'Invalid login credentials': 'That email and password do not match.',
  'Email not confirmed': 'Your email is not confirmed yet. Look for the letter we sent, or ask for another.',
  'User already registered': 'There is already a hero with that email. Try signing in.',
  'New password should be different from the old password.': 'That is the password you already had. Sign in with it, or choose another.',
};

const CODES: Record<string, string> = {
  email_address_not_authorized: 'This realm cannot send letters to that address yet. Ask whoever runs it for help.',
  email_address_invalid: 'No letters can be sent to that address. Check it for a slip of the quill.',
  otp_expired: 'That code is not right, or it has run out. Check it, or ask for another email.',
  over_email_send_rate_limit: 'Too many letters have gone out for now. Try again in an hour.',
  over_request_rate_limit: 'Too many knocks on the gate. Wait a few minutes and try again.',
};

/** Supabase errors, reworded where the original would only puzzle people. */
function check<R extends { data: unknown; error: { message: string; code?: string } | null }>(r: R): R['data'] {
  if (!r.error) return r.data;
  const { message: m, code = '' } = r.error;
  const seconds = /after (\d+) seconds?/.exec(m)?.[1];
  let said = CODES[code] ?? PLAIN[m] ?? m;
  if (seconds) said = `Another letter can go out in ${+seconds > 1 ? `${seconds} seconds` : 'a moment'}.`;
  else if (/fetch|network/i.test(m)) said = 'The realm cannot be reached right now.';
  else if (code === '42501' && /row-level security|permission denied/i.test(m)) said = 'You are not allowed to do that. You may need to sign in.';
  throw Object.assign(new Error(said), { code });
}

export class CloudRealm implements Realm {
  info = { kind: 'cloud' as const, name: 'The shared realm' };
  private db: SupabaseClient;
  private me: Session | null = null;
  private cards = new Map<string, { person: Person; at: number }>();
  private bells = new Set<() => void>();
  private bell: (() => void) | undefined;

  constructor(
    private url: string,
    private key: string,
  ) {
    this.db = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !isNative, flowType: 'pkce', storageKey: 'jaskier.auth' } });
  }

  /* ------------------------------------------------------------- account */

  private async toSession(user: { id: string; email?: string } | undefined | null): Promise<Session | null> {
    if (!user) return (this.me = null);
    if (this.me?.userId === user.id) return this.me;
    const last = await getKV<Session | null>('realm:me', null);
    const r = await this.db.from('profiles').select('username').eq('id', user.id).maybeSingle();
    if (r.error && last?.userId === user.id) return (this.me = last);
    this.me = { userId: user.id, username: (check(r) as Row | null)?.username ?? '', email: user.email };
    await setKV('realm:me', this.me);
    return this.me;
  }
  async session() {
    const { data, error } = await this.db.auth.getSession();
    // The pass has run out and there is no connection to renew it. Nobody signed out.
    if (isAuthRetryableFetchError(error)) return (this.me = await getKV<Session | null>('realm:me', null));
    return this.toSession(data.session?.user);
  }
  onSession(fn: (s: Session | null) => void) {
    const { data } = this.db.auth.onAuthStateChange((event, s) => {
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') return;
      // Querying from inside this callback can deadlock the client, so step out of it first.
      setTimeout(() => void this.toSession(s?.user).then(fn, () => fn(null)), 0);
    });
    return () => data.subscription.unsubscribe();
  }
  private home = () => (isNative ? SITE : location.href.split(/[?#]/)[0]);

  async signUp({ email, password, username, displayName }: { email: string; password: string; username: string; displayName: string }) {
    if (!(await this.usernameFree(username))) throw new Error('That name is taken. Try another.');
    const data = check(await this.db.auth.signUp({ email, password, options: { data: { username, display_name: displayName }, emailRedirectTo: this.home() } }));
    // Supabase hides whether an address exists by returning a user with no identities.
    if (data.user && data.user.identities?.length === 0) throw new Error(PLAIN['User already registered']);
    return { confirmEmail: !data.session };
  }
  async resend(email: string) {
    check(await this.db.auth.resend({ type: 'signup', email, options: { emailRedirectTo: this.home() } }));
  }
  /**
   * An address that signs up twice keeps what was typed the first time, perhaps by somebody else. The mailbox decides who
   * is right, so what comes along with the code replaces it.
   */
  async confirm({ email, password, code, username, displayName }: { email: string; password: string; code: string; username?: string; displayName?: string }) {
    const { auth } = await this.prove({ email, code }, 'email');
    if (username) check(await auth.updateUser({ data: { username, display_name: displayName } }));
    await this.setPassword(auth, password);
    await this.signIn({ email, password });
  }
  async signIn(o: { email: string; password: string }) {
    check(await this.db.auth.signInWithPassword(o));
  }
  async signOut() {
    this.bell?.();
    this.bell = undefined;
    this.me = null;
    await setKV('realm:me', null);
    await this.db.auth.signOut({ scope: 'local' });
  }
  async resetPassword(email: string) {
    check(await this.post().auth.resetPasswordForEmail(email, { redirectTo: this.home() }));
  }
  async redeem(proof: Proof, password: string) {
    const { auth, email } = await this.prove(proof, 'recovery');
    await this.setPassword(auth, password);
    return email;
  }
  private async setPassword(auth: SupabaseClient['auth'], password: string) {
    const r = await auth.updateUser({ password });
    if (r.error?.code !== 'same_password') check(r);
    await auth.signOut({ scope: 'global' });
    this.proven = undefined;
  }
  private proven?: { proof: string; auth: SupabaseClient['auth']; email: string };
  /** Trades a proof for a session that serves this one purpose. A proof works once, so the session is kept for a second try. */
  private async prove(proof: Proof, type: 'email' | 'recovery') {
    const key = JSON.stringify(proof);
    if (this.proven?.proof === key) return this.proven;
    const { auth } = this.post();
    const { user } = check(
      'access' in proof
        ? await auth.setSession({ access_token: proof.access, refresh_token: proof.refresh })
        : await auth.verifyOtp('hash' in proof ? { token_hash: proof.hash, type } : { email: proof.email, token: proof.code, type }),
    );
    return (this.proven = { proof: key, auth, email: user?.email ?? '' });
  }
  /**
   * Only for letters. Their links must work on any device, while the main client insists on the browser that asked. It
   * never becomes the signed-in hero, so nobody can be pulled into a stranger's account by following a link.
   */
  private post = () => createClient(this.url, this.key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit', storageKey: 'jaskier.post' } });
  async deleteAccount() {
    const folder = this.need().userId;
    const files = check(await this.db.storage.from('portraits').list(folder)) ?? [];
    if (files.length) check(await this.db.storage.from('portraits').remove(files.map((f) => `${folder}/${f.name}`)));
    check(await this.db.rpc('delete_account'));
    await this.signOut();
  }
  async usernameFree(name: string) {
    return check(await this.db.rpc('username_free', { name })) as boolean;
  }
  private need(): Session {
    if (!this.me) throw new Error('Sign in first.');
    return this.me;
  }

  /* -------------------------------------------------------------- people */

  /** Pictures may only come from this realm's own storage, so a profile cannot track its visitors. */
  private portrait = (x: unknown) => {
    const u = webLink(x);
    return u.startsWith(`${this.url}/storage/v1/object/public/portraits/`) || (this.url.startsWith('http://') && String(x).startsWith(`${this.url}/storage/`)) ? u || String(x) : '';
  };
  private avatar(raw: Row | undefined, seed: string): Avatar {
    if (raw?.kind === 'image' && this.portrait(raw.url)) return { kind: 'image', url: this.portrait(raw.url) };
    if (raw?.kind === 'crest' && raw.crest) return { kind: 'crest', crest: raw.crest };
    return newProfile({ id: seed }).avatar;
  }
  private toPerson(r: Row): Person {
    return { id: r.id, username: r.username, displayName: text(r.display_name, 40), xp: r.xp, avatar: this.avatar(r.card?.avatar, r.id), frame: text(r.card?.frame, 40) || undefined, title: text(r.card?.title, 40) || undefined, heroClass: text(r.card?.heroClass, 40) || undefined };
  }
  private async people(ids: string[]): Promise<(id: string) => Person> {
    const now = Date.now();
    const want = [...new Set(ids)].filter((id) => id && !((this.cards.get(id)?.at ?? 0) > now - 120e3));
    for (let i = 0; i < want.length; i += 200) {
      for (const r of check(await this.db.rpc('cards', { ids: want.slice(i, i + 200) })) as Row[]) this.cards.set(r.id, { person: this.toPerson(r), at: now });
    }
    return (id) => this.cards.get(id)?.person ?? { id, username: '', displayName: 'A hidden traveller', avatar: newProfile({ id }).avatar, xp: 0 };
  }

  private toProfile(r: Row): Profile {
    const d: Row = r.data ?? {};
    const banner: Banner = d.banner?.kind === 'image' && this.portrait(d.banner.url) ? { kind: 'image', url: this.portrait(d.banner.url) } : { kind: 'scene', id: text(d.banner?.id, 40) || 'scene-tavern' };
    const base = newProfile({ id: r.id });
    return {
      ...base,
      username: r.username,
      displayName: text(r.display_name, 40),
      title: text(d.title, 40) || undefined,
      bio: text(d.bio, 2000),
      heroClass: text(d.heroClass, 30) || 'bard',
      avatar: this.avatar(d.avatar, r.id),
      banner,
      frame: text(d.frame, 40) || undefined,
      showcases: (Array.isArray(d.showcases) ? d.showcases : []).slice(0, 12).map(
        (s: Row): Showcase => ({ id: text(s.id, 40), kind: s.kind, title: text(s.title, 80), text: text(s.text, 2000), podcasts: (Array.isArray(s.podcasts) ? s.podcasts : []).slice(0, 12).map(ref), badges: (Array.isArray(s.badges) ? s.badges : []).slice(0, 12).map(String), stats: (Array.isArray(s.stats) ? s.stats : []).slice(0, 8).map(String), reviewId: text(s.reviewId, 60) || undefined }),
      ),
      badges: (Array.isArray(d.badges) ? d.badges : []).slice(0, 400).map((b: Row) => ({ badge: text(b.badge, 60), earnedAt: Number(b.earnedAt) || 0, title: text(b.title, 200) || undefined, artwork: webLink(b.artwork) || undefined, tier: Number(b.tier) || undefined })),
      stats: { ...base.stats, ...(d.stats && typeof d.stats === 'object' ? d.stats : {}) },
      nowPlaying: d.nowPlaying ? { title: text(d.nowPlaying.title, 200), podcastTitle: text(d.nowPlaying.podcastTitle, 200), artwork: webLink(d.nowPlaying.artwork), podcast: d.nowPlaying.podcast ? ref(d.nowPlaying.podcast) : undefined, at: Number(d.nowPlaying.at) || 0 } : null,
      xp: r.xp,
      visibility: r.visibility,
      ravens: r.ravens,
      createdAt: at(r.created_at),
      updatedAt: at(r.updated_at),
    };
  }
  async profile(username: string) {
    const r = check(await this.db.from('profiles').select('*').eq('username', username.toLowerCase()).maybeSingle());
    return r ? this.toProfile(r) : null;
  }
  async publish(p: Profile) {
    const { id: _i, username: _u, displayName, xp: _x, visibility, ravens, createdAt: _c, updatedAt, npc: _n, ...data } = p;
    check(await this.db.rpc('publish_profile', { display_name: displayName || p.username, data, visibility: visibility ?? 'public', ravens: ravens ?? 'everyone', edited_at: updatedAt }));
    this.cards.delete(p.id);
  }
  async search(q: string) {
    const t = q.trim().toLowerCase().replace(/[%_\\,()]/g, '');
    if (t.length < 2) return [];
    const rows = check(await this.db.from('profiles').select('id').or(`username.ilike.${t}%,display_name.ilike.%${t}%`).limit(20)) as Row[];
    const who = await this.people(rows.map((r) => r.id));
    return rows.map((r) => who(r.id)).filter((p) => p.username);
  }
  async legends(span: 'all' | 'week') {
    const col = span === 'all' ? 'xp' : 'week_xp';
    let q = this.db.from('profiles').select(`id, score:${col}`).eq('visibility', 'public').gt(col, 0).order(col, { ascending: false }).limit(50);
    if (span === 'week') {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      q = q.eq('week_start', d.toISOString().slice(0, 10));
    }
    const rows = check(await q) as unknown as Row[];
    const who = await this.people(rows.map((r) => r.id));
    return rows.map((r) => ({ ...who(r.id), score: r.score as number }));
  }
  async upload(kind: 'avatar' | 'banner', image: Blob) {
    const folder = this.need().userId;
    const box = this.db.storage.from('portraits');
    const name = `${kind}-${Date.now()}.webp`;
    check(await box.upload(`${folder}/${name}`, image, { contentType: image.type, cacheControl: '31536000' }));
    const old = (check(await box.list(folder)) ?? []).filter((f) => f.name.startsWith(`${kind}-`) && f.name !== name);
    if (old.length) await box.remove(old.map((f) => `${folder}/${f.name}`));
    return box.getPublicUrl(`${folder}/${name}`).data.publicUrl;
  }

  async companions() {
    const me = this.need().userId;
    const rows = check(await this.db.from('companions').select('*')) as Row[];
    const other = (r: Row) => (r.requester === me ? r.addressee : r.requester);
    const who = await this.people(rows.map(other));
    return {
      friends: rows.filter((r) => r.accepted_at).map((r) => who(other(r))),
      incoming: rows.filter((r) => !r.accepted_at && r.addressee === me).map((r) => who(r.requester)),
      outgoing: rows.filter((r) => !r.accepted_at && r.requester === me).map((r) => who(r.addressee)),
    };
  }
  async befriend(id: string) {
    check(await this.db.rpc('befriend', { other: id }));
    this.ring();
  }
  async unfriend(id: string) {
    const me = this.need().userId;
    check(await this.db.from('companions').delete().or(`and(requester.eq.${me},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${me})`));
    this.ring();
  }
  async block(id: string) {
    check(await this.db.from('blocks').insert({ blocker: this.need().userId, blocked: id }));
    this.cards.delete(id);
    this.ring();
  }
  async unblock(id: string) {
    check(await this.db.from('blocks').delete().eq('blocked', id));
  }
  async blocked() {
    const rows = check(await this.db.from('blocks').select('blocked')) as Row[];
    // Blocked cards are hidden from both sides, so only a neutral entry can be shown.
    return rows.map((r) => ({ id: r.blocked as string, username: '', displayName: `Hero ${String(r.blocked).slice(0, 8)}`, avatar: newProfile({ id: r.blocked }).avatar, xp: 0 }));
  }

  async rumours(): Promise<Rumour[]> {
    if (!this.me) return [];
    const rows = check(await this.db.from('rumours').select('*').order('created_at', { ascending: false }).limit(50)) as Row[];
    const who = await this.people(rows.map((r) => r.author));
    return rows.map((r) => ({ id: r.id, author: who(r.author), kind: r.kind, text: r.body, podcast: r.podcast ?? undefined, at: at(r.created_at) }));
  }
  async announce(r: Pick<Rumour, 'kind' | 'text' | 'podcast'>) {
    if (this.me) check(await this.db.from('rumours').insert({ kind: r.kind, body: r.text.slice(0, 200), podcast: r.podcast ?? null }));
  }

  async wall(profileId: string): Promise<WallNote[]> {
    const rows = check(await this.db.from('wall_notes').select('*').eq('profile_id', profileId).order('created_at', { ascending: false }).limit(50)) as Row[];
    const who = await this.people(rows.map((r) => r.author));
    return rows.map((r) => ({ id: r.id, author: who(r.author), text: r.body, at: at(r.created_at), mine: r.author === this.me?.userId || profileId === this.me?.userId }));
  }
  async signWall(profileId: string, body: string) {
    this.need();
    check(await this.db.from('wall_notes').insert({ profile_id: profileId, body }));
  }

  /* -------------------------------------------------------------- tavern */

  private async mine(kind: CheerKind, ids: string[]): Promise<Set<string>> {
    if (!this.me || !ids.length) return new Set();
    return new Set((check(await this.db.from('cheers').select('target').eq('kind', kind).in('target', ids)) as Row[]).map((r) => r.target));
  }
  async boards() {
    const rows = check(await this.db.rpc('board_counts')) as Row[];
    const by = new Map(rows.map((r) => [r.board, r]));
    return BOARDS.map((b) => ({ ...b, threads: Number(by.get(b.id)?.threads ?? 0), lastAt: by.has(b.id) ? at(by.get(b.id)!.last_at) : undefined }));
  }
  private async toThreads(rows: Row[]): Promise<Thread[]> {
    const [who, cheered] = await Promise.all([this.people(rows.map((r) => r.author)), this.mine('thread', rows.map((r) => r.id))]);
    return rows.map((r) => ({ id: r.id, board: r.board, author: who(r.author), title: r.title, text: r.body, podcast: r.podcast ?? undefined, episode: r.episode ?? undefined, ward: r.ward, at: at(r.created_at), lastAt: at(r.last_at), replies: r.reply_count, cheers: r.cheer_count, cheered: cheered.has(r.id), mine: r.author === this.me?.userId }));
  }
  async threads({ board, podcastId, before }: { board?: string; podcastId?: string; before?: number }) {
    let q = this.db.from('threads').select('*').eq('removed', false).order('last_at', { ascending: false }).limit(40);
    if (board) q = q.eq('board', board);
    if (podcastId) q = q.eq('podcast_id', podcastId);
    if (before) q = q.lt('last_at', new Date(before).toISOString());
    return this.toThreads(check(await q) as Row[]);
  }
  async thread(id: string) {
    const row = check(await this.db.from('threads').select('*').eq('id', id).maybeSingle());
    if (!row) return null;
    const rows = check(await this.db.from('replies').select('*').eq('thread_id', id).eq('removed', false).order('created_at').limit(500)) as Row[];
    const [[thread], who, cheered] = await Promise.all([this.toThreads([row]), this.people(rows.map((r) => r.author)), this.mine('reply', rows.map((r) => r.id))]);
    return {
      thread,
      replies: rows.map((r): Reply => ({ id: r.id, thread: id, author: who(r.author), text: r.body, at: at(r.created_at), cheers: r.cheer_count, cheered: cheered.has(r.id), mine: r.author === this.me?.userId })),
    };
  }
  async openThread(t: NewThread) {
    this.need();
    const row = check(await this.db.from('threads').insert({ board: t.board, title: t.title, body: t.text, podcast: t.podcast ?? null, episode: t.episode ?? null, ward: !!t.ward }).select('id').single()) as Row;
    return row.id as string;
  }
  async reply(thread: string, body: string) {
    this.need();
    check(await this.db.from('replies').insert({ thread_id: thread, body }));
  }
  async cheer(kind: CheerKind, id: string, on: boolean) {
    this.need();
    if (on) check(await this.db.from('cheers').insert({ kind, target: id }));
    else check(await this.db.from('cheers').delete().eq('kind', kind).eq('target', id));
  }
  async removePost(kind: PostKind, id: string) {
    const table = { thread: 'threads', reply: 'replies', review: 'reviews', wall: 'wall_notes', message: '', profile: '', questline: '' }[kind];
    if (table) check(await this.db.from(table).delete().eq('id', id));
  }
  async report(kind: PostKind, target: string, reason: string) {
    this.need();
    const r = await this.db.from('reports').insert({ kind, target, reason: reason.slice(0, 500) });
    if (r.error?.code !== '23505') check(r);
  }
  /**
   * Calls back for every event on a private channel. Nothing said before the line was open is heard, so it also calls
   * back whenever the line opens, and once more after a service that was asleep has had time to wake up.
   */
  private listen(topic: string, events: string[], fn: () => void) {
    const ch = this.db.channel(topic, { config: { private: true } });
    for (const event of events) ch.on('broadcast', { event }, fn);
    let later: ReturnType<typeof setTimeout> | undefined;
    void this.db.realtime.setAuth().then(() =>
      ch.subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        fn();
        clearTimeout(later);
        later = setTimeout(fn, 10_000);
      }),
    );
    return () => {
      clearTimeout(later);
      void this.db.removeChannel(ch);
    };
  }
  watchThread(id: string, fn: () => void) {
    return this.me ? this.listen(`thread:${id}`, ['reply'], fn) : () => undefined;
  }

  async reviews({ podcastId, author }: { podcastId?: string; author?: string }): Promise<Review[]> {
    let q = this.db.from('reviews').select('*').eq('removed', false).order('cheer_count', { ascending: false }).order('created_at', { ascending: false }).limit(60);
    if (podcastId) q = q.eq('podcast_id', podcastId);
    if (author) q = q.eq('author', author);
    const rows = check(await q) as Row[];
    const [who, cheered] = await Promise.all([this.people(rows.map((r) => r.author)), this.mine('review', rows.map((r) => r.id))]);
    return rows.map((r) => ({ id: r.id, author: who(r.author), podcast: r.podcast, stars: r.stars, text: r.body, at: at(r.created_at), cheers: r.cheer_count, cheered: cheered.has(r.id), mine: r.author === this.me?.userId }));
  }
  async saveReview(podcast: PodcastRef, stars: number, body: string) {
    this.need();
    check(await this.db.from('reviews').upsert({ podcast, stars, body }, { onConflict: 'author,podcast_id' }));
  }

  private async toQuestlines(rows: Row[]): Promise<SharedQuestline[]> {
    const [who, cheered] = await Promise.all([this.people(rows.map((r) => r.author)), this.mine('questline', rows.map((r) => r.id))]);
    return rows.map((r) => ({
      id: r.id,
      author: who(r.author),
      name: text(r.name, 60),
      about: text(r.about, 2000),
      icon: text(r.icon, 40),
      shows: (r.shows as Row[]).map((s) => ({ podcast: ref(s.podcast), note: text(s.note, 400) || undefined })),
      visibility: r.visibility,
      at: at(r.updated_at),
      cheers: r.cheer_count,
      cheered: cheered.has(r.id),
      mine: r.author === this.me?.userId,
    }));
  }
  async questlines({ author, podcastId }: { author?: string; podcastId?: string }) {
    let q = this.db.from('questlines').select('*').eq('removed', false).gt('show_count', 0).order('cheer_count', { ascending: false }).order('updated_at', { ascending: false }).limit(40);
    if (author) q = q.eq('author', author);
    else q = q.gt('show_count', 1);
    if (podcastId) q = q.contains('show_ids', [podcastId]);
    return this.toQuestlines(check(await q) as Row[]);
  }
  async questline(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = check(await this.db.from('questlines').select('*').eq('id', id).maybeSingle());
    return row ? (await this.toQuestlines([row]))[0] : null;
  }

  /* -------------------------------------------------------------- ravens */

  async conversations(): Promise<Conversation[]> {
    if (!this.me) return [];
    const rows = check(await this.db.rpc('my_conversations')) as Row[];
    const who = await this.people(rows.flatMap((r) => r.members as string[]));
    const me = this.me.userId;
    return rows.map((r) => ({ id: r.id, name: r.name ?? undefined, members: (r.members as string[]).map(who), last: r.last_body ? { text: r.last_body, at: at(r.last_at), mine: r.last_author === me } : undefined, unread: Number(r.unread) }));
  }
  async messages(conversation: string): Promise<Message[]> {
    const rows = (check(await this.db.from('messages').select('*').eq('conversation_id', conversation).order('created_at', { ascending: false }).limit(200)) as Row[]).reverse();
    const who = await this.people(rows.map((r) => r.author));
    return rows.map((r) => ({ id: r.id, conversation, author: who(r.author), text: r.body, at: at(r.created_at), mine: r.author === this.me?.userId }));
  }
  async send(conversation: string, body: string) {
    this.need();
    check(await this.db.from('messages').insert({ conversation_id: conversation, body }));
  }
  async converse(people: string[], name?: string) {
    this.need();
    return check(await this.db.rpc('start_conversation', { people, title: name ?? null })) as string;
  }
  async markRead(conversation: string) {
    if (!this.me) return;
    check(await this.db.from('conversation_members').update({ read_at: new Date().toISOString() }).eq('conversation_id', conversation).eq('user_id', this.me.userId));
    this.ring();
  }
  ring() {
    this.bells.forEach((fn) => fn());
  }
  watchRavens(fn: () => void) {
    this.bells.add(fn);
    if (this.me && !this.bell) {
      this.bell = this.listen(`hero:${this.me.userId}`, ['raven', 'companion'], () => this.ring());
    }
    return () => this.bells.delete(fn);
  }

  async camp(conversation: string, on: { state: (s: CampState) => void; people: (names: string[]) => void }): Promise<Camp> {
    const me = this.need();
    const name = (await this.people([me.userId]))(me.userId).displayName;
    const ch = this.db.channel(`camp:${conversation}`, { config: { private: true, presence: { key: me.userId }, broadcast: { self: false } } });
    ch.on('broadcast', { event: 'state' }, (m) => on.state(m.payload as CampState)).on('presence', { event: 'sync' }, () =>
      on.people(Object.values(ch.presenceState<{ name: string }>()).map((p) => text(p[0]?.name, 40))),
    );
    await this.db.realtime.setAuth();
    await new Promise<void>((ok, fail) => {
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') void ch.track({ name }).then(() => ok());
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') fail(new Error('The campfire would not light. Try again.'));
      });
    });
    return { tell: (s) => void ch.send({ type: 'broadcast', event: 'state', payload: s }), leave: () => void this.db.removeChannel(ch) };
  }

  /* ---------------------------------------------------------------- sync */

  async push(rows: SyncRow[]) {
    check(await this.db.rpc('push_rows', { rows }));
  }
  async pull(cursor: number) {
    const LIMIT = 500;
    const rows = check(await this.db.from('sync_rows').select('collection, id, data, updated_at, seq').gt('seq', cursor).order('seq').limit(LIMIT)) as Row[];
    return {
      rows: rows.map((r): SyncRow => ({ collection: r.collection, id: r.id, data: r.data, updatedAt: Number(r.updated_at) })),
      cursor: rows.length ? Number(rows.at(-1)!.seq) : cursor,
      more: rows.length === LIMIT,
    };
  }
  async feedText(url: string) {
    const r = await fetch(`${this.url}/functions/v1/feed?url=${encodeURIComponent(url)}`, { headers: { apikey: this.key }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('The realm could not fetch that feed.');
    return r.text();
  }
}
