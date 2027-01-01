import { expect, type Page, type Route, test } from '@playwright/test';
import sharp from 'sharp';
import { Scout } from '../../src/lib/seams';
import { episodeId } from '../../src/lib/util';
import { stitch } from '../forge';

/** Everything external is faked, so these runs are repeatable and bother nobody's servers. */

const FEED_URL = 'https://feeds.test/lighthouse.xml';
const CHAPTERS = 4;
const SECONDS = 12;

function wav(seconds: number): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate * seconds, 128);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Hands out a recording like a real host, which lets a player jump to any place in it. */
function serve(r: Route, body: Buffer, contentType: string) {
  const range = r.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
  const from = Number(range?.[1] ?? 0);
  const to = Number(range?.[2] || body.length - 1);
  const headers = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${from}-${to}/${body.length}` } : {}) };
  return r.fulfill({ status: range ? 206 : 200, body: body.subarray(from, to + 1), contentType, headers });
}

const item = (n: number) => `<item><title>Chapter ${n}: Bell ${n}</title><guid>bell-${n}</guid>
  <pubDate>${new Date(Date.UTC(2024, 0, n * 7)).toUTCString()}</pubDate>
  <enclosure url="https://cdn.test/${n}.wav" type="audio/wav" length="1"/><itunes:duration>${SECONDS}</itunes:duration>
  <description><![CDATA[<p>0:02 The stairs</p><script>window.hacked = true</script><img src=x onerror="window.hacked = true">]]></description></item>`;
const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
  <title>The Lighthouse</title><description>A keeper hears music in the fog.</description><itunes:author>Saltmother</itunes:author>
  ${Array.from({ length: CHAPTERS }, (_, i) => item(i + 1)).join('')}
  <item><title>Introducing: Another Show</title><guid>promo</guid><pubDate>${new Date(Date.UTC(2024, 5, 1)).toUTCString()}</pubDate><enclosure url="https://cdn.test/9.wav" type="audio/wav"/></item>
</channel></rss>`;

const GUID = 'cb2d1b6e-3f0a-5a43-9d5c-2f1f3f0a9b11';
const listing = (n: number, title: string, tags: string[]) => ({ ref: `a${n}`, id: `${GUID.slice(0, -1)}${n}`, appleId: n, feedUrl: n === 1 ? FEED_URL : `https://feeds.test/${n}.xml`, title, author: 'Saltmother', artwork: '', genres: ['Fiction'], tags, note: `${title} is good.`, blurb: '', episodeCount: 10, hours: 5, keywords: { fog: 1, sea: 0.6 }, cors: true });
const CATALOG = { builtAt: 1, shows: [listing(1, 'The Lighthouse', ['horror', 'full-cast', 'winter']), listing(2, 'Salt and Static', ['horror', 'found-footage']), listing(3, 'Jest Friends', ['comedy'])] };

const LINK = `f${Buffer.from(FEED_URL).toString('base64url')}`;

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await page.route('**/catalog/index.json', (r) => r.fulfill({ json: CATALOG }));
  await page.route(FEED_URL, (r) => r.fulfill({ body: FEED, contentType: 'application/xml', headers: { 'access-control-allow-origin': '*' } }));
  await page.route('https://cdn.test/**', (r) => serve(r, wav(SECONDS), 'audio/wav'));
  await page.route('https://itunes.apple.com/**', (r) => r.fulfill({ json: { results: [], feed: {} }, headers: { 'access-control-allow-origin': '*' } }));
});

async function arrive(page: Page) {
  await page.goto('./');
  await page.getByText('Skip this and just let me listen').click();
  await expect(page.getByRole('heading', { name: /traveller/i })).toBeVisible();
}

const dismiss = async (page: Page) => {
  while (await page.getByRole('button', { name: /^Onward/ }).isVisible()) await page.getByRole('button', { name: /^Onward/ }).click();
};

test('a new hero is made, finds the board and keeps their choices', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Enter the inn' }).click();
  await page.getByLabel('Your name').fill('Quiet Fox');
  await page.getByRole('button', { name: 'That is me' }).click();
  await page.getByRole('button', { name: /Warlock/ }).click();
  await page.getByRole('button', { name: 'So be it' }).click();
  await page.getByRole('button', { name: /^Horror/ }).click();
  await page.getByRole('button', { name: 'Put on the tag' }).click();
  await expect(page.getByRole('heading', { name: /Quiet Fox/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Salt and Static/ }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /Quiet Fox/ })).toBeVisible();
});

