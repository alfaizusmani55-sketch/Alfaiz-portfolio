// Realistic sample data: 5 fictional clients with campaigns, daily results and leads.
// Run "npm run seed" to wipe the database and load the sample data again.
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { openDb, nowIso, getSettings, saveSettings } from './db/index.js';
import { hashPassword } from './lib/auth.js';
import { ensureAd } from './lib/entities.js';
import { evaluateAlerts } from './lib/alerts.js';
import { createReport } from './lib/reports.js';
import { computeInvoiceTotals, suggestedFee, defaultGstType } from './lib/billing.js';
import { fmtDate } from '../shared/format.js';
import { todayInTz, addDays, startOfWeek, lastFullWeek, lastFullMonth, zonedStartOfDay } from '../shared/dates.js';

export const DEMO_PASSWORD = 'Demo@1234';

// Deterministic random numbers so the sample data is the same every time
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan', 'Rohit', 'Karan', 'Nikhil', 'Rahul', 'Siddharth', 'Manish', 'Imran', 'Faisal', 'Zoya', 'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Kavya', 'Isha', 'Priya', 'Sneha', 'Pooja', 'Neha', 'Meera', 'Fatima', 'Ayesha', 'Riya', 'Tanvi', 'Shreya', 'Harpreet', 'Gurpreet', 'Joseph', 'Maria', 'Deepak', 'Suresh', 'Lakshmi', 'Divya', 'Varun', 'Kunal', 'Aisha', 'Sana', 'Rakesh', 'Anil', 'Swati'];
const LAST = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Nair', 'Iyer', 'Gupta', 'Khan', 'Shaikh', 'Joshi', 'Kulkarni', 'Deshmukh', 'Mehta', 'Shah', 'Rao', 'Pillai', 'Singh', 'Chopra', 'Malhotra', 'Bose', 'Das', 'Mishra', 'Pandey', 'Qureshi', 'Fernandes', 'DSouza', 'Agarwal', 'Jain', 'Kapoor', 'Menon'];

