// The table twin of the map: every value shown in the graph is readable (and sortable) here.
import { useState } from 'preact/hooks';
import { t, fmtInt, fmtPercent } from '../i18n/index.js';
import { graph, selectedId, dimmedIds } from '../state/store.js';
import { selectPaper } from '../state/actions.js';
import { shortAuthors, titleText } from '../lib/format.js';
import { IconStar } from './Icons.jsx';

const COLUMNS = [
  { key: 'title', numeric: false, get: n => String(n.title || '').toLowerCase() },
  { key: 'authors', numeric: false, get: n => String(n.authors?.[0]?.name || '').toLowerCase() },
  { key: 'year', numeric: true, get: n => n.year ?? -Infinity },
  { key: 'venue', numeric: false, get: n => String(n.venue || '').toLowerCase() },
  { key: 'citations', numeric: true, get: n => n.citedByCount || 0 },
  { key: 'references', numeric: true, get: n => n.referenceCount || 0 },
  { key: 'similarity', numeric: true, get: n => (n.isOrigin ? 2 : n.similarity) },
];

export function TableView() {
  const g = graph.value;
  const dim = dimmedIds.value;
  const selected = selectedId.value;
  const [sort, setSort] = useState({ key: 'similarity', dir: 'desc' });
  const column = COLUMNS.find(c => c.key === sort.key) || COLUMNS[6];
  const rows = g.nodes.filter(n => !dim.has(n.id)).sort((a, b) => {
    const x = column.get(a), y = column.get(b);
    const cmp = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return (sort.dir === 'asc' ? cmp : -cmp) || (b.similarity - a.similarity);
  });
  const toggle = key => setSort(s => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: COLUMNS.find(c => c.key === key).numeric ? 'desc' : 'asc' }));

  return (
    <div class="table-wrap">
      <table class="paper-table">
        <caption class="sr-only">{t('table.caption')}</caption>
        <thead>
          <tr>
            <th scope="col" class="col-index">#</th>
            {COLUMNS.map(c => {
              const active = sort.key === c.key;
              return (
                <th key={c.key} scope="col" class={`col-${c.key}${c.numeric ? ' is-num' : ''}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" class="th-btn" data-sort={c.key} title={t('table.sortBy', { col: t(`table.col.${c.key}`) })} onClick={() => toggle(c.key)}>
                    <span>{t(`table.col.${c.key}`)}</span>
                    <span class="th-arrow" aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((n, i) => (
            <tr
              key={n.id}
              class={`${n.id === selected ? 'is-selected' : ''}${n.isOrigin ? ' is-origin' : ''}`}
              data-row={n.id}
              tabIndex={0}
              onClick={() => selectPaper(n.id)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectPaper(n.id); } }}
            >
              <td class="col-index">{i + 1}</td>
              <th scope="row" class="col-title">
                {n.isOrigin && <span class="origin-tag"><IconStar size={12} />{t('paper.origin')}</span>}
                <span>{titleText(n)}</span>
              </th>
              <td class="col-authors">{shortAuthors(n, 2)}</td>
              <td class="col-year is-num">{n.year ?? '–'}</td>
              <td class="col-venue">{n.venue || '–'}</td>
              <td class="col-citations is-num">{fmtInt(n.citedByCount)}</td>
              <td class="col-references is-num">{fmtInt(n.referenceCount)}</td>
              <td class="col-similarity is-num">{n.isOrigin ? '–' : fmtPercent(n.similarity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p class="pane-empty muted">{t('list.empty')}</p>}
    </div>
  );
}
