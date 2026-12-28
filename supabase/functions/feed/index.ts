// Fetches a podcast feed for the website, because many hosts do not let browsers read their feeds.
// It is deliberately not a general proxy: public addresses only, and nothing but podcast XML comes back.
// Deploy: npx supabase functions deploy feed --no-verify-jwt

const MAX_BYTES = 25 * 1024 * 1024;
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'GET, OPTIONS',
};
const refuse = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), { status, headers: { ...CORS, 'content-type': 'application/json' } });

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^192\.0\.0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^198\.1[89]\./, /^(22[4-9]|2[3-5]\d)\./];

function isPrivate(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  const v = mapped ?? ip;
  if (v.includes(':')) return /^(::1?$|f[cd]|fe[89ab]|ff|64:ff9b|::ffff:)/i.test(v);
  return PRIVATE_V4.some((r) => r.test(v));
}

async function assertPublic(url: URL): Promise<void> {
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only web links can be fetched.');
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) throw new Error('That port is not allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    if (isPrivate(host)) throw new Error('That address is not public.');
    return;
  }
  if (!host.includes('.') || /\.(local|internal|localhost|home|lan|corp)$/.test(host)) throw new Error('That address is not public.');
  const found = (await Promise.all((['A', 'AAAA'] as const).map((t) => Deno.resolveDns(host, t).catch(() => [] as string[])))).flat();
  if (found.some(isPrivate)) throw new Error('That address is not public.');
}

async function fetchFeed(start: string): Promise<{ body: Uint8Array; type: string }> {
  let url = new URL(start);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const r = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': 'Jaskier/0.1 (+https://github.com/Trisadox/jaskier)', accept: 'application/rss+xml, application/xml, text/xml, */*;q=0.5' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      await r.body?.cancel();
      url = new URL(r.headers.get('location')!, url);
      continue;
    }
    if (!r.ok || !r.body) throw new Error(`The feed answered ${r.status}.`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of r.body) {
      size += part.length;
      if (size > MAX_BYTES) throw new Error('That feed is too large.');
      parts.push(part);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      body.set(p, at);
      at += p.length;
    }
    return { body, type: r.headers.get('content-type') ?? 'application/xml' };
  }
  throw new Error('That link redirects too many times.');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'GET') return refuse(405, 'Only GET is supported.');
  const target = new URL(req.url).searchParams.get('url');
  if (!target) return refuse(400, 'Add ?url= with a feed address.');
  try {
    const { body, type } = await fetchFeed(target);
    const head = new TextDecoder().decode(body.subarray(0, 4096));
    if (!/<(rss|rdf:RDF|feed)[\s>]/i.test(head)) return refuse(415, 'That link is not a podcast feed.');
    return new Response(body, {
      headers: { ...CORS, 'content-type': /xml/i.test(type) ? type : 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=900', 'x-content-type-options': 'nosniff' },
    });
  } catch (e) {
    return refuse(502, e instanceof Error ? e.message : 'The feed could not be fetched.');
  }
});
