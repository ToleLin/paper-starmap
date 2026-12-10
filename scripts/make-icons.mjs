// Draws the app icon (a small constellation around a four-point star) and writes every format
// the packagers need - with no dependencies, so it runs anywhere Node does:
//   build/icon.png   1024 px  (full tile; Windows / Linux / README)
//   build/icon.ico   16-256 px (Windows executable, installer, shortcuts)
//   build/icon.icns  macOS (tile drawn with the margin macOS icons use)
//   build/splash.bmp shown while the portable .exe unpacks itself
// Usage: node scripts/make-icons.mjs
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'build');

// ---- the artwork, on a 64-unit grid (same geometry as src/renderer/public/favicon.svg) ----------
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const TILE_TOP = hex('#1a1f40'), TILE_BOTTOM = hex('#0d1022');
const LINE = hex('#8f97e8');
const STAR = hex('#f2c14e');
const CENTER = [32, 31];
const DOTS = [
  { c: [14.5, 17.5], r: 4.6, color: hex('#9aa6fc') },
  { c: [50, 15.5], r: 6.2, color: hex('#d1d8fe') },
  { c: [47, 48.5], r: 5.2, color: hex('#6c74e7') },
  { c: [17.5, 47], r: 3.6, color: hex('#b5bffe') },
];
const LINES = [
  [CENTER, DOTS[0].c], [CENTER, DOTS[1].c], [CENTER, DOTS[2].c], [CENTER, DOTS[3].c],
  [DOTS[0].c, DOTS[3].c], [DOTS[1].c, DOTS[2].c],
];
const STAR_R = 11.5, STAR_P = 0.632; // |x|^p + |y|^p <= r^p draws the concave four-point star

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inRoundedSquare(x, y, lo, hi, radius) {
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const dx = Math.max(lo + radius - x, 0, x - (hi - radius));
  const dy = Math.max(lo + radius - y, 0, y - (hi - radius));
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * Colour of one point of the artwork (grid units). Returns [r, g, b, a] with a in 0..1.
 * `lineWidth` grows at small sizes so the links do not vanish.
 */
function sample(x, y, lineWidth) {
  if (!inRoundedSquare(x, y, 0, 64, 14)) return null;
  const t = y / 64;
  let r = TILE_TOP[0] + (TILE_BOTTOM[0] - TILE_TOP[0]) * t;
  let g = TILE_TOP[1] + (TILE_BOTTOM[1] - TILE_TOP[1]) * t;
  let b = TILE_TOP[2] + (TILE_BOTTOM[2] - TILE_TOP[2]) * t;
  const over = (color, alpha) => { r += (color[0] - r) * alpha; g += (color[1] - g) * alpha; b += (color[2] - b) * alpha; };
  for (const [p, q] of LINES) if (distToSegment(x, y, p, q) <= lineWidth / 2) { over(LINE, 0.75); break; }
  for (const d of DOTS) if (Math.hypot(x - d.c[0], y - d.c[1]) <= d.r) over(d.color, 1);
  const sx = Math.abs(x - CENTER[0]), sy = Math.abs(y - CENTER[1]);
  if (sx ** STAR_P + sy ** STAR_P <= STAR_R ** STAR_P) over(STAR, 1);
  return [r, g, b];
}

/** Renders the artwork into a size x size RGBA buffer. `scale` < 1 leaves a transparent margin. */
function render(size, { scale = 1 } = {}) {
  const ss = size >= 256 ? 4 : size >= 64 ? 6 : 8; // supersampling per axis
  const lineWidth = Math.max(1.6, (0.9 * 64) / (size * scale));
  const rgba = Buffer.alloc(size * size * 4);
  const unit = 64 / (size * scale);
  const offset = (64 - 64 / scale) / 2; // centre the scaled artwork
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, hits = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const c = sample((px + (i + 0.5) / ss) * unit + offset, (py + (j + 0.5) / ss) * unit + offset, lineWidth);
          if (c) { r += c[0]; g += c[1]; b += c[2]; hits++; }
        }
      }
      const o = (py * size + px) * 4;
      if (hits) { rgba[o] = Math.round(r / hits); rgba[o + 1] = Math.round(g / hits); rgba[o + 2] = Math.round(b / hits); }
      rgba[o + 3] = Math.round((255 * hits) / (ss * ss));
    }
  }
  return rgba;
}

