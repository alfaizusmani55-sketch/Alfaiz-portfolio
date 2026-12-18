import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, FilterProvider, RefreshProvider, ToastProvider, useAuth } from './lib/app-context.jsx';
import { ActionsProvider } from './components/Actions.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';

// Less used pages load on demand to keep the first load fast
const Clients = lazy(() => import('./pages/Clients.jsx'));
const ClientProfile = lazy(() => import('./pages/ClientProfile.jsx'));
const Campaigns = lazy(() => import('./pages/Campaigns.jsx'));
const DataEntries = lazy(() => import('./pages/DataEntries.jsx'));
const Leads = lazy(() => import('./pages/Leads.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const ReportView = lazy(() => import('./pages/ReportView.jsx'));
const PublicReport = lazy(() => import('./pages/PublicReport.jsx'));
const Alerts = lazy(() => import('./pages/Alerts.jsx'));
const Billing = lazy(() => import('./pages/Billing.jsx'));
const Team = lazy(() => import('./pages/Team.jsx'));
const SettingsPage = lazy(() => import('./pages/Settings.jsx'));
const Account = lazy(() => import('./pages/Account.jsx'));

function RequireAuth({ children, role }) {
  const auth = useAuth();
  const location = useLocation();
  if (auth.loading) return <Loading />;
  if (!auth.user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (role === 'staff' && !auth.isStaff) return <Navigate to="/" replace />;
  if (role === 'admin' && !auth.isAdmin) return <Navigate to="/" replace />;
  return children;
}

function Shell() {
  return (
    <RequireAuth>
      <FilterProvider>
        <ActionsProvider>
          <Layout />
        </ActionsProvider>
      </FilterProvider>
    </RequireAuth>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <RefreshProvider>
        <AuthProvider>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/r/:token" element={<PublicReport />} />
              <Route element={<Shell />}>
                <Route index element={<Dashboard />} />
                <Route path="clients" element={<RequireAuth role="staff"><Clients /></RequireAuth>} />
                <Route path="clients/:id" element={<RequireAuth role="staff"><ClientProfile /></RequireAuth>} />
                <Route path="campaigns" element={<Campaigns />} />
                <Route path="leads" element={<Leads />} />
                <Route path="data" element={<RequireAuth role="staff"><DataEntries /></RequireAuth>} />
                <Route path="reports" element={<Reports />} />
                <Route path="reports/:id" element={<ReportView />} />
                <Route path="alerts" element={<RequireAuth role="staff"><Alerts /></RequireAuth>} />
                <Route path="billing" element={<RequireAuth role="admin"><Billing /></RequireAuth>} />
                <Route path="team" element={<RequireAuth role="admin"><Team /></RequireAuth>} />
                <Route path="settings" element={<RequireAuth role="admin"><SettingsPage /></RequireAuth>} />
                <Route path="account" element={<Account />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </Suspense>
        </AuthProvider>
      </RefreshProvider>
    </ToastProvider>
  );
}

function NotFound() {
  return <div className="empty"><div className="t">Page not found</div><a href="/">Go to the dashboard</a></div>;
}