test('the writing on every notice is really painted', async ({ page }) => {
  await arrive(page);
  const titles = page.locator('.notice h3');
  await expect(titles.first()).toBeVisible();
  await titles.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  // Being in the page is not enough: Chrome can leave words out when it draws tilted, filtered paper.
  const blank: string[] = [];
  for (const title of await titles.all()) {
    const [, green] = (await sharp(await title.screenshot()).stats()).channels; // the ink is brown or red, the paper is neither
    if (green.min > 90) blank.push(await title.innerText());
  }
  expect(blank).toEqual([]);
});

test('a shared link opens the show for someone who has never been here', async ({ page }) => {
  await page.goto(`./#/podcast/${LINK}`);
  await expect(page.getByRole('heading', { name: 'The Lighthouse', exact: true })).toBeVisible();
  await expect(page.getByText('Someone thought you would like this tale.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create your hero' })).toBeVisible();
  // Story order from the first chapter, with the promo filtered out.
  const rows = page.locator('.ep h4');
  await expect(rows).toHaveCount(CHAPTERS);
  await expect(rows.first()).toHaveText('Chapter 1: Bell 1');
  await page.getByRole('button', { name: 'Trailers and extras' }).click();
  await expect(rows).toHaveCount(CHAPTERS + 1);
});

test('hearing a whole show earns XP, moves on by itself and ends with a medallion', async ({ page }) => {
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.getByRole('button', { name: 'Accept quest' }).click();
  await page.getByRole('button', { name: 'Begin at the beginning' }).click();
  const now = page.getByRole('region', { name: 'Now playing' });
  await expect(now).toContainText('Bell 1');
  await expect(now).toContainText('Bell 2', { timeout: 30_000 });
  await expect(page.getByRole('dialog', { name: 'Finished The Lighthouse' })).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.questbar')).toContainText(`${CHAPTERS}/${CHAPTERS}`, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await dismiss(page);
  await page.goto('./#/trophies');
  await expect(page.getByText('1 completionist medallion')).toBeVisible();
  await page.goto('./#/chronicle');
  await expect(page.getByText('chapters finished')).toBeVisible();
});

test('adverts and credits are left out, and the next chapter begins', async ({ page }) => {
  const second = 1152 / 44100;
  const recording = Buffer.from(stitch({ advert: { frames: 383 }, story: { frames: 900 } }, [['advert', 0, 383], ['story', 0, 900]]));
  let print = 0;
  const scout = new Scout();
  scout.each = (at, value) => at < (383 + 500) * second && (print = value);
  scout.feed(recording);
  scout.end();
  await page.route('https://cdn.test/**', (r) => serve(r, recording, 'audio/mpeg'));
  await page.route(FEED_URL, (r) => r.fulfill({ body: FEED.replaceAll(`<itunes:duration>${SECONDS}<`, '<itunes:duration>24<'), contentType: 'application/xml', headers: { 'access-control-allow-origin': '*' } }));
  await page.route('**/catalog/marks/*', (r) => {
    const show = r.request().url().match(/marks\/(.*)\.json/)![1];
    return r.fulfill({ json: { marks: { [episodeId(show, 'bell-1')]: [400 * second, print] } } });
  });

  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.getByRole('button', { name: 'Begin at the beginning' }).click();
  const now = page.getByRole('region', { name: 'Now playing' });
  await expect(now).toContainText('Bell 1');
  await page.getByRole('button', { name: /^Open player for/ }).first().click();
  await page.getByRole('button', { name: 'Skips' }).click();
  await page.getByText('Skip adverts', { exact: true }).click();
  await page.getByText('Skip the credits', { exact: true }).click();
  // Changed my mind: this one I would like to hear. Then it has to play to its end.
  await page.getByRole('button', { name: 'Adverts skipped 0:10 that did not belong to it. Hear it' }).click();
  const position = page.getByRole('dialog', { name: 'Player' }).getByRole('slider', { name: 'Position' });
  await page.waitForTimeout(3000);
  expect(Number(await position.inputValue())).toBeLessThan(9);
  await expect.poll(async () => Number(await position.inputValue()), { timeout: 20_000 }).toBeGreaterThan(10.5);
  await expect(page.getByText('The story ends at 0:23')).toBeVisible();
  await expect(page.getByRole('button', { name: 'The tale ends here' })).toBeHidden();
  await expect(page.getByText('The tale is told')).toBeVisible({ timeout: 30_000 });
  await expect(now).toContainText('Bell 2');
});

