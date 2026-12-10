// Dev server for the renderer (browser mode): rebuilds on change and live-reloads.
// Usage: node scripts/dev.mjs [port]
import { context } from 'esbuild';
import { watch } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { root, readPkg, rendererOptions, copyStatic } from './build.mjs';

const port = Number(process.argv[2] || process.env.PORT || 5273);
const outdir = path.join(root, '.dev');

const pkg = await readPkg();
await rm(outdir, { recursive: true, force: true });
await copyStatic(outdir, { dev: true });

const ctx = await context(rendererOptions({ outdir, dev: true, version: pkg.version }));
await ctx.watch();
const server = await ctx.serve({ servedir: outdir, port, host: '127.0.0.1' });

// index.html and public assets are not part of the esbuild graph; copy them again when they change.
let timer = null;
watch(path.join(root, 'src/renderer'), { recursive: true }, (_event, file) => {
  if (!file || !/(index\.html|public[\\/])/.test(String(file))) return;
  clearTimeout(timer);
  timer = setTimeout(() => copyStatic(outdir, { dev: true }).catch(err => console.error(err)), 80);
});

console.log(`dev server: http://127.0.0.1:${server.port}/`);
