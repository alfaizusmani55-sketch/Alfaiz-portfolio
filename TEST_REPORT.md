# Alfaiz CRM: Test Report

**Result: 265 of 265 checks pass**: 230 automated unit and API tests, plus 35 browser checks in Chrome at desktop and phone size.

Phase 3 (Meta demo mode and the switch to real data with an access token) added 25 automated tests and 2 browser checks; see section 13.

Run them yourself:

```bash
npm test            # unit + API tests (about 25 seconds)
npm run test:e2e    # builds the app, starts it on a fresh database, and clicks through it in Chrome
```

Every test run starts from a fresh copy of the sample data (5 clients, their campaigns, ad results and leads), so results are the same every time.

---

## 1. Formulas (checked with sample numbers)

Sample: spend ₹5,000 · 1,00,000 impressions · 40,000 reach · 2,000 clicks · 50 leads · 10 conversions · ₹20,000 revenue.

| Formula | Expected | Result |
|---|---|---|
| CTR = clicks ÷ impressions × 100 | 2,000 ÷ 1,00,000 × 100 = **2%** | ✅ Pass |
| CPC = spend ÷ clicks | 5,000 ÷ 2,000 = **₹2.50** | ✅ Pass |
| CPM = spend ÷ impressions × 1000 | 5,000 ÷ 1,00,000 × 1000 = **₹50** | ✅ Pass |
| CPL = spend ÷ leads | 5,000 ÷ 50 = **₹100** | ✅ Pass |
| ROAS = revenue ÷ spend | 20,000 ÷ 5,000 = **4x** | ✅ Pass |
| Frequency = impressions ÷ reach | 1,00,000 ÷ 40,000 = **2.5** | ✅ Pass |
| Conversion rate = conversions ÷ clicks × 100 | 10 ÷ 2,000 × 100 = **0.5%** | ✅ Pass |
| Decimals (a real Meta row: ₹1,250.50, 15,400 impr., 210 clicks, 14 leads, ₹5,400 revenue) | CTR 1.36% · CPC ₹5.95 · CPM ₹81.20 · CPL ₹89.32 · ROAS 4.32x | ✅ Pass |
| **0 leads** (or 0 clicks / impressions / spend) | Shows **"-"**, never an error, NaN or ∞ | ✅ Pass |
| Same formulas on the server (saved entry: ₹1,000, 20,000 impr., 250 clicks, 10 leads, ₹6,000 revenue) | CTR 1.25% · CPC ₹4 · CPM ₹50 · CPL ₹100 · ROAS 6x | ✅ Pass |
| Live calculation in the manual entry form (in the browser) | ₹1,500 ÷ 12 leads shows **CPL ₹125**, CTR 1%, ROAS 3x | ✅ Pass |

## 2. Data entry: manual, CSV, editing and deleting

| What was tested | Result |
|---|---|
| Manual entry is saved, marked **Manual**, and all metrics are calculated | ✅ Pass |
| Wrong values are refused with a clear message: future date, end before start, reach more than impressions, decimal clicks, negative spend, text instead of a number, empty campaign, 31 Feb, unknown client | ✅ Pass |
| A second manual entry for the same ad and dates is refused (you edit the first one instead) | ✅ Pass |
| Editing a manual entry updates the totals and metrics | ✅ Pass |
| Deleting an entry removes it from every total; an empty campaign is cleaned up | ✅ Pass |
| A one-week entry is spread across its 7 days (₹7,000 for the week = ₹2,000 for 2 of those days) | ✅ Pass |
| **CSV import** of a real Meta Ads Manager export: columns matched automatically ("Amount spent (INR)", "Link clicks", "Day"…), the total row at the bottom skipped, a preview shown, nothing saved until you confirm | ✅ Pass |
| Rows are saved as **CSV**; importing the same file again **updates** the 4 rows instead of adding 4 more | ✅ Pass |
| CSV rows can't be edited by hand (only deleted or re-imported); a whole import can be undone | ✅ Pass |
| **Broken file**: every bad row is flagged with its reason (invalid date 31/02/2026, empty campaign, negative spend, "abc" as spend, future date, duplicate row); only the 1 good row is saved | ✅ Pass |
| **Wrong files** are refused with a message: empty file, only spaces, wrong columns (Name/Mobile/City), an Excel file renamed, headers but no rows, a file over 10 MB | ✅ Pass |
| You can fix the column matching and the date format (03/04/2026 read as 3 April or March 4) | ✅ Pass |
| Lead CSV (Meta lead form export): names, phones and form answers read; a row with no name/phone/email flagged; duplicates skipped; importing again adds nothing | ✅ Pass |
| A broken lead file is refused | ✅ Pass |
| In the browser: manual entry, edit, delete, CSV preview + import, broken file (6 error rows shown), wrong file refused | ✅ Pass |

