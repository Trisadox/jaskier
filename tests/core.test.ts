import { describe, expect, it, vi } from 'vitest';
import { storyOrder } from '../src/lib/directory';
import { guessKind, parseDuration, parseFeed } from '../src/lib/feedParser';
import { chaptersFromNotes, loadTranscript, readOpml, writeOpml } from '../src/lib/formats';
import { directRef, pathOf, proofIn } from '../src/lib/links';
import { recommend } from '../src/lib/recs';
import { addDays, b64url, episodeId, fmtClock, fnv, podcastGuid, toPlain, weekKey } from '../src/lib/util';

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>The Lighthouse &amp; the Lute</title>
  <description><![CDATA[<p>A keeper hears music in the fog.</p><p>Season two out now.</p>]]></description>
  <itunes:author>Saltmother Audio</itunes:author>
  <itunes:type>serial</itunes:type>
  <itunes:image href="http://example.com/cover.jpg"/>
  <itunes:category text="Fiction"><itunes:category text="Drama"/></itunes:category>
  <podcast:funding url="https://example.com/tip">Toss a coin</podcast:funding>
  <podcast:podroll><podcast:remoteItem feedGuid="abc" feedUrl="https://example.com/other.xml"/></podcast:podroll>
  <item>
    <title>2. The Second Bell</title><guid isPermaLink="false">ep-2</guid>
    <pubDate>Tue, 12 Mar 2024 09:00:00 GMT</pubDate>
    <enclosure url="https://cdn.example.com/2.mp3" length="1234" type="audio/mpeg"/>
    <itunes:duration>1:02:03</itunes:duration><itunes:season>1</itunes:season><itunes:episode>2</itunes:episode>
    <content:encoded>&lt;p&gt;Rain &amp;amp; static&lt;/p&gt;</content:encoded>
    <podcast:chapters url="https://example.com/2.json" type="application/json+chapters"/>
    <podcast:transcript url="https://example.com/2.html" type="text/html"/>
    <podcast:transcript url="https://example.com/2.srt" type="application/srt" language="en"/>
  </item>
  <item>
    <title>Introducing: Somebody Else's Show</title><guid>promo</guid>
    <pubDate>Wed, 13 Mar 2024 09:00:00 GMT</pubDate>
    <enclosure url="https://cdn.example.com/p.mp3" type="audio/mpeg"/><itunes:duration>1800</itunes:duration>
  </item>
  <item>
    <title>1. The First Bell</title>
    <pubDate>Tue, 05 Mar 2024 09:00:00 GMT</pubDate>
    <enclosure url="https://cdn.example.com/1.mp3" type="audio/mpeg"/><itunes:duration>45:30</itunes:duration>
  </item>
  <item><title>Text only post</title><guid>none</guid></item>
