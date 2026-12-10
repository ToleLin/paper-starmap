// Minimal Mach-O + embedded code-signature (SuperBlob / CodeDirectory) parser.
// Works on a Buffer that holds the whole file. No dependencies.
// References: <mach-o/loader.h>, <mach-o/fat.h>, xnu osfmk/kern/cs_blobs.h
import crypto from 'node:crypto';

export const MH_MAGIC_64 = 0xfeedfacf;
export const MH_MAGIC = 0xfeedface;
export const FAT_MAGIC = 0xcafebabe; // big-endian on disk
export const FAT_MAGIC_64 = 0xcafebabf;

const CPU = { 0x01000007: 'x86_64', 0x0100000c: 'arm64', 7: 'i386', 12: 'arm', 0x0200000c: 'arm64_32' };
const FILETYPE = { 1: 'MH_OBJECT', 2: 'MH_EXECUTE', 6: 'MH_DYLIB', 7: 'MH_DYLINKER', 8: 'MH_BUNDLE', 10: 'MH_DSYM' };
const LC = {
  0x19: 'LC_SEGMENT_64', 0x1d: 'LC_CODE_SIGNATURE', 0xc: 'LC_LOAD_DYLIB', 0xd: 'LC_ID_DYLIB', 0x80000018: 'LC_LOAD_WEAK_DYLIB',
  0x8000001f: 'LC_REEXPORT_DYLIB', 0x8000001c: 'LC_RPATH', 0x32: 'LC_BUILD_VERSION', 0x80000028: 'LC_MAIN', 0x1b: 'LC_UUID',
  0x2a: 'LC_SOURCE_VERSION', 0x80000034: 'LC_DYLD_CHAINED_FIXUPS', 0x80000033: 'LC_DYLD_EXPORTS_TRIE', 0x2: 'LC_SYMTAB', 0xb: 'LC_DYSYMTAB',
  0xe: 'LC_LOAD_DYLINKER', 0x26: 'LC_FUNCTION_STARTS', 0x29: 'LC_DATA_IN_CODE', 0x2c: 'LC_ENCRYPTION_INFO_64', 0x24: 'LC_VERSION_MIN_MACOSX',
  0x80000022: 'LC_DYLD_INFO_ONLY', 0x22: 'LC_DYLD_INFO', 0x2b: 'LC_DYLIB_CODE_SIGN_DRS', 0x1e: 'LC_SEGMENT_SPLIT_INFO',
};

export const CS_FLAGS = {
  0x1: 'CS_VALID', 0x2: 'CS_ADHOC', 0x4: 'CS_GET_TASK_ALLOW', 0x8: 'CS_INSTALLER', 0x10: 'CS_FORCED_LV', 0x20: 'CS_INVALID_ALLOWED',
  0x100: 'CS_HARD', 0x200: 'CS_KILL', 0x400: 'CS_CHECK_EXPIRATION', 0x800: 'CS_RESTRICT', 0x1000: 'CS_ENFORCEMENT', 0x2000: 'CS_REQUIRE_LV',
  0x4000: 'CS_ENTITLEMENTS_VALIDATED', 0x8000: 'CS_NVRAM_UNRESTRICTED', 0x10000: 'CS_RUNTIME', 0x20000: 'CS_LINKER_SIGNED',
};
const EXECSEG_FLAGS = { 0x1: 'MAIN_BINARY', 0x10: 'ALLOW_UNSIGNED', 0x20: 'DEBUGGER', 0x40: 'JIT', 0x80: 'SKIP_LV', 0x100: 'CAN_LOAD_CDHASH', 0x200: 'CAN_EXEC_CDHASH' };
const SLOT_NAME = { 0: 'CodeDirectory', 1: 'InfoSlot', 2: 'Requirements', 3: 'ResourceDir', 4: 'Application', 5: 'Entitlements', 6: 'RepSpecific', 7: 'DER-Entitlements', 0x1000: 'AlternateCodeDirectory[0]', 0x1001: 'AlternateCodeDirectory[1]', 0x10000: 'CMS-Signature', 0x10001: 'Identification', 0x10002: 'Ticket' };
const BLOB_MAGIC = { 0xfade0cc0: 'EmbeddedSignature(SuperBlob)', 0xfade0c02: 'CodeDirectory', 0xfade0c01: 'Requirements', 0xfade0c00: 'Requirement', 0xfade7171: 'Entitlements', 0xfade7172: 'DER-Entitlements', 0xfade0b01: 'BlobWrapper(CMS)', 0xfade0cc1: 'DetachedSignature' };
export const SPECIAL_SLOT = { 1: 'Info.plist', 2: 'Requirements', 3: 'CodeResources(_CodeSignature/CodeResources)', 4: 'Application-specific', 5: 'Entitlements', 6: 'RepSpecific(DMG)', 7: 'DER-Entitlements' };
const HASH = { 1: ['sha1', 20], 2: ['sha256', 32], 3: ['sha256', 20], 4: ['sha384', 48] };