## 3. Combining sources without counting twice

| What was tested | Result |
|---|---|
| Manual ₹1,000 + CSV for the same ad and day: the total is the CSV number (**₹4,230.50**, not ₹5,230.50). The dashboard agrees, and the manual entry shows "Not counted · CSV used" | ✅ Pass |
| Weekly manual entry + 2 days of CSV: the CSV wins on those 2 days and the manual entry still counts for the other 5 ("5 of 7 days counted") | ✅ Pass |
| API data wins over CSV and manual data for the same day | ✅ Pass |
| The data source filter shows each source on its own | ✅ Pass |
| Priority rules, tie-breaks and date filters (unit tests) | ✅ Pass |

## 4. The 3 roles: a client can NEVER see another client's data

Each of the **5 client logins** was tested against **every other client**: 14 kinds of request each (client profile, dashboard, campaigns, campaign names, ad results list, a single ad result, leads, leads board, conversion table, lead CSV export, a single lead, reports list, a single report, report PDF), plus ad thumbnails.

| What was tested | Result |
|---|---|
| Every request for another client's data answers **"not found"** (280 checks), with no business names, spend or phone numbers in the answer | ✅ Pass |
| Lists (clients, leads, board, ad results, reports, campaigns, conversion) contain only the client's own data | ✅ Pass |
| The client's dashboard totals equal exactly their own totals | ✅ Pass |
| Search only finds the client's own records; the lead export file only contains their own leads | ✅ Pass |
| Clients are **view only**: 19 kinds of change (add, edit, delete, import, move a lead, email a report…) are all refused | ✅ Pass |
| Clients can't open alerts, billing, team, settings, imports or Meta settings | ✅ Pass |
| Clients don't see the agency fee, internal notes, logins, Meta status or the notes on their leads | ✅ Pass |
| **Team members** see only their assigned clients (Sana: 3, Rohan: 2); other clients answer "not found" | ✅ Pass |
| Team members can add data, leads and reports for their clients, but can't change agency fees, create or archive clients, or open billing, team or settings | ✅ Pass |
| When an admin removes a team member from a client, their access stops at once | ✅ Pass |
| **Admin** sees all 5 clients and every page | ✅ Pass |
| No answer ever contains a password hash or a Meta token | ✅ Pass |
| In the browser: each role sees the right menu; a client typing another page's address is sent back to their dashboard | ✅ Pass |

## 5. Login and security

| What was tested | Result |
|---|---|
| Login works; email is not case sensitive; the session cookie is http-only and SameSite | ✅ Pass |
| Wrong password and unknown email get the same message (no hint about which emails exist) | ✅ Pass |
| After 8 wrong passwords the login is locked for 15 minutes | ✅ Pass |
| Deactivated accounts can't log in; logout ends the session; a fake session cookie doesn't work | ✅ Pass |
| The main data pages of the API (dashboard, clients, leads, ad results, reports, campaigns, profile) refuse anyone not logged in | ✅ Pass |
| Changes without the security header are blocked (protection against cross-site request forgery) | ✅ Pass |
| Changing your password needs the current one and a strong new one; this device stays logged in and other devices are logged out | ✅ Pass |
| Passwords are stored as bcrypt hashes | ✅ Pass |
| Demo logins are hidden when demo mode is off | ✅ Pass |
| Security headers (content security policy, no caching of API answers) | ✅ Pass |
| Unexpected server errors don't reveal internal details | ✅ Pass |
| Uploaded "images" that are really scripts or programs are refused | ✅ Pass |
| Lead CSV export can't run formulas in Excel (`=HYPERLINK(…)` is made harmless) and keeps +91 numbers | ✅ Pass |

## 6. Leads

