// Tiny i18n layer: t('key', {params}) reads the current language signal, so components
// that call it re-render when the language changes.
import { lang } from '../state/store.js';
import zhTW from './zh-TW.js';
import en from './en.js';

const DICTS = { 'zh-TW': zhTW, en };
export const LANGUAGES = [
  { id: 'zh-TW', label: '繁體中文' },
  { id: 'en', label: 'English' },
];

export function t(key, params) {
  const dict = DICTS[lang.value] || en;
  let entry = dict[key];
  if (entry === undefined) entry = en[key];
  if (entry === undefined) {
    if (__DEV__) console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  if (typeof entry === 'function') return entry(params || {});
  if (!params) return entry;
  return entry.replace(/\{(\w+)\}/g, (m, name) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
}

const locale = () => (lang.value === 'zh-TW' ? 'zh-TW' : 'en-US');

export function fmtInt(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '–';
  return new Intl.NumberFormat(locale()).format(Math.round(Number(n)));
}

export function fmtCompact(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '–';
  const v = Number(n);
  if (Math.abs(v) < 10000) return fmtInt(v);
  return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

export function fmtPercent(x) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '–';
  const pct = Number(x) * 100;
  return `${pct >= 10 || pct === 0 ? Math.round(pct) : pct.toFixed(1)}%`;
}

export function fmtDateTime(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function fmtDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', day: 'numeric' }).format(d);
}

export function fmtDuration(ms) {
  const s = Math.max(0, Number(ms) || 0) / 1000;
  return lang.value === 'zh-TW' ? `${s.toFixed(1)} 秒` : `${s.toFixed(1)} s`;
}
