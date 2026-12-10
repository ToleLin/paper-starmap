import { t, fmtCompact } from '../i18n/index.js';
import { searchState, dialog } from '../state/store.js';
import { buildFromPaper, retrySearch, deepSearch, errorText } from '../state/actions.js';
import { shortAuthors, titleText, yearText, safeHttpUrl } from '../lib/format.js';
import { Notice } from './ui.jsx';
import { IconExternal, IconStar } from './Icons.jsx';

export function SearchResults() {
  const state = searchState.value;
  return (
    <div class="search-view">
      <header class="search-head">
        <h1 class="search-title">{t('search.resultsFor', { q: state.query })}</h1>
        {state.status === 'done' && state.results.length > 0 && (
          <p class="muted">{t('search.count', { n: state.results.length })} · {t('search.pickHint')}</p>
        )}
      </header>

      {state.status === 'loading' && (
        <ul class="result-list" aria-busy="true" aria-label={t('search.loading')}>
          {[0, 1, 2, 3, 4].map(i => <li key={i} class="result result-skeleton"><span /><span /><span /></li>)}
        </ul>
      )}

      {state.status === 'error' && (
        <Notice
          kind="error"
          title={t('search.failed')}
          actions={<>
            <button type="button" class="btn btn-primary" onClick={retrySearch}>{t('build.retry')}</button>
            {(state.error?.code === 'RATE_LIMITED' || state.error?.code === 'AUTH') && (
              <button type="button" class="btn" onClick={() => { dialog.value = 'settings'; }}>{t('build.openSettings')}</button>
            )}
          </>}
        >
          {errorText(state.error)}
        </Notice>
      )}

      {state.status === 'done' && state.results.length === 0 && (
        <Notice kind="info" title={t('search.none.title')}>{t('search.none.body')}</Notice>
      )}

      {state.status === 'done' && state.results.length > 0 && (
        <ul class="result-list">
          {state.results.map(paper => {
            const href = safeHttpUrl(paper.doi ? `https://doi.org/${paper.doi}` : paper.url);
            return (
              <li key={paper.id} class="result" data-result={paper.id}>
                <div class="result-main">
                  <h2 class="result-title">{titleText(paper)}</h2>
                  <p class="result-meta">
                    <span>{shortAuthors(paper, 3)}</span>
                    <span class="dot-sep">{yearText(paper)}</span>
                    {paper.venue && <span class="dot-sep result-venue">{paper.venue}</span>}
                  </p>
                  <p class="result-stats">
                    <span><strong>{fmtCompact(paper.citedByCount)}</strong> {t('paper.citations')}</span>
                    {paper.oaUrl && <span class="tag">{t('paper.oa')}</span>}
                    {href && <a class="link" href={href} target="_blank" rel="noopener noreferrer">{t('paper.link.doi')}<IconExternal size={13} /></a>}
                  </p>
                </div>
                <button type="button" class="btn btn-primary" data-action="build" onClick={() => buildFromPaper(paper)}>
                  <IconStar size={16} /><span>{t('search.build')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {state.status === 'done' && state.mode === 'quick' && (
        <div class="search-more">
          <span>{t('search.deep.prompt')}</span>
          <button type="button" class="btn" data-action="deep-search" onClick={deepSearch}>{t('search.deep.button')}</button>
          <span class="muted search-more-note">{t('search.deep.note')}</span>
        </div>
      )}
      <p class="search-foot muted">{t('search.source')}</p>
    </div>
  );
}
