// Apple Icon Image (.icns) container: build from PNG buffers and parse/validate.
// Container layout (all big-endian): 'icns' <u32 total length> { <OSType 4 bytes> <u32 length incl. 8-byte header> <data> }*
import zlib from 'node:zlib';

/** PNG-payload element types and the pixel size each one must contain. */
export const PNG_TYPES = {
  icp4: 16, icp5: 32, icp6: 64,            // 10.7+ small sizes stored as PNG
  ic07: 128, ic08: 256, ic09: 512, ic10: 1024, // 128, 256, 512, 512@2x
  ic11: 32, ic12: 64, ic13: 256, ic14: 512,    // 16@2x, 32@2x, 128@2x, 256@2x
};

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function buildIcns(elements /* [{type, data}] */) {
  const parts = [];
  let total = 8;
  for (const { type, data } of elements) {
    if (Buffer.byteLength(type, 'latin1') !== 4) throw new Error('bad OSType ' + type);
    const head = Buffer.alloc(8);
    head.write(type, 0, 4, 'latin1');
    head.writeUInt32BE(8 + data.length, 4);
    parts.push(head, data);
    total += 8 + data.length;
  }
  const hdr = Buffer.alloc(8);
  hdr.write('icns', 0, 4, 'latin1');
  hdr.writeUInt32BE(total, 4);
  return Buffer.concat([hdr, ...parts]);
}

export function pngInfo(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  if (buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  // walk chunks and verify CRCs
  let off = 8, chunks = [], crcOk = true, sawIEND = false;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off); const type = buf.toString('latin1', off + 4, off + 8);
    if (off + 12 + len > buf.length) { crcOk = false; break; }
    const crc = buf.readUInt32BE(off + 8 + len);
    if ((zlib.crc32(buf.subarray(off + 4, off + 8 + len)) >>> 0) !== crc) crcOk = false;
    chunks.push(type); off += 12 + len;
    if (type === 'IEND') { sawIEND = true; break; }
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], chunks, crcOk, sawIEND, trailingBytes: buf.length - off };
}

export function parseIcns(buf) {
  if (buf.toString('latin1', 0, 4) !== 'icns') throw new Error('not an icns file (bad magic)');
  const declared = buf.readUInt32BE(4);
  const elements = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const type = buf.toString('latin1', off, off + 4);
    const len = buf.readUInt32BE(off + 4);
    if (len < 8 || off + len > buf.length) throw new Error(`element ${type} at ${off} has bad length ${len}`);
    const data = buf.subarray(off + 8, off + len);
    const png = pngInfo(data);
    const isJp2 = data.length > 12 && (data.subarray(4, 8).toString('latin1') === 'jP  ' || data.readUInt32BE(0) === 0xff4fff51);
    elements.push({ type, length: len, payload: png ? 'PNG' : isJp2 ? 'JPEG2000' : type === 'TOC ' ? 'TOC' : 'other', png });
    off += len;
  }
  return { declaredLength: declared, actualLength: buf.length, lengthOk: declared === buf.length && off === buf.length, elements };
}

/** Throws if the icns is not something macOS should be able to read; returns a short description otherwise. */
export function validateIcns(buf) {
  const p = parseIcns(buf);
  const problems = [];
  if (!p.lengthOk) problems.push(`declared length ${p.declaredLength} != file length ${p.actualLength}`);
  for (const e of p.elements) {
    const want = PNG_TYPES[e.type];
    if (want && e.payload === 'PNG') {
      if (e.png.width !== want || e.png.height !== want) problems.push(`${e.type}: PNG is ${e.png.width}x${e.png.height}, expected ${want}x${want}`);
      if (!e.png.crcOk || !e.png.sawIEND || e.png.trailingBytes !== 0) problems.push(`${e.type}: PNG chunk structure/CRC invalid`);
    }
  }
  if (!p.elements.some((e) => PNG_TYPES[e.type])) problems.push('no PNG-based icon elements found');
  return { ...p, problems };
}
