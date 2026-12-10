import { useState } from 'preact/hooks';
import { t, fmtDateTime, fmtInt, fmtDuration, LANGUAGES } from '../i18n/index.js';
import { dialog, settings, updateSettings, library, graph, budget } from '../state/store.js';
import { openSavedGraph, deleteSavedGraph, clearLibrary, openGraphFile } from '../state/actions.js';
import { PROVIDERS } from '../../core/index.js';
import { Dialog } from './ui.jsx';
import { IconTrash, IconFolder, IconExternal } from './Icons.jsx';
import { desktop } from '../lib/desktop.js';

const close = () => { dialog.value = null; };

function SettingsDialog() {
  const s = settings.value;
  const b = budget.value;
  const [showKeys, setShowKeys] = useState(false);
  const storageKey = desktop ? (desktop.portable ? 'settings.storage.portable' : 'settings.storage.installed') : 'settings.storage.browser';
  return (
    <Dialog name="settings" open={dialog.value === 'settings'} onClose={close} title={t('settings.title')}
      footer={<button type="button" class="btn btn-primary" data-action="settings-done" onClick={close}>{t('settings.done')}</button>}>
      <div class="form">
        <label class="field">
          <span class="field-label">{t('settings.language')}</span>
          <select class="select" data-setting="lang" value={s.lang} onChange={e => updateSettings({ lang: e.currentTarget.value })}>
            {LANGUAGES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>

        <fieldset class="field">
          <legend class="field-label">{t('settings.theme')}</legend>
          <div class="segmented" role="radiogroup" aria-label={t('settings.theme')}>
            {['system', 'light', 'dark'].map(k => (
              <label key={k} class={`segment${s.theme === k ? ' is-active' : ''}`}>
                <input type="radio" name="theme" value={k} checked={s.theme === k} data-setting={`theme-${k}`} onChange={() => updateSettings({ theme: k })} />
                <span>{t(`settings.theme.${k}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label class="field">
          <span class="field-label">{t('settings.graphSize')}：<output>{s.graphSize}</output></span>
          <input type="range" class="range" data-setting="graphSize" min="20" max="80" step="5" value={s.graphSize} onInput={e => updateSettings({ graphSize: Number(e.currentTarget.value) })} />
          <span class="field-hint">{t('settings.graphSize.hint')}</span>
        </label>

        <div class="field">
          <label class="check">
            <input type="checkbox" data-setting="includeRecent" checked={s.includeRecent} onChange={e => updateSettings({ includeRecent: e.currentTarget.checked })} />
            <span>{t('settings.recent')}</span>
          </label>
          <span class="field-hint">{t('settings.recent.hint')}</span>
        </div>

        <div class="field">
          <span class="field-label">{t('settings.source')}</span>
          <p class="field-hint">{t('settings.source.hint')}</p>
          <p class="field-hint" data-budget>{b ? t('settings.budget', { remaining: fmtInt(b.remaining), limit: fmtInt(b.limit ?? b.remaining) }) : t('settings.budget.unknown')}</p>
        </div>

        <label class="field">
          <span class="field-label">{t('settings.key.openalex')}</span>
          <input type={showKeys ? 'text' : 'password'} class="input" data-setting="openalexKey" value={s.openalexKey} placeholder={t('settings.key.placeholder')} autocomplete="off" spellcheck={false} onInput={e => updateSettings({ openalexKey: e.currentTarget.value.trim() })} />
          <a class="link field-hint" href={PROVIDERS.openalex.keyUrl} target="_blank" rel="noopener noreferrer">{t('settings.key.get')}<IconExternal size={13} /></a>
        </label>
        <label class="check">
          <input type="checkbox" checked={showKeys} onChange={e => setShowKeys(e.currentTarget.checked)} />
          <span>{t('settings.key.show')}</span>
        </label>
        <p class="field-hint">{t('settings.key.hint')}</p>

        <fieldset class="field">
          <legend class="field-label">{t('settings.ai')}</legend>
          <span class="field-hint">{t('settings.ai.hint')}</span>
          <input type={showKeys ? 'text' : 'password'} class="input" data-setting="claudeKey" value={s.claudeKey} placeholder={t('settings.ai.key')} aria-label={t('settings.ai.key')} autocomplete="off" spellcheck={false} onInput={e => updateSettings({ claudeKey: e.currentTarget.value.trim() })} />
          <label class="check">
            <input type="checkbox" data-setting="aiFullText" checked={s.aiFullText} onChange={e => updateSettings({ aiFullText: e.currentTarget.checked })} />
            <span>{t('settings.ai.fullText')}</span>
          </label>
          <a class="link field-hint" href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">{t('settings.ai.get')}<IconExternal size={13} /></a>
        </fieldset>

        <div class="field">
          <span class="field-label">{t('settings.storage')}</span>
          <p class="field-hint">{t(storageKey)}</p>
        </div>
      </div>
    </Dialog>
  );
}

function AboutDialog() {
  const mod = desktop?.platform === 'darwin' ? '⌘' : 'Ctrl';
  const shortcuts = [
    [['/', `${mod}+K`], 'about.shortcut.search'],
    [['Esc'], 'about.shortcut.escape'],
    [['↑', '↓'], 'about.shortcut.arrows'],
    [['F'], 'about.shortcut.fit'],
    [['L'], 'about.shortcut.labels'],
  ];
  return (
    <Dialog name="about" open={dialog.value === 'about'} onClose={close} title={t('about.title')} wide>
      <div class="prose">
        <p class="muted">{t('about.version', { v: __APP_VERSION__ })}</p>
        <p>{t('about.intro')}</p>
        <h3>{t('help.read.title')}</h3>
        <ul>{[1, 2, 3, 4].map(i => <li key={i}>{t(`help.read.${i}`)}</li>)}</ul>
        <h3>{t('about.method.title')}</h3>
        <p>{t('about.method.body')}</p>
        <h3>{t('about.data.title')}</h3>
        <p>{t('about.data.body')}</p>
        <p class="link-row">
          <a class="link" href={PROVIDERS.openalex.home} target="_blank" rel="noopener noreferrer">OpenAlex<IconExternal size={13} /></a>
        </p>
        <h3>{t('about.limits.title')}</h3>
        <p>{t('about.limits.body')}</p>
        <h3>{t('about.shortcuts.title')}</h3>
        <dl class="shortcuts">
          {shortcuts.map(([keys, label]) => (
            <div key={label} class="shortcut">
              <dt>{keys.map((k, i) => <span key={k}>{i > 0 && <span class="muted"> / </span>}<kbd>{k}</kbd></span>)}</dt>
              <dd>{t(label)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}

function HistoryDialog() {
  const items = library.value;
  const [confirming, setConfirming] = useState(false);
  const closeAll = () => { setConfirming(false); close(); };
  return (
    <Dialog name="history" open={dialog.value === 'history'} onClose={closeAll} title={t('history.title')} wide
      footer={<>
        <button type="button" class="btn" data-action="open-file" onClick={() => { closeAll(); openGraphFile(); }}><IconFolder size={16} /><span>{t('history.openFile')}</span></button>
        <span class="spacer" />
        {items.length > 0 && !confirming && <button type="button" class="btn btn-danger" data-action="clear-history" onClick={() => setConfirming(true)}>{t('history.clear')}</button>}
        {confirming && (
          <span class="confirm" role="alert">
            <span>{t('history.clear.confirm', { n: items.length })}</span>
            <button type="button" class="btn btn-danger" data-action="clear-history-confirm" onClick={async () => { setConfirming(false); await clearLibrary(); }}>{t('common.delete')}</button>
            <button type="button" class="btn" onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
          </span>
        )}
      </>}>
      {items.length === 0 ? (
        <p class="muted">{t('history.empty')}</p>
      ) : (
        <ul class="history-list">
          {items.map(item => (
            <li key={item.id} class={`history-item${graph.value?.id === item.id ? ' is-current' : ''}`} data-history={item.id}>
              <button type="button" class="history-open" onClick={() => { closeAll(); openSavedGraph(item.id); }}>
                <span class="history-title">{item.title}</span>
                <span class="history-meta muted">
                  {item.originAuthors?.length ? `${item.originAuthors.join(', ')} · ` : ''}{item.originYear ? `${item.originYear} · ` : ''}{t('history.papers', { n: item.nodeCount })} · {fmtDateTime(item.savedAt)}
                </span>
              </button>
              <button type="button" class="icon-btn" aria-label={t('history.deleteOne', { title: item.title })} title={t('history.delete')} onClick={() => deleteSavedGraph(item.id)}><IconTrash size={16} /></button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function InfoDialog() {
  const g = graph.value;
  const open = dialog.value === 'info' && Boolean(g);
  const rows = g ? [
    ['info.built', fmtDateTime(g.createdAt)],
    ['info.source', PROVIDERS[g.provider]?.label || g.provider],
    ['info.papers', fmtInt(g.nodes.length)],
    ['info.links', fmtInt(g.edges.length)],
    ['info.analysed', fmtInt(g.stats?.corpusSize || 0)],
    ['info.requests', fmtInt(g.stats?.requests || 0)],
    ['info.time', fmtDuration(g.stats?.elapsedMs || 0)],
  ] : [];
  return (
    <Dialog name="info" open={open} onClose={close} title={t('info.title')}>
      <dl class="info-list">
        {rows.map(([key, value]) => <div key={key} class="info-row"><dt>{t(key)}</dt><dd>{value}</dd></div>)}
      </dl>
    </Dialog>
  );
}

export function Dialogs() {
  return (
    <>
      <SettingsDialog />
      <AboutDialog />
      <HistoryDialog />
      <InfoDialog />
    </>
  );
}
