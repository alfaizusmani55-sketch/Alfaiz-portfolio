// Meta demo mode: a built-in "pretend Meta" that answers the same Graph API requests as the real one.
//
// It lets the agency try the whole Meta flow (connect an ad account, pick a Page, sync ad results,
// receive Lead Ads leads) before it has a real Meta ad account or access token.
// The app's Meta code is the same in demo and live mode; only the place answering the requests changes.
//
// Everything here is made up but stable: the numbers for one ad on one day are always the same,
// so syncing twice never changes past days. Today's numbers grow during the day, like real data.
// Every campaign name starts with "Demo · " so demo rows can never be mixed up with real campaigns.
import { addDays, eachDay, zonedStartOfDay, todayInTz } from '../../shared/dates.js';

export const DEMO_PREFIX = 'Demo · ';
export const DEMO_USER_TOKEN = 'demo-user-token';
const PAGE_TOKEN = (num) => `demo-page-token-${num}`;
const FIRST_DAY = '2025-01-01'; // no demo data before this day

// ---------- Demo ad accounts ----------
// cpm = cost per 1,000 impressions (₹), ctr = link click-through rate (%), cpl = typical cost per lead (₹),
// daily = typical total spend per day (₹). Each account has campaigns > ad sets > ads.
const ACCOUNTS = [
  {
    num: 101, name: 'Café & Restaurant', page: 'Café Page', kind: 'food', cpm: 135, ctr: 1.9, cpl: 115, daily: 1000,
    campaigns: [
      { name: 'Weekend Brunch Leads', objective: 'OUTCOME_LEADS', adsets: [['Foodies 22–45, 8 km', ['Brunch Video 15s', 'Menu Carousel']], ['Lookalike – Past Guests', ['Chef Special Reel', 'Family Combo Image']]] },
      { name: 'Party Bookings', objective: 'OUTCOME_LEADS', adsets: [['Corporate Teams', ['Party Package Image', 'Venue Tour Reel']]] },
    ],
  },
  {
    num: 102, name: 'Real Estate', page: 'Homes Page', kind: 'realty', cpm: 210, ctr: 1.1, cpl: 620, daily: 6000,
    campaigns: [
      { name: '2 BHK Site Visits', objective: 'OUTCOME_LEADS', adsets: [['Families 28–50, City', ['Sample Flat Walkthrough', 'Price Sheet Carousel']], ['NRI – Gulf', ['Investor Video', 'Floor Plan Image']]] },
      { name: 'Luxury 3 BHK Launch', objective: 'OUTCOME_LEADS', adsets: [['High Income Interests', ['Launch Reel 30s', 'Amenities Carousel']]] },
    ],
  },
  {
    num: 103, name: 'Dental Clinic', page: 'Smile Clinic Page', kind: 'dental', cpm: 160, ctr: 1.5, cpl: 290, daily: 2200,
    campaigns: [
      { name: 'Free Dental Check-up', objective: 'OUTCOME_LEADS', adsets: [['Nearby 3 km, 25–55', ['Doctor Intro Video', 'Before-After Carousel']], ['Parents of Kids', ['Kids Care Image', 'Clinic Tour Reel']]] },
      { name: 'Aligners Consultation', objective: 'OUTCOME_LEADS', adsets: [['Young Professionals', ['Aligners Explainer', 'EMI Offer Image']]] },
    ],
  },
  {
    num: 104, name: 'Fitness Studio', page: 'Fitness Studio Page', kind: 'fitness', cpm: 120, ctr: 2.1, cpl: 140, daily: 1300,
    campaigns: [
      { name: 'Free 3-Day Trial', objective: 'OUTCOME_LEADS', adsets: [['Fitness Interests 18–40', ['Transformation Reel', 'Trial Pass Image']], ['Office Area Workers', ['Morning Batch Video', 'Trainer Carousel']]] },
      { name: 'New Year Membership', objective: 'OUTCOME_LEADS', adsets: [['Retarget – Website Visitors', ['Offer Countdown Image', 'Member Story Video']]] },
    ],
  },
  {
    num: 105, name: 'Coaching Institute', page: 'Coaching Page', kind: 'education', cpm: 150, ctr: 1.7, cpl: 210, daily: 2400,
    campaigns: [
      { name: 'Demo Class Registrations', objective: 'OUTCOME_LEADS', adsets: [['Parents 35–55', ['Topper Results Carousel', 'Faculty Video']], ['Students 15–19', ['Study Plan Reel', 'Scholarship Image']]] },
      { name: 'Scholarship Test', objective: 'OUTCOME_LEADS', adsets: [['Lookalike – Enrolled', ['Test Date Image', 'Success Story Video']]] },
    ],
  },
  {
    num: 106, name: 'Online Store', page: 'Online Store Page', kind: 'store', cpm: 110, ctr: 1.4, cpl: 95, daily: 3000, aov: 1800, purchaseRate: 2.4,
    campaigns: [
      { name: 'Festive Sale – Purchases', objective: 'OUTCOME_SALES', adsets: [['Broad – Women 22–45', ['Kurta Collection Carousel', 'Sale Reel 15s']], ['Retarget – Cart Visitors', ['Dynamic Product Ad', 'Free Shipping Image']]] },
      { name: 'VIP List Sign-ups', objective: 'OUTCOME_LEADS', adsets: [['Past Buyers Lookalike', ['Early Access Image', 'Members Offer Video']]] },
    ],
  },
];

