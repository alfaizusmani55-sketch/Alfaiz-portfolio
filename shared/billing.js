// GST invoice maths, shared by the server (saved invoices) and the invoice form (live preview).
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * GST: intra-state invoices split GST into CGST + SGST (half each); inter-state use IGST.
 */
export function computeInvoiceTotals(items, gstRate, gstType) {
  const subtotal = round2(items.reduce((s, i) => s + (Number(i.amount) || 0), 0));
  const rate = gstType === 'none' ? 0 : Number(gstRate) || 0;
  const gstAmount = round2((subtotal * rate) / 100);
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  if (gstType === 'cgst_sgst') {
    cgst = round2(gstAmount / 2);
    sgst = round2(gstAmount - cgst);
  } else if (gstType === 'igst') {
    igst = gstAmount;
  }
  return { subtotal, gst_rate: rate, gst_amount: gstAmount, cgst, sgst, igst, total: round2(subtotal + gstAmount) };
}
