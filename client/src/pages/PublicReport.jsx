import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, Phone, Mail } from 'lucide-react';
import { api, download } from '../lib/api.js';
import { Loading, Empty } from '../components/ui.jsx';
import ReportBody, { ReportHeader } from '../components/ReportBody.jsx';
import { fmtDateTime } from '@shared/format.js';

/** Report opened from a share link. No login needed; the long random token is the key. */
export default function PublicReport() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    api(`/public/reports/${encodeURIComponent(token)}`)
      .then((d) => { setState({ loading: false, ...d }); document.title = `${d.report.data.client.business_name} · Ads report · Alfaiz`; })
      .catch((error) => setState({ loading: false, error }));
  }, [token]);

  if (state.loading) return <Loading />;
  if (state.error) {
    return (
      <div className="report-page">
        <img src="/logo-light.svg" alt="Alfaiz" style={{ height: 36 }} />
        <div className="card mt"><Empty title="This report link is not valid">It may have been replaced with a new link. Please ask your agency for the latest link.</Empty></div>
      </div>
    );
  }
  const { report, agency } = state;
  return (
    <div className="report-page" data-testid="public-report">
      <ReportHeader data={report.data}>
        <button className="btn no-print" onClick={() => download(`/public/reports/${encodeURIComponent(token)}/pdf`, 'report.pdf')}><Download />Download PDF</button>
      </ReportHeader>
      <ReportBody data={report.data} />
      <footer className="report-foot small muted">
        <span>Prepared by {agency.name} · {fmtDateTime(report.data.generatedAt)}</span>
        <span className="row-wrap" style={{ gap: 12 }}>
          {agency.phone && <a href={`tel:${agency.phone}`}><Phone style={{ width: 13, height: 13, verticalAlign: -2 }} /> {agency.phone}</a>}
          {agency.email && <a href={`mailto:${agency.email}`}><Mail style={{ width: 13, height: 13, verticalAlign: -2 }} /> {agency.email}</a>}
        </span>
      </footer>
    </div>
  );
}
