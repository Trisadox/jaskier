// Checks the realm's security rules and sync against a running Supabase stack.
//   npx supabase start && npm run test:realm
// Uses REALM_URL, REALM_KEY and REALM_SECRET when all are set, otherwise asks the local CLI.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { letterTo } from './mailbox.ts';

let { REALM_URL: url, REALM_KEY: key, REALM_SECRET: secret } = process.env;
const local = !url || !key || !secret;
if (local) {
  const s = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  url = s.API_URL;
  key = s.PUBLISHABLE_KEY ?? s.ANON_KEY;
  secret = s.SECRET_KEY ?? s.SERVICE_ROLE_KEY;
}

const office = createClient(url, secret, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const client = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const ok = (r) => {
  assert.equal(r.error, null, r.error?.message);
  return r.data;
};
/** Row level security hides or refuses; either way nothing may come back or change. */
const refused = (r) => assert.ok(r.error || !r.data || (Array.isArray(r.data) && !r.data.length), `expected refusal, got ${JSON.stringify(r.data)}`);

/** Made by the office and confirmed at once, so that no letter goes out to an address that does not exist. */
async function hero(name) {
  const c = client();
  const who = { email: `${name}.${run}@example.com`, password: 'correct horse battery' };
  const { user } = ok(await office.auth.admin.createUser({ ...who, email_confirm: true, user_metadata: { username: `${name}_${run}`.slice(0, 20), display_name: name } }));
  ok(await c.auth.signInWithPassword(who));
  await c.realtime.setAuth();
  return Object.assign(c, { id: user.id, name });
}

let passed = 0;
const failures = [];
async function test(title, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${title}`);
  } catch (e) {
    failures.push(title);
    console.log(`FAIL  ${title}\n      ${e.message}`);
  }
}

const [ana, bo, cy] = await Promise.all(['ana', 'bo', 'cy'].map(hero));
const anon = client();
const ref = { id: 'show-1', title: 'The Lute', author: 'Bard', artwork: '', feedUrl: 'https://example.com/f.xml' };

await test('signing up creates a profile with the chosen name, and names are unique', async () => {
  assert.equal(ok(await ana.from('profiles').select('username').eq('id', ana.id).single()).username, `ana_${run}`.slice(0, 20));
  assert.equal(ok(await anon.rpc('username_free', { name: `ANA_${run}` })), false);
  assert.equal(ok(await anon.rpc('username_free', { name: 'no spaces' })), false);
  assert.equal(ok(await anon.rpc('username_free', { name: `new_${run}` })), true);
});

if (local)
  await test('an address has to be confirmed first, and until then the name stays free', async () => {
    const email = `dov.${run}@example.com`;
    const nameOf = async (id) => ok(await office.from('profiles').select('username, display_name').eq('id', id))[0];
    const dov = client();
    // Somebody else was there first, with the wrong address.
    const { user, session } = ok(await client().auth.signUp({ email, password: 'not the right one', options: { data: { username: `rude_${run}`, display_name: 'Rude' } } }));
    assert.equal(session, null);
    assert.equal((await client().auth.signInWithPassword({ email, password: 'not the right one' })).error?.code, 'email_not_confirmed');
    assert.equal(await nameOf(user.id), undefined);
    assert.equal(ok(await anon.rpc('username_free', { name: `rude_${run}` })), true);
    const { code } = await letterTo(email);
    assert.equal((await dov.auth.verifyOtp({ email, token: code === '12345678' ? '87654321' : '12345678', type: 'email' })).error?.code, 'otp_expired');
    ok(await dov.auth.verifyOtp({ email, token: code, type: 'email' }));
    assert.equal((await nameOf(user.id)).username, `rude_${run}`);
    // The owner's own names win, until the page has been edited.
    ok(await dov.auth.updateUser({ data: { username: `dov_${run}`, display_name: 'Dov' } }));
    assert.deepEqual(await nameOf(user.id), { username: `dov_${run}`, display_name: 'Dov' });
    ok(await dov.auth.updateUser({ data: { username: `ana_${run}` } }));
    assert.match((await nameOf(user.id)).username, /^ana_.+_.{4}$/, 'a taken name must not be handed out twice');
    ok(await dov.rpc('publish_profile', { display_name: 'Dov', data: {}, visibility: 'public', ravens: 'everyone', edited_at: 1000 }));
    const kept = await nameOf(user.id);
    ok(await dov.auth.updateUser({ data: { username: `late_${run}` } }));
    assert.deepEqual(await nameOf(user.id), kept);
  });

await test('nobody can write a profile, XP or moderator row directly', async () => {
  refused(await ana.from('profiles').update({ xp: 999999 }).eq('id', ana.id).select());
  refused(await ana.from('profiles').update({ display_name: 'hacked' }).eq('id', bo.id).select());
  refused(await ana.from('moderators').insert({ user_id: ana.id }).select());
  refused(await ana.rpc('tally', { hero: ana.id }));
});

const row = (collection, id, data, updatedAt = Date.now()) => ({ collection, id, data: { id, ...data }, updatedAt });
const today = new Date().toISOString().slice(0, 10);

await test('sync keeps the newest edit, pages by cursor and stays private', async () => {
  ok(await ana.rpc('push_rows', { rows: [row('states', 'e1', { position: 10 }, 1000), row('states', 'e2', { position: 5 }, 1000)] }));
  const first = ok(await ana.from('sync_rows').select('*').gt('seq', 0).order('seq'));
  assert.equal(first.length, 2);
  assert.equal(ok(await ana.rpc('push_rows', { rows: [row('states', 'e1', { position: 3 }, 900)] })), 0);
  assert.equal(ok(await ana.rpc('push_rows', { rows: [row('states', 'e1', { position: 99 }, 2000)] })), 1);
  const later = ok(await ana.from('sync_rows').select('*').gt('seq', first.at(-1).seq).order('seq'));
  assert.deepEqual(later.map((r) => [r.id, r.data.position]), [['e1', 99]]);
  refused(await bo.from('sync_rows').select('*').eq('user_id', ana.id));
  refused(await anon.from('sync_rows').select('*'));
  refused(await bo.from('sync_rows').insert({ user_id: ana.id, collection: 'states', id: 'x', data: {}, updated_at: 1 }).select());
  refused(await anon.rpc('push_rows', { rows: [] }));
});

await test('XP is counted by the server, with a ceiling on impossible claims', async () => {
  ok(
    await ana.rpc('push_rows', {
      rows: [
        row('ledger', `listen:${today}:d`, { kind: 'listen', day: today, xp: 300 }),
        row('ledger', 'chapter:1', { kind: 'episode', day: today, xp: 120 }),
        row('ledger', 'cheat', { kind: 'badge', day: today, xp: 99999999 }),
        row('ledger', 'cheat2', { kind: 'made-up', day: today, xp: 5000 }),
        row('ledger', 'cheat3', { kind: 'listen', day: '2099-01-01', xp: 5000 }),
        row('ledger', 'gone', { kind: 'episode', day: today, xp: 100, deleted: true }),
      ],
    }),
  );
  const p = ok(await ana.rpc('publish_profile', { display_name: 'Ana', data: { bio: 'hello', xp: 5 }, visibility: 'public', ravens: 'everyone', edited_at: 2000 }));
  assert.equal(p.xp, 300 + 120 + 3000);
  assert.equal(ok(await anon.from('profiles').select('xp, data').eq('id', ana.id).single()).data.bio, 'hello');
});

await test('a device that missed an edit cannot bring the old profile back', async () => {
  const publish = async (bio, edited_at) => ok(await ana.rpc('publish_profile', { display_name: 'Ana', data: { bio }, visibility: 'public', ravens: 'everyone', edited_at })).data.bio;
  assert.equal(await publish('stale', 1000), 'hello');
  assert.equal(await publish('newer', 3000), 'newer');
  assert.equal(await publish('same edit, fresh numbers', 3000), 'same edit, fresh numbers');
});

let thread;
await test('anyone can read the tavern, only heroes can post, and only as themselves', async () => {
  refused(await anon.from('threads').insert({ board: 'hearth', title: 'Hi there', body: 'x' }).select());
  refused(await ana.from('threads').insert({ board: 'hearth', title: 'As Bo', body: 'x', author: bo.id }).select());
  refused(await ana.from('threads').insert({ board: 'hearth', title: 'Famous', body: 'x', cheer_count: 500 }).select());
  thread = ok(await ana.from('threads').insert({ board: 'tales', title: 'Hear this', body: 'It is good', podcast: ref }).select('*').single());
  assert.equal(thread.podcast_id, 'show-1');
  assert.equal(ok(await anon.from('threads').select('id').eq('id', thread.id)).length, 1);
});

await test('replies and cheers are counted, and cannot be faked or removed by others', async () => {
  const reply = ok(await bo.from('replies').insert({ thread_id: thread.id, body: 'Agreed' }).select('*').single());
  ok(await bo.from('cheers').insert({ kind: 'thread', target: thread.id }));
  assert.ok((await bo.from('cheers').insert({ kind: 'thread', target: thread.id })).error);
  let t = ok(await anon.from('threads').select('*').eq('id', thread.id).single());
  assert.deepEqual([t.reply_count, t.cheer_count], [1, 1]);
  refused(await ana.from('replies').delete().eq('id', reply.id).select());
  refused(await bo.from('threads').update({ removed: true }).eq('id', thread.id).select());
  ok(await bo.from('cheers').delete().eq('kind', 'thread').eq('target', thread.id));
  ok(await bo.from('replies').delete().eq('id', reply.id));
  t = ok(await anon.from('threads').select('*').eq('id', thread.id).single());
  assert.deepEqual([t.reply_count, t.cheer_count], [0, 0]);
});

await test('one review per hero and show, revisable only by its author', async () => {
  const r = ok(await bo.from('reviews').upsert({ podcast: ref, stars: 4, body: 'Fine' }, { onConflict: 'author,podcast_id' }).select('*').single());
  ok(await bo.from('reviews').upsert({ podcast: ref, stars: 5, body: 'Better' }, { onConflict: 'author,podcast_id' }));
  const all = ok(await anon.from('reviews').select('*').eq('podcast_id', 'show-1').eq('author', bo.id));
  assert.deepEqual(all.map((x) => x.stars), [5]);
  refused(await ana.from('reviews').update({ stars: 1 }).eq('id', r.id).select());
  refused(await bo.from('reviews').update({ removed: false, stars: 9 }).eq('id', r.id).select());
});

await test('companions need both sides to agree, and rumours reach only companions', async () => {
  assert.equal(ok(await ana.rpc('befriend', { other: bo.id })), 'asked');
  ok(await ana.from('rumours').insert({ kind: 'rank', body: 'was promoted' }));
  assert.equal(ok(await bo.from('rumours').select('*').eq('author', ana.id)).length, 0);
  refused(await ana.from('companions').update({ accepted_at: new Date().toISOString() }).eq('requester', ana.id).select());
  assert.equal(ok(await bo.rpc('befriend', { other: ana.id })), 'accepted');
  assert.equal(ok(await bo.from('rumours').select('*').eq('author', ana.id)).length, 1);
  assert.equal(ok(await cy.from('rumours').select('*').eq('author', ana.id)).length, 0);
});

const list = randomUUID();
const questline = (over = {}) => row('questlines', list, { name: 'For foggy nights', about: 'Mind the stairs.', icon: 'campfire', visibility: 'public', shows: [{ podcast: ref, note: 'Start here' }], ...over });
const seenBy = async (c) => ok(await c.from('questlines').select('name, show_ids, cheer_count').eq('id', list))[0];

await test('a questline is shown to whom its owner says, and to nobody else', async () => {
  ok(await ana.rpc('push_rows', { rows: [questline()] }));
  assert.deepEqual(await seenBy(anon), { name: 'For foggy nights', show_ids: ['show-1'], cheer_count: 0 });
  ok(await ana.rpc('push_rows', { rows: [questline({ visibility: 'companions', name: 'For friends' })] }));
  assert.deepEqual([await seenBy(anon), await seenBy(cy)], [undefined, undefined]);
  assert.equal((await seenBy(bo)).name, 'For friends');
  for (const hidden of [{ visibility: 'private' }, { deleted: true }, { visibility: 'nonsense' }]) {
    ok(await ana.rpc('push_rows', { rows: [questline()] }));
    assert.ok(await seenBy(anon));
    ok(await ana.rpc('push_rows', { rows: [questline(hidden)] }));
    assert.deepEqual([await seenBy(anon), await seenBy(bo), await seenBy(ana)], [undefined, undefined, undefined]);
  }
  ok(await ana.rpc('push_rows', { rows: [questline()] }));
});

await test('a questline can only be changed by its owner, and only by syncing', async () => {
  ok(await cy.rpc('push_rows', { rows: [questline({ name: 'Mine now' })] }));
  ok(await cy.rpc('push_rows', { rows: [questline({ deleted: true })] }));
  assert.equal((await seenBy(anon)).name, 'For foggy nights');
  refused(await ana.from('questlines').insert({ id: randomUUID(), author: ana.id, name: 'x', visibility: 'public', cheer_count: 99 }).select());
  refused(await ana.from('questlines').update({ cheer_count: 99 }).eq('id', list).select());
  refused(await ana.from('questlines').delete().eq('id', list).select());
  ok(await cy.from('cheers').insert({ kind: 'questline', target: list }));
  assert.equal((await seenBy(anon)).cheer_count, 1);
  for (const visibility of ['private', 'public']) ok(await ana.rpc('push_rows', { rows: [questline({ visibility })] }));
  assert.equal((await seenBy(anon)).cheer_count, 1);
});

await test('a questline that makes no sense keeps nothing else from syncing', async () => {
  const odd = [{ id: 'no-uuid' }, { shows: 'none' }, { shows: [null, 7, {}, { podcast: 3 }] }, { name: 5, about: {} }, { name: ' ' }, { shows: Array.from({ length: 900 }, (_, i) => ({ podcast: { ...ref, id: `s${i}` } })) }];
  const rows = odd.map((o) => ({ ...questline({ ...o, id: o.id ?? randomUUID() }) })).map((r) => ({ ...r, id: r.data.id }));
  assert.equal(ok(await cy.rpc('push_rows', { rows: [...rows, row('states', 'after', { position: 1 })] })), rows.length + 1);
  const shown = ok(await anon.from('questlines').select('name, show_count').eq('author', cy.id));
  assert.ok(shown.every((q) => q.name.trim() && q.show_count <= 200), JSON.stringify(shown));
});

let talk;
await test('ravens are private to the conversation and arrive in real time', async () => {
  talk = ok(await ana.rpc('start_conversation', { people: [bo.id] }));
  assert.equal(ok(await bo.rpc('start_conversation', { people: [ana.id] })), talk);
  // The live service sleeps while nobody is connected and misses what is said as it wakes up, so ask a few times.
  const heard = new Promise((yes, no) => {
    const timers = [setTimeout(() => no(new Error('no realtime event within 20s')), 20000)];
    const ask = async () => ok(await ana.from('messages').insert({ conversation_id: talk, body: 'Are you awake?' }));
    bo.channel(`hero:${bo.id}`, { config: { private: true } })
      .on('broadcast', { event: 'raven' }, (m) => (timers.forEach(clearTimeout), yes(m.payload)))
      .subscribe((s) => s === 'SUBSCRIBED' && timers.push(...[0, 5000, 10000].map((ms) => setTimeout(ask, ms))));
  });
  assert.equal((await heard).conversation, talk);
  assert.ok(ok(await bo.rpc('my_conversations'))[0].unread >= 1);
  refused(await cy.from('messages').select('*').eq('conversation_id', talk));
  refused(await cy.from('messages').insert({ conversation_id: talk, body: 'let me in' }).select());
  refused(await cy.from('conversation_members').insert({ conversation_id: talk, user_id: cy.id }).select());
  refused(await cy.rpc('start_conversation', { people: [ana.id, bo.id] }));
});

await test("nobody can listen to another hero's bell or light someone else's campfire", async () => {
  const attempt = (c, topic) =>
    new Promise((yes) => {
      const t = setTimeout(() => yes('TIMED_OUT'), 9000);
      c.channel(topic, { config: { private: true } }).subscribe((s) => {
        if (s === 'CLOSED') return;
        clearTimeout(t);
        yes(s);
      });
    });
  assert.notEqual(await attempt(cy, `hero:${ana.id}`), 'SUBSCRIBED');
  assert.notEqual(await attempt(cy, `camp:${talk}`), 'SUBSCRIBED');
  assert.notEqual(await attempt(cy, 'camp:not-a-uuid'), 'SUBSCRIBED');
  assert.equal(await attempt(bo, `camp:${talk}`), 'SUBSCRIBED');
});

await test('hidden profiles are hidden, but their name card still signs their posts', async () => {
  ok(await cy.rpc('publish_profile', { display_name: 'Cy', data: { bio: 'secret' }, visibility: 'private', ravens: 'companions', edited_at: 1 }));
  refused(await ana.from('profiles').select('*').eq('id', cy.id));
  const [card] = ok(await ana.rpc('cards', { ids: [cy.id] }));
  assert.equal(card.display_name, 'Cy');
  assert.equal(JSON.stringify(card).includes('secret'), false);
  refused(await ana.rpc('start_conversation', { people: [cy.id] }));
});

await test('blocking cuts both ways', async () => {
  ok(await bo.from('blocks').insert({ blocker: bo.id, blocked: ana.id }));
  refused(await ana.from('messages').insert({ conversation_id: talk, body: 'hello?' }).select());
  refused(await ana.from('profiles').select('*').eq('id', bo.id));
  refused(await bo.from('threads').select('*').eq('id', thread.id));
  refused(await ana.from('companions').select('*'));
  refused(await ana.from('wall_notes').insert({ profile_id: bo.id, body: 'psst' }).select());
  refused(await ana.from('blocks').select('*'));
  assert.equal(await seenBy(bo), undefined);
  assert.ok(await seenBy(anon));
});

await test('reports go in but only moderators can read them or take posts down', async () => {
  ok(await cy.from('reports').insert({ kind: 'thread', target: thread.id, reason: 'Spam' }));
  refused(await cy.from('reports').select('*'));
  ok(await office.from('moderators').insert({ user_id: cy.id }));
  assert.ok(ok(await cy.from('reports').select('*')).length >= 1);
  ok(await cy.from('threads').update({ removed: true }).eq('id', thread.id));
  refused(await anon.from('threads').select('*').eq('id', thread.id));
  ok(await cy.from('reports').insert({ kind: 'questline', target: list, reason: 'Rude' }));
  refused(await ana.from('questlines').update({ removed: true }).eq('id', list).select());
  ok(await cy.from('questlines').update({ removed: true }).eq('id', list));
  // Hiding it for a moment, or giving it another name, must not bring it back.
  for (const change of [{ visibility: 'private' }, {}, { name: 'Another name' }]) ok(await ana.rpc('push_rows', { rows: [questline(change)] }));
  assert.equal(await seenBy(anon), undefined);
});

await test('pictures can only be hung in your own frame', async () => {
  const png = new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], { type: 'image/png' });
  ok(await ana.storage.from('portraits').upload(`${ana.id}/avatar-1.png`, png, { contentType: 'image/png' }));
  refused(await ana.storage.from('portraits').upload(`${bo.id}/avatar-1.png`, png, { contentType: 'image/png' }));
  refused(await ana.storage.from('portraits').upload(`${ana.id}/evil.html`, new Blob(['<script>'], { type: 'text/html' }), { contentType: 'text/html' }));
  assert.equal((await fetch(ana.storage.from('portraits').getPublicUrl(`${ana.id}/avatar-1.png`).data.publicUrl)).status, 200);
  ok(await ana.storage.from('portraits').remove([`${ana.id}/avatar-1.png`]));
});

await test('posting too fast is slowed down', async () => {
  let stopped;
  for (let i = 0; i < 9 && !stopped; i++) stopped = (await bo.from('threads').insert({ board: 'hearth', title: `Flood ${i}`, body: 'x' })).error;
  assert.match(stopped?.message ?? '', /Slow down/);
});

await test('deleting an account removes everything it owned', async () => {
  const id = randomUUID();
  ok(await bo.rpc('push_rows', { rows: [{ ...questline(), id, data: { ...questline().data, id } }] }));
  assert.equal(ok(await anon.from('questlines').select('id').eq('author', bo.id)).length, 1);
  ok(await bo.rpc('delete_account'));
  assert.equal(ok(await anon.from('questlines').select('id').eq('author', bo.id)).length, 0);
  assert.equal(ok(await anon.from('threads').select('id').eq('author', bo.id)).length, 0);
  assert.equal(ok(await anon.from('reviews').select('id').eq('author', bo.id)).length, 0);
  assert.ok((await client().auth.signInWithPassword({ email: `bo.${run}@example.com`, password: 'correct horse battery' })).error);
  // A conversation stays for whoever is left in it, and goes with the last of them.
  const talks = async () => ok(await office.from('conversations').select('id').eq('id', talk)).length;
  assert.equal(await talks(), 1);
  ok(await ana.rpc('leave_conversation', { conversation: talk }));
  assert.equal(await talks(), 0, 'an empty conversation was left behind');
});

await test('the feed helper fetches feeds and nothing else', async () => {
  const get = (u) => fetch(`${url}/functions/v1/feed?url=${encodeURIComponent(u)}`, { headers: { apikey: key } });
  for (const bad of ['http://127.0.0.1:54321/rest/v1/', 'http://169.254.169.254/latest/meta-data/', 'http://localhost/', 'file:///etc/passwd', 'http://[::1]/', 'https://example.com/']) {
    const r = await get(bad);
    assert.ok(r.status >= 400, `${bad} answered ${r.status}`);
  }
  const good = await get('https://feeds.acast.com/public/shows/b6085bcd-3542-4a43-b6a8-021e3fd251b8');
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('access-control-allow-origin'), '*');
  assert.match((await good.text()).slice(0, 2000), /<rss/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
