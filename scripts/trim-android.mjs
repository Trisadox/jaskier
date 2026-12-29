// The app reads feeds directly, so the per-show files made for the website only add weight to the APK.
import { rm } from 'node:fs/promises';

await rm(new URL('../dist/catalog/shows/', import.meta.url), { recursive: true, force: true });
await rm(new URL('../dist/sw.js', import.meta.url), { force: true });
await rm(new URL('../dist/jaskier.apk', import.meta.url), { force: true });