const CLIENTS = [
  {
    key: 'greenleaf', seed: 11,
    client: { business_name: 'Greenleaf Organic Café', contact_person: 'Meera Kulkarni', phone: '+91 98220 11234', email: 'owner@greenleafcafe.test', city: 'Pune', state: 'Maharashtra', industry: 'Food & Beverage', gstin: '27ABCDE1234F1Z5', address: 'Lane 6, Koregaon Park', monthly_budget: 65000, target_cpl: 120, fee_type: 'fixed', agency_fee: 15000 },
    login: { name: 'Meera Kulkarni', email: 'owner@greenleafcafe.test' },
    source: 'csv', dealValue: 18000, closeRate: 0.06, aov: 1800,
    answerGen: (r) => ({ 'Event type': pick(r, ['Birthday party', 'Office lunch', 'Kitty party', 'Wedding brunch']), 'Number of guests': String(10 + Math.floor(r() * 60)), 'Preferred date': pick(r, ['This weekend', 'Next week', 'Next month']) }),
    campaigns: [
      { name: 'Weekend Brunch – Lead Form', objective: 'Leads', adsets: [
        { name: 'Pune 22-40 Foodies', ads: [{ name: 'Brunch Reel 15s', spend: 520, cpm: 95, ctr: 1.9, lr: 0.11 }, { name: 'Pancake Carousel', spend: 380, cpm: 102, ctr: 1.5, lr: 0.08 }] },
        { name: 'Koregaon Park 3km', ads: [{ name: 'Table Booking Static', spend: 300, cpm: 120, ctr: 1.3, lr: 0.09 }] },
      ] },
      { name: 'Catering Enquiries – Lead Form', objective: 'Leads', adsets: [
        { name: 'Pune Office Managers', ads: [{ name: 'Office Lunch Video', spend: 420, cpm: 140, ctr: 1.1, lr: 0.085, sales: true }, { name: 'Party Platter Carousel', spend: 260, cpm: 135, ctr: 0.9, lr: 0.05, sales: true }] },
      ] },
      { name: 'Café Awareness – Reach', objective: 'Awareness', adsets: [
        { name: 'Pune Broad 18-45', ads: [{ name: 'Brand Story Reel', spend: 250, cpm: 45, ctr: 0.6, lr: 0 }] },
      ] },
    ],
  },
  {
    key: 'urbannest', seed: 22,
    client: { business_name: 'UrbanNest Realty', contact_person: 'Rakesh Malhotra', phone: '+91 98190 44321', email: 'sales@urbannest.test', city: 'Mumbai', state: 'Maharashtra', industry: 'Real Estate', address: 'Hiranandani Estate, Thane West', monthly_budget: 250000, target_cpl: 650, fee_type: 'percent', agency_fee: 10 },
    login: { name: 'Rakesh Malhotra', email: 'sales@urbannest.test' },
    source: 'csv', dealValue: 250000, closeRate: 0, aov: 0, cplDrift: true,
    answerGen: (r) => ({ 'Budget': pick(r, ['₹60L – ₹80L', '₹80L – ₹1Cr', '₹1Cr – ₹1.5Cr', 'Above ₹1.5Cr']), 'Configuration': pick(r, ['1 BHK', '2 BHK', '2 BHK', '3 BHK']), 'When do you plan to buy?': pick(r, ['Within 3 months', '3–6 months', 'Just exploring']) }),
    campaigns: [
      { name: '2BHK Thane Launch – Lead Form', objective: 'Leads', adsets: [
        { name: 'Thane 28-50 Homebuyers', ads: [{ name: 'Sample Flat Walkthrough', spend: 3200, cpm: 210, ctr: 1.4, lr: 0.034 }, { name: 'Price Reveal Carousel', spend: 2400, cpm: 230, ctr: 1.2, lr: 0.026 }] },
        { name: 'NRI Gulf Investors', ads: [{ name: 'NRI Offer Static', spend: 1600, cpm: 260, ctr: 0.9, lr: 0.016 }] },
      ] },
      { name: 'Site Visit Retargeting', objective: 'Leads', pauseLastDays: 5, adsets: [
        { name: 'Website Visitors 30d', ads: [{ name: 'Weekend Site Visit Video', spend: 1300, cpm: 320, ctr: 1.8, lr: 0.035 }] },
      ] },
    ],
  },
  {
    key: 'smilecraft', seed: 33,
    client: { business_name: 'SmileCraft Dental Clinic', contact_person: 'Dr. Ananya Rao', phone: '+91 99000 55678', email: 'frontdesk@smilecraft.test', city: 'Bengaluru', state: 'Karnataka', industry: 'Healthcare', gstin: '29PQRSX5678K1Z2', address: '100 Feet Road, Indiranagar', monthly_budget: 80000, target_cpl: 300, fee_type: 'fixed', agency_fee: 20000 },
    login: { name: 'Dr. Ananya Rao', email: 'frontdesk@smilecraft.test' },
    source: 'mixed-daily', dealValue: 45000, closeRate: 0, aov: 0,
    answerGen: (r) => ({ 'Treatment interested in': pick(r, ['Clear aligners', 'Dental implants', 'Teeth whitening', 'Routine check-up', 'Root canal']), 'Preferred time': pick(r, ['Morning', 'Afternoon', 'Evening', 'Weekend']) }),
    campaigns: [
      { name: 'Clear Aligners – Leads', objective: 'Leads', adsets: [
        { name: 'Bengaluru 22-45 Women', ads: [{ name: 'Before-After Carousel', spend: 1500, cpm: 150, ctr: 1.6, lr: 0.06 }, { name: 'Doctor Talks Reel', spend: 1050, cpm: 140, ctr: 1.3, lr: 0.05 }] },
        { name: 'Bengaluru 22-45 Men', ads: [{ name: 'EMI Offer Static', spend: 900, cpm: 135, ctr: 1.1, lr: 0.045 }] },
      ] },
      { name: 'Free Dental Check-up Camp', objective: 'Leads', adsets: [
        { name: 'Indiranagar 5km', ads: [{ name: 'Free Check-up Poster', spend: 700, cpm: 110, ctr: 2.1, lr: 0.08 }] },
      ] },
      { name: 'Diwali Smile Offer', objective: 'Leads', activeDays: [-74, -40], status: 'completed', adsets: [
        { name: 'Bengaluru Broad', ads: [{ name: 'Diwali Whitening Offer', spend: 900, cpm: 120, ctr: 1.5, lr: 0.05 }] },
      ] },
    ],
  },
  {
    key: 'fitforge', seed: 44,
    client: { business_name: 'FitForge Gym', contact_person: 'Imran Qureshi', phone: '+91 90000 77889', email: 'imran@fitforge.test', city: 'Hyderabad', state: 'Telangana', industry: 'Fitness', address: 'Road No. 36, Jubilee Hills', monthly_budget: 45000, target_cpl: 150, fee_type: 'fixed', agency_fee: 12000 },
    login: { name: 'Imran Qureshi', email: 'imran@fitforge.test' },
    source: 'manual-weekly+csv', dealValue: 12000, closeRate: 0, aov: 0, noRecentLeads: true,
    answerGen: (r) => ({ 'Fitness goal': pick(r, ['Weight loss', 'Muscle gain', 'General fitness', 'Strength training']), 'Preferred slot': pick(r, ['6–8 AM', '8–10 AM', '6–9 PM']) }),
    campaigns: [
      { name: 'New Year Membership Offer', objective: 'Leads', adsets: [
        { name: 'Jubilee Hills 5km 20-40', ads: [{ name: 'Transformation Reel', spend: 600, cpm: 105, ctr: 1.7, lr: 0.075 }, { name: '50% Off Static', spend: 420, cpm: 98, ctr: 1.4, lr: 0.065 }] },
      ] },
      { name: 'Free 3-Day Trial Pass', objective: 'Leads', adsets: [
        { name: 'Hyderabad Students', ads: [{ name: 'Trial Pass Story', spend: 380, cpm: 85, ctr: 1.5, lr: 0.06 }] },
      ] },
    ],
  },
  {
    key: 'brightpath', seed: 55,
    client: { business_name: 'Brightpath Coaching Academy', contact_person: 'Suresh Agarwal', phone: '+91 94140 22110', email: 'admissions@brightpath.test', city: 'Jaipur', state: 'Rajasthan', industry: 'Education', address: 'Malviya Nagar', monthly_budget: 120000, target_cpl: 220, fee_type: 'percent', agency_fee: 12 },
    login: { name: 'Suresh Agarwal', email: 'admissions@brightpath.test' },
    source: 'csv', dealValue: 65000, closeRate: 0, aov: 0,
    answerGen: (r) => ({ 'Course': pick(r, ['JEE 2027', 'NEET 2027', 'Foundation (Class 8–10)']), 'Current class': pick(r, ['Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12']), 'Mode': pick(r, ['Classroom', 'Online']) }),
    campaigns: [
      { name: 'JEE Crash Course 2027 – Leads', objective: 'Leads', adsets: [
        { name: 'Jaipur Parents 35-55', ads: [{ name: 'Topper Testimonial Video', spend: 1250, cpm: 120, ctr: 1.6, lr: 0.055 }, { name: 'Free Demo Class Carousel', spend: 900, cpm: 115, ctr: 1.4, lr: 0.05 }] },
      ] },
      { name: 'Foundation Batch Class 8-10', objective: 'Leads', adsets: [
        { name: 'Rajasthan Parents', ads: [{ name: 'Foundation Batch Static', spend: 700, cpm: 95, ctr: 1.2, lr: 0.04 }] },
      ] },
      { name: 'Scholarship Test Registration', objective: 'Leads', adsets: [
        { name: 'Jaipur Students 14-18', ads: [{ name: 'Scholarship Test Reel', spend: 650, cpm: 80, ctr: 2.2, lr: 0.045 }] },
      ] },
    ],
  },
];

