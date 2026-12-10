// Builds the app into ./app (renderer bundle + Electron main/preload + minimal package.json).
// Usage: node scripts/build.mjs [--dev]
import { build } from 'esbuild';
import { rm, mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const outDir = path.join(root, 'app');

export async function readPkg() {
  return JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
}

/** esbuild options for the renderer bundle (shared by build and dev server). */
export function rendererOptions({ outdir, dev, version }) {
  return {
    entryPoints: { app: path.join(root, 'src/renderer/main.jsx') },
    outdir,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome130', 'safari17'],
    jsx: 'automatic',
    jsxImportSource: 'preact',
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __DEV__: JSON.stringify(Boolean(dev)),
    },
    minify: !dev,
    sourcemap: dev ? 'linked' : false,
    legalComments: 'none',
    logLevel: 'warning',
  };
}

/** Copies the static renderer files (index.html and public assets) next to the bundle. */
export async function copyStatic(outdir, { dev = false } = {}) {
  await mkdir(outdir, { recursive: true });
  let html = await readFile(path.join(root, 'src/renderer/index.html'), 'utf8');
  if (dev) {
    html = html.replace('</body>', '<script src="dev-reload.js"></script></body>');
    await writeFile(
      path.join(outdir, 'dev-reload.js'),
      "new EventSource('/esbuild').addEventListener('change', () => location.reload());\n",
    );
  }
  await writeFile(path.join(outdir, 'index.html'), html);
  const pub = path.join(root, 'src/renderer/public');
  if (existsSync(pub)) await cp(pub, outdir, { recursive: true });
}

export async function buildAll({ dev = false } = {}) {
  const pkg = await readPkg();
  await rm(outDir, { recursive: true, force: true });
  const rendererOut = path.join(outDir, 'renderer');
  await mkdir(rendererOut, { recursive: true });

  await build(rendererOptions({ outdir: rendererOut, dev, version: pkg.version }));
  await copyStatic(rendererOut);

  const electronSrc = path.join(root, 'src/electron');
  if (existsSync(path.join(electronSrc, 'main.js'))) {
    await build({
      entryPoints: { main: path.join(electronSrc, 'main.js'), preload: path.join(electronSrc, 'preload.js') },
      outdir: outDir,
      outExtension: { '.js': '.cjs' },
      bundle: true,
      format: 'cjs',
      platform: 'node',
      target: ['node22'],
      external: ['electron'],
      define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEV__: JSON.stringify(Boolean(dev)) },
      minify: false,
      legalComments: 'none',
      logLevel: 'warning',
    });
  }

  const appPkg = {
    name: pkg.name,
    productName: pkg.productName,
    version: pkg.version,
    description: pkg.description,
    author: pkg.author,
    license: pkg.license,
    main: 'main.cjs',
  };
  await writeFile(path.join(outDir, 'package.json'), JSON.stringify(appPkg, null, 2) + '\n');
  return { outDir, version: pkg.version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dev = process.argv.includes('--dev');
  const t0 = performance.now();
  const { outDir: out, version } = await buildAll({ dev });
  console.log(`built v${version} -> ${out} in ${Math.round(performance.now() - t0)} ms`);
}
