// Read the header of an asar archive straight from a Buffer (no temp file needed).
// Layout (Chromium Pickle, little-endian):
//   [0..3]   u32 = 4            payload size of the "size pickle"
//   [4..7]   u32 = N            size of the header pickle
//   [8..11]  u32                payload size of the header pickle
//   [12..15] u32 = L            byte length of the JSON header string
//   [16..16+L)                  JSON header (UTF-8), padded to a 4-byte boundary
//   [8+N ...]                   concatenated file contents
// Electron's ElectronAsarIntegrity value is sha256(header JSON string) in hex
// (same as @electron/packager: crypto.createHash('SHA256').update(getRawHeader(p).headerString)).
import crypto from 'node:crypto';

export function readAsarHeader(buf) {
  if (buf.length < 16) throw new Error('asar: too small');
  if (buf.readUInt32LE(0) !== 4) throw new Error('asar: bad size pickle');
  const headerPickleSize = buf.readUInt32LE(4);
  const strLen = buf.readUInt32LE(12);
  if (16 + strLen > buf.length || 8 + headerPickleSize > buf.length) throw new Error('asar: header exceeds file');
  const headerString = buf.toString('utf8', 16, 16 + strLen);
  const header = JSON.parse(headerString);
  return { headerString, header, headerPickleSize, dataOffset: 8 + headerPickleSize, headerSha256: crypto.createHash('sha256').update(headerString).digest('hex') };
}

/** Flat list of files in the archive with their content offsets (relative to dataOffset). */
export function listAsarFiles(header, prefix = '') {
  const out = [];
  for (const [name, node] of Object.entries(header.files || {})) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (node.files) out.push({ path: p, dir: true }, ...listAsarFiles(node, p));
    else if (node.link) out.push({ path: p, link: node.link });
    else out.push({ path: p, size: node.size, offset: node.offset === undefined ? undefined : Number(node.offset), unpacked: !!node.unpacked, executable: !!node.executable, integrity: node.integrity });
  }
  return out;
}

export function readAsarFile(buf, parsed, filePath) {
  const f = listAsarFiles(parsed.header).find((x) => x.path === filePath);
  if (!f || f.dir || f.unpacked || f.link) return null;
  return buf.subarray(parsed.dataOffset + f.offset, parsed.dataOffset + f.offset + f.size);
}
