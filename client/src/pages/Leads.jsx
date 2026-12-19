import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDraggable, useDroppable, closestCorners,
} from '@dnd-kit/core';
import { Phone, MessageCircle, Plus, Upload, Download, Search, KanbanSquare, List, Percent, CalendarClock, Mail, Trash2, Send, StickyNote, Inbox } from 'lucide-react';
import { useApi, useDebounce } from '../lib/hooks.js';
import { useAuth, useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { get, post, patch, del, download } from '../lib/api.js';
import { useActions } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, StageBadge, SourceBadge, Segmented, Drawer, Avatar, Pagination, Confirm, Field, Callout } from '../components/ui.jsx';
import { PageFilters } from './Dashboard.jsx';
import { STAGES, STAGE_LABELS, fmtDateTime, fmtInt, fmtPct, fmtMoney, fmtRange, telLink, whatsappLink } from '@shared/format.js';

// ---------- helpers ----------
function dueState(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  const now = new Date();
  if (d < now) return 'overdue';
  const endToday = new Date(now);
  endToday.setHours(23, 59, 59, 999);
  return d <= endToday ? 'today' : 'later';
}

function DueBadge({ iso }) {
  const s = dueState(iso);
  if (!s) return null;
  const label = s === 'overdue' ? 'Overdue' : s === 'today' ? 'Today' : 'Follow-up';
  return <span className={`due ${s}`} title={`Follow-up ${fmtDateTime(iso)}`}><CalendarClock />{label} · {fmtDateTime(iso).replace(/, \d{4}/, '')}</span>;
}

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ContactButtons({ lead, size = 'btn-sm', labels = true }) {
  const auth = useAuth();
  const cc = auth.app?.country_code || '91';
  const tel = telLink(lead.phone, cc);
  const wa = whatsappLink(lead.phone, `Hi ${lead.name ? lead.name.split(' ')[0] : ''}, `, cc);
  if (!tel) return null;
  const stop = (e) => e.stopPropagation();
  // Demo leads have made-up numbers that could belong to real people, so they are never dialled
  if (lead.is_demo) {
    return (
      <span className="row" style={{ gap: 6 }} title="Demo lead: the phone number is made up, so Call and WhatsApp are switched off.">
        <button type="button" className={`btn ${size} ${labels ? '' : 'icon-btn'}`} disabled aria-label="Call (off for demo leads)" data-testid="call-btn"><Phone />{labels && 'Call'}</button>
        <button type="button" className={`btn ${size} ${labels ? '' : 'icon-btn'}`} disabled aria-label="WhatsApp (off for demo leads)" data-testid="wa-btn"><MessageCircle />{labels && 'WhatsApp'}</button>
      </span>
    );
  }
  return (
    <span className="row" style={{ gap: 6 }} onPointerDown={stop} onKeyDown={stop}>
      <a className={`btn ${size} btn-call ${labels ? '' : 'icon-btn'}`} href={tel} onClick={stop} aria-label={`Call ${lead.name || lead.phone}`} data-testid="call-btn"><Phone />{labels && 'Call'}</a>
      <a className={`btn ${size} btn-wa ${labels ? '' : 'icon-btn'}`} href={wa} target="_blank" rel="noopener noreferrer" onClick={stop} aria-label={`WhatsApp ${lead.name || lead.phone}`} data-testid="wa-btn"><MessageCircle />{labels && 'WhatsApp'}</a>
    </span>
  );
}

// ---------- page ----------
export default function Leads() {
  return <LeadsView />;
}

