import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { computeInvoiceTotals, defaultGstType, suggestedFee, nextInvoiceNumber, round2 } from '../lib/billing.js';
import { renderInvoicePdf } from '../lib/pdf.js';
import { emailLayout, escapeHtml } from '../lib/mailer.js';
import { isValidISODate, addDays, startOfMonth, endOfMonth } from '../../shared/dates.js';
import { fmtMoney, fmtDate } from '../../shared/format.js';
import { nowIso } from '../db/index.js';

const date = z.string().refine(isValidISODate, 'must be a valid date');
const invoiceSchema = z.object({
  client_id: z.coerce.number().int().positive('is required'),
  issue_date: date,
  due_date: date,
  period_start: date.optional().nullable(),
  period_end: date.optional().nullable(),
  items: z.array(z.object({ description: z.string().trim().min(1, 'is required').max(300), amount: z.coerce.number().min(0, 'cannot be negative').max(1e10) })).min(1, 'add at least one line'),
  gst_rate: z.coerce.number().min(0).max(28),
  gst_type: z.enum(['cgst_sgst', 'igst', 'none']),
  notes: z.string().max(2000).optional().nullable(),
  status: z.enum(['unpaid', 'paid']).optional(),
});

export default function billingRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();
  r.use(['/invoices', '/billing'], requireAdmin);

  function present(inv) {
    return { ...inv, items: JSON.parse(inv.items_json), items_json: undefined, overdue: inv.status === 'unpaid' && inv.due_date < ctx.today() };
  }

  function getInvoice(id) {
    const inv = db.prepare('SELECT i.*, c.business_name AS client_name, c.email AS client_email FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = ?').get(id);
    if (!inv) throw new HttpError(404, 'Invoice not found');
    return inv;
  }

  r.get('/invoices', (req, res) => {
    const where = ['1=1'];
    const params = [];
    if (req.query.client_id) { where.push('i.client_id = ?'); params.push(Number(req.query.client_id)); }
    if (['paid', 'unpaid'].includes(req.query.status)) { where.push('i.status = ?'); params.push(req.query.status); }
    const rows = db.prepare(`SELECT i.*, c.business_name AS client_name FROM invoices i JOIN clients c ON c.id = i.client_id WHERE ${where.join(' AND ')} ORDER BY i.issue_date DESC, i.id DESC`).all(...params);
    const all = rows.map(present);
    const summary = {
      billed: round2(all.reduce((s, i) => s + i.total, 0)),
      paid: round2(all.filter((i) => i.status === 'paid').reduce((s, i) => s + i.total, 0)),
      outstanding: round2(all.filter((i) => i.status === 'unpaid').reduce((s, i) => s + i.total, 0)),
      overdue: round2(all.filter((i) => i.overdue).reduce((s, i) => s + i.total, 0)),
      count: all.length,
    };
    res.json({ invoices: all, summary });
  });

  // Per-client fee overview for the Billing page
  r.get('/billing/overview', (req, res) => {
    const clients = db.prepare("SELECT id, business_name, fee_type, agency_fee, status FROM clients WHERE status = 'active' ORDER BY business_name").all();
    const sums = db.prepare(`SELECT client_id, SUM(total) AS billed, SUM(CASE WHEN status = 'paid' THEN total ELSE 0 END) AS paid,
      SUM(CASE WHEN status = 'unpaid' THEN total ELSE 0 END) AS outstanding, MAX(period_end) AS last_period FROM invoices GROUP BY client_id`).all();
    const byClient = new Map(sums.map((s) => [s.client_id, s]));
    res.json({ clients: clients.map((c) => ({ ...c, billed: byClient.get(c.id)?.billed || 0, paid: byClient.get(c.id)?.paid || 0, outstanding: byClient.get(c.id)?.outstanding || 0, last_period: byClient.get(c.id)?.last_period || null })) });
  });

  // Suggested invoice for a client and month
  r.get('/invoices/suggest', (req, res) => {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(req.query.client_id));
    if (!client) throw new HttpError(404, 'Client not found');
    const s = ctx.settings();
    const today = ctx.today();
    const base = isValidISODate(req.query.month_of) ? req.query.month_of : today;
    const from = isValidISODate(req.query.period_start) ? req.query.period_start : startOfMonth(base);
    const to = isValidISODate(req.query.period_end) ? req.query.period_end : endOfMonth(base);
    const fee = suggestedFee(db, client, from, to);
    const gstType = defaultGstType(client, s);
    res.json({
      number: nextInvoiceNumber(db, s.invoice_prefix || 'ALF', today.slice(0, 4)),
      issue_date: today,
      due_date: addDays(today, Number(s.invoice_due_days) || 7),
      period_start: from,
      period_end: to,
      items: [{ description: `${fee.description} – ${fmtDate(from)} to ${fmtDate(to)}`, amount: fee.amount }],
      gst_rate: Number(s.gst_rate) || 18,
      gst_type: gstType,
      fee,
    });
  });

  r.post('/invoices', (req, res) => {
    const body = validate(invoiceSchema, req.body);
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(body.client_id);
    if (!client) throw new HttpError(404, 'Client not found');
    if (body.due_date < body.issue_date) throw new HttpError(400, 'The due date must be on or after the invoice date.');
    if (body.period_start && body.period_end && body.period_end < body.period_start) throw new HttpError(400, 'The service period end must be after its start.');
    const totals = computeInvoiceTotals(body.items, body.gst_rate, body.gst_type);
    const s = ctx.settings();
    const now = nowIso();
    const id = db.transaction(() => {
      const number = nextInvoiceNumber(db, s.invoice_prefix || 'ALF', body.issue_date.slice(0, 4));
      const out = db.prepare(`INSERT INTO invoices (client_id, number, issue_date, due_date, period_start, period_end, items_json, subtotal, gst_rate, gst_type, cgst, sgst, igst, gst_amount, total, status, paid_at, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        client.id, number, body.issue_date, body.due_date, body.period_start || null, body.period_end || null, JSON.stringify(body.items),
        totals.subtotal, totals.gst_rate, body.gst_type, totals.cgst, totals.sgst, totals.igst, totals.gst_amount, totals.total,
        body.status || 'unpaid', body.status === 'paid' ? now : null, body.notes || null, req.user.id, now, now,
      );
      return Number(out.lastInsertRowid);
    })();
    res.status(201).json({ invoice: present(getInvoice(id)) });
  });

  r.get('/invoices/:id', (req, res) => res.json({ invoice: present(getInvoice(intParam(req.params.id))) }));

  r.patch('/invoices/:id', (req, res) => {
    const inv = getInvoice(intParam(req.params.id));
    const merged = { ...present(inv), ...req.body, client_id: inv.client_id };
    const body = validate(invoiceSchema, merged);
    if (body.due_date < body.issue_date) throw new HttpError(400, 'The due date must be on or after the invoice date.');
    const totals = computeInvoiceTotals(body.items, body.gst_rate, body.gst_type);
    const status = body.status || inv.status;
    const paidAt = status === 'paid' ? inv.paid_at || nowIso() : null;
    db.prepare(`UPDATE invoices SET issue_date = ?, due_date = ?, period_start = ?, period_end = ?, items_json = ?, subtotal = ?, gst_rate = ?, gst_type = ?, cgst = ?, sgst = ?, igst = ?,
      gst_amount = ?, total = ?, status = ?, paid_at = ?, notes = ?, updated_at = ? WHERE id = ?`).run(
      body.issue_date, body.due_date, body.period_start || null, body.period_end || null, JSON.stringify(body.items), totals.subtotal, totals.gst_rate, body.gst_type,
      totals.cgst, totals.sgst, totals.igst, totals.gst_amount, totals.total, status, paidAt, body.notes || null, nowIso(), inv.id,
    );
    res.json({ invoice: present(getInvoice(inv.id)) });
  });

  r.post('/invoices/:id/status', (req, res) => {
    const inv = getInvoice(intParam(req.params.id));
    const { status, paid_at: paidAt } = validate(z.object({ status: z.enum(['paid', 'unpaid']), paid_at: date.optional() }), req.body);
    db.prepare('UPDATE invoices SET status = ?, paid_at = ?, updated_at = ? WHERE id = ?').run(status, status === 'paid' ? (paidAt ? `${paidAt}T12:00:00.000Z` : nowIso()) : null, nowIso(), inv.id);
    res.json({ invoice: present(getInvoice(inv.id)) });
  });

  r.delete('/invoices/:id', (req, res) => {
    const inv = getInvoice(intParam(req.params.id));
    db.prepare('DELETE FROM invoices WHERE id = ?').run(inv.id);
    res.json({ ok: true });
  });

  r.get('/invoices/:id/pdf', async (req, res) => {
    const inv = getInvoice(intParam(req.params.id));
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(inv.client_id);
    const pdf = await renderInvoicePdf(inv, client, ctx.settings());
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="Invoice-${inv.number}.pdf"`);
    res.send(pdf);
  });

  r.post('/invoices/:id/email', async (req, res) => {
    const inv = getInvoice(intParam(req.params.id));
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(inv.client_id);
    const to = String(req.body?.to || client.email || '').trim();
    if (!to || !z.email().safeParse(to).success) throw new HttpError(400, 'Add a valid email address for this client first.');
    const s = ctx.settings();
    const pdf = await renderInvoicePdf(inv, client, s);
    const result = await ctx.mailer.send({
      to,
      subject: `Invoice ${inv.number} from ${s.agency_name} – ${fmtMoney(inv.total, 2)}`,
      html: emailLayout({
        title: `Invoice ${inv.number}`,
        appUrl: config.appUrl,
        agencyName: s.agency_name,
        bodyHtml: `<p>Dear ${escapeHtml(client.contact_person || client.business_name)},</p>
          <p>Please find attached invoice <b>${escapeHtml(inv.number)}</b> for <b>${fmtMoney(inv.total, 2)}</b> (including GST), due on ${fmtDate(inv.due_date)}.</p>
          <p>Thank you for your business.</p>`,
      }),
      text: `Invoice ${inv.number} for ${fmtMoney(inv.total, 2)}, due ${fmtDate(inv.due_date)}.`,
      attachments: [{ filename: `Invoice-${inv.number}.pdf`, content: pdf, contentType: 'application/pdf' }],
      kind: 'invoice',
      relatedId: inv.id,
    });
    res.json({ ok: true, status: result.status });
  });

  return r;
}