const cstr = (buf, off, max) => { let end = off; const lim = Math.min(buf.length, off + (max ?? 1 << 20)); while (end < lim && buf[end] !== 0) end++; return buf.toString('utf8', off, end); };
const flagNames = (v, table) => Object.entries(table).filter(([k]) => (v & Number(k)) !== 0).map(([, n]) => n);
const ver = (v) => `${v >>> 16}.${(v >>> 8) & 0xff}.${v & 0xff}`;
export const hex = (v) => '0x' + (v >>> 0).toString(16);

export function isMachO(buf) {
  if (buf.length < 4) return false;
  const le = buf.readUInt32LE(0), be = buf.readUInt32BE(0);
  return le === MH_MAGIC_64 || le === MH_MAGIC || be === FAT_MAGIC || be === FAT_MAGIC_64;
}

/** Returns one description per architecture slice. */
export function parseMachOFile(buf) {
  const be = buf.readUInt32BE(0);
  if (be === FAT_MAGIC || be === FAT_MAGIC_64) {
    const n = buf.readUInt32BE(4);
    if (n > 16) throw new Error('fat header with implausible slice count (java class file?)');
    const slices = [];
    for (let i = 0; i < n; i++) {
      const o = 8 + i * (be === FAT_MAGIC ? 20 : 32);
      const offset = be === FAT_MAGIC ? buf.readUInt32BE(o + 8) : Number(buf.readBigUInt64BE(o + 8));
      const size = be === FAT_MAGIC ? buf.readUInt32BE(o + 12) : Number(buf.readBigUInt64BE(o + 16));
      slices.push({ fat: true, sliceOffset: offset, sliceSize: size, ...parseThin(buf.subarray(offset, offset + size)) });
    }
    return slices;
  }
  return [{ fat: false, sliceOffset: 0, sliceSize: buf.length, ...parseThin(buf) }];
}

function parseThin(b) {
  const magic = b.readUInt32LE(0);
  if (magic !== MH_MAGIC_64) throw new Error('unsupported Mach-O magic ' + hex(magic));
  const cputype = b.readUInt32LE(4), cpusubtype = b.readUInt32LE(8), filetype = b.readUInt32LE(12), ncmds = b.readUInt32LE(16), sizeofcmds = b.readUInt32LE(20), flags = b.readUInt32LE(24);
  const out = {
    magic: hex(magic), cpu: CPU[cputype] || hex(cputype), cpusubtype: hex(cpusubtype), filetype: FILETYPE[filetype] || String(filetype), ncmds, sizeofcmds, flags: hex(flags),
    segments: [], dylibs: [], rpaths: [], idDylib: null, build: null, uuid: null, codeSignatureCmd: null, loadCommands: [], infoPlistSection: null, entry: null,
  };
  let off = 32;
  for (let i = 0; i < ncmds; i++) {
    const cmd = b.readUInt32LE(off), cmdsize = b.readUInt32LE(off + 4);
    out.loadCommands.push(LC[cmd] || hex(cmd));
    if (cmd === 0x19) {
      const seg = { name: cstr(b, off + 8, 16), vmaddr: Number(b.readBigUInt64LE(off + 24)), vmsize: Number(b.readBigUInt64LE(off + 32)), fileoff: Number(b.readBigUInt64LE(off + 40)), filesize: Number(b.readBigUInt64LE(off + 48)), maxprot: b.readUInt32LE(off + 56), initprot: b.readUInt32LE(off + 60), nsects: b.readUInt32LE(off + 64), sections: [] };
      for (let s = 0; s < seg.nsects; s++) {
        const so = off + 72 + s * 80;
        const sect = { sectname: cstr(b, so, 16), segname: cstr(b, so + 16, 16), size: Number(b.readBigUInt64LE(so + 40)), offset: b.readUInt32LE(so + 48) };
        seg.sections.push(sect);
        if (sect.sectname === '__info_plist') out.infoPlistSection = sect;
      }
      out.segments.push(seg);
    } else if (cmd === 0x1d) {
      out.codeSignatureCmd = { dataoff: b.readUInt32LE(off + 8), datasize: b.readUInt32LE(off + 12), cmdIndex: i, isLastCmd: i === ncmds - 1 };
    } else if (cmd === 0xc || cmd === 0x80000018 || cmd === 0x8000001f || cmd === 0xd) {
      const name = cstr(b, off + b.readUInt32LE(off + 8), cmdsize);
      const d = { kind: LC[cmd], name, current: ver(b.readUInt32LE(off + 16)), compat: ver(b.readUInt32LE(off + 20)) };
      if (cmd === 0xd) out.idDylib = d; else out.dylibs.push(d);
    } else if (cmd === 0x8000001c) {
      out.rpaths.push(cstr(b, off + b.readUInt32LE(off + 8), cmdsize));
    } else if (cmd === 0x32) {
      const ntools = b.readUInt32LE(off + 20); const tools = [];
      for (let t = 0; t < ntools; t++) tools.push({ tool: b.readUInt32LE(off + 24 + t * 8), version: ver(b.readUInt32LE(off + 28 + t * 8)) });
      out.build = { platform: b.readUInt32LE(off + 8), minos: ver(b.readUInt32LE(off + 12)), sdk: ver(b.readUInt32LE(off + 16)), tools };
    } else if (cmd === 0x1b) {
      out.uuid = b.subarray(off + 8, off + 24).toString('hex');
    } else if (cmd === 0x80000028) {
      out.entry = { entryoff: Number(b.readBigUInt64LE(off + 8)) };
    }
    off += cmdsize;
  }
  const le = out.segments.find((s) => s.name === '__LINKEDIT');
  out.linkedit = le ? { fileoff: le.fileoff, filesize: le.filesize, end: le.fileoff + le.filesize } : null;
  out.signature = out.codeSignatureCmd ? parseSignature(b, out.codeSignatureCmd) : null;
  return out;
}

