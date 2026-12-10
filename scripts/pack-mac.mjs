// Builds the macOS Apple-silicon (M-series) deliverable - on any operating system.
//
// electron-builder refuses to build macOS targets on Windows, and unpacking the macOS bundle
// needs symlink rights a normal Windows account lacks. So this takes the official
// electron-vX-darwin-arm64.zip and rewrites it entry by entry into a new zip (scripts/mac/repack.mjs):
// the app name, Info.plist, icon and app.asar change, while every executable, framework and
// symlink is carried over byte for byte - which keeps their ad-hoc code signatures valid.
// scripts/mac/validate.mjs then checks the result independently (45 checks).
//
//   node scripts/pack-mac.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll, readPkg } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const cache = path.join(root, '.cache', 'electron');
const work = path.join(root, '.tmp', 'mac');
mkdirSync(cache, { recursive: true });
mkdirSync(work, { recursive: true });

const pkg = await readPkg();
const { version } = await buildAll();
const electronVersion = require('electron/package.json').version;
const zipName = `electron-v${electronVersion}-darwin-arm64.zip`;

// 1. the official Electron build for Apple silicon (downloaded once, then verified every time)
let electronZip = path.join(cache, zipName);
if (!existsSync(electronZip)) {
  console.log(`downloading ${zipName} ...`);
  const { downloadArtifact } = require('@electron/get');
  electronZip = await downloadArtifact({ version: electronVersion, platform: 'darwin', arch: 'arm64', artifactName: 'electron', cacheRoot: cache });
}
const expected = JSON.parse(readFileSync(require.resolve('electron/checksums.json'), 'utf8'))[zipName];
const actual = await new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(electronZip).on('data', d => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});
if (!expected || expected !== actual) {
  console.error(`checksum mismatch for ${zipName}\n  expected ${expected}\n  actual   ${actual}`);
  process.exit(1);
}
console.log(`${zipName}: sha256 matches the checksum shipped with the electron package`);

// 2. repack
const release = path.join(root, 'release');
mkdirSync(release, { recursive: true });
const outZip = path.join(release, `PaperStarmap-${version}-mac-arm64.zip`);
const manifest = path.join(work, 'manifest.json');
const run = (script, args) => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'mac', script), ...args], { stdio: 'inherit', cwd: root });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run('repack.mjs', [
  '--electron-zip', electronZip,
  '--app', path.join(root, 'app'),
  '--name', pkg.productName,
  '--bundle-id', 'com.paperstarmap.app',
  '--app-version', version,
  '--icon', path.join(root, 'build', 'icon.icns'),
  '--category', 'public.app-category.education',
  '--copyright', `Copyright © ${new Date().getFullYear()} Paper Starmap`,
  '--out', outZip,
  '--work-dir', work,
  '--manifest', manifest,
]);

// 3. validate the result against the official zip
run('validate.mjs', ['--orig', electronZip, '--out', outZip, '--manifest', manifest, '--app-dir', path.join(root, 'app'), '--verify-dir', path.join(work, 'verify'), '--json', path.join(work, 'validate-report.json'), '--quiet']);

console.log(`\n${(statSync(outZip).size / 1048576).toFixed(1)} MB  ${path.relative(root, outZip)}`);
