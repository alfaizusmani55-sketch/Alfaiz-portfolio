// Database schema. Each entry is one migration; new changes are appended, never edited.
export const MIGRATIONS = [
  /* 1: initial schema */ `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    business_name TEXT NOT NULL,
    contact_person TEXT,
    phone TEXT,
    email TEXT,
    city TEXT,
    state TEXT,
    industry TEXT,
    gstin TEXT,
    address TEXT,
    monthly_budget REAL NOT NULL DEFAULT 0,
    target_cpl REAL NOT NULL DEFAULT 0,
    fee_type TEXT NOT NULL DEFAULT 'fixed' CHECK (fee_type IN ('fixed', 'percent')),
    agency_fee REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'team', 'client')),
    client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
    phone TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    CHECK ((role = 'client' AND client_id IS NOT NULL) OR (role <> 'client' AND client_id IS NULL))
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE client_assignments (
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (client_id, user_id)
  );

  CREATE TABLE campaigns (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    objective TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
    meta_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (client_id, name_key)
  );

  CREATE TABLE ad_sets (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
    meta_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (campaign_id, name_key)
  );

  CREATE TABLE ads (
    id INTEGER PRIMARY KEY,
    ad_set_id INTEGER NOT NULL REFERENCES ad_sets(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
    meta_id TEXT,
    thumbnail_file TEXT,
    thumbnail_type TEXT CHECK (thumbnail_type IN ('image', 'video')),
    created_at TEXT NOT NULL,
    UNIQUE (ad_set_id, name_key)
  );

  CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('performance', 'leads')),
    filename TEXT,
    rows_total INTEGER NOT NULL DEFAULT 0,
    rows_created INTEGER NOT NULL DEFAULT 0,
    rows_updated INTEGER NOT NULL DEFAULT 0,
    rows_skipped INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  -- One row = results of one ad for one day or one date range, from one source.
  CREATE TABLE performance_records (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    ad_id INTEGER NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
    date_start TEXT NOT NULL,
    date_end TEXT NOT NULL,
    spend REAL NOT NULL DEFAULT 0,
    impressions INTEGER NOT NULL DEFAULT 0,
    reach INTEGER NOT NULL DEFAULT 0,
    clicks INTEGER NOT NULL DEFAULT 0,
    leads INTEGER NOT NULL DEFAULT 0,
    conversions INTEGER NOT NULL DEFAULT 0,
    revenue REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL CHECK (source IN ('manual', 'csv', 'api')),
    import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (date_end >= date_start),
    UNIQUE (ad_id, date_start, date_end, source)
  );
  CREATE INDEX idx_perf_client_dates ON performance_records(client_id, date_start, date_end);
  CREATE INDEX idx_perf_ad ON performance_records(ad_id);
  CREATE INDEX idx_perf_import ON performance_records(import_id);

  CREATE TABLE leads (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
    ad_id INTEGER REFERENCES ads(id) ON DELETE SET NULL,
    campaign_name TEXT,
    ad_name TEXT,
    name TEXT,
    phone TEXT,
    email TEXT,
    form_answers TEXT NOT NULL DEFAULT '{}',
    stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'interested', 'converted', 'lost')),
    position REAL NOT NULL DEFAULT 0,
    assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
    follow_up_at TEXT,
    deal_value REAL,
    source TEXT NOT NULL CHECK (source IN ('manual', 'csv', 'api')),
    meta_lead_id TEXT UNIQUE,
    import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_leads_client_created ON leads(client_id, created_at);
  CREATE INDEX idx_leads_stage ON leads(stage);

  CREATE TABLE lead_notes (
    id INTEGER PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'system')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_lead_notes_lead ON lead_notes(lead_id);

  CREATE TABLE reports (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    period_type TEXT NOT NULL CHECK (period_type IN ('weekly', 'monthly', 'custom')),
    date_start TEXT NOT NULL,
    date_end TEXT NOT NULL,
    data_json TEXT NOT NULL,
    share_token TEXT NOT NULL UNIQUE,
    auto_generated INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    emailed_at TEXT,
    emailed_to TEXT
  );
  CREATE INDEX idx_reports_client ON reports(client_id, date_start);

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('cpl_above_target', 'budget_almost_used', 'no_leads')),
    severity TEXT NOT NULL CHECK (severity IN ('warning', 'critical')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'resolved')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT,
    emailed_at TEXT
  );
  CREATE INDEX idx_alerts_client_type ON alerts(client_id, type, status);

  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    number TEXT NOT NULL UNIQUE,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    period_start TEXT,
    period_end TEXT,
    items_json TEXT NOT NULL,
    subtotal REAL NOT NULL,
    gst_rate REAL NOT NULL,
    gst_type TEXT NOT NULL CHECK (gst_type IN ('cgst_sgst', 'igst', 'none')),
    cgst REAL NOT NULL DEFAULT 0,
    sgst REAL NOT NULL DEFAULT 0,
    igst REAL NOT NULL DEFAULT 0,
    gst_amount REAL NOT NULL,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid')),
    paid_at TEXT,
    notes TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_invoices_client ON invoices(client_id);

  CREATE TABLE meta_connections (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
    ad_account_id TEXT,
    ad_account_name TEXT,
    page_id TEXT,
    token_encrypted TEXT NOT NULL,
    token_expires_at TEXT,
    status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'error', 'disconnected')),
    last_synced_at TEXT,
    last_error TEXT,
    connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE oauth_states (
    state TEXT PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE email_log (
    id INTEGER PRIMARY KEY,
    to_addr TEXT NOT NULL,
    subject TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'outbox', 'failed')),
    error TEXT,
    related_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE job_runs (
    key TEXT PRIMARY KEY,
    ran_at TEXT NOT NULL
  );
  `,
  /* 2: Meta page access token (for Lead Ads) */ `
  ALTER TABLE meta_connections ADD COLUMN page_name TEXT;
  ALTER TABLE meta_connections ADD COLUMN page_token_encrypted TEXT;
  CREATE INDEX idx_meta_page ON meta_connections(page_id);
  `,
  /* 3: Meta demo mode + agency access token */ `
  ALTER TABLE performance_records ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE leads ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
  -- demo: built-in sample data; token: uses the agency access token; oauth: the client's own Facebook Login
  ALTER TABLE meta_connections ADD COLUMN mode TEXT NOT NULL DEFAULT 'oauth';
  ALTER TABLE meta_connections ADD COLUMN leads_synced_at TEXT;
  CREATE INDEX idx_records_demo ON performance_records(client_id) WHERE is_demo = 1;
  CREATE INDEX idx_leads_demo ON leads(client_id) WHERE is_demo = 1;

  -- One agency-wide Meta access token (encrypted). Never sent to the browser.
  CREATE TABLE meta_agency_token (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    token_encrypted TEXT NOT NULL,
    token_last4 TEXT,
    meta_user_id TEXT,
    meta_user_name TEXT,
    expires_at TEXT,
    scopes TEXT,
    saved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    saved_at TEXT NOT NULL
  );
  `,
];