test('an ending by hand can be undone, at once or later', async ({ page }) => {
  await page.route('https://cdn.test/**', async (r) => {
    // So slow that the chapter which follows is still on its way when it is no longer wanted.
    if (r.request().url().endsWith('/3.wav')) await new Promise((ok) => setTimeout(ok, 1500));
    await serve(r, wav(60), 'audio/wav');
  });
  await page.route(FEED_URL, (r) => r.fulfill({ body: FEED.replaceAll(`<itunes:duration>${SECONDS}<`, '<itunes:duration>60<'), contentType: 'application/xml', headers: { 'access-control-allow-origin': '*' } }));
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.getByRole('button', { name: 'Accept quest' }).click();
  await page.getByRole('button', { name: 'More for Chapter 3: Bell 3' }).click();
  await page.getByRole('button', { name: 'Play next' }).click();
  await page.getByRole('button', { name: 'Begin at the beginning' }).click();
  const now = page.getByRole('region', { name: 'Now playing' });
  await expect(now).toContainText('Bell 1');
  await page.getByRole('button', { name: /^Open player for/ }).first().click();
  const player = page.getByRole('dialog', { name: 'Player' });
  const position = player.getByRole('slider', { name: 'Position' });
  const place = async () => Number(await position.inputValue());
  const skips = page.getByRole('dialog', { name: 'Only the story' });
  const end = skips.getByRole('button', { name: 'The tale ends here' });
  const undo = skips.getByRole('button', { name: 'Undo' });

  await page.getByRole('button', { name: 'Skips' }).click();
  await expect(skips.getByText('It can only be pressed in the second half of a chapter.')).toBeVisible();
  await expect(end).toBeDisabled();
  await page.getByText('Skip adverts', { exact: true }).click();
  await page.keyboard.press('Escape');
  await position.fill('39');
  await position.press('ArrowRight');
  await page.getByRole('button', { name: 'Skips' }).click();
  await expect(skips.getByText(/from then on every chapter of The Lighthouse stops 0:\d\d before its end\./)).toBeVisible();
  await end.click();
  await expect(now).toContainText('Bell 3');
  await page.getByRole('button', { name: /^The tale ends here From now on .* Undo$/ }).click();

  // Back in the same place, with nothing heard, no rule, and the third chapter waiting as before.
  await expect(now).toContainText('Bell 1');
  for (let i = 0; i < 25; i++) {
    expect(await place()).toBeGreaterThan(36);
    await page.waitForTimeout(100);
  }
  expect(await place()).toBeLessThan(50);
  await page.getByRole('button', { name: 'Skips' }).click();
  await expect(end).toBeEnabled();
  await expect(undo).toBeHidden();

  // The message is soon gone, and it does not survive a new start, but the way back does.
  await end.click();
  await expect(now).toContainText('Bell 3');
  await page.reload();
  await expect(now).toContainText('Bell 3');
  await page.getByRole('button', { name: /^Open player for/ }).first().click();
  await page.getByRole('button', { name: 'Skips' }).click();
  await expect(skips.getByText(/^You ended Chapter 1: Bell 1 at 0:\d\d\. Since then every chapter of this show stops 0:\d\d before its end\.$/)).toBeVisible();
  await undo.click();
  await expect(now).toContainText('Bell 1');
  expect(await place()).toBeGreaterThan(36);

  // It is not entered as heard until it has been, and then the chapter from Up Next follows, from its beginning.
  await page.keyboard.press('Escape');
  await expect(page.locator('.questbar')).toContainText(`0/${CHAPTERS}`);
  await expect(now).toContainText('Bell 3', { timeout: 40_000 });
  await expect(page.locator('.questbar')).toContainText(`1/${CHAPTERS}`);

  // A stopping place from long ago can be given up as well.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Skip ending (seconds)').fill('25');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Open player for/ }).first().click();
  await page.getByRole('button', { name: 'Skips' }).click();
  const rule = skips.getByText('As set here or in its settings, every chapter of this show stops 0:25 before its end.');
  await expect(rule).toBeVisible();
  await undo.click();
  await expect(rule).toBeHidden();
  await expect(now).toContainText('Bell 3');
});

test('a whole show is packed for the road, and what was heard is thrown away', async ({ page }) => {
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Download The Lighthouse' });
  await expect(sheet.getByRole('radio', { name: `Everything I have not heard ${CHAPTERS}` })).toBeChecked();
  await sheet.getByRole('button', { name: `Download ${CHAPTERS}` }).click();
  await expect(sheet.getByText('Every chapter is in your satchel.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Begin at the beginning' }).click();
  await expect(page.getByRole('region', { name: 'Now playing' })).toContainText('Bell 2', { timeout: 30_000 });
  // The first one was heard and is gone. It can be had again, but not under what was never heard.
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(sheet.getByRole('button', { name: `Delete the ${CHAPTERS - 1} on this device` })).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'Every chapter, heard or not 1' })).toBeVisible();
  await expect(sheet.getByRole('radio', { name: /^Everything I have not heard/ })).toBeHidden();
});

