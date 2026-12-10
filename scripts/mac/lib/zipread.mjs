// Small promise wrapper around yauzl: list entries and read single entries into memory.
// Nothing is ever extracted to disk.
import yauzl from 'yauzl';

export const S_IFMT = 0o170000;
export const S_IFLNK = 0o120000;
export const S_IFREG = 0o100000;
export const S_IFDIR = 0o040000;

export function unixMode(entry) {
  // upper 16 bits of the external attributes hold st_mode when "version made by" host is 3 (UNIX)
  return (entry.externalFileAttributes >>> 16) & 0xffff;
}
export function madeByHost(entry) {
  return (entry.versionMadeBy >>> 8) & 0xff;
}
export function entryKind(entry) {
  const m = unixMode(entry);
  if ((m & S_IFMT) === S_IFLNK) return 'symlink';
  if ((m & S_IFMT) === S_IFDIR || entry.fileName.endsWith('/')) return 'dir';
  return 'file';
}

export function openZip(zipPath) {
  return new Promise((resolve, reject) => {
    // decodeStrings:true => yauzl validates/normalises names; strictFileNames rejects backslashes
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false, strictFileNames: true }, (err, zip) => {
      if (err) reject(err); else resolve(zip);
    });
  });
}

export function listEntries(zip) {
  return new Promise((resolve, reject) => {
    const out = [];
    zip.on('entry', (e) => { out.push(e); zip.readEntry(); });
    zip.on('end', () => resolve(out));
    zip.on('error', reject);
    zip.readEntry();
  });
}

export function readEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, rs) => {
      if (err) return reject(err);
      const chunks = [];
      rs.on('data', (c) => chunks.push(c));
      rs.on('end', () => resolve(Buffer.concat(chunks)));
      rs.on('error', reject);
    });
  });
}

/** Raw (still compressed) bytes of an entry – used for byte-exact pass-through into a new zip. */
export function openRawStream(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, { decompress: entry.compressionMethod === 0 ? undefined : false }, (err, rs) => {
      if (err) reject(err); else resolve(rs);
    });
  });
}

export function openStream(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, rs) => { if (err) reject(err); else resolve(rs); });
  });
}

export function octal(n, width = 6) {
  return '0o' + n.toString(8).padStart(width, '0');
}
