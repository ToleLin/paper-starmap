#!/usr/bin/env node
// Step 5b: zip-to-zip repack of the official Electron darwin zip into a branded macOS app bundle,
// done entirely on Windows. The bundle is NEVER extracted to disk, so no symlink privilege is needed:
// symlink entries, unix modes and every Mach-O byte are carried over from the official zip unchanged.
//
// What is edited (none of it is covered by any code signature in the official arm64 zip):
//   - top-level folder        Electron.app                 -> <Name>.app
//   - main executable         Contents/MacOS/Electron      -> Contents/MacOS/<Name>   (+ CFBundleExecutable)
//   - helper bundles          Electron Helper*.app         -> <Name> Helper*.app      (unless --keep-helper-names)
//   - Info.plist (app+helpers) name / identifier / versions / icon / ElectronAsarIntegrity
//   - Contents/Resources      + app.asar, + icon.icns, + Electron/Chromium licence files, - default_app.asar, - electron.icns
// What is never touched: every Mach-O file, every framework, every symlink.
//
// usage:
//   node 04-repack-mac.mjs --electron-zip <electron-vX-darwin-arm64.zip> --app <dir | app.asar>
//        --name "Hello Starmap" --bundle-id org.example.hellostarmap --app-version 0.1.0
//        [--build-version 1] [--icon icon.icns] [--category public.app-category.productivity]
//        [--copyright "..."] [--keep-helper-names] [--out out.zip] [--work-dir dir] [--mtime ISO8601]
//        [--manifest manifest.json] [--level 6] [--sabotage <mode>]   (sabotage = negative-control testing only)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { finished } from 'node:stream/promises';
import yazl from 'yazl';
import plist from 'plist';
import { createPackageWithOptions } from '@electron/asar';
import { openZip, listEntries, readEntry, unixMode, madeByHost, entryKind, octal } from './lib/zipread.mjs';
import { isMachO, parseMachOFile, findFuseWires, findIntegrityDigestSlots } from './lib/macho.mjs';
import { readAsarHeader, listAsarFiles } from './lib/asar-header.mjs';
import { validateIcns } from './lib/icns.mjs';
import { Vfs } from './lib/vfs.mjs';

const { values: opt } = parseArgs({
  options: {
    'electron-zip': { type: 'string' }, app: { type: 'string' }, name: { type: 'string' }, 'bundle-id': { type: 'string' },
    'app-version': { type: 'string' }, 'build-version': { type: 'string' }, icon: { type: 'string' }, category: { type: 'string' },
    copyright: { type: 'string' }, 'keep-helper-names': { type: 'boolean', default: false }, out: { type: 'string' },
    'work-dir': { type: 'string' }, mtime: { type: 'string' }, manifest: { type: 'string' }, level: { type: 'string', default: '6' },
    sabotage: { type: 'string' },
  },
});
const die = (msg) => { console.error(`ERROR: ${msg}`); process.exit(1); };
for (const k of ['electron-zip', 'app', 'name', 'bundle-id', 'app-version']) if (!opt[k]) die(`missing --${k}`);

