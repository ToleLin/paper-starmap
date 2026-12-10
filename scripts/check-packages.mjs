// Starts each Windows deliverable for real and checks that the app comes up:
//   1. the unpacked build, 2. the single-file portable .exe (data must land next to the exe),
//   3. the installer: silent install into a scratch folder, start, silent uninstall.
// Usage: node scripts/check-packages.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPkg } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version, productName } = await readPkg();
const scratch = path.join(root, '.tmp', 'packages');
rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
const tmp = path.join(scratch, 'temp');
mkdirSync(tmp, { recursive: true });

const results = [];
const ok = (name, cond, detail = '') => { results.push(Boolean(cond)); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };

function smoke(label, exe, { userData, cwd } = {}) {
  const out = path.join(scratch, `${label}.json`);
  const env = { ...process.env, STARMAP_SMOKE_OUT: out, STARMAP_MOCK: '1', STARMAP_HIDDEN: '1', TEMP: tmp, TMP: tmp };
  if (userData) env.STARMAP_USER_DATA = userData; else delete env.STARMAP_USER_DATA;
  const started = Date.now();
  const run = spawnSync(exe, [], { env, cwd: cwd || path.dirname(exe), timeout: 120000, windowsHide: true });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  let report = null;
  try { report = JSON.parse(readFileSync(out, 'utf8')); } catch { /* no report written */ }
  ok(`${label}: starts and renders the home screen`, run.status === 0 && report?.ok === true, `exit ${run.status}, ${seconds} s${report ? `, v${report.version}, Electron ${report.electron}, heading "${report.heading}"` : ', no report'}`);
  return report;
}

// 1. unpacked
const unpacked = path.join(root, 'dist', 'win-unpacked', `${productName}.exe`);
const r1 = smoke('unpacked', unpacked, { userData: path.join(scratch, 'ud-unpacked') });
ok('unpacked: runs as a packaged app from app.asar', r1?.packaged === true && r1?.bridge === true);

// 2. portable: copy it somewhere and check that its data stays next to it
const portableDir = path.join(scratch, 'portable');
mkdirSync(portableDir, { recursive: true });
const portableExe = path.join(portableDir, 'PaperStarmap-portable.exe');
copyFileSync(path.join(root, 'release', `PaperStarmap-${version}-win-x64-portable.exe`), portableExe);
const r2 = smoke('portable', portableExe);
ok('portable: keeps its data in a folder next to the exe', r2?.portable === true && path.resolve(r2?.userData || '') === path.join(portableDir, 'PaperStarmap-data'), r2?.userData || '');
ok('portable: the data folder was created', existsSync(path.join(portableDir, 'PaperStarmap-data')));

// 3. installer
const installDir = path.join(scratch, 'installed');
const setup = path.join(root, 'release', `PaperStarmap-${version}-win-x64-setup.exe`);
const install = spawnSync(setup, ['/S', `/D=${installDir}`], { timeout: 180000, windowsHide: true, env: { ...process.env, TEMP: tmp, TMP: tmp } });
const installedExe = path.join(installDir, `${productName}.exe`);
ok('installer: silent install completes', install.status === 0 && existsSync(installedExe), `exit ${install.status}`);
if (existsSync(installedExe)) {
  const r3 = smoke('installed', installedExe, { userData: path.join(scratch, 'ud-installed') });
  ok('installed: not in portable mode', r3?.portable === false);
  const uninstaller = readdirSync(installDir).find(f => /^Uninstall .*\.exe$/i.test(f));
  ok('installer: an uninstaller is present', Boolean(uninstaller), uninstaller || '');
  if (uninstaller) {
    // "_?=" makes the NSIS uninstaller run in place and wait, instead of re-launching from a temp copy.
    const un = spawnSync(path.join(installDir, uninstaller), ['/S', `_?=${installDir}`], { timeout: 120000, windowsHide: true, env: { ...process.env, TEMP: tmp, TMP: tmp } });
    ok('installer: silent uninstall removes the program', un.status === 0 && !existsSync(installedExe), `exit ${un.status}`);
  }
}
rmSync(installDir, { recursive: true, force: true });

const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} package checks passed`);
process.exit(failed ? 1 : 0);
