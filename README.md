<p align="center"><img src="brand/alfaiz-logo-light.svg" alt="Alfaiz" height="56"></p>

# Alfaiz CRM

Alfaiz CRM puts the Meta (Facebook and Instagram) ad results and the leads of every client in one place.

**It works fully without any API connection.** You can type ad results in by hand or upload the CSV report from Meta Ads Manager, and every dashboard, report and alert still works. Connecting the Meta API is optional.

## What's inside

| Module | What it does |
|---|---|
| **Dashboard** | Ad spend, leads, cost per lead (CPL), active campaigns and number of clients for any date range (today, last 7 days, last 30 days, this month, custom). Charts: daily spend and leads, top 5 clients by spend, top 5 campaigns by CPL. |
| **Clients** | Add, edit, archive and delete clients (business name, contact, phone, email, city, industry, monthly budget, target CPL, agency fee). Each client has a profile with tabs: Overview, Campaigns, Leads, Reports, Billing. |
| **Campaign analytics** | Campaign → Ad set → Ad table with CTR, CPC, CPM, CPL, frequency, conversion rate and ROAS. Sorting, filters (status, objective, dates, data source), ad image/video thumbnails, and the best and worst ad by CPL highlighted. |
| **Data entry & import** | Manual entry form (edit and delete too), CSV import with automatic column matching, a preview before saving and a clear error for every bad row. Import history with undo. |
| **Leads** | Drag-and-drop board (New → Contacted → Interested → Converted → Lost), list view, notes, follow-up reminders, assigning to a team member, Call and WhatsApp buttons, and lead-to-customer conversion rate per campaign. Leads come from the form, a CSV upload, or Meta Lead Ads. |
| **Reports** | Weekly and monthly reports for each client (made automatically every Monday and on the 1st), as a PDF and as a shareable link, with the Alfaiz logo, a short summary and a comparison with the previous period. Email them to the client. |
| **Alerts** | CPL above the client's target, monthly budget almost used up, and no leads for 24 hours. Shown on the dashboard and the bell icon; optional email to admins. |
| **Billing** | Agency fee per client (fixed or % of ad spend), GST invoices (CGST + SGST or IGST worked out from the states), PDF, email, and Paid / Unpaid. |
| **Team & settings** | Logins for admins, team members and clients; agency details, GST number, alert thresholds, email and Meta settings. |

### The three roles

- **Agency admin**: full access to everything.
- **Team member**: works only on the clients an admin assigns to them. Cannot see billing, the team or settings, or change agency fees.
- **Client**: logs in and sees only their own dashboard, campaigns, leads and reports. View only. A client can never see another client's data; the server checks this on every request, not just the screens.

## How data from different sources is combined

One client can use manual entry, CSV and the API at different times. To make sure nothing is counted twice, the app works out the numbers **per ad, per day**:

1. If several records cover the same ad on the same day, one record wins: **API, then CSV, then Manual**. If two records have the same source, the one covering fewer days wins, then the newest.
2. A record that covers several days (for example a weekly manual entry) is spread evenly across those days. If CSV data for one of those days arrives later, the CSV wins for that day and the manual entry still counts for the other days.
3. Re-importing the same CSV file updates the rows instead of adding them again.

On the **Data entry** page every manual entry shows whether it is counted, for example *"Counted"*, *"5 of 7 days counted"* or *"Not counted · CSV used"*.

## Formulas

| Metric | Formula |
|---|---|
| CTR | clicks ÷ impressions × 100 |
| CPC | spend ÷ clicks |
| CPM | spend ÷ impressions × 1000 |
| CPL | spend ÷ leads |
| ROAS | revenue ÷ spend |
| Frequency | impressions ÷ reach |
| Conversion rate | conversions ÷ clicks × 100 |

When a value can't be calculated (for example 0 leads), the app shows **"-"** instead of an error.

## Running it on your computer

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. The first start creates **sample data** (5 clients with campaigns, ad results and leads) and these logins, all with the password **`Demo@1234`**:

| Role | Email |
|---|---|
| Agency admin | admin@alfaiz.test |
| Team member (Greenleaf, UrbanNest, SmileCraft) | sana@alfaiz.test |
| Team member (FitForge, Brightpath) | rohan@alfaiz.test |
| Client: Greenleaf Organic Café | owner@greenleafcafe.test |
| Client: UrbanNest Realty | sales@urbannest.test |
| Client: SmileCraft Dental Clinic | frontdesk@smilecraft.test |
| Client: FitForge Gym | imran@fitforge.test |
| Client: Brightpath Coaching Academy | admissions@brightpath.test |

To start again with fresh sample data: `npm run seed`.

## Running it for real (production)

1. Copy `.env.example` to `.env` and fill it in. You must set `ENCRYPTION_KEY`, `APP_URL`, and `ADMIN_EMAIL` + `ADMIN_PASSWORD` (your first admin login).
2. Build and start:
   ```bash
   npm install
   npm run build
   node --env-file=.env server/index.js
   ```
3. Put it behind HTTPS (for example a hosting service, or Nginx/Caddy with a certificate). Keep `COOKIE_SECURE=true`.
4. Back up the `data/` folder (database and thumbnails) regularly.

In production, no sample data or demo logins are created unless you set `SEED_DEMO=true`.

## Security

- Email and password login; passwords are stored as bcrypt hashes; 8 wrong attempts lock the login for 15 minutes.
- Sessions use a secure, http-only cookie. Every change request needs a special header, which blocks cross-site request forgery.
- Every request is checked against the user's role and clients. Anything outside a user's access answers "not found", so nothing leaks.
- Meta access tokens are encrypted (AES-256-GCM) in the database and are never sent to the browser.
- Lead notes are internal: client logins see their leads but not the agency's notes or the agency fee.
- CSV exports are protected against spreadsheet formula injection; uploaded thumbnails are checked to really be images or videos.

## Connecting the Meta API (optional)

Without this, everything works with manual entry and CSV import. To sync automatically:

1. Create an app at [developers.facebook.com](https://developers.facebook.com) (type **Business**). Add **Facebook Login for Business**, **Marketing API** and **Webhooks**.
2. In Facebook Login settings, add the redirect URL: `https://YOUR-APP-URL/api/meta/callback`.
3. Set `META_APP_ID`, `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN` (any long random text) in `.env` and restart.
4. Webhooks: subscribe the **Page** object to the **leadgen** field with the callback URL `https://YOUR-APP-URL/api/meta/webhook` and your verify token.
5. Permissions used: `ads_read`, `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`. To use them with your clients' accounts, Meta requires **App Review** and **Business Verification**.
6. In the CRM, open a client → Overview → **Connect Meta**, log in, and choose the ad account and Facebook Page. Ad results then sync every 6 hours (or with **Sync now**), and new Lead Ads leads arrive instantly. API data is marked **API** and takes priority over CSV and manual data for the same days.

## Tests

```bash
npm test            # 205 unit and API tests
npm run test:e2e    # 33 browser checks in Chrome, desktop and phone size
```

See [TEST_REPORT.md](TEST_REPORT.md) for what is tested and the results.

## Brand

The logo files are in `brand/`: the full logo for light and dark backgrounds, the icon, and white and dark one-colour icons. The favicon and app icons are in `client/public/`.

Colours: deep green `#0F7A5F` (brand), dark green `#062F27` (sidebar, headers), orange `#E2681F` (accent, "+ New" button and leads), on a soft green-grey background `#F4F7F6`.

## Tech

React 19 + Vite (web app), Node.js + Express (server), SQLite (database, one file, no setup), Recharts (charts), PDFKit (PDFs), Vitest + Supertest + Playwright (tests).
