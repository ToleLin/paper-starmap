// Centre pane: the starmap itself plus its overlays (tooltip, zoom controls, legend, hints).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t, fmtInt, fmtPercent, fmtCompact } from '../i18n/index.js';
import {
  graph, selectedId, hoveredId, dimmedIds, theme, focusLinks, settings, updateSettings,
  filters, filtersActive, EMPTY_FILTERS, nodeById,
} from '../state/store.js';
import { selectPaper, clearSelection, rememberLayout } from '../state/actions.js';
import { StarmapRenderer } from '../graph/renderer.js';
import { rampGradientCss, makeYearScale } from '../lib/theme.js';
import { shortAuthors, titleText, yearText, clamp } from '../lib/format.js';
import { IconPlus, IconMinus, IconFit, IconLabel, IconHelp, IconClose } from './Icons.jsx';

/** The live renderer, for keyboard shortcuts that act on the map. */
export const graphApi = { current: null };

function Tooltip({ node, pos, bounds }) {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 260, h: 90 });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const w = ref.current.offsetWidth, h = ref.current.offsetHeight;
    if (Math.abs(w - size.w) > 1 || Math.abs(h - size.h) > 1) setSize({ w, h });
  }, [node.id, size.w, size.h]);
  const gap = pos.r + 12;
  const above = pos.y - gap - size.h > 6;
  const left = clamp(pos.x - size.w / 2, 8, Math.max(8, bounds.w - size.w - 8));
  const top = above ? pos.y - gap - size.h : Math.min(bounds.h - size.h - 8, pos.y + gap);
  return (
    <div ref={ref} class="graph-tip" role="tooltip" style={{ left: `${left}px`, top: `${Math.max(6, top)}px` }}>
      <strong class="graph-tip-title">{titleText(node)}</strong>
      <span class="graph-tip-meta">{shortAuthors(node, 2)} · {yearText(node)}</span>
      {node.venue && <span class="graph-tip-meta graph-tip-venue">{node.venue}</span>}
      <span class="graph-tip-stats">
        <span><b>{fmtInt(node.citedByCount)}</b> {t('graph.tip.citations')}</span>
        {!node.isOrigin && <span><b>{fmtPercent(node.similarity)}</b> {t('graph.tip.similarity')}</span>}
      </span>
    </div>
  );
}

function Legend({ g }) {
  const scale = makeYearScale(g.nodes.map(n => n.year));
  const maxCites = Math.max(0, ...g.nodes.map(n => n.citedByCount || 0));
  return (
    <div class="graph-legend" aria-label={t('graph.legend.title')}>
      {scale.min !== null && (
        <div class="legend-row">
          <span class="legend-label">{t('graph.legend.year')}</span>
          <span class="legend-ramp-wrap">
            <span class="legend-tick">{scale.clamped ? '≤' : ''}{scale.min}</span>
            <span class="legend-ramp" style={{ backgroundImage: rampGradientCss(theme.value) }} />
            <span class="legend-tick">{scale.max}</span>
          </span>
        </div>
      )}
      <div class="legend-row">
        <span class="legend-sizes" aria-hidden="true"><i style={{ width: '7px', height: '7px' }} /><i style={{ width: '13px', height: '13px' }} /><i style={{ width: '20px', height: '20px' }} /></span>
        <span class="legend-label">{t('graph.legend.size')}{maxCites > 0 ? `（≤ ${fmtCompact(maxCites)}）` : ''}</span>
      </div>
      <div class="legend-row">
        <span class="legend-origin" aria-hidden="true" />
        <span class="legend-label">{t('graph.legend.origin')}</span>
      </div>
      <div class="legend-row">
        <span class="legend-links" aria-hidden="true"><i /><i /></span>
        <span class="legend-label">{t('graph.legend.link')}</span>
      </div>
    </div>
  );
}