function parseSignature(b, { dataoff, datasize }) {
  const sb = b.subarray(dataoff, dataoff + datasize);
  const magic = sb.readUInt32BE(0);
  const sig = { dataoff, datasize, endsAtEOF: dataoff + datasize === b.length, magic: hex(magic), magicName: BLOB_MAGIC[magic] || 'unknown', length: sb.readUInt32BE(4), count: sb.readUInt32BE(8), blobs: [], codeDirectories: [] };
  if (magic !== 0xfade0cc0) return sig;
  for (let i = 0; i < sig.count; i++) {
    const type = sb.readUInt32BE(12 + i * 8), offset = sb.readUInt32BE(16 + i * 8);
    const bmagic = sb.readUInt32BE(offset), blen = sb.readUInt32BE(offset + 4);
    const blob = sb.subarray(offset, offset + blen);
    const info = { slot: hex(type), slotName: SLOT_NAME[type] || 'unknown', offset, magic: hex(bmagic), magicName: BLOB_MAGIC[bmagic] || 'unknown', length: blen };
    if (bmagic === 0xfade0c02) { const cd = parseCodeDirectory(blob, b); cd.slot = info.slot; sig.codeDirectories.push(cd); }
    if (bmagic === 0xfade0b01) info.cmsBytes = blen - 8;
    if (bmagic === 0xfade0c01) { info.requirementCount = blob.readUInt32BE(8); info.sha256 = crypto.createHash('sha256').update(blob).digest('hex'); }
    if (bmagic === 0xfade7171) { info.text = blob.subarray(8).toString('utf8'); info.sha256 = crypto.createHash('sha256').update(blob).digest('hex'); }
    if (bmagic === 0xfade7172) info.sha256 = crypto.createHash('sha256').update(blob).digest('hex');
    sig.blobs.push(info);
  }
  sig.hasCMS = sig.blobs.some((x) => x.slot === '0x10000' && (x.cmsBytes ?? 0) > 0);
  return sig;
}