function pick(r, arr) { return arr[Math.floor(r() * arr.length)]; }
function noise(r, spread = 0.25) { return 1 + (r() * 2 - 1) * spread; }
function poissonish(r, mean) {
  // Small-sample Poisson approximation (good enough for daily lead counts)
  if (mean <= 0) return 0;
  let k = 0;
  let p = Math.exp(-mean);
  let s = p;
  const u = r();
  while (u > s && k < 200) { k++; p *= mean / k; s += p; }
  return k;
}

/** Generates daily rows for one client. Returns [{date, campaign, adset, ad, objective, ...metrics}] */
function generateDaily(def, today, days) {
  const r = rng(def.seed);
  const rows = [];
  for (let offset = -(days - 1); offset <= 0; offset++) {
    const date = addDays(today, offset);
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const partial = offset === 0 ? 0.45 : 1; // today is not over yet
    for (const camp of def.campaigns) {
      const [startOff, endOff] = camp.activeDays || [-(days - 1), 0];
      if (offset < startOff || offset > endOff) continue;
      if (camp.pauseLastDays && offset > -camp.pauseLastDays) continue;
      for (const set of camp.adsets) {
        for (const ad of set.ads) {
          let lr = ad.lr;
          if (def.cplDrift && offset > -10) lr *= 0.62; // lead quality dropped: CPL rises above target
          if (def.noRecentLeads && offset > -2) lr = 0; // no leads in the last ~2 days
          const dayBoost = def.key === 'greenleaf' && weekend ? 1.2 : 1;
          const spend = Math.round(ad.spend * noise(r, 0.18) * dayBoost * partial * 100) / 100;
          const impressions = Math.round((spend / (ad.cpm * noise(r, 0.12))) * 1000);
          const reach = Math.round(impressions / (1.15 + r() * 0.9));
          const clicks = Math.round(impressions * (ad.ctr / 100) * noise(r, 0.2));
          const leads = poissonish(r, clicks * lr);
          let conversions = 0;
          let revenue = 0;
          if (ad.sales) {
            conversions = poissonish(r, leads * 0.25);
            revenue = Math.round(conversions * (12000 + r() * 16000));
          } else if (def.closeRate) {
            conversions = poissonish(r, clicks * def.closeRate * 0.1);
            revenue = Math.round(conversions * def.aov * noise(r, 0.3));
          }
          rows.push({ date, campaign: camp.name, objective: camp.objective, status: camp.status, adset: set.name, ad: ad.name, spend, impressions, reach, clicks, leads, conversions, revenue });
        }
      }
    }
  }
  return rows;
}

