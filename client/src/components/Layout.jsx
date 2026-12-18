import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Users, BarChart3, Database, Inbox, FileText, Bell, Receipt, UserCog, Settings, Search, Plus, Menu as MenuIcon,
  LogOut, KeyRound, Building2, UserPlus, Upload, FilePlus2, AlertTriangle, AlertOctagon, CalendarClock, PenLine,
} from 'lucide-react';
import { useAuth } from '../lib/app-context.jsx';
import { useApi, useDebounce, useOnClickOutside } from '../lib/hooks.js';
import { api } from '../lib/api.js';
import { Avatar, Loading, Menu, StageBadge } from './ui.jsx';
import { useActions } from './Actions.jsx';
import { fmtDateTime } from '@shared/format.js';

function navFor(auth) {
  const items = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    auth.isStaff && { to: '/clients', label: 'Clients', icon: Users },
    { to: '/campaigns', label: 'Campaigns', icon: BarChart3 },
    { to: '/leads', label: 'Leads', icon: Inbox },
    auth.isStaff && { to: '/data', label: 'Data entry & import', icon: Database },
    { to: '/reports', label: 'Reports', icon: FileText },
    auth.isStaff && { to: '/alerts', label: 'Alerts', icon: Bell, badge: 'alerts' },
    auth.isAdmin && { to: '/billing', label: 'Billing', icon: Receipt },
  ].filter(Boolean);
  const admin = [
    auth.isAdmin && { to: '/team', label: 'Team & logins', icon: UserCog },
    auth.isAdmin && { to: '/settings', label: 'Settings', icon: Settings },
  ].filter(Boolean);
  return { items, admin };
}

