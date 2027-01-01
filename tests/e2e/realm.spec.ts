import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { execSync } from 'node:child_process';
import { letterTo } from '../../supabase/tests/mailbox.ts';

/**
 * Several devices and people against a real Supabase stack.
 *   npx supabase start && REALM=1 npx playwright test realm
 * REALM_URL, REALM_KEY and REALM_SECRET choose an online project instead. There the accounts are made without sending
 * any email, and they stay, so clear them out afterwards.
 */
const { REALM, REALM_URL, REALM_KEY, REALM_SECRET } = process.env;
const online = !!(REALM_URL && REALM_KEY && REALM_SECRET);
test.skip(!REALM && !online, 'needs a running realm');

const FEED_URL = 'https://feeds.test/lantern.xml';
const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>The Lantern</title><description>Light in dark places.</description><itunes:author>Wick</itunes:author>
${[1, 2, 3].map((n) => `<item><title>Flame ${n}</title><guid>flame-${n}</guid><pubDate>${new Date(Date.UTC(2024, 0, n)).toUTCString()}</pubDate><enclosure url="https://cdn.test/${n}.wav" type="audio/wav"/><itunes:duration>120</itunes:duration></item>`).join('')}</channel></rss>`;
const LINK = `f${Buffer.from(FEED_URL).toString('base64url')}`;
const run = Date.now().toString(36) + (process.env.TEST_WORKER_INDEX ?? '');

function wav(seconds: number): Buffer {
  const b = Buffer.alloc(44 + 8000 * seconds, 128);
  b.write('RIFF', 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  [[16, 16, 4], [1, 20, 2], [1, 22, 2], [8000, 24, 4], [8000, 28, 4], [1, 32, 2], [8, 34, 2]].forEach(([v, at, n]) => b.writeUIntLE(v, at, n));
  b.write('data', 36);
  b.writeUInt32LE(b.length - 44, 40);
  return b;
}

let realm: { url: string; key: string };
test.beforeAll(() => {
  if (online) return void (realm = { url: REALM_URL!, key: REALM_KEY! });
  const s = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as { API_URL: string; PUBLISHABLE_KEY: string };
  realm = { url: s.API_URL, key: s.PUBLISHABLE_KEY };
});

/** A browser that has never been here, with a hero made on arrival when a name is given. */
async function device(ctx: BrowserContext, name?: string): Promise<Page> {
  await ctx.addInitScript((r) => localStorage.setItem('jaskier.realm', JSON.stringify(r)), realm);
  await ctx.route((u) => !['localhost', '127.0.0.1', new URL(realm.url).hostname].includes(u.hostname), (r) => r.abort());
  await ctx.route('**/catalog/index.json', (r) => r.fulfill({ json: { builtAt: 1, shows: [] } }));
  await ctx.route(FEED_URL, (r) => r.fulfill({ body: FEED, contentType: 'application/xml', headers: { 'access-control-allow-origin': '*' } }));
  await ctx.route('https://cdn.test/**', (r) => r.fulfill({ body: wav(120), contentType: 'audio/wav' }));
  const page = await ctx.newPage();
  await page.goto('./');
  if (!name) {
    await page.getByText('Skip this and just let me listen').click();
    await expect(page.getByRole('heading', { name: /traveller/i })).toBeVisible();
    return page;
  }
  await page.getByRole('button', { name: 'Enter the inn' }).click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'That is me' }).click();
  await page.getByRole('button', { name: /Gambler/ }).click();
  await page.getByRole('button', { name: 'So be it' }).click();
  await page.getByRole('button', { name: 'Put on the tag' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
  return page;
}

const PASSWORD = 'correct horse battery';
const mail = (name: string) => `${name}.${run}@example.com`;
const arrives = (page: Page, name: string) => expect(page.getByText(`@${name}_${run}`)).toBeVisible();

async function comeIn(page: Page, name: string, password = PASSWORD) {
  await page.goto('./#/account');
  await page.getByLabel('Email').fill(mail(name));
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Come in' }).click();
}
async function signUp(page: Page, name: string) {
  await page.goto('./#/account');
  await page.getByRole('button', { name: 'I am new here' }).click();
  await page.getByPlaceholder('quiet_fox').fill(`${name}_${run}`);
  await page.getByLabel('Email').fill(mail(name));
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create my hero' }).click();
}
async function giveCode(page: Page, code: string, button = 'Confirm') {
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: button }).click();
}
async function register(page: Page, name: string) {
  if (online) {
    const { error } = await createClient(realm.url, REALM_SECRET!).auth.admin.createUser({ email: mail(name), password: PASSWORD, email_confirm: true, user_metadata: { username: `${name}_${run}` } });
    expect(error).toBeNull();
    await comeIn(page, name);
  } else {
    await signUp(page, name);
    await giveCode(page, (await letterTo(mail(name))).code);
  }
  await arrives(page, name);
}

/** Everything a device keeps in one of its tables. */
const kept = <T,>(page: Page, table: string) =>
  page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('jaskier');
      r.onsuccess = () => ok(r.result);
    });
    return new Promise<unknown[]>((ok) => {
      const q = db.transaction(name).objectStore(name).getAll();
      q.onsuccess = () => ok(q.result);
    });
  }, table) as Promise<T[]>;
/** XP without bounties and badges: those come on their own, and differ from day to day. */
const level = async (page: Page) => Math.round((await kept<{ id: string; xp: number }>(page, 'ledger')).filter((r) => !/^(bounty|badge):/.test(r.id)).reduce((t, r) => t + r.xp, 0));
/** The second of the first chapter that a device would go on from. */
const place = async (page: Page) => (await kept<{ track: { title: string }; position: number }>(page, 'states')).find((s) => s.track.title === 'Flame 1')?.position ?? 0;
const sync = async (page: Page) => {
  await page.goto('./#/settings?tab=realm');
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText(/In step as of just now/)).toBeVisible();
};

test('one hero on two devices, then two heroes talking and listening together', async ({ browser }) => {
  test.setTimeout(240_000);
  const laptop = await device(await browser.newContext({ viewport: { width: 1280, height: 860 } }));
  await laptop.goto(`./#/podcast/${LINK}`);
  // Earned before there was an account: it must come along.
  await laptop.getByRole('button', { name: 'Accept quest' }).click();
  await laptop.getByRole('button', { name: 'Begin at the beginning' }).click();
  await expect.poll(() => place(laptop), { timeout: 60_000 }).toBeGreaterThan(20);
  await register(laptop, 'ada');
  await laptop.locator('.mini .playdisc:visible').click();
  await laptop.goto('./#/hero/edit?tab=words');
  await laptop.getByLabel(/^Your story/).fill('Keeper of the first flame.');
  await laptop.getByRole('button', { name: 'Hang it up' }).click();
  await laptop.goto(`./#/podcast/${LINK}`);
  await laptop.getByRole('button', { name: 'More for Flame 3' }).click();
  await laptop.getByRole('button', { name: 'Add to the end of Up Next' }).click();
  await sync(laptop);
  const earned = await level(laptop);
  expect(earned).toBeGreaterThan(50);

  // A new phone, where another hero was made on arrival and has already been listening. All of that is newer.
  const phone = await device(await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true }), 'Pocket Hero');
  await phone.goto(`./#/podcast/${LINK}`);
  await phone.getByRole('button', { name: 'Begin at the beginning' }).click();
  await phone.waitForTimeout(3000);
  await phone.locator('.mini .playdisc:visible').click();
  await expect.poll(() => place(phone)).toBeGreaterThan(1);
  const pocket = await level(phone);
  await comeIn(phone, 'ada');
  await arrives(phone, 'ada');
  // What was earned adds up, and the page and Up Next made on the laptop are still there on both.
  await expect.poll(() => level(phone)).toBeGreaterThanOrEqual(earned);
  expect(await level(phone)).toBeLessThanOrEqual(earned + pocket + 2);
  await phone.goto('./#/hero');
  await expect(phone.getByText('Keeper of the first flame.')).toBeVisible();
  await expect(phone.getByRole('heading', { name: `ada_${run}` })).toBeVisible();
  await phone.goto('./#/journal?tab=road');
  await expect(phone.getByText('Flame 3')).toBeVisible();
  await sync(phone);
  await sync(laptop);
  await laptop.goto('./#/hero');
  await expect(laptop.getByText('Keeper of the first flame.')).toBeVisible();
  await phone.goto('./#/journal');
  await expect(phone.locator('.show').getByText('The Lantern')).toBeVisible();
  // The few seconds played on the phone do not lose the place reached on the laptop.
  await phone.goto('./#/journal?tab=next');
  await expect(phone.getByText('left', { exact: false }).first()).toBeVisible();
  expect(await place(phone)).toBe(await place(laptop));

  // Opening the app while the realm is out of reach signs nobody out.
  await phone.route(`${realm.url}/**`, (r) => r.abort());
  await phone.goto('./#/account');
  await phone.reload();
  await arrives(phone, 'ada');
  await phone.unroute(`${realm.url}/**`);
  await sync(phone);

  // The profile edited on one device appears on the other.
  await phone.goto('./#/hero/edit?tab=words');
  await phone.getByLabel(/^Your story/).fill('I carry the lantern.');
  await phone.getByRole('button', { name: 'Hang it up' }).click();
  await sync(phone);
  await sync(laptop);
  await laptop.goto('./#/hero');
  await expect(laptop.getByText('I carry the lantern.')).toBeVisible();

  // A questline made on one device is on the other as well.
  await laptop.goto(`./#/podcast/${LINK}`);
  await laptop.getByRole('button', { name: 'Questlines' }).click();
  await laptop.getByLabel('Questline name').fill('By lantern light');
  await laptop.getByRole('button', { name: 'Create' }).click();
  await sync(laptop);
  await sync(phone);
  await phone.goto('./#/journal?tab=questlines');
  await phone.getByRole('link', { name: /By lantern light/ }).click();
  await phone.getByLabel('Note on The Lantern').fill('Bring oil.');
  await sync(phone);

  // A second person finds the first, reads their public page and writes to them.
  const friend = await device(await browser.newContext({ viewport: { width: 1280, height: 860 } }));
  await register(friend, 'ben');
  await friend.goto(`./#/hero/ada_${run}`);
  await expect(friend.getByText('I carry the lantern.')).toBeVisible();

  // What they gathered can be followed, until they keep it to themselves.
  await friend.getByRole('link', { name: /By lantern light/ }).click();
  await expect(friend.getByText('Bring oil.')).toBeVisible();
  const address = friend.url();
  await friend.getByRole('button', { name: 'Accept all' }).click();
  await expect(friend.getByText('1 quest accepted')).toBeVisible();
  await friend.getByRole('button', { name: /^Cheer/ }).click();
  await friend.getByRole('button', { name: 'I will keep them' }).click();
  const raised = friend.waitForResponse((r) => r.url().includes('/cheers') && r.request().method() === 'POST');
  await friend.getByRole('button', { name: /^Cheer/ }).click();
  await raised;
  await friend.reload();
  await expect(friend.getByRole('button', { name: /^Cheer/ })).toHaveText('1');
  await sync(laptop);
  await laptop.goto('./#/journal?tab=questlines');
  await laptop.getByRole('link', { name: /By lantern light/ }).click();
  await laptop.getByRole('radio', { name: 'Only me' }).click();
  await sync(laptop);
  await friend.goto(address);
  await friend.reload();
  await expect(friend.getByText('This questline leads nowhere')).toBeVisible();

  await friend.goto(`./#/hero/ada_${run}`);
  await friend.getByRole('button', { name: 'Send a raven' }).click();
  await friend.getByLabel('Message').fill('Shall we listen together?');
  await friend.getByRole('button', { name: 'Send' }).click();
  await laptop.getByText('A raven has arrived').click({ timeout: 70_000 });
  await expect(laptop.locator('.bubble')).toHaveCount(1);

  // Round the campfire: one leads and the other's player follows.
  await laptop.getByRole('button', { name: 'Sit down' }).click();
  await friend.getByRole('button', { name: 'Sit down' }).click();
  await laptop.getByRole('button', { name: 'Lead with mine' }).click();
  await laptop.locator('.mini .playdisc:visible').click();
  await expect(friend.getByRole('region', { name: 'Now playing' })).toContainText('Flame 1', { timeout: 20_000 });
  await expect(friend.locator('.mini .playdisc:visible')).toHaveAttribute('aria-label', 'Pause', { timeout: 20_000 });

  // Leaving takes everything along.
  await friend.goto('./#/account');
  await friend.getByRole('button', { name: 'Delete my account' }).click();
  await friend.getByRole('button', { name: 'Delete everything?' }).click();
  await expect(friend.getByText('Your account is gone')).toBeVisible();
});

