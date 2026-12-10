// Left pane: the papers in the map (or the prior / derivative works), kept in sync with the graph.
import { useEffect, useRef } from 'preact/hooks';
import { t, fmtCompact, fmtPercent } from '../i18n/index.js';
import { graph, tab, selectedId, hoveredId, dimmedIds, listSort, focusLinks, filtersActive } from '../state/store.js';
import { selectPaper } from '../state/actions.js';
import { shortAuthors, titleText, yearText } from '../lib/format.js';
import { IconStar } from './Icons.jsx';

const SORTS = {
  similarity: (a, b) => (b.isOrigin - a.isOrigin) || (b.similarity - a.similarity),
  year: (a, b) => (b.isOrigin - a.isOrigin) || ((b.year || 0) - (a.year || 0)) || (b.similarity - a.similarity),
  citations: (a, b) => (b.isOrigin - a.isOrigin) || ((b.citedByCount || 0) - (a.citedByCount || 0)),
  title: (a, b) => (b.isOrigin - a.isOrigin) || String(a.title).localeCompare(String(b.title)),
};

export function sortedNodes(nodes, key) {
  return [...nodes].sort(SORTS[key] || SORTS.similarity);
}

/** Arrow-key navigation shared by both lists. */
function useListKeys(ids, onPick) {
  return e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    if (!ids.length) return;
    e.preventDefault();
    const current = ids.indexOf(selectedId.value);
    let next = current;
    if (e.key === 'ArrowDown') next = Math.min(ids.length - 1, current + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, current <= 0 ? 0 : current - 1);
    else if (e.key === 'Home') next = 0;
    else next = ids.length - 1;
    onPick(ids[next]);
    requestAnimationFrame(() => {
      const el = e.currentTarget?.querySelector(`[data-paper="${CSS.escape(ids[next])}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'nearest' });
    });
  };
}

function SimilarityBar({ value }) {
  return (
    <span class="simbar" title={`${t('paper.similarity')} ${fmtPercent(value)}`}>
      <span class="simbar-fill" style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </span>
  );
}

export function PaperList() {
  const g = graph.value;
  const sort = listSort.value;
  const dim = dimmedIds.value;
  const listRef = useRef(null);
  const selected = selectedId.value;
  const nodes = sortedNodes(g.nodes, sort.key).filter(n => !dim.has(n.id));
  const ids = nodes.map(n => n.id);
  const onKeyDown = useListKeys(ids, selectPaper);

  // Keep the selected paper visible when it is picked on the map.
  useEffect(() => {
    if (!selected || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-paper="${CSS.escape(selected)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <section class="pane-section" aria-labelledby="list-title">
      <header class="pane-head">
        <h2 id="list-title" class="pane-title">{t('list.title')}</h2>
        <span class="pane-count">{filtersActive.value ? t('list.shown', { shown: nodes.length, n: g.nodes.length }) : t('list.count', { n: g.nodes.length })}</span>
      </header>
      <div class="pane-tools">
        <label class="field-inline">
          <span class="field-label">{t('list.sort')}</span>
          <select class="select" data-control="sort" value={sort.key} onChange={e => { listSort.value = { key: e.currentTarget.value, dir: 'desc' }; }}>
            {Object.keys(SORTS).map(k => <option key={k} value={k}>{t(`sort.${k}`)}</option>)}
          </select>
        </label>
      </div>
      {nodes.length === 0 ? (
        <p class="pane-empty muted">{t('list.empty')}</p>
      ) : (
        <ul class="paper-list" ref={listRef} onKeyDown={onKeyDown}>
          {nodes.map(n => (
            <li key={n.id}>
              <button
                type="button"
                class={`paper-item${n.id === selected ? ' is-selected' : ''}${n.id === hoveredId.value ? ' is-hover' : ''}${n.isOrigin ? ' is-origin' : ''}`}
                data-paper={n.id}
                aria-pressed={n.id === selected ? 'true' : 'false'}
                onClick={() => selectPaper(n.id)}
                onPointerEnter={() => { hoveredId.value = n.id; }}
                onPointerLeave={() => { if (hoveredId.value === n.id) hoveredId.value = null; }}
                onFocus={() => { hoveredId.value = n.id; }}
                onBlur={() => { if (hoveredId.value === n.id) hoveredId.value = null; }}
              >
                {n.isOrigin && <span class="origin-tag"><IconStar size={12} />{t('paper.origin')}</span>}
                <span class="paper-item-title">{titleText(n)}</span>
                <span class="paper-item-meta">
                  <span class="paper-item-authors">{shortAuthors(n, 2)}</span>
                  <span class="paper-item-year">{yearText(n)}</span>
                </span>
                {!n.isOrigin && (
                  <span class="paper-item-foot">
                    <SimilarityBar value={n.similarity} />
                    <span class="paper-item-num">{fmtPercent(n.similarity)}</span>
                    <span class="paper-item-cites">{fmtCompact(n.citedByCount)} {t('paper.citations')}</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RelatedList({ kind }) {
  const g = graph.value;
  const items = (kind === 'prior' ? g.prior : g.derivative) || [];
  const selected = selectedId.value;
  const ids = items.map(r => r.paper.id);
  const pick = id => {
    const entry = items.find(r => r.paper.id === id);
    focusLinks.value = entry ? { id, links: entry.links, kind } : null;
    selectPaper(id);
  };
  const onKeyDown = useListKeys(ids, pick);
  const preview = entry => { if (!selected || !items.some(r => r.paper.id === selected)) focusLinks.value = entry ? { id: entry.paper.id, links: entry.links, kind, preview: true } : null; };

  return (
    <section class="pane-section" aria-labelledby="related-title">
      <header class="pane-head">
        <h2 id="related-title" class="pane-title">{t(`related.${kind}.title`)}</h2>
        <span class="pane-count">{t('list.count', { n: items.length })}</span>
      </header>
      <p class="pane-intro muted">{t(`related.${kind}.intro`)}</p>
      {items.length === 0 ? (
        <p class="pane-empty muted">{t('related.empty')}</p>
      ) : (
        <ul class="paper-list" onKeyDown={onKeyDown}>
          {items.map(entry => {
            const p = entry.paper;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  class={`paper-item${p.id === selected ? ' is-selected' : ''}`}
                  data-paper={p.id}
                  aria-pressed={p.id === selected ? 'true' : 'false'}
                  onClick={() => pick(p.id)}
                  onPointerEnter={() => preview(entry)}
                  onPointerLeave={() => preview(null)}
                >
                  <span class="paper-item-title">{titleText(p)}</span>
                  <span class="paper-item-meta">
                    <span class="paper-item-authors">{shortAuthors(p, 2)}</span>
                    <span class="paper-item-year">{yearText(p)}</span>
                  </span>
                  <span class="paper-item-foot">
                    <span class="count-pill">{t(`related.${kind}.count`, { n: entry.count })}</span>
                    {entry.inGraph && <span class="tag">{t('paper.inGraph')}</span>}
                    <span class="paper-item-cites">{fmtCompact(p.citedByCount)} {t('paper.citations')}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function LeftPane() {
  const current = tab.value;
  if (current === 'prior' || current === 'derivative') return <RelatedList kind={current} />;
  return <PaperList />;
}