| What was tested | Result |
|---|---|
| Add a lead by hand with campaign, form answers and a first note | ✅ Pass |
| Lead checks: needs a name, phone or email; valid email; no future date; campaign must belong to the client | ✅ Pass |
| Assign only to team members who work on that client | ✅ Pass |
| Move through every stage; drop position is kept; the change is recorded in the history | ✅ Pass |
| Follow-up dates appear as reminders (leads list + bell icon) and stop once the lead is converted; times shown in India time | ✅ Pass |
| Notes: add, delete your own; history entries can't be deleted; team members can't delete others' notes | ✅ Pass |
| Lead-to-customer conversion per campaign (4 leads, 1 converted = **25%**, deal value counted) | ✅ Pass |
| In the browser: **drag a card from New to Contacted** (counts update and it is saved), Call button opens `tel:+91…`, WhatsApp opens `wa.me/91…`, add a note, add a lead | ✅ Pass |

## 7. Reports and PDF

| What was tested | Result |
|---|---|
| Weekly report covers the last full week (Mon–Sun) and compares with the week before; the numbers match the dashboard | ✅ Pass |
| Monthly report covers last month and compares with the month before | ✅ Pass |
| Summary includes spend, leads, CPL, the best ad and the comparison | ✅ Pass |
| A period with no data says so instead of failing | ✅ Pass |
| **PDF download** is a real PDF with the Alfaiz logo and a clear file name; clients can download their own | ✅ Pass |
| **Shareable link** opens without logging in, is hidden from search engines, and shows no internal data; "change link" makes the old link stop working | ✅ Pass |
| **Email** to the client with the PDF attached, the link and your message; an invalid address is refused | ✅ Pass |
| Without email set up, the email is kept in the Outbox; if the mail server fails, the reason is shown | ✅ Pass |
| Weekly and monthly reports are created automatically, only once per period | ✅ Pass |
| The PDF pages were also opened and checked by eye: logo, totals, summary, charts, best/worst ad, campaign table, lead stages | ✅ Pass |

## 8. Alerts

| What was tested | Result |
|---|---|
| Sample data has all 3 alert types | ✅ Pass |
| **CPL above target**: appears when the target is lowered, resolves itself when it is raised | ✅ Pass |
| **Budget almost used / used up** | ✅ Pass |
| **No leads for 24 hours**: nothing at 12 hours, warning at 30 hours, critical at 72 hours; a new lead clears it | ✅ Pass |
| Dismissed alerts stay quiet; they can be reopened | ✅ Pass |
| Admins get an email about new alerts when that setting is on | ✅ Pass |
| Archived clients have no open alerts | ✅ Pass |

## 9. Billing