// ---- encoders -----------------------------------------------------------------------------------
function encodePng(rgba, size) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('sRGB', Buffer.from([0])), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 32-bit BGRA bitmap entry for an .ico (sizes below 256 are stored this way for old tools). */
function encodeIcoDib(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); header.writeInt32LE(size, 4); header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12); header.writeUInt16LE(32, 14); header.writeUInt32LE(size * size * 4, 20);
  const xor = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(maskStride * size);
  for (let y = 0; y < size; y++) {
    const dy = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const s = (y * size + x) * 4, d = (dy * size + x) * 4;
      xor[d] = rgba[s + 2]; xor[d + 1] = rgba[s + 1]; xor[d + 2] = rgba[s]; xor[d + 3] = rgba[s + 3];
      if (rgba[s + 3] === 0) and[dy * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([header, xor, and]);
}

function encodeIco(images) {
  const dir = Buffer.alloc(6 + 16 * images.length);
  dir.writeUInt16LE(1, 2); dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    dir[e] = img.size >= 256 ? 0 : img.size; dir[e + 1] = img.size >= 256 ? 0 : img.size;
    dir.writeUInt16LE(1, e + 4); dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(img.data.length, e + 8); dir.writeUInt32LE(offset, e + 12);
    offset += img.data.length;
  });
  return Buffer.concat([dir, ...images.map(i => i.data)]);
}

function encodeIcns(elements) {
  const parts = elements.map(({ type, data }) => {
    const head = Buffer.alloc(8); head.write(type, 0, 4, 'latin1'); head.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8); head.write('icns', 0, 4, 'latin1'); head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

/** 24-bit bottom-up BMP: the icon centred on a flat background. */
function encodeSplashBmp(width, height, iconSize, background) {
  const icon = render(iconSize);
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixels = Buffer.alloc(rowSize * height);
  const x0 = Math.round((width - iconSize) / 2), y0 = Math.round((height - iconSize) / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let [r, g, b] = background;
      const ix = x - x0, iy = y - y0;
      if (ix >= 0 && iy >= 0 && ix < iconSize && iy < iconSize) {
        const s = (iy * iconSize + ix) * 4, a = icon[s + 3] / 255;
        r = Math.round(r + (icon[s] - r) * a); g = Math.round(g + (icon[s + 1] - g) * a); b = Math.round(b + (icon[s + 2] - b) * a);
      }
      const d = (height - 1 - y) * rowSize + x * 3;
      pixels[d] = b; pixels[d + 1] = g; pixels[d + 2] = r;
    }
  }
  const header = Buffer.alloc(54);
  header.write('BM', 0, 2, 'latin1'); header.writeUInt32LE(54 + pixels.length, 2); header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14); header.writeInt32LE(width, 18); header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26); header.writeUInt16LE(24, 28); header.writeUInt32LE(pixels.length, 34);
  header.writeInt32LE(2835, 38); header.writeInt32LE(2835, 42);
  return Buffer.concat([header, pixels]);
}

// ---- write everything ---------------------------------------------------------------------------
mkdirSync(outDir, { recursive: true });
const cache = new Map();
const tile = size => { if (!cache.has(size)) cache.set(size, render(size)); return cache.get(size); };

writeFileSync(path.join(outDir, 'icon.png'), encodePng(tile(1024), 1024));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
writeFileSync(path.join(outDir, 'icon.ico'), encodeIco(icoSizes.map(size => ({ size, data: size >= 256 ? encodePng(tile(size), size) : encodeIcoDib(tile(size), size) }))));

// macOS icons keep a margin around the tile (about 10% on each side).
const macCache = new Map();
const mac = size => { if (!macCache.has(size)) macCache.set(size, encodePng(render(size, { scale: 0.8 }), size)); return macCache.get(size); };
writeFileSync(path.join(outDir, 'icon.icns'), encodeIcns([
  { type: 'ic07', data: mac(128) }, { type: 'ic08', data: mac(256) }, { type: 'ic09', data: mac(512) }, { type: 'ic10', data: mac(1024) },
  { type: 'ic11', data: mac(32) }, { type: 'ic12', data: mac(64) }, { type: 'ic13', data: mac(256) }, { type: 'ic14', data: mac(512) },
]));

writeFileSync(path.join(outDir, 'splash.bmp'), encodeSplashBmp(360, 240, 128, [244, 242, 236]));

console.log(`icons written to ${outDir}: icon.png, icon.ico (${icoSizes.join('/')}), icon.icns, splash.bmp`);
