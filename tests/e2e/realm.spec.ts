import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { execSync } from 'node:child_process';

/**
 * Two devices and two people against a real Supabase stack.
 *   npx supabase start && REALM=1 npx playwright test realm
 * REALM_URL and REALM_KEY choose an online project instead. It keeps the test accounts, so clear them out afterwards.
 */
const { REALM, REALM_URL, REALM_KEY } = process.env;
test.skip(!REALM && !REALM_URL, 'needs a running realm');
test.describe.configure({ mode: 'serial' });

const FEED_URL = 'https://feeds.test/lantern.xml';
const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>The Lantern</title><description>Light in dark places.</description><itunes:author>Wick</itunes:author>
${[1, 2, 3].map((n) => `<item><title>Flame ${n}</title><guid>flame-${n}</guid><pubDate>${new Date(Date.UTC(2024, 0, n)).toUTCString()}</pubDate><enclosure url="https://cdn.test/${n}.wav" type="audio/wav"/><itunes:duration>120</itunes:duration></item>`).join('')}</channel></rss>`;
const LINK = `f${Buffer.from(FEED_URL).toString('base64url')}`;
const run = Date.now().toString(36);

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
  if (REALM_URL && REALM_KEY) return void (realm = { url: REALM_URL, key: REALM_KEY });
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

async function register(page: Page, name: string) {
  await page.goto('./#/account');
  await page.getByRole('button', { name: 'I am new here' }).click();
  await page.getByPlaceholder('quiet_fox').fill(`${name}_${run}`);
  await page.getByLabel('Email').fill(`${name}.${run}@example.com`);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create my hero' }).click();
  await expect(page.getByText(`@${name}_${run}`)).toBeVisible();
}

const level = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((ok) => {
    const r = indexedDB.open('jaskier');
    r.onsuccess = () => ok(r.result);
  });
  const rows = await new Promise<{ xp: number; deleted?: boolean }[]>((ok) => {
    const q = db.transaction('ledger').objectStore('ledger').getAll();
    q.onsuccess = () => ok(q.result as never);
  });
  return Math.round(rows.reduce((t, r) => t + (r.deleted ? 0 : r.xp), 0));
});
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
  await laptop.waitForTimeout(26_000);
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
  const pocket = await level(phone);
  await phone.goto('./#/account');
  await phone.getByLabel('Email').fill(`ada.${run}@example.com`);
  await phone.getByLabel('Password').fill('correct horse battery');
  await phone.getByRole('button', { name: 'Come in' }).click();
  await expect(phone.getByText(`@ada_${run}`)).toBeVisible();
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

  // Opening the app while the realm is out of reach signs nobody out.
  await phone.route(`${realm.url}/**`, (r) => r.abort());
  await phone.goto('./#/account');
  await phone.reload();
  await expect(phone.getByText(`@ada_${run}`)).toBeVisible();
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

  // A second person finds the first, reads their public page and writes to them.
  const friend = await device(await browser.newContext({ viewport: { width: 1280, height: 860 } }));
  await register(friend, 'ben');
  await friend.goto(`./#/hero/ada_${run}`);
  await expect(friend.getByText('I carry the lantern.')).toBeVisible();
  await friend.getByRole('button', { name: 'Send a raven' }).click();
  await friend.getByRole('button', { name: 'I will keep them' }).click();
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
