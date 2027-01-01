import { newProfile, setProfile, useHero } from '../game/engine';
import { standing } from '../game/ranks';
import { computeStats } from '../game/stats';
import { db, getKV, type RealmRow, setKV } from '../lib/db';
import { loadCatalog, SITE } from '../lib/directory';
import { type HouseList, houseLists } from '../lib/questlines';
import { recommend } from '../lib/recs';
import type { PodcastRef, Profile } from '../lib/types';
import { shuffle, uid } from '../lib/util';
import { NPCS, npcAnswer, THREADS } from './npcs';
import { BOARDS, type Conversation, type Message, type NewThread, type Person, type PostKind, type Realm, type Reply, type Review, type Rumour, type Session, type SharedQuestline, type Thread, type WallNote } from './types';

/**
 * A complete realm that lives on this device. Anything written here is visible to nobody else,
 * and the pages say so. It exists so every feature can be tried without a server.
 */

type Kind = 'thread' | 'reply' | 'message' | 'conversation' | 'review' | 'wall' | 'rumour';
type Stored<T> = Omit<T, 'author' | 'mine' | 'cheered' | 'cheers' | 'replies' | 'members' | 'last' | 'unread'> & { by: string; cheers?: number; members?: string[]; readAt?: number };

const put = (kind: Kind, id: string, parent: string | undefined, at: number, data: unknown) => db.realm.put({ id, kind, parent: parent ?? '', at, data });
const list = async <T>(kind: Kind, parent?: string): Promise<{ row: RealmRow; data: Stored<T> }[]> => {
  const rows = parent === undefined ? await db.realm.where('kind').equals(kind).toArray() : await db.realm.where('[kind+parent]').equals([kind, parent]).toArray();
  return rows.map((row) => ({ row, data: row.data as Stored<T> }));
};
const wait = (lo: number, hi: number) => new Promise((r) => setTimeout(r, lo + Math.random() * (hi - lo)));

const npcPerson = (n: (typeof NPCS)[number]): Person => ({ id: n.id, username: n.username, displayName: n.displayName, avatar: n.avatar, frame: n.frame, title: n.title, heroClass: n.heroClass, xp: n.xp, npc: true });

export function personOf(p: Profile): Person {
  return { id: p.id, username: p.username, displayName: p.displayName, avatar: p.avatar, frame: p.frame, title: p.title, heroClass: p.heroClass, xp: p.xp, npc: p.npc };
}

export class PracticeRealm implements Realm {
  info = { kind: 'practice' as const, name: 'Practice realm' };
  private listeners = new Set<(s: Session | null) => void>();
  private bells = new Set<() => void>();
  private threadBells = new Map<string, Set<() => void>>();
  private seeding: Promise<void> | undefined;

  /* ------------------------------------------------------------- account */

