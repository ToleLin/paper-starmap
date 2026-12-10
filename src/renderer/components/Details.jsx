// Right pane: everything about the selected paper.
import { useState, useEffect } from 'preact/hooks';
import { t, fmtInt, fmtPercent } from '../i18n/index.js';
import { graph, selectedId, paperById, nodeById, tab, rightOpen, guide, dialog, notesVersion } from '../state/store.js';
import { buildFromPaper, addOrigin, copyBibtex, selectPaper, setTab, clearSelection, requestGuide, cancelGuide, guideAvailable } from '../state/actions.js';
import { titleText, yearText, scholarUrl, safeHttpUrl } from '../lib/format.js';
import { PROVIDERS } from '../../core/index.js';
import { IconExternal, IconStar, IconPlus, IconCopy, IconClose, IconGraph, IconAlert } from './Icons.jsx';

const AUTHOR_LIMIT = 6;
const ABSTRACT_LIMIT = 520;

function Authors({ paper }) {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [paper.id]);
  const names = (paper.authors || []).map(a => a.name).filter(Boolean);
  if (!names.length) return <p class="details-authors muted">{t('paper.unknownAuthors')}</p>;
  const shown = all ? names : names.slice(0, AUTHOR_LIMIT);
  const rest = names.length - shown.length;
  return (
    <p class="details-authors">
      {shown.join(', ')}
      {rest > 0 && <> <button type="button" class="link-btn" onClick={() => setAll(true)}>{t('paper.authorsMore', { n: rest })}</button></>}
      {all && names.length > AUTHOR_LIMIT && <> <button type="button" class="link-btn" onClick={() => setAll(false)}>{t('paper.authorsLess')}</button></>}
    </p>
  );
}

function Abstract({ paper }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [paper.id]);
  const text = String(paper.abstract || '').trim();
  if (!text && !paper.tldr) return <p class="muted">{t('paper.noAbstract')}</p>;
  const long = text.length > ABSTRACT_LIMIT;
  const body = !long || open ? text : `${text.slice(0, ABSTRACT_LIMIT).replace(/\s+\S*$/, '')}…`;
  return (
    <>
      {paper.tldr && (
        <div class="details-block">
          <h3 class="eyebrow">{t('paper.summary')}</h3>
          <p class="details-abstract">{paper.tldr}</p>
        </div>
      )}
      {text && (
        <div class="details-block">
          <h3 class="eyebrow">{t('paper.abstract')}</h3>
          <p class="details-abstract">{body}</p>
          {long && <button type="button" class="link-btn" onClick={() => setOpen(o => !o)}>{open ? t('paper.showLess') : t('paper.showMore')}</button>}
        </div>
      )}
    </>
  );
}

function Links({ paper }) {
  const sourceLabel = PROVIDERS[paper.source]?.label;
  const items = [
    paper.doi && { href: `https://doi.org/${paper.doi}`, label: t('paper.link.doi') },
    paper.oaUrl && { href: paper.oaUrl, label: t('paper.link.pdf') },
    paper.url && sourceLabel && { href: paper.url, label: t('paper.link.source', { source: sourceLabel }) },
    paper.title && { href: scholarUrl(paper), label: t('paper.link.scholar') },
  ].filter(Boolean).map(item => ({ ...item, href: safeHttpUrl(item.href) })).filter(item => item.href);
  if (!items.length) return null;
  return (
    <div class="details-block">
      <h3 class="eyebrow">{t('paper.openIn')}</h3>
      <ul class="link-list">
        {items.map(item => (
          <li key={item.label}><a class="link" href={item.href} target="_blank" rel="noopener noreferrer">{item.label}<IconExternal size={13} /></a></li>
        ))}
      </ul>
    </div>
  );
}

function SimilarityBlock({ node }) {
  const parts = node.parts || {};
  const total = (parts.coupling || 0) + (parts.cocitation || 0);
  const share = v => (total > 0 ? Math.round(((v || 0) / total) * 100) : 0);
  return (
    <div class="details-block">
      <h3 class="eyebrow">{t('details.parts')}</h3>
      <dl class="parts">
        <div class="parts-row">
          <dt>{t('details.parts.coupling')}</dt>
          <dd><span class="meter"><span class="meter-fill" style={{ width: `${share(parts.coupling)}%` }} /></span><span class="parts-num">{share(parts.coupling)}%</span></dd>
        </div>
        <div class="parts-row">
          <dt>{t('details.parts.cocitation')}</dt>
          <dd><span class="meter"><span class="meter-fill" style={{ width: `${share(parts.cocitation)}%` }} /></span><span class="parts-num">{share(parts.cocitation)}%</span></dd>
        </div>
      </dl>
      {parts.direct ? <p class="parts-note muted">{t('details.parts.direct')}</p> : null}
    </div>
  );
}

