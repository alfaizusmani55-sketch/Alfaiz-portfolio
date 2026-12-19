// PDF documents: client performance reports and GST invoices, with the Alfaiz logo.
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import SVGtoPDF from 'svg-to-pdfkit';
import { ROOT } from '../config.js';
import { fmtMoney, fmtCost, fmtInt, fmtPct, fmtRoas, fmtChange, fmtDate, fmtDateShort, fmtRange, STAGES } from '../../shared/format.js';
import { HIGHER_IS_BETTER } from '../../shared/metrics.js';
import { amountInWords } from './billing.js';

const FONT_DIR = path.join(ROOT, 'server/assets/fonts');
// Width/height attributes are removed so the logo scales to the box we draw it in
const LOGO_SVG = fs.readFileSync(path.join(ROOT, 'server/assets/logo-light.svg'), 'utf8')
  .replace(/<svg[^>]*>/, (tag) => tag.replace(/\s(width|height)="[\d.]+"/g, ''));

const C = {
  emerald: '#0F7A5F', emeraldDark: '#062F27', emeraldSoft: '#E6F4EE', spark: '#FF7A2F',
  ink: '#0F1A17', muted: '#5B6B66', border: '#DCE5E1', soft: '#F3F7F5', good: '#0F7A5F', bad: '#C2410C',
  bar: '#2A9D7C', bar2: '#F08A3E',
};
const M = 40; // page margin
const PAGE_W = 595.28;
const CONTENT_W = PAGE_W - M * 2;

function newDoc(title) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 50, left: M, right: M }, bufferPages: true, info: { Title: title, Author: 'Alfaiz', Creator: 'Alfaiz CRM' } });
  doc.registerFont('regular', path.join(FONT_DIR, 'Inter-Regular.otf'));
  doc.registerFont('semibold', path.join(FONT_DIR, 'Inter-SemiBold.otf'));
  doc.registerFont('bold', path.join(FONT_DIR, 'Inter-Bold.otf'));
  doc.font('regular');
  return doc;
}

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function logo(doc, x, y, width) {
  const vb = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(LOGO_SVG);
  const ratio = vb ? Number(vb[2]) / Number(vb[1]) : 0.3;
  SVGtoPDF(doc, LOGO_SVG, x, y, { width, height: width * ratio, assumePt: true });
  return width * ratio;
}

function ensureSpace(doc, needed) {
  if (doc.y + needed > doc.page.height - 60) {
    doc.addPage();
    doc.y = M;
  }
}

function footer(doc, left) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - 34;
    doc.save();
    doc.moveTo(M, y - 8).lineTo(PAGE_W - M, y - 8).lineWidth(0.5).strokeColor(C.border).stroke();
    doc.font('regular').fontSize(8).fillColor(C.muted);
    doc.text(left, M, y, { width: CONTENT_W - 80, lineBreak: false, height: 10 });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, PAGE_W - M - 80, y, { width: 80, align: 'right', lineBreak: false, height: 10 });
    doc.restore();
  }
}

function sectionTitle(doc, text, needAfter = 60) {
  ensureSpace(doc, 34 + needAfter); // keep the title on the same page as its content
  doc.moveDown(0.6);
  doc.font('bold').fontSize(12).fillColor(C.ink).text(text, M, doc.y);
  doc.moveDown(0.4);
}

function changeLine(change, metric, prevLabel) {
  if (change === null || change === undefined) return { text: `No data for ${prevLabel}`, color: C.muted };
  const better = HIGHER_IS_BETTER[metric];
  const arrow = change > 0 ? '↑' : change < 0 ? '↓' : '→';
  let color = C.muted;
  if (better !== null && Math.abs(change) >= 0.5) color = (change > 0) === better ? C.good : C.bad;
  return { text: `${arrow} ${fmtChange(change).replace(/^[+−]/, '')} vs ${prevLabel}`, color };
}

function kpiGrid(doc, items, prevLabel) {
  const cols = 3;
  const gap = 10;
  const w = (CONTENT_W - gap * (cols - 1)) / cols;
  const h = 62;
  const rows = Math.ceil(items.length / cols);
  ensureSpace(doc, rows * (h + gap));
  const top = doc.y;
  items.forEach((it, i) => {
    const x = M + (i % cols) * (w + gap);
    const y = top + Math.floor(i / cols) * (h + gap);
    doc.roundedRect(x, y, w, h, 8).fill(C.soft);
    doc.font('semibold').fontSize(8.5).fillColor(C.muted).text(it.label.toUpperCase(), x + 12, y + 10, { width: w - 24, characterSpacing: 0.4 });
    doc.font('bold').fontSize(17).fillColor(C.ink).text(it.value, x + 12, y + 23, { width: w - 24, lineBreak: false });
    const ch = changeLine(it.change, it.metric, prevLabel);
    doc.font('regular').fontSize(8).fillColor(ch.color).text(ch.text, x + 12, y + 45, { width: w - 24, lineBreak: false });
  });
  doc.y = top + rows * (h + gap);
}

