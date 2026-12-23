'use strict';
// Money is handled as whole paise (integers) so sums never drift. Amounts cross
// into and out of the database as Decimal(14,2).

class FinanceError extends Error {
  constructor(message, code = 'FINANCE') { super(message); this.name = 'FinanceError'; this.code = code; this.status = 400; }
}

// Rupees (number, string or Prisma Decimal) -> paise
function paise(value, label = 'Amount') {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) >= 1e12) throw new FinanceError(`${label} is not a valid amount.`);
  // toFixed(4) first: 1.005 * 100 is 100.49999… in binary floating point
  const p = Math.round(Number((n * 100).toFixed(4)));
  return p === 0 ? 0 : p;
}

const nonNegative = (value, label) => {
  const p = paise(value, label);
  if (p < 0) throw new FinanceError(`${label} cannot be negative.`);
  return p;
};
const positive = (value, label) => {
  const p = paise(value, label);
  if (p <= 0) throw new FinanceError(`${label} must be more than zero.`);
  return p;
};

const rupees = (p) => (p / 100).toFixed(2);     // for Decimal columns
const show = (p) => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// Split an amount by percentages so the parts add up exactly; the paise left
// over by rounding go to the largest remainders.
function split(total, percents) {
  const units = percents.map((x) => Math.round(Number(x) * 1000));
  if (units.some((u) => !Number.isFinite(u) || u < 0) || units.reduce((a, b) => a + b, 0) !== 100000)
    throw new FinanceError('Profit shares must total exactly 100%.');
  const raw = units.map((u) => (total / 100000) * u);
  const parts = raw.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - parts[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0; left > 0; i++, left--) parts[order[i % order.length][1]] += 1;
  return parts;
}

// Invoice arithmetic for the form: GST-inclusive or exclusive price, discount
// before GST, optional manual GST, expected TDS (always on the taxable amount).
function invoiceTotals({ amount, inclusive = false, discount = 0, gstPercent = 0, gstType = 'CGST_SGST', tdsPercent = 0, gstOverride }) {
  const rate = gstType === 'EXEMPT' ? 0 : Number(gstPercent);
  const tdsRate = Number(tdsPercent);
  if (!(rate >= 0 && rate <= 100)) throw new FinanceError('GST rate must be between 0 and 100.');
  if (!(tdsRate >= 0 && tdsRate <= 100)) throw new FinanceError('TDS rate must be between 0 and 100.');
  const gross = positive(amount, 'Amount');
  const base = inclusive ? Math.round(gross / (1 + rate / 100)) : gross;
  const taxable = base - nonNegative(discount, 'Discount');
  if (taxable < 0) throw new FinanceError('Discount is more than the amount.');
  const manual = gstOverride !== undefined && gstOverride !== null && gstOverride !== '';
  // Inclusive with no discount: GST is what is left, so the total is the typed price
  const gst = manual ? nonNegative(gstOverride, 'GST')
    : inclusive && taxable === base ? gross - base : Math.round(taxable * rate / 100);
  const cgst = gstType === 'CGST_SGST' ? Math.floor(gst / 2) : 0;
  const tds = Math.round(taxable * tdsRate / 100);
  return { taxable, gst, cgst, sgst: gstType === 'CGST_SGST' ? gst - cgst : 0, igst: gstType === 'IGST' ? gst : 0, total: taxable + gst, tds, expected: taxable + gst - tds };
}

module.exports = { FinanceError, paise, nonNegative, positive, rupees, show, split, invoiceTotals };
