// Agency fee and GST invoice calculations.
import { perClientTotals } from './analytics.js';
import { fmtMoney } from '../../shared/format.js';
import { round2, computeInvoiceTotals } from '../../shared/billing.js';

export { round2, computeInvoiceTotals };

export function defaultGstType(client, settings) {
  const a = String(settings.agency_state || '').trim().toLowerCase();
  const c = String(client.state || '').trim().toLowerCase();
  if (a && c && a !== c) return 'igst';
  return 'cgst_sgst';
}

/** Fee for a period: a fixed monthly amount, or a percentage of ad spend in the period. */
export function suggestedFee(db, client, from, to) {
  if (client.fee_type === 'percent') {
    const spend = perClientTotals(db, [client.id], from, to).get(client.id).spend;
    return { amount: round2((spend * client.agency_fee) / 100), spend: round2(spend), description: `Agency fee: ${client.agency_fee}% of ad spend (${fmtMoney(spend, 2)})` };
  }
  return { amount: round2(client.agency_fee), spend: null, description: 'Agency fee: Meta ads management (monthly retainer)' };
}

export function nextInvoiceNumber(db, prefix, year) {
  const like = `${prefix}-${year}-%`;
  const last = db.prepare('SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1').pluck().get(like);
  const seq = last ? Number(last.split('-').pop()) + 1 : 1;
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' ');
}

/** 21240.5 -> "Rupees Twenty One Thousand Two Hundred Forty and Fifty Paise Only" (Indian system). */
export function amountInWords(amount) {
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  const parts = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`;
}
