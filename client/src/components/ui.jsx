import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, ArrowUpRight, ArrowDownRight, Minus, Inbox, ChevronLeft, ChevronRight, CalendarDays, Check, ChevronDown, AlertTriangle, AlertOctagon, Info, CheckCircle2,
} from 'lucide-react';
import { fmtChange, SOURCE_LABELS, STAGE_LABELS, fmtRange } from '@shared/format.js';
import { DATE_PRESETS } from '@shared/dates.js';
import { HIGHER_IS_BETTER } from '@shared/metrics.js';
import { useOnClickOutside } from '../lib/hooks.js';
import { useFilters } from '../lib/app-context.jsx';

export function Spinner() { return <div className="spinner" aria-label="Loading" />; }
export function Loading() { return <div className="loading"><Spinner /></div>; }

export function Empty({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="empty">
      <Icon />
      {title && <div className="t">{title}</div>}
      {children && <div>{children}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="callout callout-crit" role="alert">
      <AlertOctagon />
      <div className="grow">{error.message || String(error)}</div>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Callout({ type = 'info', children }) {
  const Icon = { info: Info, warn: AlertTriangle, crit: AlertOctagon, good: CheckCircle2 }[type];
  return <div className={`callout callout-${type}`}><Icon /><div className="grow">{children}</div></div>;
}

export function Modal({ title, children, onClose, footer, size = '', labelledBy }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy || 'modal-title'}>
        <div className="modal-head">
          <h2 id={labelledBy || 'modal-title'}>{title}</h2>
          <button className="btn btn-ghost btn-sm icon-btn" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ title, subtitle, children, onClose, actions }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
        <div className="drawer-head">
          <div className="grow">
            <h2>{title}</h2>
            {subtitle && <div className="muted small" style={{ marginTop: 4 }}>{subtitle}</div>}
          </div>
          <div className="row">
            {actions}
            <button className="btn btn-ghost btn-sm icon-btn" onClick={onClose} aria-label="Close"><X /></button>
          </div>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </>,
    document.body,
  );
}

export function Confirm({ title = 'Are you sure?', message, confirmLabel = 'Delete', danger = true, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={(
      <>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className={`btn ${danger ? 'btn-danger-solid' : 'btn-primary'}`} disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </>
    )}>
      <p className="muted" style={{ margin: 0 }}>{message}</p>
    </Modal>
  );
}

export function Field({ label, help, error, children, className = '', htmlFor }) {
  return (
    <div className={`field ${className}`}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {error ? <div className="err">{error}</div> : help ? <div className="help">{help}</div> : null}
    </div>
  );
}

/** demo: true shows "Demo" for Meta demo data (sample numbers, not real results). */
export function SourceBadge({ source, demo }) {
  if (!source) return null;
  const s = demo ? 'demo' : source;
  const title = s === 'demo' ? 'Meta demo data: sample numbers, not real results' : `Data source: ${SOURCE_LABELS[s]}`;
  return <span className={`badge src-${s}`} title={title}>{SOURCE_LABELS[s]}</span>;
}

/** A small notice shown wherever Meta demo data is included. */
export function DemoNote({ children }) {
  return <div className="demo-note" role="note" data-testid="demo-note"><span className="badge src-demo">Demo</span><span>{children || 'Includes Meta demo data: sample numbers, not real ad results.'}</span></div>;
}

export function StageBadge({ stage }) {
  return <span className={`badge stage-${stage}`}>{STAGE_LABELS[stage] || stage}</span>;
}

export function StatusBadge({ status }) {
  const cls = { active: 'badge-green', paused: 'badge-yellow', completed: 'badge-gray', archived: 'badge-gray', paid: 'badge-green', unpaid: 'badge-orange', overdue: 'badge-red', open: 'badge-red', dismissed: 'badge-gray', resolved: 'badge-green' }[status] || 'badge-gray';
  return <span className={`badge ${cls}`}>{status ? status[0].toUpperCase() + status.slice(1) : '-'}</span>;
}

