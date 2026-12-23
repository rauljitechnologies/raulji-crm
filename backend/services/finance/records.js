'use strict';
// Brings the CRM's invoices into the ledger and creates expenses from the hub's form.
// Invoices are never created here, only on the CRM's Invoices screen. The CRM's own tables stay the home of these records.
const { FinanceError, paise, nonNegative, positive } = require('./money');
const { day, withCompany } = require('./ledger');
const { loadInvoice, postInvoiceTx, recordReceiptTx, postExpenseTx } = require('./posting');
const { gstTypeOf } = require('./hub');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const text = (v) => { const s = String(v ?? '').trim(); return s || null; };
const given = (v) => v !== undefined && v !== null && v !== '';

// A draft leaves the ledger alone until it is issued
async function issueInvoice(companyId, invoiceId, userId) {
  return withCompany(companyId, async (tx) => {
    await tx.invoice.updateMany({ where: { invoiceId, companyId, status: 'DRAFT' }, data: { status: 'SENT' } });
    return postInvoiceTx(tx, companyId, invoiceId, userId);
  });
}

// A CRM invoice, with the payment it already shows
async function importInvoice(companyId, invoiceId, { bankAccountId, project, customValues }, userId) {
  return withCompany(companyId, async (tx) => {
    const { inv, total } = await loadInvoice(tx, companyId, invoiceId);
    const bank = paise(inv.paidAmount), tds = paise(inv.tdsAmount), paid = ['PAID', 'PARTIAL'].includes(inv.status) && bank + tds > 0;
    await postInvoiceTx(tx, companyId, invoiceId, userId);
    const extra = { ...(text(project) && { project: text(project) }), ...(customValues && Object.keys(customValues).length && { customValues }) };
    if (Object.keys(extra).length) {
      const co = await tx.company.findUnique({ where: { companyId }, select: { gst: true } });
      await tx.finInvoiceDetail.upsert({ where: { invoiceId }, create: { invoiceId, companyId, gstType: gstTypeOf(inv, co.gst), ...extra }, update: extra });
    }
    if (!paid) return;
    if (bank + tds > total) throw new FinanceError('The recorded payment is more than the invoice total.');
    await recordReceiptTx(tx, companyId, invoiceId, { bankAccountId, date: inv.paidAt || inv.invoiceDate, bankAmount: bank / 100, tdsAmount: tds / 100, method: inv.paymentMethod, reference: inv.transactionId, notes: 'Imported from the CRM invoice' }, userId);
  });
}

async function createExpense(companyId, b, userId) {
  const description = need(text(b.description), 'Description is required.'), category = need(text(b.category), 'Category is required.');
  const base = positive(b.amount, 'Amount'), rate = Number(b.gstPercent) || 0, date = day(b.date, 'Expense date');
  if (rate < 0 || rate > 100) throw new FinanceError('GST rate must be between 0 and 100.');
  const gst = given(b.gstAmount) ? nonNegative(b.gstAmount, 'GST') : Math.round(base * rate / 100);
  return withCompany(companyId, async (tx) => {
    const e = await tx.expense.create({ data: { companyId, date, category, description, amount: base / 100, gstAmount: gst / 100, gstPercent: rate || null, payMode: text(b.method) || 'BANK', reference: text(b.reference), notes: text(b.notes), dueDate: b.dueDate ? day(b.dueDate, 'Due date') : null, status: 'PENDING', createdByUserId: userId || null } });
    await postExpenseTx(tx, companyId, e.expenseId, b, userId);
    return e;
  });
}

module.exports = { issueInvoice, importInvoice, createExpense };
