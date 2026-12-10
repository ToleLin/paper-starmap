import { useEffect } from 'preact/hooks';
import { view, dialog, settings, updateSettings, theme, selectedId, focusLinks, leftOpen, rightOpen, graph, lang } from '../state/store.js';
import { goHome, clearSelection, openGraphFile, openGraphText, exportAs, refreshLibrary } from '../state/actions.js';
import { t } from '../i18n/index.js';
import { TopBar } from './TopBar.jsx';
import { Home } from './Home.jsx';
import { SearchResults } from './SearchResults.jsx';
import { BuildProgress } from './BuildProgress.jsx';
import { Workspace } from './Workspace.jsx';
import { Dialogs } from './Dialogs.jsx';
import { Toasts } from './ui.jsx';
import { graphApi } from './GraphView.jsx';
import { desktop } from '../lib/desktop.js';

function focusSearch() {
  const input = document.querySelector('[data-search-input]');
  if (input) { input.focus(); input.select(); }
}

function isTyping(target) {
  if (!target || !(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function handleMenu(action) {
  switch (action) {
    case 'home': goHome(); break;
    case 'search': focusSearch(); break;
    case 'open-file': openGraphFile(); break;
    case 'save-file': if (graph.value) exportAs('file'); break;
    case 'history': dialog.value = 'history'; break;
    case 'settings': dialog.value = 'settings'; break;
    case 'about': dialog.value = 'about'; break;
    case 'fit': graphApi.current?.fit(); break;
    case 'toggle-theme': updateSettings({ theme: theme.value === 'dark' ? 'light' : 'dark' }); break;
    default: break;
  }
}

export function App() {
  useEffect(() => {
    refreshLibrary();
    const onKey = e => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); focusSearch(); return; }
      if (e.key === 'Escape') {
        if (dialog.value) return; // the dialog handles its own Esc
        if (isTyping(e.target)) { e.target.blur(); return; }
        // The list drawer (narrow windows) closes first; otherwise Esc clears the selection,
        // which also closes the details sheet.
        if (leftOpen.value) { leftOpen.value = false; return; }
        if (selectedId.value || focusLinks.value || rightOpen.value) clearSelection();
        return;
      }
      if (mod || e.altKey || isTyping(e.target) || dialog.value) return;
      if (e.key === '/') { e.preventDefault(); focusSearch(); return; }
      if (view.value !== 'graph') return;
      if (e.key === 'f' || e.key === 'F') { graphApi.current?.fit(); return; }
      if (e.key === 'l' || e.key === 'L') updateSettings({ showLabels: !settings.value.showLabels });
    };
    window.addEventListener('keydown', onKey);

    // Dropping a .starmap.json file anywhere opens it.
    const onDragOver = e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); };
    const onDrop = async e => {
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      e.preventDefault();
      if (!/\.json$/i.test(file.name) || file.size > 60 * 1024 * 1024) return;
      openGraphText(await file.text());
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);

    const offMenu = desktop ? desktop.onMenu(handleMenu) : null;
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      if (typeof offMenu === 'function') offMenu();
    };
  }, []);

  // Keep the window title in step with the language and the open graph.
  const current = view.value;
  const g = graph.value;
  const L = lang.value;
  useEffect(() => {
    const origin = current === 'graph' && g ? g.nodes.find(n => n.isOrigin)?.title : '';
    const name = L === 'zh-TW' ? '文獻星圖 Paper Starmap' : 'Paper Starmap';
    document.title = origin ? `${origin} – ${name}` : name;
  }, [current, g, L]);

  return (
    <div class="app" data-view={current} data-platform={desktop?.platform || 'web'}>
      <a class="skip-link" href="#main">{t('search.label')}</a>
      <TopBar />
      <main id="main" class="main" tabIndex={-1}>
        {current === 'home' && <Home />}
        {current === 'search' && <SearchResults />}
        {current === 'building' && <BuildProgress />}
        {current === 'graph' && <Workspace />}
      </main>
      <Dialogs />
      <Toasts />
    </div>
  );
}
