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

Without Meta, everything works with manual entry and CSV import. The Meta connection has three modes, and the app picks the right one by itself:

| Mode | When | What happens |
|---|---|---|
| **Demo** | No Meta token or app yet (the default) | A built-in "pretend Meta" gives sample ad accounts, daily ad results and Lead Ads leads. Everything from it is labelled **Demo**, demo leads can't be called or WhatsApped (the numbers are made up), and reports with demo data can't be emailed to clients. |
| **Live, with an access token** | You paste a token in **Settings → Meta API** (or set `META_ACCESS_TOKEN`) | The token is checked with Meta and stored encrypted. **All demo data is removed** and real data is used from then on. |
| **Live, with Facebook Login** | `META_APP_ID` and `META_APP_SECRET` are set | Each client can be connected with Facebook Login, and new leads arrive instantly through the webhook. |

### Try it now (demo)

1. Open a client → **Overview** → **Meta API** card → **Connect demo account**.
2. Pick the demo ad account closest to the client's business, and its demo Page. The first sync brings 30 days of ad results and the matching leads.
3. Use **Sync now** any time (the app also syncs every hour), and **Simulate new lead** to see a lead arrive like a real Lead Ads lead.
4. To remove demo data: disconnect the client's demo account, or **Settings → Meta API → Remove all demo data**.

The sample numbers are stable: syncing again never changes past days, and today's numbers grow during the day, like real Meta data.

### Switch to real data (access token)

1. In Meta Business Settings, make sure your agency's business has access to each client's ad account and Facebook Page.
2. Create a token. Best: **Business Settings → Users → System users** → add a system user, give it the client ad accounts and Pages, then **Generate token** with expiry **Never**. Permissions: `ads_read`, `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`. (A Graph API Explorer token also works for a quick test, but expires in 1–2 hours.)
3. Paste it in **Settings → Meta API → Save & check**. The app checks it with Meta, warns you about anything missing (for example no `leads_retrieval`, no ad accounts visible, or a token that expires soon), stores it encrypted and removes the demo data.
4. Open each client → **Connect ad account** → choose their ad account and Page. Ad results (last 30 days on the first sync, then the last 7 days every hour) and new leads from the Page's lead forms are fetched automatically. Each ad account and Page can belong to one client only.

Without a Meta app, leads arrive with each hourly sync (or **Sync now**). For instant leads, set up Facebook Login below.

### Facebook Login and instant leads (advanced)

1. Create an app at [developers.facebook.com](https://developers.facebook.com) (type **Business**). Add **Facebook Login for Business**, **Marketing API** and **Webhooks**.
2. In Facebook Login settings, add the redirect URL: `https://YOUR-APP-URL/api/meta/callback`.
3. Set `META_APP_ID`, `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN` (any long random text) in `.env` and restart. With the app set, a short-lived token pasted in Settings is also swapped for a 60-day token.
4. Webhooks: subscribe the **Page** object to the **leadgen** field with the callback URL `https://YOUR-APP-URL/api/meta/webhook` and your verify token.
5. To use these permissions with your clients' accounts, Meta requires **App Review** and **Business Verification**.

API data is marked **API** and takes priority over CSV and manual data for the same ad and day. Demo data uses campaign names starting with "Demo · ", so it never mixes with real campaigns. Set `META_DEMO=false` to hide demo mode completely.

## Tests

```bash
npm test            # 230 unit and API tests
npm run test:e2e    # 35 browser checks in Chrome, desktop and phone size
```

See [TEST_REPORT.md](TEST_REPORT.md) for what is tested and the results.

## Brand

The logo files are in `brand/`: the full logo for light and dark backgrounds, the icon, and white and dark one-colour icons. The favicon and app icons are in `client/public/`.

Colours: deep green `#0F7A5F` (brand), dark green `#062F27` (sidebar, headers), orange `#E2681F` (accent, "+ New" button and leads), on a soft green-grey background `#F4F7F6`.

## Tech

React 19 + Vite (web app), Node.js + Express (server), SQLite (database, one file, no setup), Recharts (charts), PDFKit (PDFs), Vitest + Supertest + Playwright (tests).
