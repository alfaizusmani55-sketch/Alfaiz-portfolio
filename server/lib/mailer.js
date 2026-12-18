// Sends email through SMTP when it is configured. Without SMTP the app still works:
// messages are recorded in the Outbox (Settings → Email) instead of being sent.
import nodemailer from 'nodemailer';
import { nowIso } from '../db/index.js';
import { HttpError } from './http.js';

export function createMailer(config, db) {
  let transport = config.mailTransport || null; // tests can inject a transport
  if (!transport && config.smtp.host) {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  const log = db.prepare('INSERT INTO email_log (to_addr, subject, kind, status, error, related_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');

  async function send({ to, subject, html, text, attachments, kind = 'general', relatedId = null }) {
    if (!transport) {
      log.run(to, subject, kind, 'outbox', null, relatedId, nowIso());
      return { status: 'outbox' };
    }
    try {
      const info = await transport.sendMail({ from: config.smtp.from, to, subject, html, text, attachments });
      log.run(to, subject, kind, 'sent', null, relatedId, nowIso());
      return { status: 'sent', info };
    } catch (e) {
      log.run(to, subject, kind, 'failed', String(e.message).slice(0, 300), relatedId, nowIso());
      throw new HttpError(502, `The email could not be sent: ${e.message}`);
    }
  }

  return { send, configured: Boolean(transport) };
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Simple branded HTML email shell. */
export function emailLayout({ title, bodyHtml, appUrl, agencyName = 'Alfaiz' }) {
  return `<!doctype html><html><body style="margin:0;background:#F3F7F5;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#0F1A17">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F7F5;padding:24px 0"><tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #E2E8E5">
    <tr><td style="background:#062F27;padding:18px 24px"><img src="${appUrl}/logo-dark.svg" alt="${escapeHtml(agencyName)}" height="32" style="height:32px"></td></tr>
    <tr><td style="padding:24px">
      <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(title)}</h1>
      ${bodyHtml}
    </td></tr>
    <tr><td style="padding:16px 24px;background:#F3F7F5;color:#5B6B66;font-size:12px">Sent by ${escapeHtml(agencyName)} via Alfaiz CRM</td></tr>
  </table></td></tr></table></body></html>`;
}