</channel></rss>`;

describe('identity', () => {
  it('computes podcast GUIDs from the Podcasting 2.0 specification', () => {
    expect(podcastGuid('https://podnews.net/rss')).toBe('9b024349-ccf0-5f69-a609-6b82873eab3c');
    expect(podcastGuid('http://mp3s.nashownotes.com/pc20rss.xml/')).toBe('917393e3-1b1e-5cef-ace4-edaa54e1f810');
  });

  it('round-trips feed links through share references', () => {
    const url = 'https://example.com/feed?name=Žluťoučký&x=1';
    expect(b64url.decode(b64url.encode(url))).toBe(url);
    expect(b64url.encode(url)).toMatch(/^[\w-]+$/);
  });

  it('gives episodes the same id as the Android feed watcher does', () => {
    // The same vectors are asserted in FeedsTest.kt.
    expect(['foobar', 'https://example.com/?p=123', 'Zżółty jaśmin'].map(fnv)).toEqual(['214ng2xt5fmco', '1gzd0n74w37pq', '10esd6hzbiwhh']);
    expect(episodeId('917393e3-369a-5933-ac16-4bbfbd3a1f1e', 'foobar')).toBe('917393e3-214ng2xt5fmco');
  });
});

describe('feeds', () => {
  const { podcast, episodes } = parseFeed(FEED, 'https://example.com/feed.xml');

  it('reads the show', () => {
    expect(podcast).toMatchObject({
      title: 'The Lighthouse & the Lute',
      author: 'Saltmother Audio',
      serial: true,
      genres: ['Fiction', 'Drama'],
      artwork: 'https://example.com/cover.jpg',
      description: 'A keeper hears music in the fog.\nSeason two out now.',
      funding: [{ url: 'https://example.com/tip', text: 'Toss a coin' }],
    });
    expect(podcast.podroll?.[0].feedUrl).toBe('https://example.com/other.xml');
  });

  it('keeps playable items only and falls back to the enclosure when a guid is missing', () => {
    expect(episodes.map((e) => e.title)).toEqual(["Introducing: Somebody Else's Show", '2. The Second Bell', '1. The First Bell']);
    expect(episodes[2].guid).toBe('https://cdn.example.com/1.mp3');
    expect(episodes[1]).toMatchObject({ duration: 3723, season: 1, number: 2, html: '<p>Rain &amp; static</p>', summary: 'Rain & static' });
    expect(episodes[1].transcripts).toHaveLength(2);
  });

  it('separates story chapters from promos so story order works', () => {
    expect(storyOrder(episodes.filter((e) => e.kind === 'full')).map((e) => e.title)).toEqual(['1. The First Bell', '2. The Second Bell']);
    expect(guessKind('', 'Season 3 Trailer', 90)).toBe('trailer');
    expect(guessKind('', 'The Trailer Park', 2400)).toBe('full');
    expect(guessKind('bonus', 'Q&A', 2400)).toBe('bonus');
  });

  it('orders chapters uploaded on the same day by their numbers', () => {
    const at = Date.UTC(2020, 0, 1, 8);
    const eps = [
      { publishedAt: at + 5000, season: 1, number: 1 },
      { publishedAt: at, season: 1, number: 3 },
      { publishedAt: at + 2000, season: 1, number: 2 },
    ];
    expect(storyOrder(eps).map((e) => e.number)).toEqual([1, 2, 3]);
  });

  it('rejects pages that are not feeds', () => {
    expect(() => parseFeed('<html><body>Not found</body></html>', 'https://example.com')).toThrow(/not a podcast feed/);
  });

  it('parses the duration formats seen in the wild', () => {
    expect(['59', '02:05', '1:00:00', '', 'abc'].map(parseDuration)).toEqual([59, 125, 3600, 0, 0]);
  });
});

describe('formats', () => {
  it('finds chapters hiding in show notes', () => {
    const html = '<ul><li>00:00 Cold open</li><li>(12:30) The door</li><li>1:02:10 - Credits</li></ul>';
    expect(chaptersFromNotes(html)).toEqual([
      { start: 0, title: 'Cold open' },
      { start: 750, title: 'The door' },
      { start: 3730, title: 'Credits' },
    ]);
    expect(chaptersFromNotes('<p>We recorded at 10:30 in the morning.</p>')).toEqual([]);
  });

  it('reads transcripts with speakers and joins broken lines', async () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nALICE: Did you hear\n\n2\n00:00:02,100 --> 00:00:03,000\nthat?\n\n3\n00:00:04,000 --> 00:00:05,000\nBOB: No.\n';
    vi.stubGlobal('fetch', async () => new Response(srt));
    const { cues } = await loadTranscript({ url: 'https://example.com/a.srt', type: 'application/srt' });
    expect(cues).toEqual([
      { start: 1, end: 3, text: 'Did you hear that?', speaker: 'ALICE' },
      { start: 4, end: 5, text: 'No.', speaker: 'BOB' },
    ]);
    vi.unstubAllGlobals();
  });

  it('round-trips subscriptions through OPML and ignores unsafe links', () => {
    const shows = [{ title: 'Salt & "Smoke"', feedUrl: 'https://example.com/a?x=1&y=2' }];
    expect(readOpml(writeOpml(shows))).toEqual(shows);
    expect(readOpml('<outline text="x" xmlUrl="javascript:alert(1)"/>')).toEqual([]);
  });

  it('turns markup into readable text', () => {
    expect(toPlain('<p>One&nbsp;two</p><script>bad()</script><p>three&#8230;</p>')).toBe('One two\nthree…');
  });

  it('formats clocks and weeks', () => {
    expect([fmtClock(5), fmtClock(3725)]).toEqual(['0:05', '1:02:05']);
    expect(weekKey('2026-12-28')).toBe('2026-12-28');
    expect(weekKey('2027-01-03')).toBe('2026-12-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('pasted links', () => {
  it('recognises Jaskier, Apple and feed addresses, and leaves plain words alone', () => {
    expect(directRef('https://trisadox.github.io/jaskier/#/podcast/a909552816?t=9')).toBe('a909552816');
    expect(directRef('https://trisadox.github.io/jaskier/p/wolf-359-909552816/')).toBe('a909552816');
    expect(directRef('https://podcasts.apple.com/gb/podcast/wolf-359/id909552816?i=1')).toBe('a909552816');
    const feed = `f${b64url.encode('https://example.com/feed')}`;
    expect(['https://example.com/feed', 'feed://example.com/feed', 'feed:https://example.com/feed'].map(directRef)).toEqual([feed, feed, feed]);
    expect(directRef('wolf 359')).toBeUndefined();
  });

  it('takes the proof out of a password letter, and out of nothing else', () => {
    const site = 'https://trisadox.github.io/jaskier/';
    expect(proofIn(`${site}#token_hash=ab12&type=recovery`)).toEqual({ hash: 'ab12' });
    expect(proofIn(`${site}#access_token=aa.bb&expires_in=3600&refresh_token=cc&token_type=bearer&type=recovery`)).toEqual({ access: 'aa.bb', refresh: 'cc' });
    expect(proofIn(`${site}?error=access_denied&error_code=otp_expired#error=access_denied&error_code=otp_expired`)).toBe('stale');
    // A stranger's own sign-in, wrapped in a link, must not get anywhere.
    expect(proofIn(`${site}#access_token=aa.bb&refresh_token=cc&type=signup`)).toBeUndefined();
    expect(proofIn(`${site}#token_hash=ab12&type=email`)).toBeUndefined();
    expect([site, `${site}#/podcast/a909552816?type=recovery`, `${site}p/wolf-359-909552816/`].map(proofIn)).toEqual([undefined, undefined, undefined]);
  });

  it('opens links inside the app', () => {
    expect(pathOf('https://trisadox.github.io/jaskier/#/podcast/a909552816/x?t=9')).toBe('/podcast/a909552816/x?t=9');
    expect(pathOf('https://trisadox.github.io/jaskier/p/wolf-359-909552816/')).toBe('/podcast/a909552816');
    expect(['jaskier://journal', 'jaskier://open/journal', 'jaskier://open'].map(pathOf)).toEqual(['/journal', '/journal', '/']);
    expect(pathOf('https://trisadox.github.io/jaskier/')).toBeUndefined();
  });
});

