// A tiny in-memory POSIX-like namespace built from zip entries, with symlink resolution.
// Lets us answer "what would this path resolve to once the archive is unpacked on macOS?" without unpacking.
import path from 'node:path';

export class Vfs {
  /** nodes: iterable of { path, kind: 'file'|'dir'|'symlink', target? } (paths without trailing slash) */
  constructor(nodes) {
    this.nodes = new Map();
    for (const n of nodes) this.nodes.set(n.path.replace(/\/$/, ''), n);
  }
  get(p) { return this.nodes.get(p); }
  /**
   * Resolve every symlink along `p` (like realpath). Returns { path, node } or { error }.
   */
  resolve(p, depth = 0) {
    if (depth > 40) return { error: `too many levels of symbolic links at ${p}` };
    const parts = path.posix.normalize(p).split('/').filter((x) => x && x !== '.');
    let cur = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === '..') { cur = cur.includes('/') ? cur.slice(0, cur.lastIndexOf('/')) : ''; continue; }
      const next = cur ? `${cur}/${part}` : part;
      const node = this.nodes.get(next);
      if (!node) return { error: `no such entry: ${next}` };
      if (node.kind === 'symlink') {
        if (node.target.startsWith('/')) return { error: `absolute symlink target at ${next}` };
        const rest = parts.slice(i + 1).join('/');
        const joined = path.posix.join(cur, node.target, rest);
        if (joined.startsWith('..')) return { error: `symlink ${next} escapes the archive root` };
        return this.resolve(joined, depth + 1);
      }
      if (i < parts.length - 1 && node.kind !== 'dir') return { error: `${next} is not a directory` };
      cur = next;
    }
    return { path: cur, node: this.nodes.get(cur) };
  }
}
