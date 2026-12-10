#!/usr/bin/env node
// Step 5c: independent static validation of a repacked macOS bundle zip against the official Electron zip.
// Nothing is extracted except app.asar (a few KB) into --verify-dir for @electron/asar to list.
// The path mapping is re-derived here (inverse direction) instead of trusting the repack script.
//
// usage: node 05-validate.mjs --orig <electron zip> --out <repacked zip> --manifest <json> [--app-dir <src dir>] [--verify-dir dir] [--json report.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import plist from 'plist';
import { listPackage, extractFile, getRawHeader } from '@electron/asar';
import { openZip, listEntries, readEntry, unixMode, madeByHost, entryKind, octal } from './lib/zipread.mjs';
import { isMachO, parseMachOFile, findFuseWires, findIntegrityDigestSlots } from './lib/macho.mjs';
import { parsePlistStrict } from './lib/plist-strict.mjs';
import { readAsarHeader, listAsarFiles, readAsarFile } from './lib/asar-header.mjs';
import { validateIcns } from './lib/icns.mjs';
import { Vfs } from './lib/vfs.mjs';

const { values: opt } = parseArgs({ options: { orig: { type: 'string' }, out: { type: 'string' }, manifest: { type: 'string' }, 'app-dir': { type: 'string' }, 'verify-dir': { type: 'string' }, json: { type: 'string' }, quiet: { type: 'boolean', default: false } } });
if (!opt.orig || !opt.out || !opt.manifest) { console.error('usage: node 05-validate.mjs --orig <zip> --out <zip> --manifest <json> [--app-dir dir]'); process.exit(2); }
const manifest = JSON.parse(fs.readFileSync(opt.manifest, 'utf8'));
const P = manifest.params;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const results = [];
const check = (id, title, ok, detail = '') => { results.push({ id, title, ok: !!ok, detail }); if (!opt.quiet || !ok) console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${title}${detail ? ` -- ${detail}` : ''}`); };
const strip = (p) => p.replace(/\/$/, '');

const zo = await openZip(opt.orig); const eo = await listEntries(zo);
const zn = await openZip(opt.out); const en = await listEntries(zn);
const origBy = new Map(eo.map((e) => [e.fileName, e]));
const newBy = new Map(en.map((e) => [e.fileName, e]));
const APP = `${P.exeName}.app`;

// ---------- inverse mapping: which official entry does an output entry claim to come from? ----------
function inverse(outName) {
  if (!outName.startsWith(`${APP}/`) && outName !== `${APP}/`) return { unexpected: 'outside the app bundle' };
  let rest = outName.slice(APP.length + 1);
  if (rest === 'Contents/Resources/LICENSE.electron.txt') return { src: 'LICENSE' };
  if (rest === 'Contents/Resources/LICENSES.chromium.html') return { src: 'LICENSES.chromium.html' };
  if (rest === 'Contents/Resources/app.asar') return { added: 'asar' };
  if (rest === `Contents/Resources/${P.iconFileName}` && P.iconFileName !== 'electron.icns') return { added: 'icon' };
  if (rest === `Contents/MacOS/${P.exeName}`) rest = 'Contents/MacOS/Electron';
  if (P.renameHelpers) {
    const pre = `Contents/Frameworks/${P.exeName} Helper`;
    if (rest.startsWith(pre)) {
      const m = rest.slice('Contents/Frameworks/'.length + P.exeName.length + 1).match(/^(Helper[^/]*)\.app(\/.*)?$/);
      if (m) { let inner = m[2] ?? ''; if (inner === `/Contents/MacOS/${P.exeName} ${m[1]}`) inner = `/Contents/MacOS/Electron ${m[1]}`; rest = `Contents/Frameworks/Electron ${m[1]}.app${inner}`; }
    }
  }
  return { src: `Electron.app/${rest}` };
}
const EXPECTED_DROPS = new Set(['version', 'Electron.app/Contents/Resources/default_app.asar', ...(P.iconFileName !== 'electron.icns' ? ['Electron.app/Contents/Resources/electron.icns'] : [])]);
const REWRITTEN = (src) => src === 'Electron.app/Contents/Info.plist' || /^Electron\.app\/Contents\/Frameworks\/Electron Helper[^/]*\.app\/Contents\/Info\.plist$/.test(src);

// ---------- Z: archive-level ----------
{
  const hostsBad = en.filter((e) => madeByHost(e) !== 3);
  check('Z1', 'every entry has "version made by" host = 3 (UNIX), so unix modes/symlinks are honoured by macOS unzip tools', hostsBad.length === 0, hostsBad.length ? hostsBad[0].fileName : `${en.length} entries`);
  const ci = new Map(); let dup = null;
  for (const e of en) { const k = strip(e.fileName).toLowerCase(); if (ci.has(k)) dup = e.fileName; ci.set(k, 1); }
  check('Z2', 'no duplicate entry names (also when compared case-insensitively)', !dup, dup ?? '');
  const odd = en.filter((e) => e.fileName.startsWith('/') || e.fileName.includes('\\') || e.fileName.split('/').includes('..') || /[\u0000-\u001f]/.test(e.fileName));
  check('Z3', 'no absolute paths, backslashes, ".." or control characters in names', odd.length === 0, odd.map((e) => e.fileName).join(', '));
  const tops = new Set(en.map((e) => e.fileName.split('/')[0]));
  check('Z4', `single top-level item "${APP}"`, tops.size === 1 && tops.has(APP), [...tops].join(', '));
  const seen = new Set(['']); let orphan = null;
  for (const e of en) { const p = strip(e.fileName); const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''; if (!seen.has(parent)) orphan ??= e.fileName; if (entryKind(e) === 'dir') seen.add(p); }
  check('Z5', 'every entry is preceded by an explicit entry for its parent directory', !orphan, orphan ?? '');
  const dd = en.filter((e) => e.generalPurposeBitFlag & 0x8);
  check('Z6', 'no entry uses a data descriptor (sizes and CRC are in the local headers)', dd.length === 0, dd.length ? `${dd.length} entries` : '');
  const dirs = en.filter((e) => entryKind(e) === 'dir');
  const badDirs = dirs.filter((e) => unixMode(e) !== 0o040755 || !(e.externalFileAttributes & 0x10) || !e.fileName.endsWith('/') || e.uncompressedSize !== 0);
  check('Z8', 'directory entries: mode 040755, DOS directory bit set, trailing slash, empty', badDirs.length === 0, badDirs.length ? badDirs[0].fileName : `${dirs.length} dirs`);
}

// ---------- read everything from both archives once ----------
const origData = new Map(); for (const e of eo) if (entryKind(e) !== 'dir') origData.set(e.fileName, await readEntry(zo, e));
const newData = new Map(); let crcBad = 0;
for (const e of en) if (entryKind(e) !== 'dir') { const b = await readEntry(zn, e); newData.set(e.fileName, b); if ((zlib.crc32(b) >>> 0) !== (e.crc32 >>> 0) || b.length !== e.uncompressedSize) crcBad++; }
check('Z7', 'every entry decompresses to its declared size and CRC-32', crcBad === 0, crcBad ? `${crcBad} bad` : `${newData.size} entries read back`);

// ---------- M / S: per-entry comparison ----------
const used = new Set(); const added = []; const unexpected = []; const modeDiff = []; const contentDiff = []; const kindDiff = [];
for (const e of en) {
  const inv = inverse(e.fileName);
  if (inv.unexpected) { unexpected.push(e.fileName); continue; }
  if (inv.added) { added.push({ name: e.fileName, what: inv.added }); continue; }
  const o = origBy.get(inv.src);
  if (!o) { unexpected.push(`${e.fileName} (no official entry ${inv.src})`); continue; }
  used.add(inv.src);
  if (entryKind(o) !== entryKind(e)) kindDiff.push(`${e.fileName}: ${entryKind(o)} -> ${entryKind(e)}`);
  if (unixMode(o) !== unixMode(e)) modeDiff.push(`${e.fileName}: ${octal(unixMode(o))} -> ${octal(unixMode(e))}`);
  if (entryKind(o) !== 'dir' && !REWRITTEN(inv.src) && !origData.get(o.fileName).equals(newData.get(e.fileName) ?? Buffer.alloc(0))) contentDiff.push(e.fileName);
}
const droppedActual = eo.map((e) => e.fileName).filter((n) => !used.has(n));
check('M1', 'every output entry maps back to exactly one official entry (or is one of the declared additions)', unexpected.length === 0, unexpected.join('; '));
check('M2', 'entry kind (file/dir/symlink) preserved for every carried-over entry', kindDiff.length === 0, kindDiff.join('; '));
check('M3', 'unix mode preserved for every carried-over entry', modeDiff.length === 0, modeDiff.length ? modeDiff.join('; ') : `${used.size} entries compared`);
check('M4', 'content byte-identical for every carried-over file except the 5 rewritten Info.plist files', contentDiff.length === 0, contentDiff.join('; '));
check('M5', 'official entries missing from the output are exactly the declared drops', droppedActual.length === EXPECTED_DROPS.size && droppedActual.every((n) => EXPECTED_DROPS.has(n)), droppedActual.join(', '));
check('M6', 'additions are exactly app.asar' + (P.iconFileName !== 'electron.icns' ? ' and the icon' : ''), added.length === (P.iconFileName !== 'electron.icns' ? 2 : 1), added.map((a) => a.name).join(', '));
{
  const od = eo.filter((e) => entryKind(e) === 'dir').length, nd = en.filter((e) => entryKind(e) === 'dir').length;
  check('M7', 'all directory entries (including the empty *.lproj locale folders) survived', od === nd, `${od} -> ${nd}`);
}

const oSym = eo.filter((e) => entryKind(e) === 'symlink'), nSym = en.filter((e) => entryKind(e) === 'symlink');
check('S1', 'same number of symlink entries', oSym.length === nSym.length, `${oSym.length} -> ${nSym.length}`);
{
  const bad = [];
  for (const e of nSym) {
    const o = origBy.get(inverse(e.fileName).src);
    if (!o || entryKind(o) !== 'symlink') { bad.push(`${e.fileName}: not a symlink in the official zip`); continue; }
    if (unixMode(e) !== unixMode(o)) bad.push(`${e.fileName}: mode ${octal(unixMode(e))}`);
    if (!newData.get(e.fileName).equals(origData.get(o.fileName))) bad.push(`${e.fileName}: target ${JSON.stringify(newData.get(e.fileName).toString())} != ${JSON.stringify(origData.get(o.fileName).toString())}`);
    if (e.compressionMethod !== 0) bad.push(`${e.fileName}: not stored`);
  }
  for (const o of oSym) if (![...nSym].some((e) => inverse(e.fileName).src === o.fileName)) bad.push(`${o.fileName}: lost its symlink entry`);
  check('S2', 'every symlink is still a symlink (mode 120755, stored) with the identical target string', bad.length === 0, bad.join('; ') || nSym.map((e) => `${e.fileName.split('/').slice(-2).join('/')} -> ${newData.get(e.fileName)}`).slice(0, 3).join(' | ') + ' ...');
}
const vfs = new Vfs(en.map((e) => ({ path: strip(e.fileName), kind: entryKind(e), target: entryKind(e) === 'symlink' ? newData.get(e.fileName).toString('utf8') : undefined })));
{
  const bad = [];
  for (const e of nSym) { const r = vfs.resolve(path.posix.join(path.posix.dirname(e.fileName), newData.get(e.fileName).toString('utf8'))); if (r.error) bad.push(`${e.fileName}: ${r.error}`); }
  check('S3', 'every symlink resolves to an existing entry inside the bundle', bad.length === 0, bad.join('; '));
}

// ---------- X: Mach-O ----------
const machOrig = [...origData].filter(([n, b]) => entryKind(origBy.get(n)) === 'file' && isMachO(b));
const machNew = [...newData].filter(([n, b]) => entryKind(newBy.get(n)) === 'file' && isMachO(b));
{
  const bad = []; let same = 0;
  for (const [n, b] of machNew) { const o = origData.get(inverse(n).src); if (!o) { bad.push(`${n}: new Mach-O not present in the official zip`); continue; } if (sha256(o) === sha256(b)) same++; else bad.push(`${n}: sha256 differs`); }
  check('X1', 'every Mach-O file is byte-identical (sha256) to the official one', bad.length === 0 && same === machOrig.length, bad.join('; ') || `${same}/${machOrig.length} identical`);
  const noExec = machNew.filter(([n]) => (unixMode(newBy.get(n)) & 0o111) !== 0o111);
  check('X2', 'every Mach-O file keeps mode 100755', noExec.length === 0, noExec.map(([n]) => n).join('; '));
}
const parsed = new Map();
{
  const bad = []; let pages = 0;
  for (const [n, b] of machNew) {
    const s = parseMachOFile(b)[0]; parsed.set(n, s);
    const cd = s.signature?.codeDirectories[0];
    if (!cd) { bad.push(`${n}: unsigned`); continue; }
    if (cd.pageHashes.bad || cd.pageHashes.ok !== cd.nCodeSlots) bad.push(`${n}: ${cd.pageHashes.bad} page hash mismatches`);
    if (!cd.adhoc) bad.push(`${n}: not ad-hoc`);
    if (cd.specialSlots.some((x) => !x.zero)) bad.push(`${n}: has bound special slots ${cd.specialSlots.filter((x) => !x.zero).map((x) => x.index)}`);
    pages += cd.pageHashes.ok;
  }
  check('X3', 'in the OUTPUT zip every Mach-O still carries a valid ad-hoc signature: all code-page SHA-256 hashes match, no Info.plist/CodeResources binding', bad.length === 0, bad.join('; ') || `${machNew.length} files, ${pages} pages re-hashed`);
}
// dyld simulation: do all @rpath / @loader_path / @executable_path load commands still resolve?
{
  const bad = []; let resolved = 0;
  const expand = (p, exeDir, loaderDir) => p.replace(/^@executable_path/, exeDir).replace(/^@loader_path/, loaderDir);
  const loadOne = (dep, exeDir, loaderDir, rpathStack) => {
    if (dep.startsWith('/usr/lib/') || dep.startsWith('/System/')) return null; // provided by macOS
    const cands = dep.startsWith('@rpath/') ? rpathStack.map((r) => path.posix.join(r, dep.slice(7))) : [expand(dep, exeDir, loaderDir)];
    for (const c of cands) { const r = vfs.resolve(c); if (!r.error && r.node.kind === 'file' && parsed.has(r.path)) return r.path; }
    return { failed: cands };
  };
  const visit = (file, exe, rpathStack, seen) => {
    const s = parsed.get(file); const loaderDir = path.posix.dirname(file); const exeDir = path.posix.dirname(exe);
    const stack = [...s.rpaths.map((r) => expand(r, exeDir, loaderDir)), ...rpathStack];
    for (const d of s.dylibs) {
      const r = loadOne(d.name, exeDir, loaderDir, stack);
      if (r === null) continue;
      if (r.failed) { bad.push(`${file}: cannot resolve ${d.name} (tried ${r.failed.join(', ')})`); continue; }
      resolved++;
      if (parsed.get(r).filetype !== 'MH_DYLIB') bad.push(`${file}: ${d.name} resolves to a non-dylib`);
      if (!seen.has(r)) { seen.add(r); visit(r, exe, stack, seen); }
    }
  };
  const exes = [...parsed].filter(([, s]) => s.filetype === 'MH_EXECUTE').map(([n]) => n);
  for (const exe of exes) visit(exe, exe, [], new Set([exe]));
  check('X4', 'dyld simulation: every @rpath/@loader_path/@executable_path dependency of every executable resolves (through the symlinks) to a Mach-O dylib in the bundle', bad.length === 0, bad.join('; ') || `${exes.length} executables, ${resolved} non-system load commands resolved`);
}
{
  const fw = [...newData].find(([n]) => n.endsWith('Electron Framework.framework/Versions/A/Electron Framework'))?.[1];
  const wires = fw ? findFuseWires(fw) : []; const dig = fw ? findIntegrityDigestSlots(fw) : [];
  check('X5', 'Electron fuses untouched: asar integrity validation (index 4) and onlyLoadAppFromAsar (index 5) are off; integrity digest slot unused', wires.length === 1 && wires[0].wire[4] === '0' && wires[0].wire[5] === '0' && dig.length === 1 && dig[0].used === 0, `fuse wire "${wires[0]?.wire}", digest used=${dig[0]?.used}`);
}

// ---------- P: Info.plist ----------
const mainPlistName = `${APP}/Contents/Info.plist`;
let mainPlist = null;
try {
  const buf = newData.get(mainPlistName);
  const strict = parsePlistStrict(buf);
  const lib = plist.parse(buf.toString('utf8'));
  mainPlist = strict.value;
  check('P1', 'app Info.plist is well-formed (strict parser) and both parsers agree', JSON.stringify(strict.value) === JSON.stringify(lib) && strict.doctypePublicId === '-//Apple//DTD PLIST 1.0//EN', `${Object.keys(mainPlist).length} keys, ${buf.length} bytes`);
} catch (e) { check('P1', 'app Info.plist is well-formed', false, e.message); }
if (mainPlist) {
  const want = { CFBundleExecutable: P.exeName, CFBundleName: P.exeName, CFBundleDisplayName: P.displayName, CFBundleIdentifier: P.bundleId, CFBundleShortVersionString: P.appVersion, CFBundleVersion: P.buildVersion, CFBundleIconFile: P.iconFileName, CFBundlePackageType: 'APPL', NSPrincipalClass: 'AtomApplication', NSMainNibFile: 'MainMenu' };
  const wrong = Object.entries(want).filter(([k, v]) => mainPlist[k] !== v).map(([k, v]) => `${k}=${JSON.stringify(mainPlist[k])} (want ${JSON.stringify(v)})`);
  check('P2', 'app Info.plist carries the requested identity', wrong.length === 0, wrong.join('; ') || Object.entries(want).slice(0, 7).map(([k, v]) => `${k}=${v}`).join(', '));
  const o = parsePlistStrict(origData.get('Electron.app/Contents/Info.plist')).value;
  const changed = Object.keys({ ...o, ...mainPlist }).filter((k) => JSON.stringify(o[k]) !== JSON.stringify(mainPlist[k]));
  const allowed = new Set(['CFBundleDisplayName', 'CFBundleName', 'CFBundleExecutable', 'CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion', 'CFBundleIconFile', 'ElectronAsarIntegrity', 'LSApplicationCategoryType', 'NSHumanReadableCopyright']);
  check('P3', 'no Info.plist key changed other than the intended ones', changed.every((k) => allowed.has(k)), `changed: ${changed.join(', ')}`);
  const exe = newBy.get(`${APP}/Contents/MacOS/${mainPlist.CFBundleExecutable}`); const exeParsed = parsed.get(`${APP}/Contents/MacOS/${mainPlist.CFBundleExecutable}`);
  check('P4', 'CFBundleExecutable names an existing arm64 MH_EXECUTE with exec bits in Contents/MacOS', !!exe && (unixMode(exe) & 0o111) === 0o111 && exeParsed?.filetype === 'MH_EXECUTE' && exeParsed?.cpu === 'arm64', exe ? `${exe.fileName} ${octal(unixMode(exe))} ${exeParsed?.cpu}` : 'missing');
  const macosDir = en.filter((e) => e.fileName.startsWith(`${APP}/Contents/MacOS/`) && entryKind(e) === 'file').map((e) => e.fileName);
  check('P5', 'Contents/MacOS contains only that executable', macosDir.length === 1, macosDir.join(', '));
  const ic = newData.get(`${APP}/Contents/Resources/${mainPlist.CFBundleIconFile}`);
  let icOk = false, icDetail = 'missing';
  if (ic) { const v = validateIcns(ic); icOk = v.problems.length === 0; icDetail = icOk ? `${ic.length} bytes: ${v.elements.map((x) => x.type + (x.png ? `(${x.png.width})` : '')).join(' ')}` : v.problems.join('; '); }
  check('P6', 'CFBundleIconFile names an existing, structurally valid .icns in Contents/Resources', icOk, icDetail);
  const ai = mainPlist.ElectronAsarIntegrity ?? {};
  check('P7', 'ElectronAsarIntegrity lists exactly Resources/app.asar (the default_app.asar entry is gone)', Object.keys(ai).length === 1 && ai['Resources/app.asar']?.algorithm === 'SHA256', JSON.stringify(ai));
  check('P8', 'LSMinimumSystemVersion unchanged and consistent with the binaries\' LC_BUILD_VERSION minos', mainPlist.LSMinimumSystemVersion === o.LSMinimumSystemVersion && exeParsed?.build?.minos.startsWith(String(mainPlist.LSMinimumSystemVersion).split('.')[0] + '.'), `${mainPlist.LSMinimumSystemVersion} vs minos ${exeParsed?.build?.minos}`);
}
check('P9', 'PkgInfo unchanged ("APPL????")', newData.get(`${APP}/Contents/PkgInfo`)?.toString('latin1') === 'APPL????');

// ---------- H: helper lookup, ported from shell/app/electron_main_delegate_mac.mm + content::ChildProcessHost ----------
{
  const frameworks = `${APP}/Contents/Frameworks`;
  const helperPath = (name, suffix = '') => `${frameworks}/${name} Helper${suffix}.app/Contents/MacOS/${name} Helper${suffix}`;
  const isExe = (p) => { const e = newBy.get(p); return !!e && entryKind(e) === 'file' && (unixMode(e) & 0o111) === 0o111 && parsed.get(p)?.filetype === 'MH_EXECUTE'; };
  // OverrideChildProcessPath(): ELECTRON_PRODUCT_NAME first, then GetApplicationName() == CFBundleName of the main bundle
  let chosen = null;
  for (const name of ['Electron', mainPlist?.CFBundleName]) if (name && isExe(helperPath(name))) { chosen = name; break; }
  check('H1', 'Electron\'s helper lookup succeeds ("Electron Helper" first, then "<CFBundleName> Helper")', !!chosen, chosen ? `found via name "${chosen}": ${helperPath(chosen)}` : 'LOG(FATAL) "Unable to find helper app" would fire');
  if (chosen) {
    const miss = [' (Renderer)', ' (GPU)', ' (Plugin)'].filter((s) => !isExe(helperPath(chosen, s)));
    check('H2', 'the (Renderer), (GPU) and (Plugin) helper variants exist next to it with matching bundle and executable names', miss.length === 0, miss.join(', ') || 'all present');
    // MainApplicationBundlePath(): from a helper executable, five DirName() steps must land on <App>.app/Contents
    const up5 = helperPath(chosen, ' (Renderer)').split('/').slice(0, -5).join('/');
    check('H3', 'five directories up from a helper executable is <App>.app/Contents', up5 === `${APP}/Contents`, up5);
    const bad = [];
    for (const s of ['', ' (Renderer)', ' (GPU)', ' (Plugin)']) {
      const pn = `${frameworks}/${chosen} Helper${s}.app/Contents/Info.plist`;
      try {
        const hp = parsePlistStrict(newData.get(pn)).value;
        if (hp.CFBundleExecutable !== `${chosen} Helper${s}`) bad.push(`${pn}: CFBundleExecutable=${hp.CFBundleExecutable}`);
        if (hp.CFBundleIdentifier !== P.helperBundleId) bad.push(`${pn}: CFBundleIdentifier=${hp.CFBundleIdentifier}`);
        if (hp.LSUIElement !== true) bad.push(`${pn}: LSUIElement lost`);
        if (hp.CFBundlePackageType !== 'APPL') bad.push(`${pn}: CFBundlePackageType`);
      } catch (e) { bad.push(`${pn}: ${e.message}`); }
    }
    check('H4', 'helper Info.plists are well-formed and name their own executables', bad.length === 0, bad.join('; '));
  }
  const mainExe = mainPlist?.CFBundleExecutable ?? '';
  check('H5', 'main executable name does not look like a helper (no " Helper", "(Renderer)", "(GPU)", "(Plugin)" suffix)', !/( Helper| \((Renderer|GPU|Plugin)\))$/.test(mainExe), mainExe);
  const fwBin = vfs.resolve(`${frameworks}/Electron Framework.framework/Electron Framework`);
  check('H6', 'Frameworks/Electron Framework.framework/Electron Framework resolves through Versions/Current to the real dylib', !fwBin.error && fwBin.path.endsWith('/Versions/A/Electron Framework') && parsed.get(fwBin.path)?.filetype === 'MH_DYLIB', fwBin.error ?? fwBin.path);
}

// ---------- A: app.asar ----------
{
  const an = `${APP}/Contents/Resources/app.asar`; const ab = newData.get(an);
  check('A1', 'Contents/Resources/app.asar present with mode 100644', !!ab && unixMode(newBy.get(an)) === 0o100644, ab ? `${ab.length} bytes` : 'missing');
  check('A2', 'default_app.asar is absent, so Electron cannot fall back to its demo app', !newBy.has(`${APP}/Contents/Resources/default_app.asar`));
  if (ab) {
    const h = readAsarHeader(ab);
    check('A3', 'sha256(asar header) equals the ElectronAsarIntegrity hash in Info.plist', h.headerSha256 === mainPlist?.ElectronAsarIntegrity?.['Resources/app.asar']?.hash, h.headerSha256);
    // cross-check the hash recipe against Apple-side ground truth shipped by Electron itself
    const stock = readAsarHeader(origData.get('Electron.app/Contents/Resources/default_app.asar'));
    const stockPlist = parsePlistStrict(origData.get('Electron.app/Contents/Info.plist')).value;
    check('A4', 'hash recipe verified against the official zip: sha256(default_app.asar header) == the value Electron ships in its own Info.plist', stock.headerSha256 === stockPlist.ElectronAsarIntegrity['Resources/default_app.asar'].hash, stock.headerSha256);
    const vdir = path.resolve(opt['verify-dir'] ?? path.join(import.meta.dirname, 'out', 'verify')); fs.mkdirSync(vdir, { recursive: true });
    const tmp = path.join(vdir, 'app.from-zip.asar'); fs.writeFileSync(tmp, ab);
    const listed = listPackage(tmp, { isPack: false }).map((x) => x.replace(/\\/g, '/').replace(/^\//, ''));
    const raw = getRawHeader(tmp);
    check('A5', '@electron/asar can open and list the archive taken out of the zip; its header matches our parser', listed.length > 0 && raw.headerString === h.headerString, listed.join(', '));
    const pkg = JSON.parse(extractFile(tmp, 'package.json').toString('utf8'));
    const mainFile = pkg.main || 'index.js';
    check('A6', 'package.json inside app.asar has a "main" that exists in the archive', listed.includes(mainFile), `name=${pkg.name} productName=${pkg.productName} main=${mainFile}`);
    if (opt['app-dir']) {
      const bad = [];
      for (const f of listAsarFiles(h.header).filter((x) => !x.dir)) {
        const disk = path.join(opt['app-dir'], f.path);
        if (!fs.existsSync(disk)) { bad.push(`${f.path}: not in source dir`); continue; }
        if (!fs.readFileSync(disk).equals(readAsarFile(ab, h, f.path))) bad.push(`${f.path}: differs from source`);
        if (f.integrity && f.integrity.hash !== sha256(fs.readFileSync(disk))) bad.push(`${f.path}: per-file integrity hash wrong`);
      }
      check('A7', 'every file inside app.asar is byte-identical to the app source directory', bad.length === 0, bad.join('; '));
    }
  }
}

// ---------- summary ----------
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `; FAILED: ${failed.map((f) => f.id).join(', ')}` : ''}`);
if (opt.json) fs.writeFileSync(opt.json, JSON.stringify({ orig: opt.orig, out: opt.out, outSha256: sha256(fs.readFileSync(opt.out)), outSize: fs.statSync(opt.out).size, checkedAt: new Date().toISOString(), passed: results.length - failed.length, total: results.length, results }, null, 1));
zo.close(); zn.close();
process.exit(failed.length ? 1 : 0);