export function LeadsView({ clientId: fixedClient, embedded = false }) {
  const auth = useAuth();
  const f = useFilters();
  const actions = useActions();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState(params.get('view') || 'board');
  const [q, setQ] = useState('');
  const [source, setSource] = useState(['manual', 'csv', 'api', 'demo'].includes(params.get('source')) ? params.get('source') : '');
  const [assigned, setAssigned] = useState('');
  const [stage, setStage] = useState('');
  const [dates, setDates] = useState('all');
  const [followUp, setFollowUp] = useState(params.get('follow_up') === 'due');
  const [page, setPage] = useState(1);
  const dq = useDebounce(q);
  const clientId = fixedClient || f.clientId || undefined;
  const openLead = params.get('lead');
  const people = useApi(auth.isStaff && clientId ? '/leads/assignees' : null, { client_id: clientId }, { enabled: Boolean(auth.isStaff && clientId) });

  const query = {
    client_id: clientId, q: dq || undefined, source: source || undefined, assigned_to: assigned || undefined, follow_up: followUp ? 'due' : undefined,
    ...(dates === 'range' ? { from: f.range.from, to: f.range.to } : {}),
  };
  const setLead = (id) => {
    const next = new URLSearchParams(params);
    if (id) next.set('lead', id); else next.delete('lead');
    setParams(next, { replace: !id });
  };
  useEffect(() => { setPage(1); }, [dq, source, assigned, stage, dates, followUp, clientId]);

  const exportCsv = () => {
    const qs = new URLSearchParams(Object.entries({ ...query, stage: stage || undefined }).filter(([, v]) => v !== undefined && v !== ''));
    download(`/leads/export.csv?${qs}`, 'alfaiz-leads.csv');
  };

  return (
    <>
      {!embedded && (
        <div className="page-head">
          <div><h1>Leads</h1><div className="sub">{auth.isClient ? 'Leads from your ads' : 'Leads from every client, manual, CSV and Meta Lead Ads'}</div></div>
          <div className="page-actions">
            {auth.isStaff && <button className="btn" onClick={() => actions.importCsv('leads', clientId)}><Upload />Import CSV</button>}
            {auth.isStaff && <button className="btn btn-primary" onClick={() => actions.newLead({ clientId })} data-testid="add-lead"><Plus />New lead</button>}
            <PageFilters />
          </div>
        </div>
      )}
      <div className="filters">
        <Segmented label="View" value={view} onChange={setView} options={[{ id: 'board', label: 'Board', icon: KanbanSquare }, { id: 'list', label: 'List', icon: List }, { id: 'conversion', label: 'Conversion', icon: Percent }]} />
        {view !== 'conversion' && (
          <>
            <div className="search" style={{ maxWidth: 240 }}>
              <Search className="icon" />
              <input placeholder="Name, phone, email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
            </div>
            {view === 'list' && (
              <select className="select" value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage">
                <option value="">All stages</option>{STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            )}
            <select className="select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Lead source">
              <option value="">All sources</option><option value="manual">Manual</option><option value="csv">CSV</option><option value="api">Meta Lead Ads (API)</option><option value="demo">Meta demo</option>
            </select>
            {auth.isStaff && (
              <select className="select" value={assigned} onChange={(e) => setAssigned(e.target.value)} aria-label="Assigned to">
                <option value="">Anyone</option><option value="me">Assigned to me</option><option value="none">Unassigned</option>
                {people.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
            <select className="select" value={dates} onChange={(e) => setDates(e.target.value)} aria-label="Dates">
              <option value="all">All dates</option><option value="range">Received {fmtRange(f.range.from, f.range.to)}</option>
            </select>
            {auth.isStaff && <label className="check small"><input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} />Follow-up due</label>}
            <button className="btn btn-sm" onClick={exportCsv} title="Download these leads as CSV"><Download />Export</button>
          </>
        )}
      </div>

      {view === 'board' && <Board query={query} onOpen={setLead} canEdit={auth.isStaff} />}
      {view === 'list' && <LeadList query={{ ...query, stage: stage || undefined, page, limit: 50 }} onOpen={setLead} onPage={setPage} />}
      {view === 'conversion' && <Conversion clientId={clientId} />}
      {openLead && <LeadDrawer id={openLead} onClose={() => setLead(null)} />}
    </>
  );
}

// ---------- board ----------
function Board({ query, onOpen, canEdit }) {
  const toast = useToast();
  const { data, error, loading, reload, setData } = useApi('/leads/board', { ...query, per_stage: 60 });
  const [activeId, setActiveId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const auth = useAuth();
  const multiClient = !query.client_id && auth.isStaff;
  const activeLead = useMemo(() => data?.columns.flatMap((c) => c.leads).find((l) => l.id === activeId), [data, activeId]);

  async function move(leadId, toStage, beforeId) {
    const cols = data.columns.map((c) => ({ ...c, leads: [...c.leads] }));
    const from = cols.find((c) => c.leads.some((l) => l.id === leadId));
    const lead = from.leads.find((l) => l.id === leadId);
    if (from.id === toStage && (!beforeId || beforeId === leadId)) return;
    from.leads = from.leads.filter((l) => l.id !== leadId);
    from.total -= 1;
    const to = cols.find((c) => c.id === toStage);
    const idx = beforeId ? to.leads.findIndex((l) => l.id === beforeId) : 0;
    to.leads.splice(idx < 0 ? 0 : idx, 0, { ...lead, stage: toStage });
    to.total += 1;
    setData({ ...data, columns: cols });
    try {
      await post(`/leads/${leadId}/move`, { stage: toStage, before_id: beforeId || null });
      if (from.id !== toStage) toast(`Moved to ${STAGE_LABELS[toStage]}`);
    } catch (e) {
      toast(e.message, 'error');
      reload();
    }
  }

  function onDragEnd(e) {
    setActiveId(null);
    setOverCol(null);
    const { active, over } = e;
    if (!over) return;
    const o = over.data.current;
    if (!o) return;
    if (o.type === 'card') move(active.id, o.stage, o.id === active.id ? null : o.id);
    else move(active.id, o.stage, null);
  }

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const empty = data.columns.every((c) => c.total === 0);
  return (
    <>
      {canEdit && !empty && <p className="small muted" style={{ margin: '-6px 0 10px' }}>Drag a card to another column to change its stage (on phones, press and hold). Click a card for details.</p>}
      {empty && <div className="card mb"><Empty icon={Inbox} title="No leads match these filters">Add a lead, import a CSV from Meta, or connect Lead Ads.</Empty></div>}
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={(e) => setActiveId(e.active.id)} onDragOver={(e) => setOverCol(e.over?.data.current?.stage || null)} onDragEnd={onDragEnd} onDragCancel={() => { setActiveId(null); setOverCol(null); }}>
        <div className="board" data-testid="lead-board">
          {data.columns.map((col) => (
            <Column key={col.id} col={col} highlight={overCol === col.id && activeLead?.stage !== col.id}>
              {col.leads.map((l) => <LeadCard key={l.id} lead={l} onOpen={onOpen} canDrag={canEdit} multiClient={multiClient} />)}
              {col.total > col.leads.length && <div className="small muted" style={{ textAlign: 'center', padding: 6 }}>+{fmtInt(col.total - col.leads.length)} more · use the List view or filters</div>}
            </Column>
          ))}
        </div>
        <DragOverlay dropAnimation={null}>{activeLead ? <LeadCardBody lead={activeLead} multiClient={multiClient} overlay /> : null}</DragOverlay>
      </DndContext>
    </>
  );
}

function Column({ col, children, highlight }) {
  const { setNodeRef, isOver } = useDroppable({ id: `col-${col.id}`, data: { type: 'column', stage: col.id } });
  return (
    <section ref={setNodeRef} className={`column ${highlight || isOver ? 'over' : ''}`} aria-label={`${col.label} leads`} data-stage={col.id}>
      <div className="column-head">
        <span className="t"><StageBadge stage={col.id} /></span>
        <span className="small muted" data-testid={`count-${col.id}`}>{fmtInt(col.total)}</span>
      </div>
      <div className="column-list">{children}</div>
    </section>
  );
}

function LeadCard({ lead, onOpen, canDrag, multiClient }) {
  const drag = useDraggable({ id: lead.id, data: { type: 'card', stage: lead.stage, id: lead.id }, disabled: !canDrag });
  const drop = useDroppable({ id: `card-${lead.id}`, data: { type: 'card', stage: lead.stage, id: lead.id } });
  const setRef = (el) => { drag.setNodeRef(el); drop.setNodeRef(el); };
  return (
    <div
      ref={setRef}
      {...(canDrag ? drag.listeners : {})}
      {...(canDrag ? drag.attributes : { role: 'button', tabIndex: 0 })}
      className={`lead-card ${drag.isDragging ? 'dragging' : ''} ${canDrag ? '' : 'static'}`}
      onClick={() => onOpen(lead.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(lead.id); else drag.listeners?.onKeyDown?.(e); }}
      data-testid="lead-card"
      data-lead-id={lead.id}
      aria-roledescription={canDrag ? 'Draggable lead. Press space to pick up, arrows to move, space to drop. Enter opens details.' : undefined}
    >
      <LeadCardBody lead={lead} multiClient={multiClient} />
    </div>
  );
}

function LeadCardBody({ lead, multiClient, overlay }) {
  const body = (
    <>
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <div className="n ellipsis">{lead.name || lead.phone || lead.email || 'Lead'}</div>
        {lead.assignee_name && <Avatar name={lead.assignee_name} size="sm" />}
      </div>
      {multiClient && <div className="m ellipsis" style={{ fontWeight: 650, color: 'var(--ink-2)' }}>{lead.client_name}</div>}
      <div className="m ellipsis">{lead.campaign || 'No campaign'}{lead.ad ? ` · ${lead.ad}` : ''}</div>
      <div className="m">{fmtDateTime(lead.created_at)}</div>
      <div className="foot">
        <span className="row" style={{ gap: 6 }}>{lead.follow_up_at && lead.stage !== 'converted' && lead.stage !== 'lost' ? <DueBadge iso={lead.follow_up_at} /> : <SourceBadge source={lead.source} demo={lead.is_demo} />}{lead.notes_count > 0 && <span className="m row" style={{ gap: 2 }}><StickyNote style={{ width: 12, height: 12 }} />{lead.notes_count}</span>}</span>
        {!overlay && <ContactButtons lead={lead} size="btn-xs" labels={false} />}
      </div>
    </>
  );
  return overlay ? <div className="lead-card overlay-card">{body}</div> : body;
}

// ---------- list ----------
function LeadList({ query, onOpen, onPage }) {
  const auth = useAuth();
  const { data, error, loading, reload } = useApi('/leads', query);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  return (
    <div className="card">
      <div className="card-head" style={{ paddingBottom: 12 }}>
        <div className="row-wrap" style={{ gap: 6 }}>{STAGES.map((s) => <span key={s.id} className="small"><StageBadge stage={s.id} /> {fmtInt(data.stageCounts[s.id])}</span>)}</div>
      </div>
      {!data.leads.length ? <Empty icon={Inbox} title="No leads match these filters" /> : (
        <div className="table-wrap">
          <table className="table stack-mobile" data-testid="lead-table">
            <thead><tr><th>Name</th>{!query.client_id && auth.isStaff && <th>Client</th>}<th>Phone</th><th>Campaign / ad</th><th>Stage</th><th>Assigned</th><th>Follow-up</th><th>Received</th><th /></tr></thead>
            <tbody>
              {data.leads.map((l) => (
                <tr key={l.id} className="clickable" onClick={() => onOpen(l.id)}>
                  <td className="primary" data-label="Name">{l.name || '-'}<div className="small muted" style={{ fontWeight: 500 }}>{l.email}</div></td>
                  {!query.client_id && auth.isStaff && <td data-label="Client">{l.client_name}</td>}
                  <td data-label="Phone" className="nowrap">{l.phone || '-'}</td>
                  <td data-label="Campaign">{l.campaign || '-'}<div className="small muted">{l.ad}</div></td>
                  <td data-label="Stage"><span className="row" style={{ gap: 4 }}><StageBadge stage={l.stage} />{l.is_demo ? <SourceBadge source={l.source} demo /> : null}</span></td>
                  <td data-label="Assigned">{l.assignee_name || <span className="muted">-</span>}</td>
                  <td data-label="Follow-up">{l.follow_up_at && !['converted', 'lost'].includes(l.stage) ? <DueBadge iso={l.follow_up_at} /> : <span className="muted">-</span>}</td>
                  <td data-label="Received" className="nowrap">{fmtDateTime(l.created_at)}</td>
                  <td className="actions"><ContactButtons lead={l} size="btn-xs" labels={false} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={data.page} pages={data.pages} total={data.total} onPage={onPage} label="leads" />
    </div>
  );
}

// ---------- conversion by campaign ----------
function Conversion({ clientId }) {
  const auth = useAuth();
  const f = useFilters();
  const { data, error, loading, reload } = useApi('/leads/conversion', { client_id: clientId, from: f.range.from, to: f.range.to });
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const total = data.campaigns.reduce((s, c) => ({ total: s.total + c.total, converted: s.converted + c.converted }), { total: 0, converted: 0 });
  return (
    <div className="card" data-testid="conversion-table">
      <div className="card-head" style={{ paddingBottom: 12 }}>
        <div><h3>Lead → customer conversion by campaign</h3><div className="sub">Leads received {fmtRange(data.range.from, data.range.to)} and how many reached “Converted”. Overall {fmtPct(total.total ? (total.converted / total.total) * 100 : null, 1)}.</div></div>
      </div>
      {!data.campaigns.length ? <Empty title="No leads in these dates" /> : (
        <div className="table-wrap">
          <table className="table stack-mobile">
            <thead><tr><th>Campaign</th>{!clientId && auth.isStaff && <th>Client</th>}<th className="num">Leads</th><th className="num">Converted</th><th className="num">Lost</th><th style={{ minWidth: 160 }}>Conversion rate</th><th className="num">Deal value</th></tr></thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={`${c.client_id}-${c.campaign_id ?? c.campaign_name}`}>
                  <td className="primary" data-label="Campaign">{c.campaign_name}</td>
                  {!clientId && auth.isStaff && <td data-label="Client">{c.client_name}</td>}
                  <td className="num" data-label="Leads">{fmtInt(c.total)}</td>
                  <td className="num" data-label="Converted">{fmtInt(c.converted)}</td>
                  <td className="num" data-label="Lost">{fmtInt(c.lost)}</td>
                  <td data-label="Conversion rate"><div className="row" style={{ gap: 8 }}><div className="meter grow" style={{ minWidth: 60 }}><div style={{ width: `${c.conversion_rate || 0}%` }} /></div><b className="num" style={{ minWidth: 52, textAlign: 'right' }}>{fmtPct(c.conversion_rate, 1)}</b></div></td>
                  <td className="num" data-label="Deal value">{c.deal_value ? fmtMoney(c.deal_value) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- lead details drawer ----------
export function LeadDrawer({ id, onClose }) {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const { data, error, loading, reload, setData } = useApi(`/leads/${id}`);
  const lead = data?.lead;
  const [people, setPeople] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const canEdit = auth.isStaff;

  useEffect(() => {
    if (canEdit && lead?.client_id) get('/leads/assignees', { client_id: lead.client_id }).then((r) => setPeople(r.users)).catch(() => {});
  }, [canEdit, lead?.client_id]);

  async function update(changes) {
    try {
      const res = await patch(`/leads/${id}`, changes);
      setData({ ...data, lead: res.lead });
      reload();
      bump();
      toast('Saved');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function addNote(e) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    try {
      const res = await post(`/leads/${id}/notes`, { body: note });
      setData({ ...data, notes: res.notes });
      setNote('');
      bump();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const title = lead ? (lead.name || lead.phone || lead.email || 'Lead') : 'Lead';
  return (
    <Drawer title={title} subtitle={lead && <span className="row-wrap" style={{ gap: 6 }}><StageBadge stage={lead.stage} /><SourceBadge source={lead.source} demo={lead.is_demo} />{lead.client_name}</span>} onClose={onClose}
      actions={canEdit && lead && <button className="btn btn-ghost btn-sm icon-btn" onClick={() => setConfirm(true)} aria-label="Delete lead" title="Delete lead"><Trash2 /></button>}>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {lead && (
        <div className="stack" data-testid="lead-drawer">
          {lead.phone && <ContactButtons lead={lead} size="" />}
          <dl className="dl">
            <dt>Phone</dt><dd>{lead.phone || '-'}</dd>
            <dt>Email</dt><dd>{lead.email ? <a href={`mailto:${lead.email}`}><Mail style={{ width: 13, height: 13, verticalAlign: -2 }} /> {lead.email}</a> : '-'}</dd>
            <dt>Campaign</dt><dd>{lead.campaign || '-'}</dd>
            <dt>Ad</dt><dd>{lead.ad || '-'}</dd>
            <dt>Received</dt><dd>{fmtDateTime(lead.created_at)}</dd>
            {!canEdit && <><dt>Stage</dt><dd><StageBadge stage={lead.stage} /></dd></>}
            {!canEdit && lead.assignee_name && <><dt>Handled by</dt><dd>{lead.assignee_name}</dd></>}
          </dl>

          {canEdit && (
            <div className="form-grid">
              <Field label="Stage" htmlFor="ld-stage">
                <select id="ld-stage" className="select" value={lead.stage} onChange={(e) => update({ stage: e.target.value })} data-testid="lead-stage">
                  {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </Field>
              <Field label="Assigned to" htmlFor="ld-assign">
                <select id="ld-assign" className="select" value={lead.assigned_to || ''} onChange={(e) => update({ assigned_to: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Unassigned</option>
                  {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </Field>
              <Field label="Follow-up reminder" htmlFor="ld-fu" help={lead.follow_up_at ? <DueBadge iso={lead.follow_up_at} /> : 'Shows in the bell and on the dashboard when due'}>
                <div className="row">
                  <input id="ld-fu" className="input" type="datetime-local" defaultValue={toLocalInput(lead.follow_up_at)} key={lead.follow_up_at || 'none'}
                    onBlur={(e) => { const v = e.target.value ? new Date(e.target.value).toISOString() : null; if (v !== lead.follow_up_at) update({ follow_up_at: v }); }} />
                  {lead.follow_up_at && <button type="button" className="btn btn-sm" onClick={() => update({ follow_up_at: null })}>Clear</button>}
                </div>
              </Field>
              <Field label="Deal value (₹)" htmlFor="ld-deal">
                <input id="ld-deal" className="input" type="number" min="0" defaultValue={lead.deal_value ?? ''} key={`d${lead.deal_value}`}
                  onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== lead.deal_value) update({ deal_value: v }); }} />
              </Field>
            </div>
          )}

          <div>
            <div className="form-section" style={{ marginBottom: 10 }}>Form answers</div>
            {Object.keys(lead.form_answers || {}).length ? (
              <dl className="answers">{Object.entries(lead.form_answers).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{String(v)}</dd></Fragment>)}</dl>
            ) : <div className="small muted">No form answers.</div>}
          </div>

          {canEdit && (
            <div>
              <div className="form-section" style={{ marginBottom: 10 }}>Notes &amp; history</div>
              <form onSubmit={addNote} className="row" style={{ alignItems: 'flex-start', marginBottom: 12 }}>
                <textarea className="textarea" style={{ minHeight: 60 }} placeholder="Add a note (e.g. called, asked for a callback on Monday)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="New note" />
                <button className="btn btn-primary icon-btn" disabled={busy || !note.trim()} aria-label="Add note"><Send /></button>
              </form>
              <div className="stack-sm">
                {data.notes.map((n) => (
                  <div key={n.id} className={`note ${n.kind === 'system' ? 'system' : ''}`}>
                    <div>{n.body}</div>
                    <div className="who">{n.kind === 'system' ? '' : `${n.author || 'Someone'} · `}{fmtDateTime(n.created_at)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {!canEdit && <Callout type="info">Your agency team updates this lead. Use Call or WhatsApp to contact them directly.</Callout>}
        </div>
      )}
      {confirm && (
        <Confirm title="Delete this lead?" message="The lead and its notes will be removed permanently." onClose={() => setConfirm(false)}
          onConfirm={async () => { try { await del(`/leads/${id}`); toast('Lead deleted'); bump(); onClose(); } catch (e) { toast(e.message, 'error'); } }} />
      )}
    </Drawer>
  );
}
