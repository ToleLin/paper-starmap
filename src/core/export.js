// Citation exports for a list of papers: BibTeX, RIS and CSV.

const LATEX_ESCAPES = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };

function texEscape(text) {
  return String(text ?? '').replace(/[\\{}&%$#_~^]/g, ch => LATEX_ESCAPES[ch]).replace(/\s+/g, ' ').trim();
}

function asciiFold(text) {
  return String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** Family name of a display name such as "Ashish Vaswani" or "Vaswani, Ashish". */
export function familyName(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return '';
  if (clean.includes(',')) return clean.split(',')[0].trim();
  const parts = clean.split(/\s+/);
  return parts[parts.length - 1];
}

function bibtexAuthor(name) {
  const clean = String(name ?? '').trim();
  if (!clean || clean.includes(',')) return clean;
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return `{${clean}}`;
  const family = parts.pop();
  return `${family}, ${parts.join(' ')}`;
}

function bibtexType(paper) {
  const type = String(paper.type || '').toLowerCase();
  if (/(proceedings|conference)/.test(type)) return 'inproceedings';
  if (type === 'book' || type === 'monograph') return 'book';
  if (/chapter/.test(type)) return 'incollection';
  if (/(dissertation|thesis)/.test(type)) return 'phdthesis';
  if (/(preprint|posted-content|report|dataset|other)/.test(type)) return 'misc';
  return paper.venue ? 'article' : 'misc';
}

function makeKeys(papers) {
  const seen = new Map();
  return papers.map(paper => {
    const family = asciiFold(familyName(paper.authors?.[0]?.name)).replace(/[^A-Za-z]/g, '') || 'anon';
    const year = paper.year || 'nd';
    const word = asciiFold(paper.title || '').toLowerCase().split(/[^a-z0-9]+/).find(w => w.length > 3 && !STOP.has(w)) || '';
    const base = `${family.toLowerCase()}${year}${word}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}${String.fromCharCode(97 + ((n - 1) % 26))}${n > 26 ? n : ''}`;
  });
}

const STOP = new Set(['with', 'from', 'that', 'this', 'into', 'over', 'under', 'using', 'based', 'towards', 'toward', 'their', 'between', 'about']);

export function toBibtex(papers) {
  const list = papers.filter(Boolean);
  const keys = makeKeys(list);
  return list.map((paper, i) => {
    const type = bibtexType(paper);
    const fields = [];
    const add = (name, value) => { if (value !== null && value !== undefined && String(value).trim() !== '') fields.push(`  ${name} = {${value}}`); };
    add('title', `{${texEscape(paper.title)}}`);
    add('author', (paper.authors || []).map(a => texEscape(bibtexAuthor(a.name))).filter(Boolean).join(' and '));
    add('year', paper.year);
    if (type === 'inproceedings' || type === 'incollection') add('booktitle', texEscape(paper.venue));
    else if (type === 'article') add('journal', texEscape(paper.venue));
    else add('howpublished', texEscape(paper.venue));
    add('doi', paper.doi);
    add('url', paper.doi ? `https://doi.org/${paper.doi}` : paper.url);
    return `@${type}{${keys[i]},\n${fields.join(',\n')}\n}`;
  }).join('\n\n') + (list.length ? '\n' : '');
}

function risType(paper) {
  const type = String(paper.type || '').toLowerCase();
  if (/(proceedings|conference)/.test(type)) return 'CONF';
  if (type === 'book' || type === 'monograph') return 'BOOK';
  if (/chapter/.test(type)) return 'CHAP';
  if (/(dissertation|thesis)/.test(type)) return 'THES';
  if (/(preprint|posted-content)/.test(type)) return 'UNPB';
  if (/report/.test(type)) return 'RPRT';
  return paper.venue ? 'JOUR' : 'GEN';
}

export function toRis(papers) {
  const lines = [];
  for (const paper of papers.filter(Boolean)) {
    const oneLine = v => String(v).replace(/\s+/g, ' ').trim();
    lines.push(`TY  - ${risType(paper)}`);
    if (paper.title) lines.push(`TI  - ${oneLine(paper.title)}`);
    for (const a of paper.authors || []) if (a?.name) lines.push(`AU  - ${oneLine(bibtexAuthor(a.name).replace(/^\{|\}$/g, ''))}`);
    if (paper.year) lines.push(`PY  - ${paper.year}`);
    if (paper.date) lines.push(`DA  - ${String(paper.date).replace(/-/g, '/')}`);
    if (paper.venue) lines.push(`${risType(paper) === 'JOUR' ? 'JO' : 'T2'}  - ${oneLine(paper.venue)}`);
    if (paper.doi) lines.push(`DO  - ${paper.doi}`);
    const url = paper.doi ? `https://doi.org/${paper.doi}` : paper.url;
    if (url) lines.push(`UR  - ${url}`);
    if (paper.abstract) lines.push(`AB  - ${oneLine(paper.abstract)}`);
    lines.push('ER  - ', '');
  }
  return lines.join('\r\n');
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Neutralise spreadsheet formula injection from untrusted titles.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * @param {object[]} papers  papers or graph nodes (graph nodes add `similarity` and `isOrigin`)
 * @param {{headers?: Record<string,string>}} [options]
 */
export function toCsv(papers, options = {}) {
  const h = { title: 'Title', authors: 'Authors', year: 'Year', venue: 'Venue', citations: 'Citations', references: 'References', similarity: 'Similarity to origin (%)', origin: 'Origin', doi: 'DOI', url: 'URL', oa: 'Open access URL', ...options.headers };
  const rows = [[h.title, h.authors, h.year, h.venue, h.citations, h.references, h.similarity, h.origin, h.doi, h.url, h.oa]];
  for (const paper of papers.filter(Boolean)) {
    rows.push([
      paper.title,
      (paper.authors || []).map(a => a.name).join('; '),
      paper.year,
      paper.venue,
      paper.citedByCount,
      paper.referenceCount,
      typeof paper.similarity === 'number' ? (paper.similarity * 100).toFixed(1) : '',
      paper.isOrigin ? 'yes' : '',
      paper.doi,
      paper.doi ? `https://doi.org/${paper.doi}` : paper.url,
      paper.oaUrl,
    ]);
  }
  // The BOM makes Excel open the file as UTF-8 (otherwise CJK titles turn into mojibake).
  return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