// ---------- names ----------
const displayName = opt.name.trim();
// same idea as @electron/packager's sanitizeAppName(): one string is used for the .app folder, the main
// executable, CFBundleName and the helper prefix, because Electron locates "<CFBundleName> Helper*.app".
const exeName = displayName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '');
if (!exeName) die('--name is empty after sanitising');
if (/ Helper$/.test(exeName)) die('application names cannot end in " Helper" (Electron treats such executables as helper processes)');
if (exeName.toLowerCase() === 'electron') die('application name cannot be "Electron"');
if (/[^\x20-\x7e]/.test(exeName)) console.warn('WARNING: non-ASCII characters in the bundle/executable name; prefer an ASCII name and localise the display name instead');
const bundleId = opt['bundle-id'].replace(/ /g, '-').replace(/[^a-zA-Z0-9.-]/g, '');
if (bundleId !== opt['bundle-id']) console.warn(`WARNING: bundle id normalised to ${bundleId}`);
const helperBundleId = `${bundleId}.helper`;
const appVersion = String(opt['app-version']);
const buildVersion = String(opt['build-version'] ?? appVersion);
const renameHelpers = !opt['keep-helper-names'];
const level = Number(opt.level);
const mtime = opt.mtime ? new Date(opt.mtime) : process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000) : new Date();
if (Number.isNaN(mtime.getTime())) die('bad --mtime');
const srcZipPath = path.resolve(opt['electron-zip']);
const workDir = path.resolve(opt['work-dir'] ?? path.join(import.meta.dirname, 'out', 'build'));
fs.mkdirSync(workDir, { recursive: true });
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---------- read the official zip (central directory only; payloads are streamed into memory one by one) ----------
const zip = await openZip(srcZipPath);
const entries = await listEntries(zip);
const byName = new Map(entries.map((e) => [e.fileName, e]));
const need = (n) => byName.get(n) ?? die(`official zip has no entry ${n} - not an Electron darwin zip?`);
for (const e of entries) if (madeByHost(e) !== 3) die(`entry ${e.fileName} was not written on a UNIX host; unix modes are unavailable`);
const electronVersion = (await readEntry(zip, need('version'))).toString('utf8').trim();
need('Electron.app/Contents/Info.plist');
const mainExeEntry = need('Electron.app/Contents/MacOS/Electron');
const frameworkBinName = 'Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';
need(frameworkBinName);
const helperDirs = [...new Set(entries.map((e) => e.fileName.match(/^Electron\.app\/Contents\/Frameworks\/(Electron Helper[^/]*)\.app\//)?.[1]).filter(Boolean))];
if (!helperDirs.includes('Electron Helper')) die('no "Electron Helper.app" in the official zip');

// ---------- pre-flight: prove that the planned edits are outside every code signature ----------
const preflight = { electronVersion, arch: null, machO: [], sealedEntries: [], fuseWire: null, integrityDigest: null };
preflight.sealedEntries = entries.filter((e) => /(^|\/)_CodeSignature\//.test(e.fileName) || /CodeResources$/.test(e.fileName)).map((e) => e.fileName);
if (preflight.sealedEntries.length) die(`the official zip contains a sealed bundle (${preflight.sealedEntries[0]} ...). Adding or changing resources would break that seal; re-sign on macOS instead.`);
const exeToCheck = [mainExeEntry.fileName, ...helperDirs.map((h) => `Electron.app/Contents/Frameworks/${h}.app/Contents/MacOS/${h}`)];
for (const n of exeToCheck) {
  const buf = await readEntry(zip, need(n));
  if (!isMachO(buf)) die(`${n} is not a Mach-O file`);
  for (const s of parseMachOFile(buf)) {
    preflight.arch ??= s.cpu;
    const cd = s.signature?.codeDirectories[0];
    const rec = { name: n, cpu: s.cpu, signed: !!cd, flags: cd?.flags, identifier: cd?.identifier, nSpecialSlots: cd?.nSpecialSlots ?? 0, infoPlistBound: !!cd?.specialSlots.find((x) => x.index === -1 && !x.zero), resourcesBound: !!cd?.specialSlots.find((x) => x.index === -3 && !x.zero), pagesBad: cd?.pageHashes.bad ?? null };
    preflight.machO.push(rec);
    if (s.cpu === 'arm64' && !cd) die(`${n}: arm64 slice has no code signature - Apple silicon would refuse to run it`);
    if (rec.infoPlistBound) die(`${n}: its signature binds Info.plist (special slot -1). Editing Info.plist would invalidate it; this tool cannot be used with this Electron build.`);
    if (rec.resourcesBound) die(`${n}: its signature binds a CodeResources seal (special slot -3).`);
    if (rec.pagesBad) die(`${n}: signature page hashes do not match the file even before editing (${rec.pagesBad} bad pages)`);
  }
}
{
  const fw = await readEntry(zip, need(frameworkBinName));
  preflight.fuseWire = findFuseWires(fw).map((w) => ({ version: w.version, states: w.wire }));
  preflight.integrityDigest = findIntegrityDigestSlots(fw).map((d) => ({ used: d.used, version: d.version }));
  if (preflight.integrityDigest.some((d) => d.used)) die('the Electron Framework already carries an asar integrity digest; changing ElectronAsarIntegrity in Info.plist would make it fail closed.');
}

// ---------- app.asar ----------
let asarPath;
if (fs.statSync(opt.app).isDirectory()) {
  asarPath = path.join(workDir, 'app.asar');
  fs.rmSync(asarPath, { force: true });
  await createPackageWithOptions(path.resolve(opt.app), asarPath, {});
} else asarPath = path.resolve(opt.app);
const asarBuf = fs.readFileSync(asarPath);
const asarInfo = readAsarHeader(asarBuf);
const asarFiles = listAsarFiles(asarInfo.header);
if (!asarFiles.some((f) => f.path === 'package.json')) die('app.asar has no package.json at its root');
const unpacked = asarFiles.filter((f) => f.unpacked);
if (unpacked.length) die(`app.asar references ${unpacked.length} unpacked file(s) (app.asar.unpacked); this prototype does not copy them`);
const nativeAddons = asarFiles.filter((f) => /\.(node|dylib)$/.test(f.path));
if (nativeAddons.length) console.warn(`WARNING: ${nativeAddons.length} native binaries inside app.asar (${nativeAddons[0].path} ...). They must be darwin-arm64 builds carrying at least an ad-hoc signature.`);

// ---------- icon ----------
let iconBuf = null;
const iconFileName = 'icon.icns';
if (opt.icon) {
  iconBuf = fs.readFileSync(opt.icon);
  const v = validateIcns(iconBuf);
  if (v.problems.length) die(`icon ${opt.icon} is not a valid .icns: ${v.problems.join('; ')}`);
}

// ---------- path mapping ----------
const APP = `${exeName}.app`;
const RES = `${APP}/Contents/Resources/`;
function mapPath(src) {
  if (src === 'LICENSE') return { out: `${RES}LICENSE.electron.txt`, action: 'move-into-bundle', defer: true };
  if (src === 'LICENSES.chromium.html') return { out: `${RES}LICENSES.chromium.html`, action: 'move-into-bundle', defer: true };
  if (src === 'version') return { drop: 'electron version marker, not part of the bundle' };
  if (src !== 'Electron.app/' && !src.startsWith('Electron.app/')) die(`unexpected top-level entry in the official zip: ${src}`);
  let rest = src.slice('Electron.app/'.length);
  if (rest === 'Contents/Resources/default_app.asar') return { drop: 'replaced by app.asar', replaceWith: 'asar' };
  if (rest === 'Contents/Resources/electron.icns' && iconBuf) return { drop: 'replaced by icon.icns', replaceWith: 'icon' };
  let action = 'pass';
  if (rest === 'Contents/MacOS/Electron') { rest = `Contents/MacOS/${exeName}`; action = 'rename'; }
  const m = rest.match(/^Contents\/Frameworks\/Electron (Helper[^/]*)\.app(\/.*)?$/);
  if (m && renameHelpers) {
    let inner = m[2] ?? '';
    if (inner === `/Contents/MacOS/Electron ${m[1]}`) inner = `/Contents/MacOS/${exeName} ${m[1]}`;
    rest = `Contents/Frameworks/${exeName} ${m[1]}.app${inner}`;
    action = 'rename';
  }
  // 'pass' = bytes and mode untouched (every path gets the new top-level folder name)
  return { out: `${APP}/${rest}`, action };
}

// ---------- Info.plist rewriting (plist@3.1.0, the library @electron/packager and electron-builder use) ----------
function rewriteMainPlist(buf) {
  const p = plist.parse(buf.toString('utf8'));
  p.CFBundleDisplayName = displayName;
  p.CFBundleName = exeName;
  p.CFBundleExecutable = exeName;
  p.CFBundleIdentifier = bundleId;
  p.CFBundleShortVersionString = appVersion;
  p.CFBundleVersion = buildVersion;
  if (iconBuf) p.CFBundleIconFile = iconFileName;
  p.ElectronAsarIntegrity = { 'Resources/app.asar': { algorithm: 'SHA256', hash: asarInfo.headerSha256 } };
  if (opt.category) p.LSApplicationCategoryType = opt.category;
  if (opt.copyright) p.NSHumanReadableCopyright = opt.copyright;
  return Buffer.from(plist.build(p) + '\n', 'utf8');
}
function rewriteHelperPlist(buf, helperBase /* e.g. "Helper (Renderer)" */) {
  const p = plist.parse(buf.toString('utf8'));
  const prefix = renameHelpers ? exeName : 'Electron';
  p.CFBundleDisplayName = `${renameHelpers ? displayName : 'Electron'} ${helperBase}`;
  p.CFBundleExecutable = `${prefix} ${helperBase}`;
  p.CFBundleName = helperBase === 'Helper' ? exeName : `${exeName} ${helperBase}`;
  p.CFBundleIdentifier = helperBundleId;
  p.CFBundleShortVersionString = appVersion;
  p.CFBundleVersion = buildVersion;
  return Buffer.from(plist.build(p) + '\n', 'utf8');
}

// ---------- build the plan ----------
const plan = []; const deferred = []; const dropped = [];
for (const e of entries) {
  const kind = entryKind(e); const mode = unixMode(e); const m = mapPath(e.fileName);
  if (m.drop) {
    dropped.push({ src: e.fileName, reason: m.drop });
    if (m.replaceWith === 'asar') plan.push({ out: `${RES}app.asar`, kind: 'file', mode: 0o100644, data: asarBuf, action: 'new:app.asar', compress: true });
    if (m.replaceWith === 'icon') plan.push({ out: `${RES}${iconFileName}`, kind: 'file', mode: 0o100644, data: iconBuf, action: 'new:icon', compress: true });
    continue;
  }
  const item = { out: m.out, src: e.fileName, kind, mode, action: m.action, entry: e, compress: e.compressionMethod !== 0 };
  if (e.fileName === 'Electron.app/Contents/Info.plist') item.transform = 'main-plist';
  const hm = e.fileName.match(/^Electron\.app\/Contents\/Frameworks\/Electron (Helper[^/]*)\.app\/Contents\/Info\.plist$/);
  if (hm) { item.transform = 'helper-plist'; item.helperBase = hm[1]; }
  if (kind === 'symlink') item.compress = false;
  (m.defer ? deferred : plan).push(item);
}
plan.push(...deferred);
if (!plan.some((p) => p.action === 'new:app.asar')) die('default_app.asar was not found, so app.asar had no slot (unexpected zip layout)');

// symlinks: targets are copied verbatim, so they must be relative, stay inside the bundle, and resolve
// (through any other symlinks) to the same file before and after the renames.
const srcToOut = new Map(plan.filter((p) => p.src).map((p) => [p.src.replace(/\/$/, ''), p.out.replace(/\/$/, '')]));
for (const p of plan.filter((x) => x.kind === 'symlink')) {
  p.target = (await readEntry(zip, p.entry)).toString('utf8');
  if (p.target.startsWith('/') || p.target.includes('\\') || p.target.includes('\0')) die(`symlink ${p.src} has an absolute/odd target ${JSON.stringify(p.target)}`);
}
const vfsSrc = new Vfs(plan.filter((p) => p.src).map((p) => ({ path: p.src, kind: p.kind, target: p.target })));
const vfsOut = new Vfs(plan.map((p) => ({ path: p.out, kind: p.kind, target: p.target })));
for (const p of plan.filter((x) => x.kind === 'symlink')) {
  const a = vfsSrc.resolve(path.posix.join(path.posix.dirname(p.src), p.target));
  if (a.error) die(`symlink ${p.src} -> ${p.target} is already dangling in the official zip: ${a.error}`);
  const b = vfsOut.resolve(path.posix.join(path.posix.dirname(p.out), p.target));
  if (b.error) die(`symlink ${p.out} -> ${p.target} would dangle after renaming: ${b.error}`);
  if (srcToOut.get(a.path) !== b.path) die(`symlink ${p.out} -> ${p.target} would resolve to ${b.path} instead of ${srcToOut.get(a.path)}`);
  p.resolvesTo = b.path;
}
// duplicates (macOS volumes are case-insensitive by default) and parent-before-child ordering
const seenCI = new Set(); const seenDirs = new Set(['']);
for (const p of plan) {
  const key = p.out.replace(/\/$/, '').toLowerCase();
  if (seenCI.has(key)) die(`two output entries collide on a case-insensitive volume: ${p.out}`);
  seenCI.add(key);
  const parent = path.posix.dirname(p.out.replace(/\/$/, ''));
  if (!seenDirs.has(parent === '.' ? '' : parent)) die(`entry ${p.out} would be written before its parent directory`);
  if (p.kind === 'dir') seenDirs.add(p.out.replace(/\/$/, ''));
}

// ---------- write the new zip ----------
const outZip = path.resolve(opt.out ?? path.join(import.meta.dirname, 'out', `${exeName}-${appVersion}-darwin-${preflight.arch}.zip`));
fs.mkdirSync(path.dirname(outZip), { recursive: true });
const zf = new yazl.ZipFile();
const ws = fs.createWriteStream(outZip);
zf.outputStream.pipe(ws);
const manifestEntries = [];
let firstSymlinkSabotaged = false;
for (const p of plan) {
  let mode = p.mode;
  if (p.kind === 'dir') {
    zf.addEmptyDirectory(p.out, { mtime, mode });
    // yazl writes only the unix mode; also set the MS-DOS "directory" bit like Info-ZIP does (0x41ed0010 in the official zip)
    const last = zf.entries?.[zf.entries.length - 1];
    if (last && last.isDirectory) last.externalFileAttributes = (last.externalFileAttributes | 0x10) >>> 0;
    manifestEntries.push({ out: p.out, src: p.src, kind: 'dir', mode: octal(mode), action: p.action });
    continue;
  }
  let data = p.data ?? (await readEntry(zip, p.entry));
  if (p.transform === 'main-plist') { data = rewriteMainPlist(data); p.action = 'rewrite-plist'; }
  if (p.transform === 'helper-plist') { data = rewriteHelperPlist(data, p.helperBase); p.action = 'rewrite-plist'; }
  // ---- negative-control hooks (never use for a real build) ----
  if (opt.sabotage === 'flip-macho' && p.src === mainExeEntry.fileName) { data = Buffer.from(data); data[0x3000] ^= 0x01; }
  if (opt.sabotage === 'symlink-as-file' && p.kind === 'symlink' && !firstSymlinkSabotaged) { mode = 0o100644; firstSymlinkSabotaged = true; }
  if (opt.sabotage === 'drop-exec-bit' && p.src === mainExeEntry.fileName) mode = 0o100644;
  if (opt.sabotage === 'bad-plist' && p.transform === 'main-plist') data = Buffer.concat([data, Buffer.from('<oops>')]);
  if (opt.sabotage === 'retarget-symlink' && p.kind === 'symlink' && !firstSymlinkSabotaged) { data = Buffer.from('Versions/B/nowhere'); firstSymlinkSabotaged = true; }
  zf.addBuffer(data, p.out, { mtime, mode, compress: p.compress, compressionLevel: p.compress ? level : undefined });
  manifestEntries.push({ out: p.out, src: p.src, kind: p.kind, mode: octal(mode), action: p.action, size: data.length, sha256: sha256(data), ...(p.kind === 'symlink' ? { target: data.toString('utf8') } : {}) });
}
zf.end();
await finished(ws);
zip.close();

const outStat = fs.statSync(outZip);
const manifest = {
  tool: '04-repack-mac.mjs', createdAt: new Date().toISOString(), entryMtime: mtime.toISOString(),
  source: { zip: srcZipPath, sha256: await new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(srcZipPath).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); }), electronVersion, entries: entries.length },
  params: { displayName, exeName, bundleId, helperBundleId, appVersion, buildVersion, renameHelpers, iconFileName: iconBuf ? iconFileName : 'electron.icns', category: opt.category ?? null, copyright: opt.copyright ?? null, sabotage: opt.sabotage ?? null },
  asar: { path: asarPath, size: asarBuf.length, sha256: sha256(asarBuf), headerSha256: asarInfo.headerSha256, files: asarFiles.filter((f) => !f.dir).map((f) => f.path) },
  preflight, dropped,
  output: { zip: outZip, size: outStat.size, entries: manifestEntries.length },
  entries: manifestEntries,
};
const manifestPath = path.resolve(opt.manifest ?? outZip.replace(/\.zip$/i, '') + '.manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));

const count = (k) => manifestEntries.filter((x) => x.kind === k).length;
console.log(`Electron ${electronVersion} (${preflight.arch}) -> ${outZip}`);
console.log(`  ${outStat.size} bytes, ${manifestEntries.length} entries: ${count('file')} files, ${count('dir')} dirs, ${count('symlink')} symlinks`);
console.log(`  bundle: ${APP}  executable: Contents/MacOS/${exeName}  id: ${bundleId}  version: ${appVersion} (${buildVersion})`);
console.log(`  helpers: ${renameHelpers ? `renamed to "${exeName} Helper*"` : 'kept as "Electron Helper*"'}; icon: ${iconBuf ? iconFileName : 'electron.icns (unchanged)'}`);
console.log(`  app.asar: ${asarBuf.length} bytes, header sha256 ${asarInfo.headerSha256}`);
console.log(`  pre-flight: ${preflight.machO.length} executables checked, all ${[...new Set(preflight.machO.map((m) => m.flags))].join('/')} with Info.plist unbound; fuse wire ${preflight.fuseWire.map((w) => w.states).join(',')}; integrity digest used=${preflight.integrityDigest.map((d) => d.used).join(',')}`);
console.log(`  dropped from the official zip: ${dropped.map((d) => d.src).join(', ')}`);
console.log(`  manifest: ${manifestPath}`);
if (opt.sabotage) console.log(`  !!! SABOTAGE MODE "${opt.sabotage}" - this output is deliberately broken (negative control)`);
