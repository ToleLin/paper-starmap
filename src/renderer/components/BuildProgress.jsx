import { t, fmtInt } from '../i18n/index.js';
import { buildState, dialog } from '../state/store.js';
import { cancelBuild, retryBuild, errorText } from '../state/actions.js';
import { Notice } from './ui.jsx';
import { IconCheck } from './Icons.jsx';

export const PHASES = ['origin', 'citations', 'references', 'candidates', 'scoring', 'details', 'related'];

export function BuildProgress() {
  const state = buildState.value;
  const progress = state.progress || { phase: 'origin', step: 0, steps: PHASES.length, requests: 0, papers: 0 };
  const failed = state.status === 'error';
  const currentIndex = progress.phase === 'done' ? PHASES.length : Math.max(0, PHASES.indexOf(progress.phase));
  const fraction = Math.min(1, (currentIndex + (progress.fraction || 0)) / PHASES.length);
  const waiting = progress.waitSeconds > 0;

  return (
    <div class="build-view">
      <section class="build-card" aria-live="polite">
        <h1 class="build-title">{failed ? t('build.failed') : t('build.title')}</h1>
        <div class="build-origins">
          <span class="eyebrow">{t('build.for')}</span>
          {state.origins.map((o, i) => (
            <p key={i} class="build-origin">{o.title}{o.year ? <span class="muted">（{o.year}）</span> : null}</p>
          ))}
        </div>

        {failed ? (
          <Notice
            kind="error"
            actions={<>
              <button type="button" class="btn btn-primary" data-action="retry" onClick={retryBuild}>{t('build.retry')}</button>
              {(state.error?.code === 'RATE_LIMITED' || state.error?.code === 'AUTH') && (
                <button type="button" class="btn" onClick={() => { dialog.value = 'settings'; }}>{t('build.openSettings')}</button>
              )}
              <button type="button" class="btn" data-action="back" onClick={cancelBuild}>{t('build.back')}</button>
            </>}
          >
            {errorText(state.error)}
          </Notice>
        ) : (
          <>
            <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(fraction * 100)} aria-label={t('build.title')}>
              <div class="progress-fill" style={{ width: `${Math.max(3, fraction * 100)}%` }} />
            </div>
            <ol class="phase-list">
              {PHASES.map((phase, i) => {
                const status = i < currentIndex ? 'done' : i === currentIndex ? 'active' : 'todo';
                return (
                  <li key={phase} class={`phase phase-${status}`} aria-current={status === 'active' ? 'step' : undefined}>
                    <span class="phase-mark" aria-hidden="true">{status === 'done' ? <IconCheck size={13} /> : null}</span>
                    <span>{t(`build.phase.${phase}`)}</span>
                  </li>
                );
              })}
            </ol>
            <p class="build-counter muted">
              {waiting
                ? t('build.waiting', { s: Math.ceil(progress.waitSeconds) })
                : t('build.counter', { papers: fmtInt(progress.papers || 0), requests: fmtInt(progress.requests || 0) })}
            </p>
            <div class="build-actions">
              <button type="button" class="btn" data-action="cancel" onClick={cancelBuild}>{t('build.cancel')}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
