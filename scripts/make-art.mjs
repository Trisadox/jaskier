// Generates every texture and the app icons from code. No third-party artwork is involved.
// Usage: node scripts/make-art.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const p = (rel) => fileURLToPath(new URL(rel, root));
await mkdir(p('src/assets'), { recursive: true });
await mkdir(p('public/icons'), { recursive: true });

function rng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const png = (buf) => sharp(buf).png().toBuffer();

/* ---------------------------------------------------------------- planks */

async function planks(file, { size = 1024, count = 5, tones, dark, light, gap }) {
  const rand = rng(41);
  const widths = Array.from({ length: count }, () => 0.8 + rand() * 0.45);
  const total = widths.reduce((a, b) => a + b);
  const layers = [];
  let x = 0;
  for (let i = 0; i < count; i++) {
    const w = i === count - 1 ? size - x : Math.round((widths[i] / total) * size);
    const tone = tones[i % tones.length];
    const knots = Array.from({ length: rand() > 0.35 ? 1 : 0 }, () => {
      const kx = w * (0.25 + rand() * 0.5);
      const ky = 140 + rand() * (size - 280);
      const r = 9 + rand() * 12;
      return [2.6, 2, 1.5, 1]
        .map((k, n) => `<ellipse cx="${kx}" cy="${ky}" rx="${r * k * 0.72}" ry="${r * k * 1.5}" fill="${n === 3 ? dark : 'none'}" stroke="${dark}" stroke-width="${3 - n * 0.4}" opacity="${0.16 + n * 0.11}"/>`)
        .join('');
    }).join('');
    const plank = svg(
      w,
      size,
      `<defs>
        <filter id="g" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="${(0.055 + rand() * 0.03).toFixed(4)} 0.00390625" numOctaves="4" seed="${i * 7 + 3}" stitchTiles="stitch"/>
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.9 0 0 0 -0.72"/>
        </filter>
        <filter id="f" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.42 0.01171875" numOctaves="2" seed="${i * 5 + 11}" stitchTiles="stitch"/>
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 .86  0 0 0 0 .66  0 1.3 0 0 -0.6"/>
        </filter>
        <linearGradient id="edge" x1="0" x2="1"><stop offset="0" stop-color="${light}" stop-opacity=".22"/><stop offset=".05" stop-color="${light}" stop-opacity="0"/><stop offset=".9" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="${tone}"/>
      <rect width="100%" height="100%" filter="url(#g)" opacity=".85"/>
      ${knots}
      <rect width="100%" height="100%" filter="url(#f)" opacity=".16"/>
      <rect width="100%" height="100%" fill="url(#edge)"/>
      <rect x="${w - 3}" width="3" height="100%" fill="${gap}"/>`,
    );
    layers.push({ input: await png(plank), left: x, top: 0 });
    x += w;
  }
  await sharp({ create: { width: size, height: size, channels: 3, background: tones[0] } }).composite(layers).webp({ quality: 66 }).toFile(p(`src/assets/${file}`));
}

/* ------------------------------------------------------------- parchment */