const FORM_QUESTIONS = {
  food: [['what_would_you_like_to_book?', ['Table for 2', 'Table for 4', 'Birthday party', 'Office party (10+)']], ['preferred_day', ['Saturday', 'Sunday', 'Weekday evening']]],
  realty: [['budget', ['₹50 L – 75 L', '₹75 L – 1 Cr', '₹1 Cr – 1.5 Cr', 'Above ₹1.5 Cr']], ['when_do_you_plan_to_buy?', ['Within 3 months', '3–6 months', 'Just exploring']]],
  dental: [['treatment_needed', ['Check-up & cleaning', 'Tooth pain', 'Braces / aligners', 'Implants', 'Kids dental care']], ['preferred_time', ['Morning', 'Afternoon', 'Evening']]],
  fitness: [['fitness_goal', ['Weight loss', 'Muscle gain', 'General fitness', 'Yoga / flexibility']], ['preferred_batch', ['6–8 am', '8–10 am', '6–9 pm']]],
  education: [['course_interested', ['Class 11–12 Science', 'JEE', 'NEET', 'Foundation (Class 8–10)']], ['student_class', ['8', '9', '10', '11', '12']]],
  store: [['what_do_you_shop_for?', ['Kurtas', 'Sarees', 'Jewellery', 'Footwear']], ['city', ['Mumbai', 'Delhi', 'Bengaluru', 'Pune', 'Jaipur']]],
};

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Ishaan', 'Rohit', 'Karan', 'Nikhil', 'Siddharth', 'Faisal', 'Zoya', 'Ananya', 'Diya', 'Saanvi', 'Kavya', 'Isha', 'Priya', 'Sneha', 'Pooja', 'Meera', 'Ayesha', 'Riya', 'Tanvi', 'Harpreet', 'Joseph', 'Maria', 'Deepak', 'Lakshmi', 'Divya', 'Varun', 'Kunal', 'Sana', 'Anil', 'Swati', 'Omkar', 'Farhan'];
const LAST = ['Sharma', 'Verma', 'Patel', 'Reddy', 'Nair', 'Iyer', 'Gupta', 'Khan', 'Shaikh', 'Joshi', 'Kulkarni', 'Mehta', 'Shah', 'Rao', 'Pillai', 'Singh', 'Chopra', 'Bose', 'Das', 'Mishra', 'Qureshi', 'Fernandes', 'Agarwal', 'Jain', 'Menon'];