describe('recommendations', () => {
  const show = (title: string, tags: string[], keywords: Record<string, number>, author = title) => ({ ref: title, title, author, artwork: '', genres: ['Fiction'], tags, keywords });
  const shelf = [
    show('Deep Cold', ['horror', 'found-footage'], { ice: 1, outpost: 0.8, signal: 0.5 }),
    show('Laugh Track', ['comedy'], { office: 1, prank: 0.7 }),
    show('Star Diner', ['sci-fi', 'comedy'], { galaxy: 1, diner: 0.9 }),
    show('The White Vault', ['horror', 'found-footage'], { ice: 1, vault: 1 }),
  ];
  const source = { title: 'The White Vault', author: 'Fool and Scholar', description: 'An outpost under the ice', tags: ['horror', 'found-footage'], genres: ['Fiction'] };

  it('prefers shows that share themes, never suggests the show itself, and says why', () => {
    const out = recommend([{ show: source }], shelf);
    expect(out[0].show.title).toBe('Deep Cold');
    expect(out[0].because.join()).toContain('horror');
    expect(out.map((s) => s.show.title)).not.toContain('The White Vault');
  });

  it('lets the chapters you heard steer the result', () => {
    const plain = { ...source, title: 'Anthology', tags: ['anthology'], description: '' };
    const out = recommend([{ show: plain, heard: [{ title: 'The Galaxy Diner', summary: 'A diner at the edge of the galaxy' }] }], shelf);
    expect(out[0]?.show.title).toBe('Star Diner');
  });
});
