// Shared building blocks: modal dialog, dropdown panel, toasts.
import { useEffect, useRef, useState, useCallback } from 'preact/hooks';
import { t } from '../i18n/index.js';
import { toasts, dismissToast } from '../state/store.js';
import { IconClose, IconCheck, IconAlert, IconInfo } from './Icons.jsx';

/** A modal built on the native <dialog>: focus trapping, Esc and the backdrop come for free. */
export function Dialog({ open, onClose, title, children, footer, wide = false, name }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);
  const titleId = `dialog-${name}-title`;
  return (
    <dialog
      ref={ref}
      class={`dialog${wide ? ' dialog-wide' : ''}`}
      data-dialog={name}
      aria-labelledby={titleId}
      onClose={() => { if (open) onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}
    >
      {open && (
        <div class="dialog-panel">
          <header class="dialog-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" class="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}><IconClose /></button>
          </header>
          <div class="dialog-body">{children}</div>
          {footer && <footer class="dialog-foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/**
 * A button that opens a floating panel. Closes on outside press, Esc, or when `close()` is called
 * by the content (passed as the render-prop argument).
 */
export function Dropdown({ label, icon, title, children, align = 'right', badge = false, className = '', name, showLabel = true }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = e => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    const onKey = e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        wrap.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div class={`dropdown ${className}`} ref={wrap} data-dropdown={name}>
      <button
        type="button"
        class={`btn btn-quiet${open ? ' is-open' : ''}`}
        aria-haspopup="true"
        aria-expanded={open ? 'true' : 'false'}
        title={title || label}
        aria-label={showLabel ? undefined : (title || label)}
        onClick={() => setOpen(o => !o)}
      >
        {icon}
        {showLabel && <span class="btn-label">{label}</span>}
        {badge && <span class="btn-badge" aria-hidden="true" />}
      </button>
      {open && (
        <div class={`dropdown-panel align-${align}`} role="group" aria-label={title || label}>
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}

const TOAST_ICONS = { success: IconCheck, error: IconAlert, warn: IconAlert, info: IconInfo };

export function Toasts() {
  const list = toasts.value;
  return (
    <div class="toasts" role="status" aria-live="polite">
      {list.map(item => {
        const Icon = TOAST_ICONS[item.kind] || IconInfo;
        return (
          <div key={item.id} class={`toast toast-${item.kind}`}>
            <Icon size={16} />
            <span class="toast-text">{item.message}</span>
            <button type="button" class="icon-btn icon-btn-s" aria-label={t('common.close')} onClick={() => dismissToast(item.id)}><IconClose size={14} /></button>
          </div>
        );
      })}
    </div>
  );
}

/** A status message with an icon and a label - colour never carries the meaning alone. */
export function Notice({ kind = 'info', title, children, actions }) {
  const Icon = kind === 'error' || kind === 'warn' ? IconAlert : IconInfo;
  return (
    <div class={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span class="notice-icon"><Icon size={18} /></span>
      <div class="notice-main">
        {title && <strong class="notice-title">{title}</strong>}
        {children && <div class="notice-text">{children}</div>}
        {actions && <div class="notice-actions">{actions}</div>}
      </div>
    </div>
  );
}