function tornEdge(w, h, inset, rough, rand) {
  const pts = [];
  const side = (x0, y0, x1, y1, nx, ny) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.round(len / 9);
    let drift = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      drift = drift * 0.86 + (rand() - 0.5) * rough;
      const fade = Math.min(1, Math.min(t, 1 - t) * 9);
      const nick = rand() > 0.982 ? rough * (1.4 + rand() * 1.6) : 0;
      const d = (drift + (rand() - 0.5) * rough * 0.55 + nick) * fade;
      pts.push([x0 + (x1 - x0) * t + nx * d, y0 + (y1 - y0) * t + ny * d]);
    }
  };
  const a = inset;
  side(a, a, w - a, a, 0, 1);
  side(w - a, a, w - a, h - a, -1, 0);
  side(w - a, h - a, a, h - a, 0, -1);
  side(a, h - a, a, a, 1, 0);
  return `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
}

async function parchment(file, seed, { w = 760, h = 960, base = '#e6d2a6', deep = '#b98d4e', burn = '#5b3514' } = {}) {
  const rand = rng(seed);
  const d = tornEdge(w, h, 14, 9, rand);
  const stains = Array.from({ length: 6 }, () => {
    const r = 50 + rand() * 170;
    return `<ellipse cx="${rand() * w}" cy="${rand() * h}" rx="${r}" ry="${r * (0.6 + rand() * 0.6)}" fill="${rand() > 0.5 ? deep : '#fff1cd'}" opacity="${0.08 + rand() * 0.13}" filter="url(#soft)"/>`;
  }).join('');
  const body = svg(
    w,
    h,
    `<defs>
      <clipPath id="c"><path d="${d}"/></clipPath>
      <filter id="soft" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="34"/></filter>
      <filter id="burn" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="17"/></filter>
      <filter id="burn2" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3.2"/></filter>
      <filter id="cloud" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".011" numOctaves="4" seed="${seed}"/><feColorMatrix values="0 0 0 0 .48  0 0 0 0 .3  0 0 0 0 .1  1.5 0 0 0 -.62"/></filter>
      <filter id="fibre" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".5 .7" numOctaves="3" seed="${seed + 9}" result="n"/><feDiffuseLighting in="n" lighting-color="#fff" surfaceScale=".95" diffuseConstant="1.08"><feDistantLight azimuth="235" elevation="62"/></feDiffuseLighting></filter>
    </defs>
    <g clip-path="url(#c)">
      <rect width="100%" height="100%" fill="${base}"/>
      ${stains}
      <rect width="100%" height="100%" filter="url(#cloud)" opacity=".42"/>
      <path d="${d}" fill="none" stroke="${burn}" stroke-width="42" opacity=".42" filter="url(#burn)"/>
      <path d="${d}" fill="none" stroke="${burn}" stroke-width="7" opacity=".62" filter="url(#burn2)"/>
    </g>`,
  );
  const lit = svg(w, h, `<defs><filter id="fibre" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".5 .7" numOctaves="3" seed="${seed + 9}" result="n"/><feDiffuseLighting in="n" lighting-color="#fff" surfaceScale=".9" diffuseConstant="1.1"><feDistantLight azimuth="235" elevation="62"/></feDiffuseLighting></filter></defs><rect width="100%" height="100%" filter="url(#fibre)"/>`);
  const mask = svg(w, h, `<path d="${d}" fill="#fff"/>`);
  const flat = await sharp(await png(body)).composite([{ input: await png(lit), blend: 'multiply' }]).png().toBuffer();
  await sharp(flat).composite([{ input: await png(mask), blend: 'dest-in' }]).webp({ quality: 74, alphaQuality: 88 }).toFile(p(`src/assets/${file}`));
}

/* ------------------------------------------------ seamless flat textures */

async function tile(file, { size = 512, base, freq, octaves = 4, seed, tint, amount, light = 1, scale = 1.4, elevation = 58, quality = 60 }) {
  const f = (n) => (Math.round(n * size) / size).toFixed(6);
  const body = svg(
    size,
    size,
    `<defs>
      <filter id="n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${f(freq)}" numOctaves="${octaves}" seed="${seed}" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 ${tint[0]}  0 0 0 0 ${tint[1]}  0 0 0 0 ${tint[2]}  ${amount} 0 0 0 ${-amount * 0.4}"/></filter>
    </defs><rect width="100%" height="100%" fill="${base}"/><rect width="100%" height="100%" filter="url(#n)"/>`,
  );
  const relief = svg(
    size,
    size,
    `<defs><filter id="r" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${f(freq * 9)}" numOctaves="3" seed="${seed + 5}" stitchTiles="stitch"/><feDiffuseLighting lighting-color="#fff" surfaceScale="${scale}" diffuseConstant="${light}"><feDistantLight azimuth="235" elevation="${elevation}"/></feDiffuseLighting></filter></defs><rect width="100%" height="100%" filter="url(#r)"/>`,
  );
  await sharp(await png(body)).composite([{ input: await png(relief), blend: 'multiply' }]).webp({ quality }).toFile(p(`src/assets/${file}`));
}

/* ------------------------------------------------------------- the emblem */