function Sidebar({ open, onClose, alertCount }) {
  const auth = useAuth();
  const { items, admin } = navFor(auth);
  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} />}
      <nav className={`sidebar ${open ? 'open' : ''}`} aria-label="Main menu">
        <div className="sidebar-logo"><img src="/logo-dark.svg" alt="Alfaiz CRM" /></div>
        {auth.isClient && auth.client && (
          <div style={{ padding: '0 10px 12px' }}>
            <div className="nav-section" style={{ padding: '0 0 4px' }}>Your business</div>
            <div style={{ color: '#fff', fontWeight: 700 }}>{auth.client.business_name}</div>
          </div>
        )}
        {items.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={onClose}>
            <it.icon />{it.label}
            {it.badge === 'alerts' && alertCount > 0 && <span className="nav-badge">{alertCount}</span>}
          </NavLink>
        ))}
        {admin.length > 0 && <div className="nav-section">Admin</div>}
        {admin.map((it) => (
          <NavLink key={it.to} to={it.to} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={onClose}><it.icon />{it.label}</NavLink>
        ))}
        <div className="sidebar-foot">
          <div className="sidebar-user">
            <Avatar name={auth.user.name} dark />
            <div className="grow">
              <div className="name ellipsis">{auth.user.name}</div>
              <div className="role">{auth.user.role === 'team' ? 'Team member' : auth.user.role}</div>
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState(null);
  const debounced = useDebounce(q, 250);
  const ref = useRef(null);
  const navigate = useNavigate();
  useOnClickOutside(ref, () => setOpen(false));
  useEffect(() => {
    if (debounced.trim().length < 2) { setResults(null); return; }
    let live = true;
    api('/search', { query: { q: debounced } }).then((r) => { if (live) setResults(r); }).catch(() => {});
    return () => { live = false; };
  }, [debounced]);
  const go = (to) => { setOpen(false); setQ(''); navigate(to); };
  const any = results && (results.clients.length || results.campaigns.length || results.leads.length);
  return (
    <div className="search" ref={ref}>
      <Search className="icon" />
      <input
        type="search" placeholder="Search clients, campaigns, leads…" value={q} aria-label="Search"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      />
      {open && q.trim().length >= 2 && results && (
        <div className="search-results" role="listbox">
          {!any && <div className="search-item muted">No results for “{q}”</div>}
          {results.clients.length > 0 && <div className="search-group">Clients</div>}
          {results.clients.map((c) => (
            <a key={`c${c.id}`} className="search-item" onClick={() => go(`/clients/${c.id}`)}>{c.business_name}<span className="meta">{c.city}{c.status === 'archived' ? ' · archived' : ''}</span></a>
          ))}
          {results.campaigns.length > 0 && <div className="search-group">Campaigns</div>}
          {results.campaigns.map((c) => (
            <a key={`p${c.id}`} className="search-item" onClick={() => go(`/campaigns?client=${c.client_id}&q=${encodeURIComponent(c.name)}`)}>{c.name}<span className="meta">{c.client_name}</span></a>
          ))}
          {results.leads.length > 0 && <div className="search-group">Leads</div>}
          {results.leads.map((l) => (
            <a key={`l${l.id}`} className="search-item" onClick={() => go(`/leads?lead=${l.id}`)}>
              <span className="row">{l.name || l.phone || l.email} <StageBadge stage={l.stage} /></span>
              <span className="meta">{l.client_name} · {l.phone || l.email}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function NewMenu() {
  const auth = useAuth();
  const actions = useActions();
  if (!auth.isStaff) return null;
  const items = [
    auth.isAdmin && { label: 'New client', desc: 'Add a business you run ads for', icon: Building2, run: actions.newClient },
    { label: 'Add ad results', desc: 'Type in spend, clicks, leads…', icon: PenLine, run: () => actions.addRecord() },
    { label: 'Import CSV', desc: 'Upload a Meta Ads Manager export', icon: Upload, run: () => actions.importCsv('performance') },
    { label: 'New lead', desc: 'Add a lead by hand', icon: UserPlus, run: () => actions.newLead() },
    { label: 'Generate report', desc: 'Weekly or monthly PDF + link', icon: FilePlus2, run: () => actions.newReport() },
    auth.isAdmin && { label: 'New invoice', desc: 'Agency fee with GST', icon: Receipt, run: () => actions.newInvoice() },
  ].filter(Boolean);
  return (
    <Menu button={({ toggle }) => (
      <button className="btn btn-accent" onClick={toggle} aria-label="Create new" data-testid="new-button"><Plus /><span className="topbar-new-label">New</span></button>
    )}>
      {(close) => items.map((it) => (
        <button key={it.label} className="menu-item" onClick={() => { close(); it.run(); }}>
          <it.icon /><span>{it.label}<span className="desc">{it.desc}</span></span>
        </button>
      ))}
    </Menu>
  );
}

function Notifications({ data }) {
  const navigate = useNavigate();
  const items = data?.items || [];
  return (
    <Menu className="notif-menu" button={({ toggle }) => (
      <button className="btn btn-ghost icon-btn icon-dot" onClick={toggle} aria-label={`Notifications (${items.length})`} data-testid="notifications">
        <Bell />{items.length > 0 && <span className="count">{items.length > 99 ? '99+' : items.length}</span>}
      </button>
    )}>
      {(close) => (
        <>
          <div className="spread" style={{ padding: '6px 8px 8px' }}><b>Notifications</b><span className="muted small">{items.length} open</span></div>
          {items.length === 0 && <div className="muted small" style={{ padding: 10 }}>You are all caught up.</div>}
          {items.slice(0, 25).map((n) => {
            const Icon = n.kind === 'followup' ? CalendarClock : n.severity === 'critical' ? AlertOctagon : AlertTriangle;
            const color = n.kind === 'followup' ? (n.overdue ? 'var(--crit-icon)' : 'var(--warn-icon)') : n.severity === 'critical' ? 'var(--crit-icon)' : 'var(--warn-icon)';
            return (
              <a key={`${n.kind}${n.id}`} className="notif" href={n.link} onClick={(e) => { e.preventDefault(); close(); navigate(n.link); }}>
                <Icon style={{ color }} />
                <div className="grow">
                  <div className="title">{n.title}</div>
                  <div className="body">{n.kind === 'followup' ? `${n.overdue ? 'Overdue · ' : 'Due today · '}${fmtDateTime(n.at)} · ${n.body}` : n.body}</div>
                </div>
              </a>
            );
          })}
        </>
      )}
    </Menu>
  );
}

function UserMenu() {
  const auth = useAuth();
  const navigate = useNavigate();
  return (
    <Menu button={({ toggle }) => (
      <button className="btn btn-ghost icon-btn" onClick={toggle} aria-label="Account menu" data-testid="user-menu"><Avatar name={auth.user.name} /></button>
    )}>
      {(close) => (
        <>
          <div style={{ padding: '6px 10px 8px' }}>
            <div style={{ fontWeight: 700 }}>{auth.user.name}</div>
            <div className="muted small">{auth.user.email}</div>
          </div>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { close(); navigate('/account'); }}><KeyRound />My account & password</button>
          <button className="menu-item" onClick={async () => { close(); await auth.logout(); navigate('/login'); }}><LogOut />Log out</button>
        </>
      )}
    </Menu>
  );
}

export default function Layout() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const notif = useApi(auth.isStaff ? '/notifications' : null, undefined, { enabled: auth.isStaff });
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!auth.isStaff) return undefined;
    const t = setInterval(() => notif.reload(), 5 * 60 * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.isStaff]);
  const alertCount = (notif.data?.items || []).filter((n) => n.kind === 'alert').length;
  return (
    <div className="app-shell">
      <Sidebar open={open} onClose={() => setOpen(false)} alertCount={alertCount} />
      <div className="main">
        <header className="topbar">
          <button className="btn btn-ghost icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Open menu" data-testid="menu-button"><MenuIcon /></button>
          <GlobalSearch />
          <div className="topbar-actions">
            <NewMenu />
            {auth.isStaff && <Notifications data={notif.data} />}
            <UserMenu />
          </div>
        </header>
        <main className="content" id="main">
          <Suspense fallback={<Loading />}><Outlet /></Suspense>
        </main>
      </div>
    </div>
  );
}