function insertRecord(db, clientId, row, source, { importId = null, userId = null, start, end, stamp }) {
  const ids = ensureAd(db, clientId, { campaign: row.campaign, adset: row.adset, ad: row.ad, objective: row.objective, status: row.status });
  db.prepare(`INSERT INTO performance_records (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, import_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clientId, ids.ad_id, start || row.date, end || row.date,
    Math.round(row.spend * 100) / 100, row.impressions, row.reach, row.clicks, row.leads, row.conversions, row.revenue, source, importId, userId, stamp, stamp);
  return ids;
}

export function seedDemo(db, { today: todayOverride, quiet = false, now = new Date() } = {}) {
  const settings = getSettings(db);
  const tz = settings.timezone;
  const today = todayOverride || todayInTz(tz, now);
  const stamp = nowIso();
  const DAYS = 75;
  const log = (...a) => { if (!quiet) console.log(...a); };

  db.transaction(() => {
    saveSettings(db, { agency_name: 'Alfaiz', agency_email: 'hello@alfaiz.example', agency_phone: '+91 90000 12345', agency_address: 'Office 402, Baner Road, Pune 411045', agency_state: 'Maharashtra', agency_gstin: '27AAFCA1234B1Z9' });
    const pw = hashPassword(DEMO_PASSWORD);
    const addUser = (name, email, role, clientId = null, phone = null) => Number(db.prepare('INSERT INTO users (name, email, password_hash, role, client_id, phone, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run(name, email, pw, role, clientId, phone, stamp).lastInsertRowid);
    const admin = addUser('Alfaiz Admin', 'admin@alfaiz.test', 'admin', null, '+91 90000 12345');
    const sana = addUser('Sana Shaikh', 'sana@alfaiz.test', 'team', null, '+91 90000 22222');
    const rohan = addUser('Rohan Mehta', 'rohan@alfaiz.test', 'team', null, '+91 90000 33333');
    const team = { greenleaf: [sana], urbannest: [sana], smilecraft: [sana], fitforge: [rohan], brightpath: [rohan] };

    for (const def of CLIENTS) {
      const c = def.client;
      const clientId = Number(db.prepare(`INSERT INTO clients (business_name, contact_person, phone, email, city, state, industry, gstin, address, monthly_budget, target_cpl, fee_type, agency_fee, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(c.business_name, c.contact_person, c.phone, c.email, c.city, c.state, c.industry, c.gstin || null, c.address || null,
        c.monthly_budget, c.target_cpl, c.fee_type, c.agency_fee, addDays(today, -DAYS - 20) + 'T09:00:00.000Z', stamp).lastInsertRowid);
      def.id = clientId;
      for (const uid of team[def.key]) db.prepare('INSERT INTO client_assignments (client_id, user_id) VALUES (?, ?)').run(clientId, uid);
      addUser(def.login.name, def.login.email, 'client', clientId);

      const rows = generateDaily(def, today, DAYS);
      const owner = team[def.key][0];
      const mkImport = (filename, count) => Number(db.prepare("INSERT INTO imports (client_id, kind, filename, rows_total, rows_created, created_by, created_at) VALUES (?, 'performance', ?, ?, ?, ?, ?)")
        .run(clientId, filename, count, count, owner, stamp).lastInsertRowid);

      if (def.source === 'csv') {
        const imp1 = mkImport(`${def.key}_ads_manager_${addDays(today, -DAYS + 1)}_to_${addDays(today, -31)}.csv`, rows.filter((x) => x.date <= addDays(today, -31)).length);
        const imp2 = mkImport(`${def.key}_ads_manager_${addDays(today, -30)}_to_${today}.csv`, rows.filter((x) => x.date > addDays(today, -31)).length);
        for (const row of rows) insertRecord(db, clientId, row, 'csv', { importId: row.date <= addDays(today, -31) ? imp1 : imp2, userId: owner, stamp });
      } else if (def.source === 'mixed-daily') {
        // Typed in by hand every day until a month ago, then CSV exports
        const cut = addDays(today, -30);
        const imp = mkImport(`${def.key}_ads_manager_last30.csv`, rows.filter((x) => x.date > cut).length);
        for (const row of rows) {
          if (row.date <= cut) insertRecord(db, clientId, row, 'manual', { userId: owner, stamp });
          else insertRecord(db, clientId, row, 'csv', { importId: imp, userId: owner, stamp });
        }
      } else if (def.source === 'manual-weekly+csv') {
        // Weekly totals typed by hand (older data), then daily CSV for the last 3 weeks.
        // The CSV overlaps the last weekly entries: those days count from CSV only (no double counting).
        const csvFrom = addDays(today, -20);
        const byAdWeek = new Map();
        for (const row of rows) {
          if (row.date >= addDays(today, -14)) continue; // weekly entries stop 2 weeks ago
          const wk = startOfWeek(row.date);
          const key = `${row.campaign}|${row.adset}|${row.ad}|${wk}`;
          if (!byAdWeek.has(key)) byAdWeek.set(key, { ...row, start: wk < rows[0].date ? rows[0].date : wk, end: row.date, spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0, revenue: 0 });
          const agg = byAdWeek.get(key);
          for (const f of ['spend', 'impressions', 'reach', 'clicks', 'leads', 'conversions', 'revenue']) agg[f] += row[f];
          if (row.date > agg.end) agg.end = row.date;
        }
        for (const agg of byAdWeek.values()) insertRecord(db, clientId, agg, 'manual', { userId: owner, start: agg.start, end: agg.end, stamp });
        const csvRows = rows.filter((x) => x.date >= csvFrom);
        const imp = mkImport(`${def.key}_daily_last3weeks.csv`, csvRows.length);
        for (const row of csvRows) insertRecord(db, clientId, row, 'csv', { importId: imp, userId: owner, stamp });
      }

      // Individual leads for the last 10 days (matching the daily lead counts of the ad data)
      const r = rng(def.seed + 1000);
      const assignees = [admin, ...team[def.key]];
      const leadDays = 10;
      const adIdOf = (row) => db.prepare(`SELECT a.id AS ad_id, s.campaign_id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns p ON p.id = s.campaign_id
        WHERE p.client_id = ? AND p.name = ? AND s.name = ? AND a.name = ?`).get(clientId, row.campaign, row.adset, row.ad);
      const insLead = db.prepare(`INSERT INTO leads (client_id, campaign_id, ad_id, campaign_name, ad_name, name, phone, email, form_answers, stage, position, assigned_to, follow_up_at, deal_value, source, meta_lead_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insNote = db.prepare("INSERT INTO lead_notes (lead_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?)");
      let n = 0;
      for (const row of rows) {
        if (row.date < addDays(today, -(leadDays - 1)) || row.leads === 0) continue;
        const ids = adIdOf(row);
        for (let i = 0; i < row.leads; i++) {
          n++;
          const first = pick(r, FIRST);
          const last = pick(r, LAST);
          const ageDays = -Math.round((new Date(`${row.date}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000);
          // Hour of day: 8am – 10pm local; today only until "now"
          const nowHour = Math.max(9, Math.min(21, Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hour12: false }).format(now))));
          const hour = ageDays === 0 ? 8 + Math.floor(r() * Math.max(1, nowHour - 8)) : 8 + Math.floor(r() * 14);
          const created = new Date(new Date(zonedStartOfDay(row.date, tz)).getTime() + (hour * 60 + Math.floor(r() * 60)) * 60000);
          if (created > now) created.setTime(now.getTime() - Math.floor(r() * 3600000));
          // Older leads have progressed further through the pipeline
          const roll = r();
          let stage = 'new';
          if (ageDays >= 6) stage = roll < 0.12 ? 'new' : roll < 0.35 ? 'contacted' : roll < 0.55 ? 'interested' : roll < 0.75 ? 'converted' : 'lost';
          else if (ageDays >= 2) stage = roll < 0.3 ? 'new' : roll < 0.65 ? 'contacted' : roll < 0.85 ? 'interested' : roll < 0.93 ? 'converted' : 'lost';
          else stage = roll < 0.75 ? 'new' : roll < 0.95 ? 'contacted' : 'interested';
          const assigned = stage === 'new' && r() < 0.5 ? null : pick(r, assignees);
          let followUp = null;
          if ((stage === 'contacted' || stage === 'interested') && r() < 0.3) {
            const fdays = Math.floor(r() * 7) - 1; // from yesterday (overdue) to 5 days ahead
            followUp = new Date(new Date(zonedStartOfDay(addDays(today, fdays), tz)).getTime() + (10 + Math.floor(r() * 8)) * 3600000).toISOString();
          }
          const digits = `${pick(r, ['9', '8', '7'])}${String(Math.floor(r() * 1e9)).padStart(9, '0')}`;
          const isCsv = def.source !== 'manual-weekly+csv' || r() < 0.7;
          const leadId = Number(insLead.run(clientId, ids.campaign_id, ids.ad_id, row.campaign, row.ad, `${first} ${last}`, `+91${digits}`,
            `${first.toLowerCase()}.${last.toLowerCase()}${Math.floor(r() * 90 + 10)}@example.com`, JSON.stringify(def.answerGen(r)), stage, -created.getTime() / 1000,
            assigned, followUp, stage === 'converted' ? Math.round(def.dealValue * noise(r, 0.3)) : null, isCsv ? 'csv' : 'manual', isCsv ? `l:${def.key}${n}` : null,
            created.toISOString(), stamp).lastInsertRowid);
          if (stage !== 'new') {
            const t = new Date(created.getTime() + 3 * 3600000);
            const noteAt = (t > now ? now : t).toISOString();
            const who = assigned || owner;
            const notes = {
              contacted: ['Called, asked for details on WhatsApp. Shared brochure.', 'Did not pick up first call, connected on second try.', 'Spoke briefly, will call back after discussing with family.'],
              interested: ['Very interested, wants to visit this week.', 'Asked for best price, sent quote on WhatsApp.', 'Interested; requested a callback on Saturday.'],
              converted: ['Confirmed! Payment received.', 'Booked and paid the advance.', 'Signed up today.'],
              lost: ['Not interested anymore, chose another option.', 'Budget too low.', 'Wrong number / not reachable after 3 attempts.'],
            }[stage];
            insNote.run(leadId, who, pick(r, notes), 'note', noteAt);
          }
        }
      }
      log(`  ${c.business_name}: ${rows.length} daily ad rows, ${n} leads`);
    }

    // Invoices for the last two full months
    const prevMonth = lastFullMonth(today);
    const twoAgo = lastFullMonth(prevMonth.from);
    let seq = 0;
    for (const def of CLIENTS) {
      const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(def.id);
      for (const [period, paid] of [[twoAgo, true], [prevMonth, def.key !== 'urbannest' && def.key !== 'fitforge']]) {
        seq++;
        const fee = suggestedFee(db, client, period.from, period.to);
        const items = [{ description: `${fee.description} – ${fmtDate(period.from)} to ${fmtDate(period.to)}`, amount: fee.amount || 10000 }];
        const gstType = defaultGstType(client, getSettings(db));
        const t = computeInvoiceTotals(items, 18, gstType);
        const issue = addDays(period.to, 1);
        db.prepare(`INSERT INTO invoices (client_id, number, issue_date, due_date, period_start, period_end, items_json, subtotal, gst_rate, gst_type, cgst, sgst, igst, gst_amount, total, status, paid_at, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(def.id, `ALF-${issue.slice(0, 4)}-${String(seq).padStart(4, '0')}`, issue, addDays(issue, 7), period.from, period.to,
          JSON.stringify(items), t.subtotal, t.gst_rate, gstType, t.cgst, t.sgst, t.igst, t.gst_amount, t.total, paid ? 'paid' : 'unpaid', paid ? `${addDays(issue, 4)}T10:00:00.000Z` : null, admin, stamp, stamp);
      }
    }
  })();

  // Reports: last full week and last full month for every client
  const week = lastFullWeek(today);
  const month = lastFullMonth(today);
  for (const def of CLIENTS) {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(def.id);
    createReport(db, { client, periodType: 'monthly', from: month.from, to: month.to, auto: true, tz, agencyName: 'Alfaiz' });
    createReport(db, { client, periodType: 'weekly', from: week.from, to: week.to, auto: true, tz, agencyName: 'Alfaiz' });
  }
  evaluateAlerts(db, getSettings(db), now);
  log('\n  Sample data loaded. Log in with any of these (password: ' + DEMO_PASSWORD + '):');
  log('    Admin:        admin@alfaiz.test');
  log('    Team member:  sana@alfaiz.test   (Greenleaf, UrbanNest, SmileCraft)');
  log('    Team member:  rohan@alfaiz.test  (FitForge, Brightpath)');
  log('    Client:       owner@greenleafcafe.test  (and one login per client)\n');
}

/** First-run without sample data: create an admin from ADMIN_EMAIL / ADMIN_PASSWORD. */
export function createAdminIfNeeded(db) {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('\n  No users exist. Set ADMIN_EMAIL and ADMIN_PASSWORD (or SEED_DEMO=true) and restart to create the first admin.\n');
    return;
  }
  db.prepare("INSERT INTO users (name, email, password_hash, role, active, created_at) VALUES (?, ?, ?, 'admin', 1, ?)").run(process.env.ADMIN_NAME || 'Admin', email.toLowerCase(), hashPassword(password), nowIso());
  console.log(`  Created admin user ${email}`);
}

// "npm run seed": wipe and reload
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const config = loadConfig();
  const fs = await import('node:fs');
  if (process.argv.includes('--reset')) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(config.dbPath + suffix, { force: true });
  }
  const db = openDb(config.dbPath);
  if (db.prepare('SELECT COUNT(*) FROM users').pluck().get() > 0) {
    console.log('Database already has data. Use "npm run seed" (with --reset) to start again.');
  } else {
    console.log('Loading sample data...');
    seedDemo(db);
  }
  db.close();
}

