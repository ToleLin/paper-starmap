import { t, fmtDate } from '../i18n/index.js';
import { lang, library, dialog } from '../state/store.js';
import { submitQuery, openSavedGraph, openSample } from '../state/actions.js';
import { SearchBox } from './TopBar.jsx';
import { IconChevronRight, IconGraph } from './Icons.jsx';

// Well-known papers from different fields, given by identifier so they resolve exactly.
const CLASSICS = [
  { id: '10.1109/cvpr.2016.90', title: 'Deep Residual Learning for Image Recognition', year: 2016, field: { 'zh-TW': '電腦視覺', en: 'Computer vision' } },
  { id: '10.1126/science.1225829', title: 'A Programmable Dual-RNA–Guided DNA Endonuclease in Adaptive Bacterial Immunity', year: 2012, field: { 'zh-TW': '基因編輯', en: 'Gene editing' } },
  { id: '10.1126/science.1210713', title: 'Light Propagation with Phase Discontinuities: Generalized Laws of Reflection and Refraction', year: 2011, field: { 'zh-TW': '超穎介面', en: 'Metasurfaces' } },
  { id: '10.1126/science.1102896', title: 'Electric Field Effect in Atomically Thin Carbon Films', year: 2004, field: { 'zh-TW': '二維材料', en: '2D materials' } },
  { id: '10.1103/physrevlett.116.061102', title: 'Observation of Gravitational Waves from a Binary Black Hole Merger', year: 2016, field: { 'zh-TW': '重力波', en: 'Gravitational waves' } },
  { id: '10.1038/nature14539', title: 'Deep learning', year: 2015, field: { 'zh-TW': '機器學習', en: 'Machine learning' } },
];

export function Home() {
  const recent = library.value.slice(0, 6);
  const L = lang.value;
  return (
    <div class="home">
      <section class="hero">
        <h1 class="hero-title">{t('home.title')}</h1>
        <p class="hero-sub">{t('home.subtitle')}</p>
        <SearchBox hero autoFocus />
        <p class="hero-accepts">
          <span class="hero-accepts-label">{t('home.accepts')}</span>
          {['title', 'doi', 'arxiv', 'pmid', 'url'].map(k => <span key={k} class="chip">{t(`home.accept.${k}`)}</span>)}
        </p>
      </section>

      <section class="home-section" aria-labelledby="home-classics">
        <h2 id="home-classics" class="section-title">{t('home.examples')}</h2>
        <ul class="classic-grid">
          {CLASSICS.map(c => (
            <li key={c.id}>
              <button type="button" class="classic" data-classic={c.id} onClick={() => submitQuery(c.id)}>
                <span class="classic-field">{c.field[L] || c.field.en}</span>
                <span class="classic-title">{c.title}</span>
                <span class="classic-meta">{c.year}<IconChevronRight size={15} /></span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" class="btn btn-quiet home-sample" data-action="sample" onClick={openSample}><IconGraph size={16} /><span>{t('home.sample')}</span></button>
      </section>

      <section class="home-section" aria-labelledby="home-recent">
        <div class="section-head">
          <h2 id="home-recent" class="section-title">{t('home.recent')}</h2>
          {library.value.length > recent.length && (
            <button type="button" class="btn btn-quiet btn-s" onClick={() => { dialog.value = 'history'; }}>{t('home.recent.all')}</button>
          )}
        </div>
        {recent.length === 0 ? (
          <p class="muted">{t('home.recent.empty')}</p>
        ) : (
          <ul class="recent-grid">
            {recent.map(item => (
              <li key={item.id}>
                <button type="button" class="recent" data-recent={item.id} onClick={() => openSavedGraph(item.id)}>
                  <span class="recent-title">{item.title}</span>
                  <span class="recent-meta">{item.originYear ? `${item.originYear} · ` : ''}{t('history.papers', { n: item.nodeCount })} · {fmtDate(item.savedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section class="home-section" aria-labelledby="home-how">
        <h2 id="home-how" class="section-title">{t('home.how.title')}</h2>
        <ol class="how-grid">
          {[1, 2, 3].map(i => (
            <li key={i} class="how">
              <span class="how-num" aria-hidden="true">{i}</span>
              <h3 class="how-title">{t(`home.how.${i}.title`)}</h3>
              <p class="how-body">{t(`home.how.${i}.body`)}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
