'use strict';
// Creates invoices and expenses from the Finance Hub forms, and brings older CRM
// records into the ledger. The CRM's own tables stay the home of these records.
const { FinanceError, paise, nonNegative, positive, rupees, invoiceTotals } = require('./money');
const { day, withCompany, audit } = require('./ledger');
const { loadInvoice, postInvoiceTx, recordReceiptTx, postExpenseTx } = require('./posting');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const text = (v) => { const s = String(v ?? '').trim(); return s || null; };
const given = (v) => v !== undefined && v !== null && v !== '';

async function nextInvoiceNumber(tx, companyId, taken) {
  const co = await tx.company.findUnique({ where: { companyId }, select: { settings: true } });
  const prefix = (co?.settings?.invoicePrefix?.toUpperCase().trim() || 'INV').replace(/[/-]+$/, '');
  for (let i = await tx.invoice.count({ where: { companyId } }) + 1; ; i++) {
    const number = `${prefix}/${new Date().getFullYear()}-${String(i).padStart(4, '0')}`;
    if (!(await taken(number))) return number;
  }
}

// The total is always worked out here, never trusted from the browser
async function createInvoice(companyId, b, userId) {
  const clientName = need(text(b.clientName), 'Client name is required.'), description = need(text(b.description), 'Description is required.');
  const invoiceDate = day(b.invoiceDate, 'Invoice date'), dueDate = day(b.dueDate, 'Due date');
  if (dueDate < invoiceDate) throw new FinanceError('Due date is before the invoice date.');
  const gstType = ['IGST', 'EXEMPT'].includes(b.gstType) ? b.gstType : 'CGST_SGST';
  const t = invoiceTotals({ ...b, gstType }), discount = nonNegative(b.discount, 'Discount'), overridden = given(b.gstOverride);
  if (overridden) need(text(b.overrideReason), 'Give a reason for changing the GST amount.');
  if (t.total <= 0) throw new FinanceError('Invoice total must be more than zero.');
  return withCompany(companyId, async (tx) => {
    const taken = (number) => tx.invoice.count({ where: { companyId, invoiceNumber: { equals: number, mode: 'insensitive' } } });
    let invoiceNumber = text(b.invoiceNumber);
    if (invoiceNumber && await taken(invoiceNumber)) throw new FinanceError('This invoice number is already used.', 'DUPLICATE');
    invoiceNumber = invoiceNumber || await nextInvoiceNumber(tx, companyId, taken);
    const inv = await tx.invoice.create({ data: {
      companyId, invoiceNumber, clientName, clientGst: text(b.clientGst)?.toUpperCase() || null, clientEmail: text(b.clientEmail), clientAddress: text(b.clientAddress), invoiceDate, dueDate,
      items: [{ description, hsnCode: text(b.hsnCode), quantity: 1, unitPrice: (t.taxable + discount) / 100, discount: discount / 100, gstPercent: gstType === 'EXEMPT' ? null : Number(b.gstPercent) || 0, gstAmount: t.gst / 100, gstType, total: t.total / 100 }],
      subtotal: t.taxable / 100, totalGst: t.gst / 100, totalDiscount: discount / 100, grandTotal: t.total / 100, notes: text(b.notes), status: b.draft ? 'DRAFT' : 'SENT', createdByUserId: userId || null,
      finDetail: { create: { project: text(b.project), gstType, tdsPercent: Number(b.tdsPercent) || null, customValues: b.customValues || {}, company: { connect: { companyId } } } },
    } });
    await audit(tx, { companyId, userId, action: overridden ? 'CREATE_OVERRIDE' : 'CREATE', entity: 'INVOICE', entityId: inv.invoiceId, after: { invoiceNumber, taxable: rupees(t.taxable), gst: rupees(t.gst) }, reason: overridden ? text(b.overrideReason) : null });
    if (!b.draft) await postInvoiceTx(tx, companyId, inv.invoiceId, userId);
    return inv;
  });
}

// A draft leaves the ledger alone until it is issued
async function issueInvoice(companyId, invoiceId, userId) {
  return withCompany(companyId, async (tx) => {
    await tx.invoice.updateMany({ where: { invoiceId, companyId, status: 'DRAFT' }, data: { status: 'SENT' } });
    return postInvoiceTx(tx, companyId, invoiceId, userId);
  });
}

// An invoice from before the hub, with the payment it already shows
async function importInvoice(companyId, invoiceId, { bankAccountId }, userId) {
  return withCompany(companyId, async (tx) => {
    const { inv, total } = await loadInvoice(tx, companyId, invoiceId);
    const bank = paise(inv.paidAmount), tds = paise(inv.tdsAmount), paid = ['PAID', 'PARTIAL'].includes(inv.status) && bank + tds > 0;
    await postInvoiceTx(tx, companyId, invoiceId, userId);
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

module.exports = { createInvoice, issueInvoice, importInvoice, createExpense };
