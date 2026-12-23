'use strict';
// Brings the CRM's invoices into the ledger and creates expenses from the hub's form.
// Invoices are never created here, only on the CRM's Invoices screen.
const { FinanceError, nonNegative, positive } = require('./money');
const { day, withCompany } = require('./ledger');
const { postInvoiceTx, postExpenseTx } = require('./posting');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const text = (v) => { const s = String(v ?? '').trim(); return s || null; };
const given = (v) => v !== undefined && v !== null && v !== '';

// Copies a CRM invoice's bill into the accounts. Payments are entered in the hub.
async function importInvoice(companyId, invoiceId, { project, customValues }, userId) {
  return withCompany(companyId, async (tx) => {
    await postInvoiceTx(tx, companyId, invoiceId, userId);
    const extra = { ...(text(project) && { project: text(project) }), ...(customValues && Object.keys(customValues).length && { customValues }) };
    if (Object.keys(extra).length) await tx.finInvoiceDetail.update({ where: { invoiceId }, data: extra });
  });
}

async function createExpense(companyId, b, userId) {
  const description = need(text(b.description), 'Description is required.'), category = need(text(b.category), 'Category is required.');
  const base = positive(b.amount, 'Amount'), rate = Number(b.gstPercent) || 0, date = day(b.date, 'Expense date');
  if (rate < 0 || rate > 100) throw new FinanceError('GST rate must be between 0 and 100.');
  const gst = given(b.gstAmount) ? nonNegative(b.gstAmount, 'GST') : Math.round(base * rate / 100);
  return withCompany(companyId, async (tx) => {
    const e = await tx.finExpense.create({ data: { companyId, date, category, description, amount: base / 100, gstAmount: gst / 100, gstPercent: rate || null, payMode: text(b.method) || 'BANK', reference: text(b.reference), notes: text(b.notes), dueDate: b.dueDate ? day(b.dueDate, 'Due date') : null, createdByUserId: userId || null } });
    await postExpenseTx(tx, companyId, e.expenseId, b, userId);
    return e;
  });
}

module.exports = { importInvoice, createExpense };