function parseCodeDirectory(cd, file) {
  const version = cd.readUInt32BE(8), flags = cd.readUInt32BE(12), hashOffset = cd.readUInt32BE(16), identOffset = cd.readUInt32BE(20);
  const nSpecialSlots = cd.readUInt32BE(24), nCodeSlots = cd.readUInt32BE(28), codeLimit32 = cd.readUInt32BE(32);
  const hashSize = cd.readUInt8(36), hashType = cd.readUInt8(37), platform = cd.readUInt8(38), pageSizeLog2 = cd.readUInt8(39);
  const out = {
    version: hex(version), flags: hex(flags), flagNames: flagNames(flags, CS_FLAGS), adhoc: (flags & 0x2) !== 0, linkerSigned: (flags & 0x20000) !== 0, hardenedRuntime: (flags & 0x10000) !== 0,
    identifier: cstr(cd, identOffset), nSpecialSlots, nCodeSlots, hashSize, hashType, hashName: (HASH[hashType] || ['?'])[0], platform, pageSize: pageSizeLog2 ? 1 << pageSizeLog2 : 0,
    length: cd.readUInt32BE(4), teamId: null, codeLimit: codeLimit32,
  };
  if (version >= 0x20200) { const teamOffset = cd.readUInt32BE(48); out.teamId = teamOffset ? cstr(cd, teamOffset) : null; }
  if (version >= 0x20300) { const cl64 = Number(cd.readBigUInt64BE(56)); if (cl64) out.codeLimit = cl64; }
  if (version >= 0x20400) {
    out.execSegBase = Number(cd.readBigUInt64BE(64)); out.execSegLimit = Number(cd.readBigUInt64BE(72));
    const ef = Number(cd.readBigUInt64BE(80)); out.execSegFlags = hex(ef); out.execSegFlagNames = flagNames(ef, EXECSEG_FLAGS);
  }
  if (version >= 0x20500) { out.runtimeVersion = ver(cd.readUInt32BE(88)); }
  // special slots: index -1 .. -nSpecialSlots, stored immediately before hashOffset
  out.specialSlots = [];
  for (let i = 1; i <= nSpecialSlots; i++) {
    const h = cd.subarray(hashOffset - i * hashSize, hashOffset - (i - 1) * hashSize);
    out.specialSlots.push({ index: -i, name: SPECIAL_SLOT[i] || 'unknown', hash: h.toString('hex'), zero: h.every((x) => x === 0) });
  }
  // verify every code page hash against the file contents
  const [alg, len] = HASH[hashType] || [];
  let ok = 0, bad = 0, firstBad = -1;
  if (alg && out.pageSize) {
    for (let i = 0; i < nCodeSlots; i++) {
      const start = i * out.pageSize, end = Math.min(start + out.pageSize, out.codeLimit);
      const h = crypto.createHash(alg).update(file.subarray(start, end)).digest().subarray(0, len);
      if (h.equals(cd.subarray(hashOffset + i * hashSize, hashOffset + (i + 1) * hashSize))) ok++; else { bad++; if (firstBad < 0) firstBad = i; }
    }
  }
  out.pageHashes = { ok, bad, firstBad, expectedSlots: out.pageSize ? Math.ceil(out.codeLimit / out.pageSize) : null };
  out.cdhash = crypto.createHash(alg || 'sha256').update(cd).digest('hex').slice(0, 40);
  out.cdSha256 = crypto.createHash('sha256').update(cd).digest('hex');
  return out;
}

/** Electron fuse wire: sentinel + version byte + length byte + one ASCII char per fuse ('0' off, '1' on, 'r' removed). */
export const FUSE_SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
export function findFuseWires(buf) {
  const s = Buffer.from(FUSE_SENTINEL, 'ascii'); const res = []; let i = buf.indexOf(s);
  while (i !== -1) {
    const version = buf[i + s.length], length = buf[i + s.length + 1];
    res.push({ offset: i, version, length, wire: buf.toString('latin1', i + s.length + 2, i + s.length + 2 + length), raw: buf.subarray(i + s.length, i + s.length + 2 + length).toString('hex') });
    i = buf.indexOf(s, i + 1);
  }
  return res;
}
/** Electron >= 41 asar "integrity digest" slot: sentinel + used(1) + version(1) + sha256(32). */
export const INTEGRITY_DIGEST_SENTINEL = 'AGbevlPCksUGKNL8TSn7wGmJEuJsXb2A';
export function findIntegrityDigestSlots(buf) {
  const s = Buffer.from(INTEGRITY_DIGEST_SENTINEL, 'ascii'); const res = []; let i = buf.indexOf(s);
  while (i !== -1) {
    const p = buf.subarray(i + s.length, i + s.length + 34);
    res.push({ offset: i, used: p[0], version: p[1], digest: p.subarray(2).toString('hex') });
    i = buf.indexOf(s, i + 1);
  }
  return res;
}