/** Optional AI reading guide (desktop app only; needs the user's own Claude credentials). */
function GuideBlock({ paper }) {
  if (!guideAvailable) return null;
  const g = graph.value;
  notesVersion.value; // re-render when a guide is saved
  const job = guide.value && guide.value.paperId === paper.id ? guide.value : null;
  const saved = g?.notes?.[paper.id] || null;
  const running = job?.status === 'running';
  const failed = job?.status === 'error';
  const errorKey = failed ? `errors.${job.error.code}` : '';
  const errorText = failed ? (t(errorKey) === errorKey ? t('errors.AI_ERROR', { detail: job.error.message || job.error.code }) : t(errorKey, { detail: job.error.message || '' })) : '';
  const text = running ? job.text : saved?.text;
  return (
    <div class="details-block guide" data-guide={running ? 'running' : failed ? 'error' : saved ? 'ready' : 'empty'}>
      <h3 class="eyebrow">{t('guide.title')}</h3>
      {text && <p class="guide-text">{text}</p>}
      {running && !text && <p class="muted guide-wait">{t('guide.working')}</p>}
      {failed && (
        <p class="guide-error" role="alert"><IconAlert size={15} /><span>{errorText}</span></p>
      )}
      {saved && !running && <p class="guide-meta muted">{t('guide.by', { model: saved.model || 'Claude' })}</p>}
      <div class="guide-actions">
        {running
          ? <button type="button" class="btn btn-s" data-action="guide-cancel" onClick={cancelGuide}>{t('common.cancel')}</button>
          : <button type="button" class="btn btn-s" data-action="guide" onClick={() => requestGuide(paper)}>{saved ? t('guide.again') : t('guide.make')}</button>}
        {failed && (job.error.code === 'AI_AUTH' || job.error.code === 'AI_SETUP') && (
          <button type="button" class="btn btn-s" onClick={() => { dialog.value = 'settings'; }}>{t('build.openSettings')}</button>
        )}
      </div>
      {!saved && !running && !failed && <p class="guide-meta muted">{t('guide.hint')}</p>}
    </div>
  );
}

function LinkedPapers({ entry, kind }) {
  const nodes = nodeById.value;
  const linked = entry.links.map(id => nodes.get(id)).filter(Boolean);
  if (!linked.length) return null;
  return (
    <div class="details-block">
      <h3 class="eyebrow">{t(`related.links.${kind}`)}（{linked.length}）</h3>
      <ul class="mini-list">
        {linked.map(n => (
          <li key={n.id}>
            <button type="button" class="link-btn mini-item" onClick={() => { setTab('graph'); selectPaper(n.id); }}>
              {titleText(n)} <span class="muted">· {yearText(n)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Details() {
  const g = graph.value;
  const id = selectedId.value;
  const paper = id ? paperById.value.get(id) : null;
  const node = id ? nodeById.value.get(id) : null;
  const open = rightOpen.value;

  if (!paper) {
    return (
      <aside class={`pane pane-right${open ? ' is-open' : ''}`} aria-label={t('details.title')}>
        <div class="details-empty">
          <span class="details-empty-icon"><IconGraph size={26} /></span>
          <h2>{t('details.empty.title')}</h2>
          <p class="muted">{t('details.empty.body')}</p>
        </div>
      </aside>
    );
  }

  const kind = tab.value === 'prior' || tab.value === 'derivative' ? tab.value : null;
  const relatedEntry = (g.prior || []).find(r => r.paper.id === id) || (g.derivative || []).find(r => r.paper.id === id) || null;
  const relatedKind = relatedEntry ? ((g.prior || []).includes(relatedEntry) ? 'prior' : 'derivative') : null;
  const isOrigin = Boolean(node?.isOrigin);

  return (
    <aside class={`pane pane-right${open ? ' is-open' : ''}`} aria-label={t('details.title')} data-details={paper.id}>
      <div class="details">
        <div class="details-top">
          {isOrigin && <span class="origin-tag"><IconStar size={12} />{t('paper.origin')}</span>}
          {!isOrigin && node && <span class="tag">{t('paper.inGraph')}</span>}
          <button type="button" class="icon-btn icon-btn-s details-close" aria-label={t('details.close')} title={t('details.close')} onClick={clearSelection}><IconClose size={16} /></button>
        </div>
        <h2 class="details-title">{titleText(paper)}</h2>
        <Authors paper={paper} />
        <p class="details-venue">
          <span>{yearText(paper)}</span>
          {paper.venue && <span class="dot-sep">{paper.venue}</span>}
        </p>

        <dl class="stat-row">
          <div class="stat"><dt>{t('paper.citations')}</dt><dd>{fmtInt(paper.citedByCount)}</dd></div>
          <div class="stat"><dt>{t('paper.references')}</dt><dd>{fmtInt(paper.referenceCount)}</dd></div>
          {node && !isOrigin && <div class="stat"><dt>{t('paper.similarity')}</dt><dd>{fmtPercent(node.similarity)}</dd></div>}
        </dl>

        {relatedEntry && (
          <p class="details-related">
            <span class="count-pill">{t(`related.${relatedKind}.count`, { n: relatedEntry.count })}</span>
          </p>
        )}

        <div class="details-actions">
          {!isOrigin && (
            <button type="button" class="btn btn-primary" data-action="build-from" onClick={() => buildFromPaper(paper)}>
              <IconStar size={16} /><span>{t('paper.buildFrom')}</span>
            </button>
          )}
          {!isOrigin && (
            <button type="button" class="btn" data-action="add-origin" title={t('paper.addOrigin.hint')} onClick={() => addOrigin(paper)}>
              <IconPlus size={16} /><span>{t('paper.addOrigin')}</span>
            </button>
          )}
          <button type="button" class="btn" data-action="copy-bibtex" onClick={() => copyBibtex(paper)}>
            <IconCopy size={16} /><span>{t('paper.copyBibtex')}</span>
          </button>
          {node && kind && (
            <button type="button" class="btn" onClick={() => { setTab('graph'); selectPaper(node.id); }}>
              <IconGraph size={16} /><span>{t('paper.showInGraph')}</span>
            </button>
          )}
        </div>

        {paper.oaUrl && <p class="details-oa"><span class="tag tag-oa">{t('paper.oa')}</span></p>}
        <Abstract paper={paper} />
        <GuideBlock paper={paper} />
        {node && !isOrigin && <SimilarityBlock node={node} />}
        {relatedEntry && <LinkedPapers entry={relatedEntry} kind={relatedKind} />}
        <Links paper={paper} />
      </div>
    </aside>
  );
}
