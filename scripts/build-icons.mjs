// Collects every icon mentioned in the source into one SVG sprite and fails on unknown names.
// Icons are from game-icons.net (CC BY 3.0). See the credits page in the app.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const require = createRequire(import.meta.url);
const { icons, aliases = {} } = require('@iconify-json/game-icons/icons.json');
const body = (name) => icons[name]?.body ?? icons[aliases[name]?.parent]?.body;

const used = new Map();
const missing = new Map();
const note = (map, name, file) => map.set(name, (map.get(name) ?? new Set()).add(file));

async function walk(dir) {
  for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
    if (e.isDirectory()) await walk(`${dir}${e.name}/`);
    else if (/\.tsx?$/.test(e.name)) {
      const file = `${dir}${e.name}`;
      // Words that are only being compared against are not icon names.
      const text = (await readFile(new URL(file, root), 'utf8')).replace(/[!=]==\s*'[^']*'/g, '');
      // Names in icon positions must exist. Other quoted words only count when they match.
      for (const m of text.matchAll(/(?:\bicon[:=]\s*\{?\s*|<Icon\s[^>]*?name=\{?\s*)['"]([a-z0-9-]+)['"]/g)) note(body(m[1]) ? used : missing, m[1], file);
      for (const m of text.matchAll(/'([a-z0-9]+(?:-[a-z0-9]+)*)'/g)) if (body(m[1])) note(used, m[1], file);
      for (const m of text.matchAll(/<Icon\s[^>]*?name=\{[^}]*\}/g)) for (const q of m[0].matchAll(/['"]([a-z0-9-]+)['"]/g)) note(body(q[1]) ? used : missing, q[1], file);
    }
  }
}
await walk('src/');

if (missing.size) {
  const names = Object.keys(icons);
  for (const [name, files] of missing) {
    const parts = name.split('-');
    const near = names.filter((n) => parts.some((p) => p.length > 2 && n.includes(p))).slice(0, 14);
    console.error(`unknown icon "${name}" in ${[...files].join(', ')}${near.length ? `\n    maybe: ${near.join(' ')}` : ''}`);
  }
  process.exit(1);
}
// Without a colour of their own, icons take the fill of whatever draws them.
const symbols = [...used.keys()].sort().map((n) => `<symbol id="${n}" viewBox="0 0 512 512">${body(n).replaceAll(' fill="currentColor"', '')}</symbol>`);
await mkdir(new URL('public/icons/', root), { recursive: true });
await writeFile(new URL('public/icons/sprite.svg', root), `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>\n`);
console.log(`${symbols.length} icons`);