function barChart(doc, { x, y, w, h, data, valueKey, color, title, format }) {
  doc.font('semibold').fontSize(9).fillColor(C.ink).text(title, x, y);
  const top = y + 16;
  const chartH = h - 30;
  const max = Math.max(...data.map((d) => d[valueKey]), 0);
  const n = data.length || 1;
  const slot = w / n;
  const barW = Math.max(2, Math.min(18, slot * 0.7));
  doc.moveTo(x, top + chartH).lineTo(x + w, top + chartH).lineWidth(0.5).strokeColor(C.border).stroke();
  data.forEach((d, i) => {
    const v = d[valueKey];
    const bh = max > 0 ? (v / max) * (chartH - 4) : 0;
    const bx = x + i * slot + (slot - barW) / 2;
    if (bh > 0) doc.roundedRect(bx, top + chartH - bh, barW, bh, Math.min(2, barW / 2)).fill(color);
  });
  doc.font('regular').fontSize(7).fillColor(C.muted);
  const labelEvery = Math.ceil(n / 7);
  data.forEach((d, i) => {
    if (i % labelEvery !== 0 && i !== n - 1) return;
    doc.text(fmtDateShort(d.date), x + i * slot - 12 + slot / 2, top + chartH + 4, { width: 24, align: 'center', lineBreak: false });
  });
  doc.text(`Max ${format(max)}`, x, y, { width: w, align: 'right', lineBreak: false });
}

function table(doc, { columns, rows, zebra = true }) {
  const headH = 20;
  const pad = 6;
  const drawHeader = () => {
    const y = doc.y;
    doc.rect(M, y, CONTENT_W, headH).fill(C.emeraldDark);
    let x = M;
    doc.font('semibold').fontSize(8.5).fillColor('#FFFFFF');
    for (const c of columns) {
      doc.text(c.label, x + pad, y + 6, { width: c.width - pad * 2, align: c.align || 'left', lineBreak: false });
      x += c.width;
    }
    doc.y = y + headH;
  };
  ensureSpace(doc, headH * 2);
  drawHeader();
  rows.forEach((r, i) => {
    doc.font('regular').fontSize(8.5);
    // Columns marked wrap may use several lines; others are cut to one line
    const cellText = columns.map((c) => String(c.value(r)));
    const textH = Math.max(10, ...columns.map((c, ci) => (c.wrap ? doc.heightOfString(cellText[ci], { width: c.width - pad * 2 }) : 10)));
    const rowH = textH + 10;
    if (doc.y + rowH > doc.page.height - 60) { doc.addPage(); doc.y = M; drawHeader(); }
    const y = doc.y;
    if (zebra && i % 2 === 1) doc.rect(M, y, CONTENT_W, rowH).fill(C.soft);
    let x = M;
    doc.font('regular').fontSize(8.5).fillColor(C.ink);
    columns.forEach((c, ci) => {
      const opts = { width: c.width - pad * 2, align: c.align || 'left' };
      if (!c.wrap) Object.assign(opts, { height: 11, ellipsis: true, lineBreak: false });
      doc.text(cellText[ci], x + pad, y + 5, opts);
      x += c.width;
    });
    doc.y = y + rowH;
  });
}

const PERIOD_TITLES = { weekly: 'Weekly Performance Report', monthly: 'Monthly Performance Report', custom: 'Performance Report' };
const PREV_LABELS = { weekly: 'last week', monthly: 'last month', custom: 'prev. period' };