  async session(): Promise<Session | null> {
    const on = await getKV('practice:signedIn', false);
    const p = useHero.getState().profile;
    return on && p ? { userId: p.id, username: p.username } : null;
  }
  onSession(fn: (s: Session | null) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private async announceSession() {
    const s = await this.session();
    this.listeners.forEach((fn) => fn(s));
  }
  async signUp({ username, displayName }: { username: string; displayName: string }) {
    if (!(await this.usernameFree(username))) throw new Error('That name is already carved into a table here.');
    await setProfile({ ...(useHero.getState().profile ?? newProfile()), username, displayName });
    await setKV('practice:signedIn', true);
    await this.announceSession();
    return { confirmEmail: false };
  }
  async signIn() {
    if (!useHero.getState().profile) throw new Error('No hero has been registered on this device yet.');
    await setKV('practice:signedIn', true);
    await this.announceSession();
  }
  async signOut() {
    await setKV('practice:signedIn', false);
    await this.announceSession();
  }
  private async noLetters(): Promise<never> {
    throw new Error('The practice realm keeps no passwords and sends no letters.');
  }
  resend = this.noLetters;
  confirm = this.noLetters;
  resetPassword = this.noLetters;
  redeem = this.noLetters;
  async deleteAccount() {
    await db.realm.clear();
    await setKV('practice:signedIn', false);
    this.seeding = undefined;
    await setKV('practice:seeded', false);
    await this.announceSession();
  }
  async usernameFree(name: string) {
    return !NPCS.some((n) => n.username === name.toLowerCase());
  }

  /* -------------------------------------------------------------- people */

  private me(): Person {
    const p = useHero.getState().profile ?? newProfile({ id: 'guest' });
    return { ...personOf(p), xp: useHero.getState().xp };
  }
  private who(id: string): Person {
    const npc = NPCS.find((n) => n.id === id);
    return npc ? npcPerson(npc) : this.me();
  }
  private isMe = (id: string) => !id.startsWith('npc-');

  async profile(username: string): Promise<Profile | null> {
    const n = NPCS.find((x) => x.username === username.toLowerCase());
    if (!n) {
      const p = useHero.getState().profile;
      return p && p.username === username ? p : null;
    }
    const s = standing(n.xp);
    const seconds = (n.xp / 760) * 3600;
    const shelf = (await loadCatalog()).shows.filter((x) => x.tags?.some((t) => n.likes.includes(t)));
    const podcasts = shuffle(shelf, () => 0.37).slice(0, 6).map((x): PodcastRef => ({ id: x.id!, title: x.title, author: x.author, artwork: x.artwork, feedUrl: x.feedUrl!, appleId: x.appleId }));
    return {
      ...newProfile({ id: n.id }),
      ...n,
      npc: true,
      createdAt: Date.now() - 400 * 86400e3,
      updatedAt: Date.now(),
      showcases: [
        { id: 'a', kind: 'ballad', title: 'Overheard at the bar', text: n.lines[1] },
        { id: 'b', kind: 'shelf', title: 'On my shelf', podcasts },
        { id: 'c', kind: 'stats', stats: ['hours', 'episodes', 'shows', 'streak'] },
      ],
      badges: [],
      stats: { seconds, episodes: Math.round(seconds / 2100), shows: Math.round(s.level / 7), accepted: 20 + s.level, streak: s.level % 23, bestStreak: s.level + 9, reviews: 0, bounties: s.level * 6, topGenres: n.likes },
    };
  }
  async publish() {}
  async search(q: string) {
    const t = q.toLowerCase();
    return NPCS.filter((n) => n.username.includes(t) || n.displayName.toLowerCase().includes(t)).map(npcPerson);
  }
  async legends(span: 'all' | 'week') {
    const mine = useHero.getState().xp;
    const rows = NPCS.map((n) => ({ ...npcPerson(n), score: span === 'all' ? n.xp : Math.round(n.xp / 90) % 9000 }));
    const week = span === 'all' ? mine : (await db.ledger.where('at').above(Date.now() - 7 * 86400e3).toArray()).reduce((t, l) => t + (l.deleted ? 0 : l.xp), 0);
    return [...rows, { ...this.me(), score: week }].sort((a, b) => b.score - a.score);
  }
  async upload(_kind: 'avatar' | 'banner', image: Blob) {
    return new Promise<string>((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => fail(new Error('That picture could not be read.'));
      r.readAsDataURL(image);
    });
  }

  async companions() {
    const ids = await getKV<string[]>('practice:friends', []);
    return { friends: ids.map((id) => this.who(id)), incoming: ids.includes('npc-pim') ? [] : [this.who('npc-pim')], outgoing: [] };
  }
  async befriend(id: string) {
    const ids = await getKV<string[]>('practice:friends', []);
    if (!ids.includes(id)) await setKV('practice:friends', [...ids, id]);
    this.ring();
  }
  async unfriend(id: string) {
    await setKV('practice:friends', (await getKV<string[]>('practice:friends', [])).filter((x) => x !== id));
    this.ring();
  }
  async block(id: string) {
    await this.unfriend(id);
    await setKV('practice:blocked', [...new Set([...(await getKV<string[]>('practice:blocked', [])), id])]);
  }
  async unblock(id: string) {
    await setKV('practice:blocked', (await getKV<string[]>('practice:blocked', [])).filter((x) => x !== id));
  }
  async blocked() {
    return (await getKV<string[]>('practice:blocked', [])).map((id) => this.who(id));
  }
  private async hidden() {
    return new Set(await getKV<string[]>('practice:blocked', []));
  }

  async rumours() {
    await this.seed();
    const hidden = await this.hidden();
    return (await list<Rumour>('rumour'))
      .filter((r) => !hidden.has(r.data.by))
      .map((r) => ({ ...(r.data as unknown as Rumour), author: this.who(r.data.by) }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 40);
  }
  async announce(r: Pick<Rumour, 'kind' | 'text' | 'podcast'>) {
    const id = uid();
    await put('rumour', id, undefined, Date.now(), { ...r, id, by: this.me().id, at: Date.now() });
  }

  async wall(profileId: string) {
    await this.seed();
    return (await list<WallNote>('wall', profileId)).map((r) => ({ ...(r.data as unknown as WallNote), author: this.who(r.data.by), mine: this.isMe(r.data.by) })).sort((a, b) => b.at - a.at);
  }
  async signWall(profileId: string, text: string) {
    const id = uid();
    await put('wall', id, profileId, Date.now(), { id, by: this.me().id, text, at: Date.now() });
  }

  /* -------------------------------------------------------------- tavern */

  private seed(): Promise<void> {
    this.seeding ??= (async () => {
      if (await getKV('practice:seeded', false)) return;
      const shows = (await loadCatalog()).shows;
      const now = Date.now();
      for (const [n, t] of THREADS.entries()) {
        const id = `seed-${n}`;
        const at = now - t.hoursAgo * 3600e3;
        const s = t.show ? shows.find((x) => x.appleId === t.show) : undefined;
        const podcast = s && { id: s.id, title: s.title, author: s.author, artwork: s.artwork, feedUrl: s.feedUrl, appleId: s.appleId };
        await put('thread', id, t.board, at, { id, board: t.board, by: t.by, title: t.title, text: t.text, podcast, ward: !!t.ward, at, cheers: t.cheers });
        for (const [k, [by, text]] of t.replies.entries()) {
          const when = at + ((k + 1) * (now - at)) / (t.replies.length + 1.5);
          await put('reply', `${id}-${k}`, id, when, { id: `${id}-${k}`, thread: id, by, text, at: when, cheers: (k * 3 + n) % 7 });
        }
      }
      const gossip: [string, Rumour['kind'], string, number][] = [
        ['npc-tam', 'rank', 'was given a porcelain tag and has not stopped polishing it', 3],
        ['npc-sable', 'festival', "finished every quest of Midwinter's Feast", 11],
        ['npc-orsa', 'rank', 'was promoted to Gold', 28],
        ['npc-pim', 'badge', 'earned the badge Natural one, twice', 40],
      ];
      for (const [by, kind, text, h] of gossip) await put('rumour', `seed-${by}-${kind}`, undefined, now - h * 3600e3, { id: `seed-${by}-${kind}`, by, kind, text, at: now - h * 3600e3 });
      await setKV('practice:seeded', shows.length > 0);
    })().finally(() => (this.seeding = undefined));
    return this.seeding;
  }

  private async cheersFor(id: string, base = 0) {
    const mine = (await getKV<string[]>('practice:cheers', [])).includes(id);
    return { cheers: base + (mine ? 1 : 0), cheered: mine };
  }
  private async toThread(r: { data: Stored<Thread> }): Promise<Thread> {
    const { by, ...d } = r.data;
    const replies = await list<Reply>('reply', d.id);
    return { ...d, author: this.who(by), mine: this.isMe(by), replies: replies.length, lastAt: Math.max(d.at, ...replies.map((x) => x.row.at)), ...(await this.cheersFor(d.id, d.cheers)) };
  }

  async boards() {
    await this.seed();
    const all = await this.threads({});
    return BOARDS.map((b) => {
      const mine = all.filter((t) => t.board === b.id);
      return { ...b, threads: mine.length, lastAt: mine.reduce((m, t) => Math.max(m, t.lastAt), 0) || undefined };
    });
  }
  async threads({ board, podcastId }: { board?: string; podcastId?: string }) {
    await this.seed();
    const hidden = await this.hidden();
    const rows = (await list<Thread>('thread', board)).filter((r) => !hidden.has(r.data.by) && (!podcastId || r.data.podcast?.id === podcastId));
    return (await Promise.all(rows.map((r) => this.toThread(r)))).sort((a, b) => b.lastAt - a.lastAt);
  }
  async thread(id: string) {
    await this.seed();
    const row = await db.realm.get(id);
    if (row?.kind !== 'thread') return null;
    const hidden = await this.hidden();
    const replies = (await list<Reply>('reply', id)).filter((r) => !hidden.has(r.data.by)).sort((a, b) => a.row.at - b.row.at);
    return {
      thread: await this.toThread({ data: row.data as Stored<Thread> }),
      replies: await Promise.all(replies.map(async ({ data: { by, ...d } }) => ({ ...d, author: this.who(by), mine: this.isMe(by), ...(await this.cheersFor(d.id, d.cheers)) }) as Reply)),
    };
  }
  async openThread(t: NewThread) {
    const id = uid();
    const at = Date.now();
    await put('thread', id, t.board, at, { ...t, ward: !!t.ward, id, by: this.me().id, at });
    void this.regularReplies(id, t.text);
    return id;
  }
  async reply(thread: string, text: string) {
    const id = uid();
    await put('reply', id, thread, Date.now(), { id, thread, by: this.me().id, text, at: Date.now() });
    this.ringThread(thread);
    if (Math.random() > 0.45) void this.regularReplies(thread, text);
  }
  private async regularReplies(thread: string, text: string) {
    await wait(2600, 7000);
    const npc = NPCS[Math.floor(Math.random() * NPCS.length)];
    const id = uid();
    await put('reply', id, thread, Date.now(), { id, thread, by: npc.id, text: npcAnswer(npc.id, text, await this.context(npc.id)), at: Date.now() });
    this.ringThread(thread);
  }
  async cheer(_kind: string, id: string, on: boolean) {
    const all = new Set(await getKV<string[]>('practice:cheers', []));
    if (on) all.add(id);
    else all.delete(id);
    await setKV('practice:cheers', [...all]);
  }
  async removePost(_kind: PostKind, id: string) {
    await db.realm.delete(id);
  }
  async report() {}
  watchThread(id: string, fn: () => void) {
    const set = this.threadBells.get(id) ?? new Set();
    set.add(fn);
    this.threadBells.set(id, set);
    return () => set.delete(fn);
  }
  private ringThread(id: string) {
    this.threadBells.get(id)?.forEach((fn) => fn());
  }

  async reviews({ podcastId, author }: { podcastId?: string; author?: string }) {
    if (author && !this.isMe(author)) return [];
    return (await list<Review>('review', podcastId))
      .map(({ data: { by, ...d } }) => ({ ...d, author: this.who(by), mine: this.isMe(by), cheers: 0, cheered: false }) as Review)
      .sort((a, b) => b.at - a.at);
  }
  async saveReview(podcast: PodcastRef, stars: number, text: string) {
    const id = `review-${podcast.id}`;
    await put('review', id, podcast.id, Date.now(), { id, by: this.me().id, podcast, stars, text, at: Date.now() });
  }

  /** The regulars have made a few, and whatever the hero lets others see is on the wall as well. */
  private async wallOfQuestlines(): Promise<SharedQuestline[]> {
    const hosts = ['npc-orsa', 'npc-sable', 'npc-pim', 'npc-tam'];
    const house = houseLists((await loadCatalog()).shows).map((q: HouseList, i) => ({ ...q, by: hosts[i % hosts.length], visibility: 'public' as const, at: Date.now() - (i + 2) * 86400e3 * 3, cheers: 9 - i * 2 }));
    const own = (await db.questlines.toArray()).filter((q) => !q.deleted && q.visibility !== 'private').map((q) => ({ ...q, by: this.me().id, at: q.updatedAt, cheers: 0 }));
    const hidden = await this.hidden();
    return Promise.all(
      [...own, ...house]
        .filter((q) => !hidden.has(q.by))
        .map(async ({ by, cheers, ...q }) => ({ id: q.id, name: q.name, about: q.about, icon: q.icon, shows: q.shows, visibility: q.visibility, at: q.at, author: this.who(by), mine: this.isMe(by), ...(await this.cheersFor(q.id, cheers)) })),
    );
  }
  async questlines({ author, podcastId }: { author?: string; podcastId?: string }) {
    return (await this.wallOfQuestlines()).filter((q) => q.shows.length && (!author || (this.isMe(author) ? q.mine : q.author.id === author)) && (!podcastId || q.shows.some((s) => s.podcast.id === podcastId)));
  }
  async questline(id: string) {
    return (await this.wallOfQuestlines()).find((q) => q.id === id) ?? null;
  }

  /* -------------------------------------------------------------- ravens */

  async conversations(): Promise<Conversation[]> {
    const rows = await list<Conversation>('conversation');
    const out = await Promise.all(
      rows.map(async ({ data }) => {
        const msgs = (await list<Message>('message', data.id)).sort((a, b) => a.row.at - b.row.at);
        const last = msgs.at(-1)?.data;
        return {
          id: data.id,
          name: data.name,
          members: (data.members ?? []).map((m) => this.who(m)),
          last: last && { text: last.text, at: last.at, mine: this.isMe(last.by) },
          unread: msgs.filter((m) => m.row.at > (data.readAt ?? 0) && !this.isMe(m.data.by)).length,
        };
      }),
    );
    return out.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
  }
  async messages(conversation: string): Promise<Message[]> {
    return (await list<Message>('message', conversation)).sort((a, b) => a.row.at - b.row.at).map(({ data: { by, ...d } }) => ({ ...d, author: this.who(by), mine: this.isMe(by) }) as Message);
  }
  async send(conversation: string, text: string) {
    const id = uid();
    await put('message', id, conversation, Date.now(), { id, conversation, by: this.me().id, text, at: Date.now() });
    this.ring();
    void this.answer(conversation, text);
  }
  private async context(npcId: string) {
    const h = useHero.getState();
    const last = await db.states.orderBy('lastPlayedAt').last();
    const shows = (await loadCatalog()).shows;
    const likes = NPCS.find((n) => n.id === npcId)?.likes ?? [];
    const options = recommend([{ show: { title: '', author: '', description: '', tags: likes, genres: [] } }], shows, { limit: 12, jitter: uid() });
    const pick = options[Math.floor(Math.random() * options.length)]?.show;
    return {
      name: h.profile?.displayName ?? 'traveller',
      rank: h.standing.rank.name,
      lastShow: last?.track.podcastTitle,
      streak: (await computeStats()).streak,
      suggestion: pick && { title: pick.title, link: `${SITE}#/podcast/${pick.ref}` },
    };
  }
  private async answer(conversation: string, text: string) {
    const row = await db.realm.get(conversation);
    const members = ((row?.data as { members?: string[] } | undefined)?.members ?? []).filter((m) => m.startsWith('npc-'));
    const npc = members[Math.floor(Math.random() * members.length)];
    if (!npc) return;
    await wait(1100, 3200);
    const id = uid();
    await put('message', id, conversation, Date.now(), { id, conversation, by: npc, text: npcAnswer(npc, text, await this.context(npc)), at: Date.now() });
    this.ring();
  }
  async converse(people: string[], name?: string) {
    const members = [this.me().id, ...people];
    const same = (await list<Conversation>('conversation')).find(({ data }) => data.members?.length === members.length && members.every((m) => data.members!.includes(m)));
    if (same) return same.data.id;
    const id = uid();
    await put('conversation', id, undefined, Date.now(), { id, name, members, readAt: Date.now() });
    return id;
  }
  async markRead(conversation: string) {
    const row = await db.realm.get(conversation);
    if (row) await db.realm.put({ ...row, data: { ...(row.data as object), readAt: Date.now() } });
    this.ring();
  }
  watchRavens(fn: () => void) {
    this.bells.add(fn);
    return () => this.bells.delete(fn);
  }
  ring() {
    this.bells.forEach((fn) => fn());
  }
}