test('letters: confirming an address, and a new password by code and by link', async ({ browser }) => {
  test.skip(online, 'reads the local test mailbox');
  test.setTimeout(180_000);
  const laptop = await device(await browser.newContext({ viewport: { width: 1280, height: 860 } }));
  const phone = await device(await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true }));
  const here = (link: string) => link.replace(/^[^#]+/, './');

  await signUp(laptop, 'cara');
  const { code: old } = await letterTo(mail('cara'));
  await expect(laptop.getByRole('button', { name: /^Send it again in/ })).toBeDisabled();
  await giveCode(laptop, old === '12345678' ? '87654321' : '12345678');
  await expect(laptop.getByText('That code is not right', { exact: false })).toBeVisible();

  // Later, on another device: the password alone does not open the gate, but leads back to the code.
  await comeIn(phone, 'cara');
  await expect(phone.getByText('has not been confirmed yet', { exact: false })).toBeVisible();
  await phone.getByRole('button', { name: 'Send it again' }).click();
  await giveCode(phone, (await letterTo(mail('cara'))).code);
  await arrives(phone, 'cara');

  // Signed in and wanting another password. A refused one does not use up the code.
  await phone.goto('./#/account');
  await phone.getByRole('button', { name: 'Change my password' }).click();
  await phone.getByLabel('New password').fill('x'.repeat(80));
  await giveCode(phone, (await letterTo(mail('cara'))).code, 'Set it');
  await expect(phone.getByText('That did not take')).toBeVisible();
  await phone.getByLabel('New password').fill('second password');
  await phone.getByRole('button', { name: 'Set it' }).click();
  await arrives(phone, 'cara');
  await laptop.reload(); // it is still waiting for the code
  await comeIn(laptop, 'cara');
  await expect(laptop.getByText('The gate stays shut')).toBeVisible();

  // Forgotten, and answered through the link on the other device. That signs nobody in by itself.
  await laptop.getByRole('button', { name: 'Forgot my password' }).click();
  await laptop.getByRole('button', { name: 'Email me' }).click();
  const { link } = await letterTo(mail('cara'));
  await phone.goto(here(link));
  await expect(phone).not.toHaveURL(/token/);
  await phone.getByLabel('New password').fill('third password');
  await phone.getByRole('button', { name: 'Set it' }).click();
  await expect(phone.getByText('Your new password is set', { exact: false })).toBeVisible();
  await expect(phone.getByLabel('Email')).toHaveValue(mail('cara'));
  await phone.getByRole('button', { name: 'Come in' }).click();
  await arrives(phone, 'cara');
  // It works once, and says so whether or not somebody is signed in.
  for (const page of [phone, laptop]) {
    await page.goto(here(link));
    await page.getByLabel('New password').fill('fourth password');
    await page.getByRole('button', { name: 'Set it' }).click();
    await expect(page.getByText('That link no longer opens anything')).toBeVisible();
  }

  // Somebody else signed up with this address first. Its owner's name and password are the ones that count.
  const stranger = createClient(realm.url, realm.key, { auth: { persistSession: false } }).auth;
  await stranger.signUp({ email: mail('dee'), password: 'a stranger chose this', options: { data: { username: `rude_${run}` } } });
  await letterTo(mail('dee'));
  await laptop.getByRole('button', { name: 'Back' }).click();
  await register(laptop, 'dee');
  expect((await stranger.signInWithPassword({ email: mail('dee'), password: 'a stranger chose this' })).error?.code).toBe('invalid_credentials');
});