export function GraphView() {
  const host = useRef(null);
  const api = useRef(null);
  const graphId = useRef(null);
  const [bounds, setBounds] = useState({ w: 800, h: 600 });
  const [, forceTick] = useState(0);

  const g = graph.value;
  const sel = selectedId.value;
  const hov = hoveredId.value;
  const dim = dimmedIds.value;
  const th = theme.value;
  const focus = focusLinks.value;
  const showLabels = settings.value.showLabels;
  const showHelp = settings.value.showHelpOnFirstGraph;

  useEffect(() => {
    const renderer = new StarmapRenderer(host.current, {
      onSelect: id => { if (id) selectPaper(id); else clearSelection(); },
      onHover: id => { hoveredId.value = id; },
      onLayout: positions => rememberLayout(graphId.current, positions),
    });
    api.current = renderer;
    graphApi.current = renderer;
    const ro = new ResizeObserver(() => {
      if (host.current) setBounds({ w: host.current.clientWidth, h: host.current.clientHeight });
    });
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      renderer.destroy();
      api.current = null;
      if (graphApi.current === renderer) graphApi.current = null;
    };
  }, []);

  useEffect(() => {
    const renderer = api.current;
    if (!renderer || !g) return;
    graphId.current = g.id;
    renderer.theme = theme.peek();
    renderer.showLabels = settings.peek().showLabels;
    const origin = g.nodes.find(n => n.isOrigin);
    renderer.setGraph(g, { ariaLabel: t('graph.aria', { origin: origin?.title || '', n: g.nodes.length }) });
    renderer.setDimmed(dimmedIds.peek());
    renderer.setFocus(focusLinks.peek()?.links || null);
    renderer.setSelected(selectedId.peek());
  }, [g]);

  useEffect(() => { api.current?.setTheme(th); }, [th]);
  useEffect(() => { api.current?.setShowLabels(showLabels); }, [showLabels]);
  useEffect(() => { api.current?.setDimmed(dim); }, [dim]);
  useEffect(() => { api.current?.setFocus(focus?.links || null); }, [focus]);
  useEffect(() => {
    api.current?.setSelected(sel);
    if (sel) api.current?.reveal(sel);
  }, [sel]);
  useEffect(() => {
    api.current?.setHover(hov);
    forceTick(n => n + 1);
  }, [hov]);

  const hoveredNode = hov ? nodeById.value.get(hov) : null;
  const tipPos = hoveredNode && api.current ? api.current.screenPosition(hov) : null;
  const tipVisible = tipPos && tipPos.x > -20 && tipPos.y > -20 && tipPos.x < bounds.w + 20 && tipPos.y < bounds.h + 20;
  const shown = g ? g.nodes.length - dim.size : 0;

  return (
    <div class="graph-pane">
      <div class="graph-host" ref={host} data-graph={g?.id} />

      {tipVisible && <Tooltip node={hoveredNode} pos={tipPos} bounds={bounds} />}

      {filtersActive.value && g && (
        <div class="graph-badge" role="status">
          <span>{t('graph.filtered', { shown, n: g.nodes.length })}</span>
          <button type="button" class="link-btn" data-action="clear-filters" onClick={() => { filters.value = { ...EMPTY_FILTERS }; }}>{t('graph.clearFilters')}</button>
        </div>
      )}

      {showHelp && g && (
        <div class="graph-help" role="note" aria-label={t('help.read.title')}>
          <div class="graph-help-head">
            <strong>{t('help.read.title')}</strong>
            <button type="button" class="icon-btn icon-btn-s" aria-label={t('common.close')} onClick={() => updateSettings({ showHelpOnFirstGraph: false })}><IconClose size={15} /></button>
          </div>
          <ul>
            {[1, 2, 3, 4].map(i => <li key={i}>{t(`help.read.${i}`)}</li>)}
          </ul>
          <button type="button" class="btn btn-s" data-action="help-dismiss" onClick={() => updateSettings({ showHelpOnFirstGraph: false })}>{t('help.gotIt')}</button>
        </div>
      )}

      <div class="graph-controls" role="toolbar" aria-label={t('tabs.graph')}>
        <button type="button" class="icon-btn" data-action="zoom-in" title={t('graph.zoomIn')} aria-label={t('graph.zoomIn')} onClick={() => api.current?.zoomBy(1.35)}><IconPlus /></button>
        <button type="button" class="icon-btn" data-action="zoom-out" title={t('graph.zoomOut')} aria-label={t('graph.zoomOut')} onClick={() => api.current?.zoomBy(1 / 1.35)}><IconMinus /></button>
        <button type="button" class="icon-btn" data-action="fit" title={`${t('graph.fit')} (F)`} aria-label={t('graph.fit')} onClick={() => api.current?.fit()}><IconFit /></button>
        <button type="button" class={`icon-btn${showLabels ? ' is-on' : ''}`} data-action="labels" aria-pressed={showLabels ? 'true' : 'false'} title={`${t('graph.labels')} (L)`} aria-label={t('graph.labels')} onClick={() => updateSettings({ showLabels: !showLabels })}><IconLabel /></button>
        <button type="button" class={`icon-btn${showHelp ? ' is-on' : ''}`} data-action="help" aria-pressed={showHelp ? 'true' : 'false'} title={t('graph.help')} aria-label={t('graph.help')} onClick={() => updateSettings({ showHelpOnFirstGraph: !showHelp })}><IconHelp /></button>
      </div>

      {g && <Legend g={g} />}
    </div>
  );
}