// ---------- Stable random numbers ----------
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seedStr) {
  let a = hashStr(seedStr);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const round2 = (n) => Math.round(n * 100) / 100;

// ---------- Ad catalogue ----------
function adsOf(acct) {
  const out = [];
  acct.campaigns.forEach((c, ci) => c.adsets.forEach(([setName, ads], si) => ads.forEach((adName, ai) => {
    const key = `c${ci + 1}s${si + 1}a${ai + 1}`;
    const r = rng(`quality|${acct.num}|${key}`);
    out.push({
      key,
      campaign_id: `demo${acct.num}c${ci + 1}`, campaign_name: `${DEMO_PREFIX}${c.name}`, objective: c.objective,
      adset_id: `demo${acct.num}c${ci + 1}s${si + 1}`, adset_name: setName,
      ad_id: `demo${acct.num}${key}`, ad_name: adName,
      weight: 0.6 + r() * 0.8, // share of the budget
      ctrQ: 0.75 + r() * 0.5, // creative quality: some ads get more clicks
      cvrQ: 0.6 + r() * 0.8, // and some turn clicks into leads better
      pausePhase: Math.floor(r() * 28),
      pauses: r() < 0.25, // about 1 in 4 ads is paused for a week every 4 weeks
    });
  })));
  const total = out.reduce((s, a) => s + a.weight, 0);
  for (const a of out) a.share = a.weight / total;
  return out;
}
const CATALOGUE = new Map(ACCOUNTS.map((a) => [String(a.num), { ...a, ads: adsOf(a) }]));

function accountFromId(id) {
  const m = String(id || '').match(/^(?:act_)?demo(\d+)$/);
  return m ? CATALOGUE.get(m[1]) || null : null;
}
function accountFromPage(pageId) {
  const m = String(pageId || '').match(/^demo-page-(\d+)$/);
  return m ? CATALOGUE.get(m[1]) || null : null;
}

const dayNumber = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
const WEEKDAY = [1.1, 0.95, 1, 1, 1, 1.05, 1.15]; // Sun..Sat
const OPEN_MIN = 7 * 60; // leads arrive between 07:00 and 23:30
const CLOSE_MIN = 23 * 60 + 30;

/** The full-day numbers for one ad on one day (or null when the ad did not run). */
function fullDay(acct, ad, date) {
  if (date < FIRST_DAY) return null;
  const dn = dayNumber(date);
  if (ad.pauses && (dn + ad.pausePhase) % 28 >= 21) return null;
  const r = rng(`day|${ad.ad_id}|${date}`);
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const spend = acct.daily * ad.share * WEEKDAY[dow] * (0.8 + r() * 0.4);
  const cpm = acct.cpm * (0.85 + r() * 0.3);
  const impressions = (spend / cpm) * 1000;
  const freq = 1.15 + r() * 0.55;
  const ctr = (acct.ctr / 100) * ad.ctrQ * (0.85 + r() * 0.3);
  const clicks = impressions * ctr;
  const allClicks = clicks * (1.3 + r() * 0.4);
  const isSales = ad.objective === 'OUTCOME_SALES';
  // Conversion rate that gives roughly the account's usual cost per lead
  const baseCvr = acct.cpm / (1000 * (acct.ctr / 100) * acct.cpl);
  const leadsExp = isSales ? clicks * 0.004 : clicks * baseCvr * ad.cvrQ * (0.75 + r() * 0.5);
  const leads = Math.floor(leadsExp + r());
  let purchases = 0;
  let revenue = 0;
  if (isSales) {
    purchases = Math.floor(clicks * ((acct.purchaseRate || 2) / 100) * ad.cvrQ + r());
    for (let i = 0; i < purchases; i++) revenue += (acct.aov || 1500) * (0.7 + r() * 0.6);
  }
  // When each lead arrived (minutes after midnight), so today's leads appear one by one
  const lr = rng(`times|${ad.ad_id}|${date}`);
  const leadMinutes = Array.from({ length: leads }, () => OPEN_MIN + lr() * (CLOSE_MIN - OPEN_MIN)).sort((a, b) => a - b);
  return { spend, impressions, reach: impressions / freq, clicks, allClicks, leads, leadMinutes, purchases, revenue };
}

/** Numbers as Meta would report them now: past days in full, today only up to the current time. */
function reportedDay(acct, ad, date, clock) {
  if (date > clock.today) return null;
  const d = fullDay(acct, ad, date);
  if (!d) return null;
  if (date < clock.today) return { ...d, leadTimes: d.leadMinutes };
  const minutes = clock.minutesToday;
  const frac = Math.max(0, Math.min(1, (minutes - OPEN_MIN + 60) / (CLOSE_MIN - OPEN_MIN + 60)));
  if (frac <= 0.02) return null;
  const leadTimes = d.leadMinutes.filter((m) => m <= minutes);
  const purchases = Math.floor(d.purchases * frac);
  return {
    spend: d.spend * frac, impressions: d.impressions * frac, reach: d.reach * frac, clicks: d.clicks * frac, allClicks: d.allClicks * frac,
    leads: leadTimes.length, leadTimes, purchases, revenue: d.purchases ? d.revenue * (purchases / d.purchases) : 0,
  };
}

function insightRow(acct, ad, date, d) {
  const n = (v) => String(Math.round(v));
  const actions = [{ action_type: 'link_click', value: n(d.clicks) }];
  if (d.leads) {
    // Meta reports the same leads under more than one name; the app must count them once
    actions.push({ action_type: 'lead', value: String(d.leads) }, { action_type: 'onsite_conversion.lead_grouped', value: String(d.leads) });
  }
  const row = {
    account_id: `demo${acct.num}`,
    campaign_id: ad.campaign_id, campaign_name: ad.campaign_name,
    adset_id: ad.adset_id, adset_name: ad.adset_name,
    ad_id: ad.ad_id, ad_name: ad.ad_name, objective: ad.objective,
    spend: round2(d.spend).toFixed(2), impressions: n(d.impressions), reach: n(d.reach),
    clicks: n(d.allClicks), inline_link_clicks: n(d.clicks),
    actions,
    date_start: date, date_stop: date,
  };
  if (d.purchases) {
    actions.push({ action_type: 'omni_purchase', value: String(d.purchases) }, { action_type: 'purchase', value: String(d.purchases) });
    row.action_values = [{ action_type: 'omni_purchase', value: round2(d.revenue).toFixed(2) }, { action_type: 'purchase', value: round2(d.revenue).toFixed(2) }];
  }
  return row;
}

// ---------- Leads ----------
function leadId(acct, ad, date, i) { return `demo-L-${acct.num}-${ad.key}-${date.replace(/-/g, '')}-${i}`; }

function leadBody(acct, ad, seed, createdMs) {
  const r = rng(`lead|${seed}`);
  const first = pick(r, FIRST);
  const last = pick(r, LAST);
  const phone = `+91 9${String(Math.floor(r() * 1e4)).padStart(4, '0')} ${String(Math.floor(r() * 1e5)).padStart(5, '0')}`;
  const email = `${first}.${last}${Math.floor(r() * 90 + 10)}@example.com`.toLowerCase();
  const fields = [
    { name: 'full_name', values: [`${first} ${last}`] },
    { name: 'phone_number', values: [phone] },
    { name: 'email', values: [email] },
    ...FORM_QUESTIONS[acct.kind].map(([q, opts]) => ({ name: q, values: [pick(r, opts)] })),
  ];
  return {
    created_time: new Date(createdMs).toISOString().replace(/\.\d{3}Z$/, '+0000'),
    field_data: fields,
    ad_id: ad.ad_id, ad_name: ad.ad_name, adset_id: ad.adset_id, adset_name: ad.adset_name,
    campaign_id: ad.campaign_id, campaign_name: ad.campaign_name,
    form_id: `demo-form-${acct.num}`,
    platform: r() < 0.55 ? 'ig' : 'fb',
  };
}

/** All leads of one account created after sinceMs (up to now), newest first, as the Graph API lists them. */
function listLeads(acct, sinceMs, clock) {
  const tz = clock.tz;
  const sinceDay = maxDay(addDays(todayInTz(tz, new Date(Math.max(sinceMs, 0))), -1), FIRST_DAY);
  const out = [];
  for (const date of eachDay(sinceDay, clock.today)) {
    const dayStart = Date.parse(zonedStartOfDay(date, tz));
    for (const ad of acct.ads) {
      const d = reportedDay(acct, ad, date, clock);
      if (!d) continue;
      d.leadTimes.forEach((m, i) => {
        const ms = dayStart + Math.floor(m * 60) * 1000;
        if (ms > sinceMs && ms <= clock.nowMs) out.push({ id: leadId(acct, ad, date, i), ...leadBody(acct, ad, leadId(acct, ad, date, i), ms), _ms: ms });
      });
    }
  }
  out.sort((a, b) => b._ms - a._ms);
  return out.map(({ _ms, ...l }) => l);
}
function maxDay(a, b) { return a > b ? a : b; }

/** Looks up one lead by id (the webhook flow fetches each new lead like this). */
function getLead(id, clock) {
  const parts = String(id).split('-');
  const acct = CATALOGUE.get(parts[2]);
  if (!acct || parts[0] !== 'demo' || parts[1] !== 'L') return null;
  if (parts[3] === 'sim') {
    // A simulated "just arrived" lead: demo-L-<account>-sim-<time in ms>-<random>
    const ms = Number(parts[4]);
    if (!Number.isFinite(ms) || ms > clock.nowMs + 60000) return null;
    const live = acct.ads.filter((a) => fullDay(acct, a, clock.today) && a.objective === 'OUTCOME_LEADS');
    const ad = pick(rng(`sim|${id}`), live.length ? live : acct.ads.filter((a) => a.objective === 'OUTCOME_LEADS'));
    return { id, ...leadBody(acct, ad, id, ms) };
  }
  const ad = acct.ads.find((a) => a.key === parts[3]);
  const ymd = parts[4] || '';
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  const i = Number(parts[5]);
  if (!ad) return null;
  const d = reportedDay(acct, ad, date, clock);
  if (!d || !(i < d.leadTimes.length)) return null;
  const ms = Date.parse(zonedStartOfDay(date, clock.tz)) + Math.floor(d.leadTimes[i] * 60) * 1000;
  return { id, ...leadBody(acct, ad, id, ms) };
}

/** Makes the id for a simulated new lead on a demo Page. */
export function newSimulatedLeadId(pageId, nowMs) {
  const acct = accountFromPage(pageId);
  if (!acct) return null;
  return `demo-L-${acct.num}-sim-${nowMs}-${Math.floor(Math.random() * 1e6)}`;
}

// ---------- The pretend Graph API ----------
function graphError(status, message, code = 100) {
  return { status, body: { error: { message, type: 'OAuthException', code, fbtrace_id: 'demo' } } };
}

function paginate(items, params, url) {
  const limit = Math.max(1, Math.min(1000, Number(params.get('limit')) || 25));
  const offset = Math.max(0, Number(params.get('after')) || 0);
  const data = items.slice(offset, offset + limit);
  const body = { data, paging: { cursors: { before: String(offset), after: String(offset + data.length) } } };
  if (offset + limit < items.length) {
    const next = new URL(url);
    next.searchParams.set('after', String(offset + limit));
    body.paging.next = next.toString();
  }
  return body;
}

function handle(method, url, params, clock) {
  const path = url.pathname.replace(/^\/v[\d.]+\//, '').replace(/^\//, '');
  const token = params.get('access_token');
  if (!token) return graphError(400, 'An active access token must be used to query information about the current user.', 2500);
  const isPageToken = token.startsWith('demo-page-token-');
  if (token !== DEMO_USER_TOKEN && !isPageToken) return graphError(400, 'Invalid OAuth access token - Cannot parse access token', 190);

  if (method === 'GET' && path === 'me') return { status: 200, body: { id: 'demo-user', name: 'Demo Meta user' } };
  if (method === 'GET' && path === 'me/permissions') {
    return { status: 200, body: { data: ['ads_read', 'leads_retrieval', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata'].map((p) => ({ permission: p, status: 'granted' })) } };
  }
  if (method === 'GET' && path === 'me/adaccounts') {
    const items = [...CATALOGUE.values()].map((a) => ({ id: `act_demo${a.num}`, account_id: `demo${a.num}`, name: `${DEMO_PREFIX}${a.name}`, currency: 'INR', account_status: 1 }));
    return { status: 200, body: paginate(items, params, url) };
  }
  if (method === 'GET' && path === 'me/accounts') {
    const items = [...CATALOGUE.values()].map((a) => ({ id: `demo-page-${a.num}`, name: `${DEMO_PREFIX}${a.page}`, access_token: PAGE_TOKEN(a.num), category: 'Local business' }));
    return { status: 200, body: paginate(items, params, url) };
  }

  let m = path.match(/^act_(demo\d+)\/insights$/);
  if (method === 'GET' && m) {
    if (isPageToken) return graphError(400, '(#200) Ad account owner has NOT grant ads_management or ads_read permission', 200);
    const acct = accountFromId(m[1]);
    if (!acct) return graphError(400, `(#100) Ad account ${m[1]} does not exist or you do not have access to it.`);
    let range;
    try { range = JSON.parse(params.get('time_range') || '{}'); } catch { range = {}; }
    const since = range.since || addDays(clock.today, -6);
    const until = range.until || clock.today;
    if (since > until) return graphError(400, '(#100) time_range: since must be before until.');
    const rows = [];
    for (const date of eachDay(since, until > clock.today ? clock.today : until)) {
      for (const ad of acct.ads) {
        const d = reportedDay(acct, ad, date, clock);
        if (d && d.impressions >= 1) rows.push(insightRow(acct, ad, date, d));
      }
    }
    return { status: 200, body: paginate(rows, params, url) };
  }

  m = path.match(/^(demo-page-\d+)\/subscribed_apps$/);
  if (m) {
    const acct = accountFromPage(m[1]);
    if (!acct) return graphError(400, `(#100) Page ${m[1]} does not exist.`);
    if (token !== PAGE_TOKEN(acct.num)) return graphError(400, '(#210) A page access token is required to request this resource.', 210);
    return { status: 200, body: method === 'POST' ? { success: true } : { data: [{ name: 'Alfaiz CRM (demo)', subscribed_fields: ['leadgen'] }] } };
  }

  m = path.match(/^(demo-page-\d+)\/leadgen_forms$/);
  if (method === 'GET' && m) {
    const acct = accountFromPage(m[1]);
    if (!acct) return graphError(400, `(#100) Page ${m[1]} does not exist.`);
    if (token !== PAGE_TOKEN(acct.num)) return graphError(400, '(#190) This method must be called with a Page Access Token', 190);
    return { status: 200, body: paginate([{ id: `demo-form-${acct.num}`, name: `${acct.name} enquiry form`, status: 'ACTIVE', locale: 'en_GB' }], params, url) };
  }

  m = path.match(/^demo-form-(\d+)\/leads$/);
  if (method === 'GET' && m) {
    const acct = CATALOGUE.get(m[1]);
    if (!acct) return graphError(400, '(#100) Lead form does not exist.');
    if (token !== PAGE_TOKEN(acct.num)) return graphError(400, '(#190) This method must be called with a Page Access Token', 190);
    let sinceMs = 0;
    try {
      const f = JSON.parse(params.get('filtering') || '[]').find((x) => x.field === 'time_created');
      if (f) sinceMs = Number(f.value) * 1000;
    } catch { /* no filter */ }
    return { status: 200, body: paginate(listLeads(acct, sinceMs, clock), params, url) };
  }

  if (method === 'GET' && path.startsWith('demo-L-')) {
    const lead = getLead(path, clock);
    if (!lead) return graphError(400, `(#100) Lead ${path} does not exist.`);
    const acct = CATALOGUE.get(path.split('-')[2]);
    if (token !== PAGE_TOKEN(acct.num) && token !== DEMO_USER_TOKEN) return graphError(400, '(#190) Page access token required', 190);
    return { status: 200, body: lead };
  }

  return graphError(400, `Unsupported ${method.toLowerCase()} request. Object with ID '${path.split('/')[0]}' does not exist (demo mode).`);
}

/**
 * Creates a fetch() replacement that answers Graph API URLs with demo data.
 * now: () => Date (the app's clock), tz: the agency's time zone.
 */
export function createDemoFetch({ now = () => new Date(), tz = 'Asia/Kolkata' } = {}) {
  return async function demoFetch(input, opts = {}) {
    const url = new URL(String(input));
    const method = (opts.method || 'GET').toUpperCase();
    const params = new URLSearchParams(url.search);
    if (opts.body) for (const [k, v] of new URLSearchParams(String(opts.body))) params.set(k, v);
    const at = now();
    const today = todayInTz(tz, at);
    const clock = { tz, today, nowMs: at.getTime(), minutesToday: (at.getTime() - Date.parse(zonedStartOfDay(today, tz))) / 60000 };
    const { status, body } = handle(method, url, params, clock);
    return { ok: status < 400, status, json: async () => body };
  };
}

export const DEMO_ACCOUNT_COUNT = ACCOUNTS.length;
