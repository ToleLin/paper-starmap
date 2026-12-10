import { familyName } from '../../core/index.js';
import { t } from '../i18n/index.js';

/** "Vaswani et al." style short author string. */
export function shortAuthors(paper, max = 2) {
  const names = (paper?.authors || []).map(a => a?.name).filter(Boolean);
  if (!names.length) return t('paper.unknownAuthors');
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} ${t('paper.etal')}`;
}

/** The compact label drawn under a node: "Vaswani 2017". */
export function nodeLabel(paper) {
  const first = familyName(paper?.authors?.[0]?.name);
  const year = paper?.year ?? '';
  if (!first) return String(year || '').trim() || '·';
  const name = first.length > 16 ? `${first.slice(0, 15)}…` : first;
  return year ? `${name} ${year}` : name;
}

export function yearText(paper) {
  return paper?.year ? String(paper.year) : t('paper.unknownYear');
}

export function titleText(paper) {
  const title = String(paper?.title || '').trim();
  return title || t('paper.noTitle');
}

/** A file-system-safe slug for export file names. */
export function slug(text, max = 48) {
  const base = String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return base || 'starmap';
}

export function scholarUrl(paper) {
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(paper?.title || '')}`;
}

/** Only http(s) links may ever reach an href. */
export function safeHttpUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
