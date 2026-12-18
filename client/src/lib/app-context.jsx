import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from './api.js';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { presetRange } from '@shared/dates.js';

// ---------- Auth ----------
const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, client: null, app: null });
  const load = useCallback(async () => {
    try {
      const me = await api('/auth/me');
      setState({ loading: false, ...me });
    } catch {
      setState({ loading: false, user: null, client: null, app: null });
    }
  }, []);
  useEffect(() => {
    load();
    setUnauthorizedHandler(() => setState({ loading: false, user: null, client: null, app: null }));
  }, [load]);
  const login = async (email, password) => {
    await api('/auth/login', { method: 'POST', body: { email, password } });
    await load();
  };
  const logout = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    sessionStorage.removeItem('afz-filters');
    setState({ loading: false, user: null, client: null, app: null });
  };
  const value = useMemo(() => {
    const role = state.user?.role;
    return { ...state, login, logout, reload: load, isAdmin: role === 'admin', isStaff: role === 'admin' || role === 'team', isClient: role === 'client' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

// ---------- Global refresh (bump after any save so every list reloads) ----------
const RefreshCtx = createContext({ version: 0, bump: () => {} });
export function RefreshProvider({ children }) {
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const value = useMemo(() => ({ version, bump }), [version, bump]);
  return <RefreshCtx.Provider value={value}>{children}</RefreshCtx.Provider>;
}
export const useRefresh = () => useContext(RefreshCtx);

// ---------- Filters shared across pages (date range + client) ----------
const FilterCtx = createContext(null);

export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function FilterProvider({ children }) {
  const { app } = useAuth() || {};
  const today = app?.today || localToday();
  const [state, setState] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('afz-filters') || 'null');
      if (saved?.preset) return saved;
    } catch { /* ignore */ }
    return { preset: 'last30', from: null, to: null, clientId: '' };
  });
  useEffect(() => { sessionStorage.setItem('afz-filters', JSON.stringify(state)); }, [state]);
  const range = state.preset === 'custom' && state.from && state.to ? { from: state.from, to: state.to } : presetRange(state.preset, today);
  const value = useMemo(() => ({
    ...state,
    range,
    today,
    setPreset: (preset, from, to) => setState((s) => ({ ...s, preset, from: from ?? null, to: to ?? null })),
    setClientId: (clientId) => setState((s) => ({ ...s, clientId: clientId ? String(clientId) : '' })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [state, today, range.from, range.to]);
  return <FilterCtx.Provider value={value}>{children}</FilterCtx.Provider>;
}

export const useFilters = () => useContext(FilterCtx);

// ---------- Toasts ----------
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            {t.type === 'error' ? <AlertTriangle /> : <CheckCircle2 />} <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