const petal = (cx, cy, r, angle) => {
  const w = r * 0.72;
  return `<g transform="translate(${cx} ${cy}) rotate(${angle})">
    <path d="M0 ${-r * 0.1}C${-w * 0.7} ${-r * 0.3} ${-w} ${-r * 0.95} ${-w * 0.3} ${-r * 1.04}Q0 ${-r * 0.93} ${w * 0.3} ${-r * 1.04}C${w} ${-r * 0.95} ${w * 0.7} ${-r * 0.3} 0 ${-r * 0.1}Z" fill="url(#petal)" stroke="#8a5a0c" stroke-width="${r * 0.035}"/>
    <path d="M0 ${-r * 0.24}V${-r * 0.8}M${-w * 0.2} ${-r * 0.34}Q${-w * 0.42} ${-r * 0.6} ${-w * 0.4} ${-r * 0.82}M${w * 0.2} ${-r * 0.34}Q${w * 0.42} ${-r * 0.6} ${w * 0.4} ${-r * 0.82}" stroke="#b9790f" stroke-width="${r * 0.03}" fill="none" stroke-linecap="round" opacity=".55"/>
  </g>`;
};
const buttercup = (cx, cy, r) => `
  ${[0, 72, 144, 216, 288].map((a) => petal(cx, cy, r, a)).join('')}
  <circle cx="${cx}" cy="${cy}" r="${r * 0.27}" fill="#c98a12"/>
  ${Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return `<circle cx="${cx + Math.cos(a) * r * 0.32}" cy="${cy + Math.sin(a) * r * 0.32}" r="${r * 0.05}" fill="#fff0a8" stroke="#a86f0a" stroke-width="${r * 0.012}"/>`;
  }).join('')}
  <circle cx="${cx}" cy="${cy}" r="${r * 0.17}" fill="#7f9a2a"/><circle cx="${cx - r * 0.04}" cy="${cy - r * 0.05}" r="${r * 0.07}" fill="#b9cf55"/>`;

/** A lute whose rosette is a buttercup. `jaskier` is Polish for buttercup. */
const emblem = (ring = true) => `
  <defs>
    <radialGradient id="petal" cx=".5" cy="1" r="1.05"><stop offset="0" stop-color="#e09a12"/><stop offset=".5" stop-color="#ffd23c"/><stop offset="1" stop-color="#ffe98a"/></radialGradient>
    <linearGradient id="wood" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#f0b160"/><stop offset=".55" stop-color="#c97a2c"/><stop offset="1" stop-color="#7c3f12"/></linearGradient>
    <linearGradient id="neck" x1="0" x2="1"><stop offset="0" stop-color="#6d3a15"/><stop offset=".5" stop-color="#a4602a"/><stop offset="1" stop-color="#4d260b"/></linearGradient>
    <linearGradient id="gold" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".5" stop-color="#d8a13a"/><stop offset="1" stop-color="#8b5a14"/></linearGradient>
  </defs>
  ${ring ? '<circle cx="512" cy="512" r="438" fill="none" stroke="url(#gold)" stroke-width="16"/><circle cx="512" cy="512" r="414" fill="none" stroke="#d8a13a" stroke-width="4" stroke-dasharray="3 15" stroke-linecap="round"/>' : ''}
  <g transform="rotate(38 512 512)">
    <path d="M474 120L550 120L556 172L468 172Z" fill="#4d260b"/>
    <g fill="url(#gold)">${[0, 1, 2, 3].map((i) => `<rect x="${i % 2 ? 556 : 432}" y="${126 + i * 11}" width="36" height="9" rx="4.5"/>`).join('')}</g>
    <path d="M476 166H548L556 452H468Z" fill="url(#neck)"/>
    ${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${475 - i * 1.4} ${212 + i * 37}H${549 + i * 1.4}" stroke="#f1d08a" stroke-width="5" opacity=".85"/>`).join('')}
    <path d="M512 404C604 404 716 520 716 660C716 798 624 884 512 884C400 884 308 798 308 660C308 520 420 404 512 404Z" fill="url(#wood)" stroke="#4a230a" stroke-width="14"/>
    <path d="M512 430C590 430 690 534 690 660C690 782 610 858 512 858C414 858 334 782 334 660C334 534 434 430 512 430Z" fill="none" stroke="#f6d291" stroke-width="5" opacity=".6"/>
    <circle cx="512" cy="626" r="112" fill="#2a1408"/>
    <circle cx="512" cy="626" r="118" fill="none" stroke="url(#gold)" stroke-width="10"/>
    <rect x="420" y="784" width="184" height="20" rx="8" fill="#3c1c08"/>
    <g stroke="#fff3cf" stroke-width="3.4" opacity=".9">${[-27, -9, 9, 27].map((o) => `<path d="M${512 + o * 0.86} 166L${512 + o * 2} 790"/>`).join('')}</g>
    <g transform="rotate(-38 512 626)">${buttercup(512, 626, 128)}</g>
  </g>`;

const iconBg = `<defs><radialGradient id="bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#6b3517"/><stop offset=".55" stop-color="#2f170b"/><stop offset="1" stop-color="#140a05"/></radialGradient></defs>`;
const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${iconBg}<rect width="1024" height="1024" rx="224" fill="url(#bg)"/>${emblem()}</svg>`;
const square = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${iconBg}<rect width="1024" height="1024" fill="url(#bg)"/><g transform="translate(512 512) scale(.8) translate(-512 -512)">${emblem()}</g></svg>`;
const bare = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="60 60 904 904">${emblem(false)}</svg>`;
const foreground = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(512 512) scale(.6) translate(-512 -512)">${emblem(false)}</g></svg>`;