/** "+12.5% vs previous" coloured by whether the change is good for this metric. */
export function Delta({ value, metric, suffix = 'vs previous period' }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="delta neutral"><Minus /> No previous data</span>;
  const better = HIGHER_IS_BETTER[metric];
  let cls = 'neutral';
  if (better !== null && better !== undefined && Math.abs(value) >= 0.5) cls = (value > 0) === better ? 'good' : 'bad';
  const Icon = value > 0.05 ? ArrowUpRight : value < -0.05 ? ArrowDownRight : Minus;
  return <span className={`delta ${cls}`}><Icon />{fmtChange(value)} <span className="muted" style={{ fontWeight: 500 }}>{suffix}</span></span>;
}

export function Kpi({ label, value, delta, metric, icon: Icon, hint, testId }) {
  return (
    <div className="card kpi" data-testid={testId}>
      <div className="label">{Icon && <Icon />}{label}</div>
      <div className="value">{value}</div>
      {delta !== undefined ? <Delta value={delta} metric={metric} /> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? 'active' : ''}`} onClick={() => onChange(t.id)}>
          {t.icon && <t.icon />}{t.label}{t.count !== undefined && <span className="badge badge-gray">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className={value === o.id ? 'on' : ''} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.icon && <o.icon />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pages, total, onPage, label = 'rows' }) {
  if (!total) return null;
  return (
    <div className="pagination">
      <span>{total.toLocaleString('en-IN')} {label}</span>
      <div className="row">
        <button className="btn btn-sm icon-btn" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft /></button>
        <span>Page {page} of {pages}</span>
        <button className="btn btn-sm icon-btn" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight /></button>
      </div>
    </div>
  );
}

export function Menu({ button, children, align = 'right', className = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOnClickOutside(ref, () => setOpen(false));
  return (
    <div className="menu-wrap" ref={ref}>
      {button({ open, toggle: () => setOpen((o) => !o) })}
      {open && <div className={`menu ${align === 'left' ? 'left' : ''} ${className}`} onClick={(e) => { if (e.target.closest('[data-close]')) setOpen(false); }}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** Date filter: today, last 7 days, last 30 days, this month, last month, custom range. */
export function DateRangePicker() {
  const f = useFilters();
  const [from, setFrom] = useState(f.range.from);
  const [to, setTo] = useState(f.range.to);
  const label = f.preset === 'custom' ? fmtRange(f.range.from, f.range.to) : DATE_PRESETS.find((p) => p.id === f.preset)?.label;
  return (
    <Menu className="range-menu" button={({ toggle }) => (
      <button className="btn" onClick={() => { setFrom(f.range.from); setTo(f.range.to); toggle(); }} aria-label="Choose date range" data-testid="date-range">
        <CalendarDays />{label}<ChevronDown />
      </button>
    )}>
      {(close) => (
        <>
          {DATE_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
            <button key={p.id} className={`menu-item ${f.preset === p.id ? 'on' : ''}`} onClick={() => { f.setPreset(p.id); close(); }}>
              <span style={{ width: 16 }}>{f.preset === p.id && <Check />}</span>{p.label}
            </button>
          ))}
          <div className="range-custom">
            <Field label="From"><input className="input input-sm" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To"><input className="input input-sm" type="date" value={to} min={from} max={f.today} onChange={(e) => setTo(e.target.value)} /></Field>
            <button className="btn btn-primary btn-sm" style={{ gridColumn: '1 / -1' }} disabled={!from || !to || from > to} onClick={() => { f.setPreset('custom', from, to); close(); }}>Apply custom range</button>
          </div>
        </>
      )}
    </Menu>
  );
}

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
}

export function Avatar({ name, size = '', dark = false }) {
  return <span className={`avatar ${size} ${dark ? 'dark' : ''}`} title={name}>{initials(name)}</span>;
}

/** Table header cell with sorting. */
export function Th({ k, sort, onSort, children, num = false, className = '' }) {
  const active = sort?.key === k;
  return (
    <th className={`${onSort ? 'sortable' : ''} ${num ? 'num' : ''} ${className}`} onClick={onSort ? () => onSort(k) : undefined} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      {children}{onSort && <span className="sort-ind">{active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>}
    </th>
  );
}
