// Builds the Windows deliverables: an NSIS installer and a single-file portable .exe (x64).
//   node scripts/pack-win.mjs [--dir]        (--dir: only the unpacked folder, for quick checks)
// Everything large stays inside the project folder (caches in .cache, temp files in .tmp).
import { createRequire } from 'node:module';
import { mkdirSync, statSync, copyFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache');
const tmp = path.join(root, '.tmp', 'pack');
mkdirSync(tmp, { recursive: true });
mkdirSync(cache, { recursive: true });
// The packager downloads CommonJS helper scripts into the cache; this project is "type": "module",
// so mark the cache folder as CommonJS or Node would load those helpers as ES modules.
if (!existsSync(path.join(cache, 'package.json'))) writeFileSync(path.join(cache, 'package.json'), '{ "type": "commonjs" }\n');
process.env.ELECTRON_CACHE ||= path.join(cache, 'electron');
process.env.ELECTRON_BUILDER_CACHE ||= path.join(cache, 'electron-builder');
process.env.npm_config_cache ||= path.join(cache, 'npm');
process.env.TEMP = tmp;
process.env.TMP = tmp;
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'; // unsigned build: do not look for certificates

const dirOnly = process.argv.includes('--dir');
const started = Date.now();
const { version } = await buildAll();

const require = createRequire(import.meta.url);
const { build, Platform, Arch } = require('electron-builder');
const config = structuredClone(require('../electron-builder.config.cjs'));
config.electronDownload = { cache: process.env.ELECTRON_CACHE };

const artifacts = await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget(dirOnly ? ['dir'] : ['nsis', 'portable'], Arch.x64),
  config,
  publish: 'never',
});

console.log(`\nWindows build of v${version} finished in ${((Date.now() - started) / 1000).toFixed(1)} s`);
if (!dirOnly) {
  const release = path.join(root, 'release');
  mkdirSync(release, { recursive: true });
  for (const file of artifacts.filter(f => f.endsWith('.exe'))) {
    const target = path.join(release, path.basename(file));
    copyFileSync(file, target);
    console.log(`${(statSync(target).size / 1048576).toFixed(1).padStart(8)} MB  ${path.relative(root, target)}`);
  }
}