/** Renders a client report to a PDF Buffer. */
export function renderReportPdf(report, settings = {}) {
  const d = report.data;
  const doc = newDoc(`${d.client.business_name} – ${PERIOD_TITLES[d.periodType]}`);

  // Header
  logo(doc, M, M - 4, 128);
  doc.font('bold').fontSize(15).fillColor(C.ink).text(PERIOD_TITLES[d.periodType], M + 200, M, { width: CONTENT_W - 200, align: 'right' });
  doc.font('regular').fontSize(9.5).fillColor(C.muted).text(d.period.label, M + 200, M + 20, { width: CONTENT_W - 200, align: 'right' });
  doc.moveTo(M, M + 48).lineTo(PAGE_W - M, M + 48).lineWidth(2).strokeColor(C.emerald).stroke();
  doc.y = M + 62;

  doc.font('bold').fontSize(20).fillColor(C.ink).text(d.client.business_name, M, doc.y);
  const sub = [d.client.industry, d.client.city].filter(Boolean).join(' • ');
  doc.font('regular').fontSize(9.5).fillColor(C.muted).text(`${sub ? `${sub}  •  ` : ''}Compared with ${d.previousPeriod.label}`);
  doc.moveDown(0.8);

  const t = d.totals;
  const prevLabel = PREV_LABELS[d.periodType];
  const kpis = [
    { label: 'Ad spend', value: fmtMoney(t.spend), change: d.changes.spend, metric: 'spend' },
    { label: 'Leads', value: fmtInt(t.leads), change: d.changes.leads, metric: 'leads' },
    { label: 'Cost per lead', value: fmtCost(t.cpl), change: d.changes.cpl, metric: 'cpl' },
    { label: 'Clicks', value: fmtInt(t.clicks), change: d.changes.clicks, metric: 'clicks' },
    { label: 'CTR', value: fmtPct(t.ctr), change: d.changes.ctr, metric: 'ctr' },
    t.revenue > 0
      ? { label: 'ROAS', value: fmtRoas(t.roas), change: d.changes.roas, metric: 'roas' }
      : { label: 'Impressions', value: fmtInt(t.impressions), change: d.changes.impressions, metric: 'impressions' },
  ];
  kpiGrid(doc, kpis, prevLabel);

  // Demo data warning
  if (d.hasDemoData) {
    ensureSpace(doc, 40);
    doc.moveDown(0.3);
    const wy = doc.y;
    doc.roundedRect(M, wy, CONTENT_W, 26, 6).fill('#FFF4E5');
    doc.font('semibold').fontSize(9.5).fillColor('#9A4A0C').text('DEMO DATA: this report includes Meta demo data (sample numbers, not real ad results).', M + 12, wy + 8, { width: CONTENT_W - 24 });
    doc.y = wy + 34;
  }

  // Summary
  ensureSpace(doc, 80);
  doc.moveDown(0.3);
  const sy = doc.y;
  doc.font('regular').fontSize(10);
  const textH = doc.heightOfString(d.summary, { width: CONTENT_W - 28, lineGap: 2 });
  doc.roundedRect(M, sy, CONTENT_W, textH + 32, 8).fill(C.emeraldSoft);
  doc.rect(M, sy, 4, textH + 32).fill(C.emerald);
  doc.font('semibold').fontSize(9).fillColor(C.emerald).text('SUMMARY', M + 16, sy + 9, { characterSpacing: 0.5 });
  doc.font('regular').fontSize(10).fillColor(C.ink).text(d.summary, M + 16, sy + 22, { width: CONTENT_W - 28, lineGap: 2 });
  doc.y = sy + textH + 42;

  // Charts
  if (d.daily.length > 1) {
    ensureSpace(doc, 150);
    const cy = doc.y;
    const cw = (CONTENT_W - 20) / 2;
    barChart(doc, { x: M, y: cy, w: cw, h: 130, data: d.daily, valueKey: 'spend', color: C.bar, title: 'Daily ad spend', format: (v) => fmtMoney(v) });
    barChart(doc, { x: M + cw + 20, y: cy, w: cw, h: 130, data: d.daily, valueKey: 'leads', color: C.bar2, title: 'Daily leads', format: (v) => fmtInt(v) });
    doc.y = cy + 140;
  }

  // Best / worst ads
  if (d.best || d.worst) {
    sectionTitle(doc, 'Ad highlights');
    ensureSpace(doc, 70);
    const top = doc.y;
    const w = (CONTENT_W - 10) / 2;
    [[d.best, 'BEST AD (LOWEST CPL)', C.good], [d.worst, 'NEEDS ATTENTION (HIGHEST CPL)', C.bad]].forEach(([ad, label, color], i) => {
      if (!ad) return;
      const x = M + i * (w + 10);
      doc.roundedRect(x, top, w, 62, 8).lineWidth(1).strokeColor(C.border).stroke();
      doc.font('semibold').fontSize(8).fillColor(color).text(label, x + 12, top + 9, { width: w - 24, characterSpacing: 0.3 });
      doc.font('bold').fontSize(11).fillColor(C.ink).text(ad.name, x + 12, top + 22, { width: w - 24, lineBreak: false, ellipsis: true });
      doc.font('regular').fontSize(8.5).fillColor(C.muted).text(`${ad.campaign_name}`, x + 12, top + 36, { width: w - 24, lineBreak: false, ellipsis: true });
      doc.font('semibold').fontSize(8.5).fillColor(C.ink).text(`CPL ${fmtCost(ad.cpl)}  •  ${fmtInt(ad.leads)} leads  •  ${fmtMoney(ad.spend)} spent`, x + 12, top + 48, { width: w - 24, lineBreak: false });
    });
    doc.y = top + 72;
  }

  // Campaigns
  if (d.campaigns.length) {
    sectionTitle(doc, 'Campaigns');
    table(doc, {
      columns: [
        { label: 'Campaign', width: 195, value: (r) => r.name },
        { label: 'Spend', width: 75, align: 'right', value: (r) => fmtMoney(r.spend) },
        { label: 'Clicks', width: 55, align: 'right', value: (r) => fmtInt(r.clicks) },
        { label: 'CTR', width: 50, align: 'right', value: (r) => fmtPct(r.ctr) },
        { label: 'Leads', width: 50, align: 'right', value: (r) => fmtInt(r.leads) },
        { label: 'CPL', width: CONTENT_W - 425, align: 'right', value: (r) => fmtCost(r.cpl) },
      ],
      rows: d.campaigns,
    });
  }

  // Leads pipeline
  if (d.leadsPipeline && d.leadsPipeline.total > 0) {
    sectionTitle(doc, 'Leads follow-up');
    ensureSpace(doc, 60);
    const top = doc.y;
    const w = (CONTENT_W - 4 * 8) / 5;
    STAGES.forEach((s, i) => {
      const x = M + i * (w + 8);
      doc.roundedRect(x, top, w, 46, 6).fill(s.id === 'converted' ? C.emeraldSoft : C.soft);
      doc.font('semibold').fontSize(8).fillColor(C.muted).text(s.label.toUpperCase(), x, top + 8, { width: w, align: 'center' });
      doc.font('bold').fontSize(15).fillColor(C.ink).text(fmtInt(d.leadsPipeline.byStage[s.id] || 0), x, top + 21, { width: w, align: 'center' });
    });
    doc.y = top + 54;
    doc.font('regular').fontSize(9).fillColor(C.muted).text(`${fmtInt(d.leadsPipeline.total)} leads tracked in the CRM this period • Lead to customer conversion rate: ${fmtPct(d.leadsPipeline.conversionRate, 1)}`, M, doc.y);
  }

  footer(doc, `Prepared by ${settings.agency_name || 'Alfaiz'}${settings.agency_email ? ` • ${settings.agency_email}` : ''} • Generated ${fmtDate(d.generatedAt?.slice(0, 10))}`);
  return toBuffer(doc);
}