| What was tested | Result |
|---|---|
| Suggested fee: fixed retainer, or % of ad spend (10% of the month's spend) | ✅ Pass |
| Same state as the agency (Maharashtra): **CGST 9% + SGST 9%**: ₹15,000 → ₹1,350 + ₹1,350 = **₹17,700** | ✅ Pass |
| Other state (Karnataka): **IGST 18%** | ✅ Pass |
| Invoice numbers go up in order (ALF-2026-0011, 0012…) | ✅ Pass |
| Mark Paid / Unpaid; the billed, paid and outstanding totals follow | ✅ Pass |
| Editing items recalculates GST; wrong dates, no items or negative amounts are refused | ✅ Pass |
| Invoice PDF (with amount in words: "Rupees Seventeen Thousand Seven Hundred Only") and email | ✅ Pass |
| In the browser: create an invoice (total ₹17,700 shown live) and mark it paid | ✅ Pass |

## 10. Clients, team and Meta API

| What was tested | Result |
|---|---|
| Add, edit, archive, restore and delete a client (delete only after archiving) | ✅ Pass |
| Client cards: month-to-date spend, CPL and % of budget used | ✅ Pass |
| Admin creates team members and client logins; duplicate emails and weak passwords are refused | ✅ Pass |
| **Meta API (optional)**, tested with a fake Meta server: | |
| · With Meta switched off (`META_DEMO=false`, no token, no app), everything else works and Meta buttons explain how to enable it | ✅ Pass |
| · Facebook Login asks for `ads_read`; the login link can only be used once, by the same person | ✅ Pass |
| · Access tokens are stored **encrypted** and **never** appear in any answer to the browser | ✅ Pass |
| · Sync saves data marked **API** (reads every page of results) and replaces CSV/manual data for the same days; syncing again updates instead of duplicating | ✅ Pass |
| · A failed sync (e.g. expired login) shows Meta's reason to the team | ✅ Pass |
| · Lead Ads webhook: verification, requests without Meta's signature refused, new lead saved once even if Meta sends it twice, later CSV of the same lead skipped | ✅ Pass |

## 11. Phone screen (375 × 812, like an iPhone)

| What was tested | Result |
|---|---|
| Login and dashboard fit the screen | ✅ Pass |
| **No page scrolls sideways**: all 13 admin pages and 4 client pages | ✅ Pass |
| The menu button opens the sidebar, and choosing a page closes it | ✅ Pass |
| The "+ New" forms fit the screen | ✅ Pass |
| Leads board and campaign table work on a phone | ✅ Pass |
| Screenshots checked by eye (see `tests/e2e/screenshots/` after running `npm run test:e2e`) | ✅ Pass |

## 12. Browser checks (all 35)

| Check | Result |
|---|---|
| Login page shows the Alfaiz logo and the demo accounts | ✅ Pass |
| Wrong password shows an error and does not sign in | ✅ Pass |
| Signed-out visitors are sent to the login page | ✅ Pass |
| Admin signs in and sees the dashboard with totals and charts | ✅ Pass |
| Date filter: last 7 days and today change the totals | ✅ Pass |
| Top bar search finds a client | ✅ Pass |
| Manual entry from "+ New": live CPL is calculated and the entry is saved as Manual | ✅ Pass |
| Edit a manual entry | ✅ Pass |
| Delete a manual entry | ✅ Pass |
| Manual entry form refuses wrong values | ✅ Pass |
| CSV import: columns matched, preview shown, rows saved as CSV | ✅ Pass |
| CSV import of a file with broken rows: errors flagged, only good rows saved | ✅ Pass |
| CSV import of a wrong file is refused with a clear message | ✅ Pass |
| Campaign analytics: 3 levels, formulas and best/worst ad | ✅ Pass |
| Leads board: drag a lead from New to Contacted | ✅ Pass |
| Lead details: Call and WhatsApp buttons, and adding a note | ✅ Pass |
| Add a lead by hand | ✅ Pass |
| Generate a weekly report and download it as a PDF | ✅ Pass |
| Shareable report link opens without logging in | ✅ Pass |
| Email the report (kept in the outbox when SMTP is not set up) | ✅ Pass |
| Alerts page lists CPL, budget and no-lead alerts | ✅ Pass |
| Billing: create a GST invoice and mark it paid | ✅ Pass |
| Every admin page opens without errors | ✅ Pass |
| Team member sees only assigned clients and no billing, team or settings | ✅ Pass |
| Client sees only their own dashboard, leads and reports (view only) | ✅ Pass |
| Client can NEVER open another client's data | ✅ Pass |
| Login and dashboard fit a phone screen | ✅ Pass |
| No page scrolls sideways on a phone | ✅ Pass |
| Menu button opens and closes the sidebar | ✅ Pass |
| Forms work on a phone ("+ New" → Add ad results) | ✅ Pass |
| Leads board and campaign table on a phone | ✅ Pass |
| Client login on a phone | ✅ Pass |
| Meta demo mode: connect a demo ad account, sync, simulate a lead, and see the Demo label on campaigns, leads and the dashboard | ✅ Pass |
| Settings → Meta API shows demo mode and the token form; a wrong token is refused | ✅ Pass |
| No JavaScript errors in the browser during the whole run | ✅ Pass |

## 13. Phase 3: Meta demo mode and access token

Tested with the built-in demo Meta and a fake real Meta, so no internet or Meta account was needed.

| What was tested | Result |
|---|---|
| Demo mode is on by default; client logins learn nothing about the Meta setup | ✅ Pass |
| Connect a client to a demo ad account and Page; no token appears in any answer | ✅ Pass |
| One ad account and one Page can belong to one client only (shown as "used by another client", and refused) | ✅ Pass |
| First sync brings 30 days of demo results; the number of demo leads equals the leads in the ad results | ✅ Pass |
| Real manual and CSV data is untouched; totals = real + demo, nothing counted twice; demo is not counted as real API data | ✅ Pass |
| Syncing again changes no past day and adds no duplicate leads; two separate installs get the same sample numbers | ✅ Pass |
| "Simulate new lead" goes through the same code as a real Lead Ads webhook | ✅ Pass |
| Reports with demo data are marked (screen and PDF) and cannot be emailed; reports without demo data are not marked | ✅ Pass |
| Team members connect only their own clients; client logins cannot connect or simulate | ✅ Pass |
| A client login sees only its own demo data, marked Demo | ✅ Pass |
| Disconnecting a demo account removes only that client's demo data; "Remove all demo data" removes everything demo | ✅ Pass |
| Saving a token: too short, refused by Meta, or missing `ads_read` → refused, demo mode kept | ✅ Pass |
| Only the admin can save or remove the token | ✅ Pass |
| A valid token is stored **encrypted**, never appears in any answer, removes all demo data and switches to live mode | ✅ Pass |
| Live mode: connect the real ad account and Page, sync real results and leads (leads fetched with the Page token) | ✅ Pass |
| A token that expires soon shows a warning | ✅ Pass |
| Removing the token goes back to demo mode; token-connected clients show a clear message and resume when a token is added again | ✅ Pass |
| A token in the server settings (`META_ACCESS_TOKEN`) also switches to live and removes demo data on start | ✅ Pass |
| An expired token gives a clear next step ("Paste a new token…") | ✅ Pass |
| Demo Meta itself: stable numbers, paging, no future days, today grows during the day, leads match results, Meta-style errors | ✅ Pass |

---

## Bugs found and fixed

| # | Bug | Fix |
|---|---|---|
| 1 | The daily chart's tooltip and table always showed CPL as "-" | The CPL formula was being called the wrong way there; fixed, so daily CPL now shows |
| 2 | The stage dropdown in the "New lead" form didn't work | Fixed how stages are listed |
| 3 | The dashboard's "follow-ups due" link opened all leads instead of only the due ones | The link used the wrong filter name; fixed |
| 4 | **Security:** in production, the sample data and demo logins (with a known password) were created by default | Now only in development, or if you set `SEED_DEMO=true`. Demo logins are hidden in production |
| 5 | **Security:** client logins could read the agency's internal notes on their leads | Notes are now hidden from client logins |
| 6 | **Security:** the image check for uploaded thumbnails accepted some non-image files as WEBP | The file content is now checked properly |
| 7 | Changing your password also logged you out on the device you were using | This device stays logged in; other devices are logged out |
| 8 | After replacing an ad thumbnail, the old image could keep showing for up to an hour | Image links now change when the image changes |
| 9 | Errors from Meta and from the mail server were hidden behind "Something went wrong", so the team couldn't see what to fix (for example an expired Meta login) | Meta's and the mail server's reasons are now shown. Unexpected crashes still show a general message, so internal details don't leak |
| 10 | Old Meta login attempts were never cleaned out of the database | A date-format mismatch in the clean-up; fixed |
| 11 | A new lead's default time used the computer clock instead of the app's clock, which could wrongly reject a lead as "in the future" | Uses the app's clock everywhere |
| 12 | Bar charts faded the lower-ranked bars, which made them look less important than they are | All bars now use the same colour |
| 13 | Layout: filter dropdowns stacking, chart cards stretching, a cramped campaign-name column, a leads board over 9,000 px tall, invoice buttons wrapping, CPL/target wrapping on client cards, a squeezed search box and wrapping % changes on phones | All fixed and re-checked with screenshots |
| 14 | Small code issues: a missing field in the invoice form, a wrong window size for the import window, a React warning in lead details | Fixed |
| 15 | Accessibility: windows always faded in, even when the phone or computer is set to "reduce motion" | Animations are now turned off when "reduce motion" is set |
| 16 | (Phase 3) After "Sync now", the message always said "Synced 0 rows" | It read a field the server never sent; it now shows days synced, new and updated rows, and new leads |
| 17 | (Phase 3) The client page did not show which Facebook Page was connected, or whether the connection was a demo | The client page now gets the full connection details (still without any token) |
| 18 | (Phase 3) Opening the leads list from a link with a source filter (e.g. only demo leads) ignored the filter, and the list view didn't show which leads were demo | The filter is read from the link, and demo leads show a Demo label in the list |

While writing the tests, some first runs failed because of mistakes in the tests themselves (for example a wrong field name, or a test clicking a button with the same name elsewhere on the page). Those were fixed in the tests; they were not app bugs and are not counted above.

## Not covered by these tests

- **Real Meta account:** demo mode, the access-token switch, Facebook Login and the Lead Ads webhook were tested against the built-in demo Meta and a fake Meta server that answers like Meta does. Nothing was tested against Meta's real servers, because there is no Meta ad account yet. The first real token should be checked by hand: paste it in Settings → Meta API, connect one client and press Sync now.
- **Real email sending:** tested with a fake mail server. Add your SMTP details to send real emails; until then, emails are kept in Settings → Email → Outbox.
- **Browsers:** tested in Chrome (Chromium) on desktop and at phone size. Not tested on Safari, Firefox or real phones.