await writeFile(p('public/icons/jaskier.svg'), full);
await writeFile(p('src/assets/emblem.svg'), bare);
for (const s of [192, 512]) await sharp(Buffer.from(full), { density: 144 }).resize(s, s).png({ palette: true, quality: 90 }).toFile(p(`public/icons/icon-${s}.png`));
await sharp(Buffer.from(square), { density: 144 }).resize(512, 512).png({ palette: true, quality: 90 }).toFile(p('public/icons/maskable-512.png'));
await sharp(Buffer.from(square), { density: 144 }).resize(180, 180).png({ palette: true, quality: 90 }).toFile(p('public/icons/apple-touch-icon.png'));

/* Android launcher icons and splash */
const res = 'android/app/src/main/res';
for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  await mkdir(p(`${res}/mipmap-${d}`), { recursive: true });
  await sharp(Buffer.from(foreground), { density: 144 }).resize(108 * k, 108 * k).png().toFile(p(`${res}/mipmap-${d}/ic_launcher_foreground.png`));
  await sharp(Buffer.from(full), { density: 144 }).resize(48 * k, 48 * k).png().toFile(p(`${res}/mipmap-${d}/ic_launcher.png`));
  const round = await sharp(Buffer.from(square), { density: 144 }).resize(48 * k, 48 * k).png().toBuffer();
  await sharp(round).composite([{ input: svg(48 * k, 48 * k, `<circle cx="${24 * k}" cy="${24 * k}" r="${24 * k}" fill="#fff"/>`), blend: 'dest-in' }]).png().toFile(p(`${res}/mipmap-${d}/ic_launcher_round.png`));
}

/* Social preview card */
await sharp(
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">${iconBg}<rect width="1200" height="630" fill="url(#bg)"/><rect x="26" y="26" width="1148" height="578" fill="none" stroke="#d8a13a" stroke-width="3" opacity=".7"/><rect x="38" y="38" width="1124" height="554" fill="none" stroke="#d8a13a" stroke-width="1.5" opacity=".45"/><g transform="translate(66 96) scale(.43)">${emblem()}</g><text x="560" y="300" font-family="Georgia, serif" font-size="124" font-weight="700" fill="#ffd968">Jaskier</text><text x="564" y="368" font-family="Georgia, serif" font-size="37" fill="#ecd9b2">Every podcast is a quest.</text><text x="564" y="424" font-family="Georgia, serif" font-size="28" fill="#c9ae7e">Listen, earn your rank, and share tales</text><text x="564" y="462" font-family="Georgia, serif" font-size="28" fill="#c9ae7e">around the tavern hearth.</text></svg>`),
).png({ palette: true, quality: 88 }).toFile(p('public/icons/social-card.png'));

await planks('planks.webp', { tones: ['#4a2d18', '#543319', '#432814', '#583820', '#4b2f1b'], dark: '#1a0c04', light: '#e0a868', gap: '#0d0602' });
await planks('planks-frost.webp', { tones: ['#39424b', '#414b55', '#333c45', '#465059', '#3a444d'], dark: '#0f151b', light: '#cfe4f2', gap: '#090d11' });
for (const [i, seed] of [11, 29, 53].entries()) await parchment(`parchment-${i + 1}.webp`, seed);
await parchment('parchment-wide.webp', 71, { w: 1240, h: 400 });
await tile('paper.webp', { base: '#e6d3a9', freq: 0.012, seed: 4, tint: [0.5, 0.31, 0.1], amount: 0.62, light: 1.12, scale: 0.55, elevation: 63 });
await tile('leather.webp', { base: '#2a1911', freq: 0.02, seed: 8, tint: [0.06, 0.02, 0], amount: 1.1, light: 1.16, scale: 2.1, elevation: 60 });
await tile('stone.webp', { base: '#2b3138', freq: 0.014, seed: 21, tint: [0.03, 0.05, 0.07], amount: 1.3, light: 1.14, scale: 1.8, elevation: 60 });
console.log('art written');