/** Renders a GST tax invoice to a PDF Buffer. */
export function renderInvoicePdf(invoice, client, settings = {}) {
  const doc = newDoc(`Invoice ${invoice.number}`);
  const items = typeof invoice.items_json === 'string' ? JSON.parse(invoice.items_json) : invoice.items;

  logo(doc, M, M - 4, 128);
  doc.font('bold').fontSize(18).fillColor(C.ink).text('TAX INVOICE', M + 250, M, { width: CONTENT_W - 250, align: 'right' });
  doc.font('regular').fontSize(9.5).fillColor(C.muted).text(invoice.number, M + 250, M + 22, { width: CONTENT_W - 250, align: 'right' });
  doc.moveTo(M, M + 48).lineTo(PAGE_W - M, M + 48).lineWidth(2).strokeColor(C.emerald).stroke();

  // Status stamp
  const paid = invoice.status === 'paid';
  doc.save();
  doc.roundedRect(PAGE_W - M - 80, M + 60, 80, 24, 6).lineWidth(1.5).strokeColor(paid ? C.good : C.bad).stroke();
  doc.font('bold').fontSize(11).fillColor(paid ? C.good : C.bad).text(paid ? 'PAID' : 'UNPAID', PAGE_W - M - 80, M + 66, { width: 80, align: 'center' });
  doc.restore();

  const top = M + 62;
  doc.font('semibold').fontSize(8.5).fillColor(C.muted).text('FROM', M, top);
  doc.font('bold').fontSize(11).fillColor(C.ink).text(settings.agency_name || 'Alfaiz', M, top + 12);
  doc.font('regular').fontSize(9).fillColor(C.ink);
  const fromLines = [settings.agency_address, settings.agency_state, settings.agency_gstin ? `GSTIN: ${settings.agency_gstin}` : null, settings.agency_email, settings.agency_phone].filter(Boolean);
  doc.text(fromLines.join('\n'), M, top + 27, { width: 220, lineGap: 1 });

  const bx = M + 250;
  doc.font('semibold').fontSize(8.5).fillColor(C.muted).text('BILL TO', bx, top);
  doc.font('bold').fontSize(11).fillColor(C.ink).text(client.business_name, bx, top + 12, { width: 160 });
  doc.font('regular').fontSize(9).fillColor(C.ink);
  const toLines = [client.contact_person, client.address, [client.city, client.state].filter(Boolean).join(', '), client.gstin ? `GSTIN: ${client.gstin}` : null, client.email].filter(Boolean);
  doc.text(toLines.join('\n'), bx, doc.y + 1, { width: 160, lineGap: 1 });

  doc.y = Math.max(doc.y, top + 110);
  doc.moveDown(0.5);
  const metaY = doc.y;
  const meta = [
    ['Invoice date', fmtDate(invoice.issue_date)],
    ['Due date', fmtDate(invoice.due_date)],
    ['Service period', invoice.period_start ? fmtRange(invoice.period_start, invoice.period_end) : '-'],
    ['Place of supply', client.state || settings.agency_state || '-'],
  ];
  const mw = CONTENT_W / 4;
  meta.forEach(([k, v], i) => {
    doc.roundedRect(M + i * mw + (i ? 4 : 0), metaY, mw - 4, 38, 6).fill(C.soft);
    doc.font('semibold').fontSize(7.5).fillColor(C.muted).text(k.toUpperCase(), M + i * mw + 10, metaY + 8, { width: mw - 16 });
    doc.font('semibold').fontSize(9).fillColor(C.ink).text(v, M + i * mw + 10, metaY + 20, { width: mw - 16, lineBreak: false, ellipsis: true });
  });
  doc.y = metaY + 52;

  table(doc, {
    zebra: true,
    columns: [
      { label: '#', width: 30, value: (r) => r._i },
      { label: 'Description', width: 300, wrap: true, value: (r) => r.description },
      { label: 'SAC', width: 60, value: () => '998365' },
      { label: 'Amount', width: CONTENT_W - 390, align: 'right', value: (r) => fmtMoney(r.amount, 2) },
    ],
    rows: items.map((it, i) => ({ ...it, _i: i + 1 })),
  });

  doc.moveDown(0.8);
  const lines = [['Subtotal', fmtMoney(invoice.subtotal, 2)]];
  if (invoice.gst_type === 'cgst_sgst') {
    lines.push([`CGST @ ${invoice.gst_rate / 2}%`, fmtMoney(invoice.cgst, 2)]);
    lines.push([`SGST @ ${invoice.gst_rate / 2}%`, fmtMoney(invoice.sgst, 2)]);
  } else if (invoice.gst_type === 'igst') {
    lines.push([`IGST @ ${invoice.gst_rate}%`, fmtMoney(invoice.igst, 2)]);
  } else {
    lines.push(['GST', 'Not applicable']);
  }
  const tx = M + CONTENT_W - 230;
  ensureSpace(doc, 110);
  for (const [k, v] of lines) {
    const y = doc.y;
    doc.font('regular').fontSize(9.5).fillColor(C.muted).text(k, tx, y, { width: 120 });
    doc.font('semibold').fontSize(9.5).fillColor(C.ink).text(v, tx + 120, y, { width: 110, align: 'right' });
    doc.y = y + 16;
  }
  const ty = doc.y + 4;
  doc.roundedRect(tx - 10, ty, 240, 30, 6).fill(C.emeraldDark);
  doc.font('bold').fontSize(11).fillColor('#FFFFFF').text('Total', tx, ty + 9, { width: 120 });
  doc.text(fmtMoney(invoice.total, 2), tx + 120, ty + 9, { width: 110, align: 'right' });
  doc.y = ty + 42;
  doc.font('regular').fontSize(9).fillColor(C.muted).text(`Amount in words: ${amountInWords(invoice.total)}`, M, doc.y, { width: CONTENT_W });
  if (invoice.notes) {
    doc.moveDown(0.8);
    doc.font('semibold').fontSize(9).fillColor(C.ink).text('Notes');
    doc.font('regular').fontSize(9).fillColor(C.muted).text(invoice.notes, { width: CONTENT_W });
  }
  if (paid && invoice.paid_at) {
    doc.moveDown(0.5);
    doc.font('semibold').fontSize(9).fillColor(C.good).text(`Payment received on ${fmtDate(invoice.paid_at.slice(0, 10))}. Thank you!`);
  }
  footer(doc, `${settings.agency_name || 'Alfaiz'} • This is a computer-generated invoice.`);
  return toBuffer(doc);
}