test('shows are gathered into a questline', async ({ page }) => {
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.getByRole('button', { name: 'Questlines' }).click();
  await page.getByLabel('Questline name').fill('For foggy nights');
  await page.getByRole('radio', { name: 'Only me' }).click();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.goto('./#/journal?tab=questlines');
  await page.getByRole('link', { name: /For foggy nights 1 show, only for you/ }).click();
  await page.getByLabel('Note on The Lighthouse').fill('Mind the third stair.');
  await page.getByRole('button', { name: 'Add shows' }).click();
  await page.getByLabel('Search podcasts').fill('salt');
  await page.getByRole('checkbox', { name: /Salt and Static/ }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Move Salt and Static up' }).click();
  const shows = page.locator('.qrow h4');
  await expect(shows).toHaveText(['Salt and Static', 'The Lighthouse']);
  await page.reload();
  await expect(shows).toHaveText(['Salt and Static', 'The Lighthouse']);
  await expect(page.getByLabel('Note on The Lighthouse')).toHaveValue('Mind the third stair.');
});

test('show notes cannot run scripts, and their timestamps seek', async ({ page }) => {
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.locator('.ep h4').first().click();
  await page.locator('.notes a', { hasText: '0:02' }).click();
  await expect(page.getByRole('region', { name: 'Now playing' })).toContainText('Bell 1');
  expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined();
});

test('talk about an unheard chapter stays behind a ward', async ({ page }) => {
  await arrive(page);
  await page.goto(`./#/podcast/${LINK}`);
  await page.locator('.ep h4').first().click();
  await expect(page.getByText('Spoiler ward')).toBeVisible();
  await page.getByRole('button', { name: 'Lift it anyway' }).click();
  await expect(page.getByRole('button', { name: 'Say something' })).toBeVisible();
});

test('the practice realm lets you sign up, post, and write to a labelled NPC', async ({ page }) => {
  await arrive(page);
  await page.goto('./#/account');
  await page.getByRole('button', { name: 'I am new here' }).or(page.getByText('Sign the register')).first().click();
  await page.getByPlaceholder('quiet_fox').fill('quiet_fox');
  await page.getByRole('button', { name: 'Create my hero' }).click();
  await expect(page.getByText('@quiet_fox')).toBeVisible();

  await page.goto('./#/tavern/hearth?new=1');
  await expect(page.getByText('Practice realm.')).toBeVisible();
  await page.getByLabel('Title').fill('Hello from the fog');
  await page.getByLabel('Your post').fill('The keeper did it. ||In the lamp room.||');
  await page.getByRole('button', { name: 'Tell the room' }).click();
  await page.getByRole('button', { name: 'I will keep them' }).click({ timeout: 3000 }).catch(() => undefined);
  if (!page.url().includes('/thread/')) await page.getByRole('button', { name: 'Tell the room' }).click();
  await expect(page.getByRole('heading', { name: 'Hello from the fog' })).toBeVisible();
  await expect(page.getByLabel('Hidden spoiler. Activate to reveal.')).toBeVisible();

  await page.goto('./#/hero/marta');
  await expect(page.locator('.herohead').getByText('NPC')).toBeVisible();
  await page.getByRole('button', { name: 'Send a raven' }).click();
  await page.getByRole('button', { name: 'I will keep them' }).click({ timeout: 2000 }).catch(() => undefined);
  if (!page.url().includes('/ravens/')) await page.getByRole('button', { name: 'Send a raven' }).click();
  await page.getByLabel('Message').fill('What should I listen to next?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.bubble.mine')).toHaveCount(1);
  await expect(page.locator('.bubble:not(.mine)')).toHaveCount(1, { timeout: 10_000 });
});

test('subscriptions arrive from another app, and everyday names are one switch away', async ({ page }) => {
  await arrive(page);
  await page.goto('./#/settings?tab=data');
  await page.locator('input[type=file][accept*=opml]').setInputFiles({ name: 'old-app.opml', mimeType: 'text/xml', buffer: Buffer.from(`<opml><body><outline text="The Lighthouse" xmlUrl="${FEED_URL}"/></body></opml>`) });
  await expect(page.getByText('1 quest accepted')).toBeVisible();
  await page.goto('./#/settings?tab=looks');
  await page.getByText('Speak the common tongue').click();
  await page.goto('./#/journal');
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await expect(page.locator('.show').getByText('The Lighthouse')).toBeVisible();
});
