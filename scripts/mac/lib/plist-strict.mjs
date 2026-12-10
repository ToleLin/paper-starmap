// Strict, dependency-free XML property-list reader used ONLY for validation.
// It accepts exactly the subset Apple's XML plists use and throws on anything else
// (unknown elements, unbalanced tags, stray text, duplicate dict keys, bad entities, trailing garbage).
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeText(s, where) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);|&/g, (m, name) => {
    if (!name) throw new Error(`plist: bare '&' in ${where}`);
    if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    if (!(name in ENT)) throw new Error(`plist: unknown entity &${name}; in ${where}`);
    return ENT[name];
  });
}

export function parsePlistStrict(input) {
  let text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  if (Buffer.isBuffer(input) && !Buffer.from(text, 'utf8').equals(input)) throw new Error('plist: file is not valid UTF-8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let pos = 0;
  const ws = () => { while (pos < text.length && /\s/.test(text[pos])) pos++; };
  const expect = (re, what) => { re.lastIndex = pos; const m = re.exec(text); if (!m || m.index !== pos) throw new Error(`plist: expected ${what} at offset ${pos}: ${JSON.stringify(text.slice(pos, pos + 40))}`); pos += m[0].length; return m; };
  const skipComments = () => { for (;;) { ws(); if (text.startsWith('<!--', pos)) { const e = text.indexOf('-->', pos + 4); if (e < 0) throw new Error('plist: unterminated comment'); pos = e + 3; } else break; } };

  ws();
  const decl = expect(/<\?xml\s+version="1\.0"(?:\s+encoding="([^"]+)")?\s*\?>/y, 'XML declaration');
  if (decl[1] && decl[1].toUpperCase() !== 'UTF-8') throw new Error(`plist: unsupported encoding ${decl[1]}`);
  skipComments();
  const doctype = expect(/<!DOCTYPE\s+plist\s+PUBLIC\s+"([^"]*)"\s+"([^"]*)"\s*>/y, 'plist DOCTYPE');
  skipComments();
  const root = expect(/<plist(?:\s+version="([^"]*)")?\s*>/y, '<plist>');
  if (root[1] !== '1.0') throw new Error(`plist: version is ${root[1]}, expected 1.0`);

  function leaf(tag) {
    const end = text.indexOf(`</${tag}>`, pos);
    if (end < 0) throw new Error(`plist: missing </${tag}>`);
    const raw = text.slice(pos, end);
    if (raw.includes('<')) throw new Error(`plist: markup inside <${tag}> at offset ${pos}`);
    pos = end + tag.length + 3;
    return decodeText(raw, `<${tag}>`);
  }
  function value() {
    skipComments();
    const m = expect(/<(dict|array|string|key|true|false|integer|real|data|date)\s*(\/?)>/y, 'a plist value element');
    const tag = m[1], selfClosing = m[2] === '/';
    if (tag === 'key') throw new Error(`plist: <key> outside of <dict> at offset ${pos}`);
    if (tag === 'true' || tag === 'false') { if (!selfClosing) throw new Error(`plist: <${tag}> must be self-closing`); return tag === 'true'; }
    if (selfClosing) { if (tag === 'string') return ''; if (tag === 'dict') return {}; if (tag === 'array') return []; if (tag === 'data') return Buffer.alloc(0); throw new Error(`plist: empty <${tag}/>`); }
    if (tag === 'string') return leaf('string');
    if (tag === 'integer') { const t = leaf('integer').trim(); if (!/^[+-]?\d+$/.test(t)) throw new Error(`plist: bad integer ${t}`); return Number(t); }
    if (tag === 'real') { const t = leaf('real').trim(); if (!Number.isFinite(Number(t))) throw new Error(`plist: bad real ${t}`); return Number(t); }
    if (tag === 'data') { const t = leaf('data').replace(/\s+/g, ''); if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t)) throw new Error('plist: bad base64 data'); return Buffer.from(t, 'base64'); }
    if (tag === 'date') { const t = leaf('date').trim(); if (Number.isNaN(Date.parse(t))) throw new Error(`plist: bad date ${t}`); return new Date(t); }
    if (tag === 'array') { const arr = []; for (;;) { skipComments(); if (text.startsWith('</array>', pos)) { pos += 8; return arr; } arr.push(value()); } }
    // dict
    const obj = {};
    for (;;) {
      skipComments();
      if (text.startsWith('</dict>', pos)) { pos += 7; return obj; }
      expect(/<key>/y, '<key> or </dict>');
      const k = leaf('key');
      if (Object.prototype.hasOwnProperty.call(obj, k)) throw new Error(`plist: duplicate key ${k}`);
      obj[k] = value();
    }
  }
  const v = value();
  skipComments();
  expect(/<\/plist>/y, '</plist>');
  ws();
  if (pos !== text.length) throw new Error(`plist: trailing content after </plist> at offset ${pos}`);
  return { value: v, doctypePublicId: doctype[1], doctypeSystemId: doctype[2] };
}
