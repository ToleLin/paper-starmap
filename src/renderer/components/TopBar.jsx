import { useRef } from 'preact/hooks';
import { t } from '../i18n/index.js';
import { view, query, theme, dialog, updateSettings, library } from '../state/store.js';
import { submitQuery, goHome } from '../state/actions.js';
import { Logo, IconSearch, IconHistory, IconSettings, IconHelp, IconSun, IconMoon } from './Icons.jsx';

export function SearchBox({ hero = false, autoFocus = false }) {
  const input = useRef(null);
  const onSubmit = e => {
    e.preventDefault();
    submitQuery(input.current?.value ?? query.value);
  };
  return (
    <form class={`searchbox${hero ? ' searchbox-hero' : ''}`} role="search" onSubmit={onSubmit}>
      <span class="searchbox-icon"><IconSearch size={hero ? 20 : 17} /></span>
      <input
        ref={input}
        type="search"
        class="searchbox-input"
        data-search-input
        value={query.value}
        onInput={e => { query.value = e.currentTarget.value; }}
        placeholder={t('search.placeholder')}
        aria-label={t('search.label')}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        autoFocus={autoFocus}
        enterkeyhint="search"
      />
      <button type="submit" class={`btn btn-primary${hero ? ' btn-lg' : ''}`} data-action="search">{t('search.submit')}</button>
    </form>
  );
}

export function TopBar() {
  const current = view.value;
  const isDark = theme.value === 'dark';
  const themeLabel = isDark ? t('nav.theme.toLight') : t('nav.theme.toDark');
  return (
    <header class="topbar">
      <button type="button" class="brand" onClick={goHome} title={t('nav.home')} aria-label={`${t('app.name')} – ${t('nav.home')}`}>
        <Logo size={26} />
        <span class="brand-name">{t('app.name')}</span>
      </button>
      <div class="topbar-search">{current !== 'home' && <SearchBox />}</div>
      <nav class="topbar-actions" aria-label={t('app.name')}>
        <button type="button" class="icon-btn" data-action="history" title={t('nav.history')} aria-label={t('nav.history')} onClick={() => { dialog.value = 'history'; }}>
          <IconHistory />
          {library.value.length > 0 && <span class="icon-btn-count" aria-hidden="true">{Math.min(99, library.value.length)}</span>}
        </button>
        <button type="button" class="icon-btn" data-action="theme" title={themeLabel} aria-label={themeLabel} onClick={() => updateSettings({ theme: isDark ? 'light' : 'dark' })}>
          {isDark ? <IconSun /> : <IconMoon />}
        </button>
        <button type="button" class="icon-btn" data-action="settings" title={t('nav.settings')} aria-label={t('nav.settings')} onClick={() => { dialog.value = 'settings'; }}>
          <IconSettings />
        </button>
        <button type="button" class="icon-btn" data-action="about" title={t('nav.about')} aria-label={t('nav.about')} onClick={() => { dialog.value = 'about'; }}>
          <IconHelp />
        </button>
      </nav>
    </header>
  );
}
