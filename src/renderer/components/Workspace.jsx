// The graph screen: toolbar on top, then list | map | details.
import { t } from '../i18n/index.js';
import {
  graph, tab, filters, filtersActive, EMPTY_FILTERS, yearExtent, dimmedIds, dialog, leftOpen, rightOpen, selectedId,
} from '../state/store.js';
import { setTab, selectPaper, exportAs, openGraphFile, rebuildCurrent, deleteSavedGraph, goHome } from '../state/actions.js';
import { Dropdown } from './ui.jsx';
import { LeftPane } from './PaperList.jsx';
import { GraphView } from './GraphView.jsx';
import { TableView } from './TableView.jsx';
import { Details } from './Details.jsx';
import { titleText } from '../lib/format.js';
import {
  IconFilter, IconDownload, IconMore, IconGraph, IconTable, IconStar, IconPanelLeft, IconFolder, IconRefresh, IconInfo, IconTrash, IconHistory, IconArrowLeft,
} from './Icons.jsx';

function yearValue(text) {
  const n = parseInt(text, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function FiltersPanel() {
  const f = filters.value;
  const [minYear, maxYear] = yearExtent.value;
  const set = patch => { filters.value = { ...filters.value, ...patch }; };
  return (
    <div class="panel filters-panel">
      <h3 class="panel-title">{t('filters.title')}</h3>
      <label class="field">
        <span class="field-label">{t('filters.keyword')}</span>
        <input type="search" class="input" data-filter="text" value={f.text} placeholder={t('filters.keyword.ph')} onInput={e => set({ text: e.currentTarget.value })} />
      </label>
      <fieldset class="field">
        <legend class="field-label">{t('filters.years')}</legend>
        <div class="field-row">
          <label class="field-inline"><span>{t('filters.from')}</span>
            <input type="number" class="input input-num" data-filter="yearMin" inputmode="numeric" min="1500" max="2200" value={f.yearMin ?? ''} placeholder={minYear ?? ''} onInput={e => set({ yearMin: yearValue(e.currentTarget.value) })} />
          </label>
          <label class="field-inline"><span>{t('filters.to')}</span>
            <input type="number" class="input input-num" data-filter="yearMax" inputmode="numeric" min="1500" max="2200" value={f.yearMax ?? ''} placeholder={maxYear ?? ''} onInput={e => set({ yearMax: yearValue(e.currentTarget.value) })} />
          </label>
        </div>
      </fieldset>
      <label class="field">
        <span class="field-label">{t('filters.minCitations')}</span>
        <input type="number" class="input input-num" data-filter="minCitations" inputmode="numeric" min="0" step="1" value={f.minCitations || ''} placeholder="0" onInput={e => set({ minCitations: Math.max(0, parseInt(e.currentTarget.value, 10) || 0) })} />
      </label>
      <label class="check">
        <input type="checkbox" data-filter="oaOnly" checked={f.oaOnly} onChange={e => set({ oaOnly: e.currentTarget.checked })} />
        <span>{t('filters.oaOnly')}</span>
      </label>
      <p class="panel-note muted">{t('filters.note')}</p>
      <div class="panel-actions">
        <button type="button" class="btn btn-s" data-action="filters-reset" disabled={!filtersActive.value} onClick={() => { filters.value = { ...EMPTY_FILTERS }; }}>{t('filters.reset')}</button>
      </div>
    </div>
  );
}

function ExportPanel({ close }) {
  const g = graph.value;
  const filtered = filtersActive.value;
  const shown = g.nodes.length - dimmedIds.value.size;
  const scope = filtered ? 'filtered' : 'all';
  const run = format => { close(); exportAs(format, scope); };
  return (
    <div class="panel menu-panel">
      <p class="menu-heading">{t('export.section.papers')} · {filtered ? t('export.scope.filtered', { n: shown }) : t('export.scope.all', { n: g.nodes.length })}</p>
      <button type="button" class="menu-item" data-export="bibtex" onClick={() => run('bibtex')}>{t('export.bibtex')}</button>
      <button type="button" class="menu-item" data-export="ris" onClick={() => run('ris')}>{t('export.ris')}</button>
      <button type="button" class="menu-item" data-export="csv" onClick={() => run('csv')}>{t('export.csv')}</button>
      <p class="menu-heading">{t('export.section.image')}</p>
      <button type="button" class="menu-item" data-export="png" onClick={() => run('png')}>{t('export.png')}</button>
      <button type="button" class="menu-item" data-export="svg" onClick={() => run('svg')}>{t('export.svg')}</button>
      <p class="menu-heading">{t('export.section.file')}</p>
      <button type="button" class="menu-item" data-export="file" onClick={() => run('file')}>{t('export.file')}</button>
    </div>
  );
}

function MorePanel({ close }) {
  const g = graph.value;
  const act = fn => () => { close(); fn(); };
  return (
    <div class="panel menu-panel">
      <button type="button" class="menu-item" data-more="info" onClick={act(() => { dialog.value = 'info'; })}><IconInfo size={16} /><span>{t('more.info')}</span></button>
      <button type="button" class="menu-item" data-more="rebuild" onClick={act(rebuildCurrent)}><IconRefresh size={16} /><span>{t('more.rebuild')}</span></button>
      <button type="button" class="menu-item" data-more="open" onClick={act(openGraphFile)}><IconFolder size={16} /><span>{t('more.open')}</span></button>
      <button type="button" class="menu-item" data-more="history" onClick={act(() => { dialog.value = 'history'; })}><IconHistory size={16} /><span>{t('nav.history')}</span></button>
      <hr class="menu-sep" />
      <button type="button" class="menu-item menu-item-danger" data-more="delete" onClick={act(async () => { await deleteSavedGraph(g.id); graph.value = null; goHome(); })}><IconTrash size={16} /><span>{t('more.delete')}</span></button>
    </div>
  );
}

const TABS = [
  { key: 'graph', icon: IconGraph },
  { key: 'prior', icon: IconArrowLeft },
  { key: 'derivative', icon: IconArrowLeft, flip: true },
  { key: 'list', icon: IconTable },
];

export function Workspace() {
  const g = graph.value;
  if (!g) return null;
  const current = tab.value;
  const origins = g.nodes.filter(n => n.isOrigin);
  const first = origins[0];
  const drawerOpen = leftOpen.value || (rightOpen.value && Boolean(selectedId.value));
  const closeDrawers = () => { leftOpen.value = false; rightOpen.value = false; };

  return (
    <div class={`workspace tab-${current}`} data-graph-id={g.id}>
      <div class="toolbar">
        {current !== 'list' && (
          <button type="button" class="icon-btn toolbar-list-toggle" data-action="toggle-list" aria-label={t('toolbar.list')} title={t('toolbar.list')} aria-expanded={leftOpen.value ? 'true' : 'false'} onClick={() => { leftOpen.value = !leftOpen.value; rightOpen.value = false; }}>
            <IconPanelLeft />
          </button>
        )}
        {first && (
          <button type="button" class="origin-chip" data-action="select-origin" title={origins.map(titleText).join(' + ')} onClick={() => selectPaper(first.id)}>
            <span class="origin-chip-mark"><IconStar size={13} /></span>
            <span class="origin-chip-label">{origins.length > 1 ? t('toolbar.origins', { n: origins.length }) : t('toolbar.origin')}</span>
            <span class="origin-chip-title">{titleText(first)}</span>
          </button>
        )}
        <div class="tabs" role="tablist" aria-label={t('tabs.label')}>
          {TABS.map(({ key, icon: Icon, flip }) => (
            <button
              key={key}
              type="button"
              role="tab"
              class={`tab${current === key ? ' is-active' : ''}`}
              data-tab={key}
              aria-selected={current === key ? 'true' : 'false'}
              onClick={() => setTab(key)}
            >
              <span class={flip ? 'flip-x' : undefined}><Icon size={16} /></span>
              <span class="tab-label">{t(`tabs.${key}`)}</span>
              {key === 'prior' && <span class="tab-count">{(g.prior || []).length}</span>}
              {key === 'derivative' && <span class="tab-count">{(g.derivative || []).length}</span>}
            </button>
          ))}
        </div>
        <div class="toolbar-right">
          <Dropdown name="filters" label={t('toolbar.filters')} icon={<IconFilter size={16} />} badge={filtersActive.value}><FiltersPanel /></Dropdown>
          <Dropdown name="export" label={t('toolbar.export')} icon={<IconDownload size={16} />}>{close => <ExportPanel close={close} />}</Dropdown>
          <Dropdown name="more" label={t('toolbar.more')} icon={<IconMore size={16} />} showLabel={false}>{close => <MorePanel close={close} />}</Dropdown>
        </div>
      </div>

      <div class="panes">
        {current !== 'list' && (
          <div class={`pane pane-left${leftOpen.value ? ' is-open' : ''}`}><LeftPane /></div>
        )}
        <div class="pane pane-center">{current === 'list' ? <TableView /> : <GraphView />}</div>
        <Details />
        {drawerOpen && <button type="button" class="scrim" aria-label={t('common.close')} onClick={closeDrawers} />}
      </div>
    </div>
  );
}
