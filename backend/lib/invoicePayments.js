// The payments received on a CRM invoice, oldest first. Invoices paid before payments were
// kept one by one have only totals, which are read as a single payment.
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const paymentsOf = (inv) => Array.isArray(inv.payments) ? inv.payments
  : inv.paidAmount > 0 || inv.tdsAmount > 0 ? [{ id: 'first', date: new Date(inv.paidAt || inv.updatedAt || inv.invoiceDate).toISOString(), amount: inv.paidAmount || 0, tds: inv.tdsAmount || 0, method: inv.paymentMethod || null, reference: inv.transactionId || null, notes: null }] : [];

// The invoice's own totals always follow from its payments
function totalsOf(inv, list) {
  const payments = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)), last = payments[payments.length - 1];
  const paid = round2(payments.reduce((a, p) => a + p.amount, 0)), tds = round2(payments.reduce((a, p) => a + p.tds, 0)), due = round2(inv.grandTotal - paid - tds);
  return { due, data: {
    payments, paidAmount: last ? paid : null, tdsAmount: tds || null, tdsRate: tds ? round2(tds / inv.grandTotal * 100) : null, status: !last ? 'SENT' : due <= 0 ? 'PAID' : 'PARTIAL',
    paidAt: last ? new Date(last.date) : null, paymentMethod: last?.method || null, transactionId: payments.map((p) => p.reference).filter(Boolean).join(', ') || null,
  } };
}
module.exports = { paymentsOf, totalsOf, round2 };
