'use strict';
// Keeps the older Invoices and Expenses screens in step with the accounts.
// Nothing here acts on a company until its accounts are set up (start date saved).
const prisma = require('../../lib/prisma');
const { FinanceError, paise } = require('./money');
const { day, withCompany, reverse, standing, audit } = require('./ledger');
const { loadInvoice, postInvoiceTx, recordReceiptTx } = require('./posting');

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const isAdmin = (user) => ['SUPER_ADMIN', 'ADMIN'].includes(user?.role);
const stop = (message) => { throw new FinanceError(message, 'IN_ACCOUNTS'); };

async function startOf(companyId) {
  const s = await prisma.finSettings.findUnique({ where: { companyId }, select: { startDate: true } });
  return s?.startDate ? iso(s.startDate) : null;
}
const isPosted = async (type, id) => (await standing(prisma, type, id)).length > 0;

// Should this invoice be handled through the accounts?
async function tracksInvoice(inv) {
  if (await isPosted('INVOICE', inv.invoiceId)) return true;
  const start = await startOf(inv.companyId);
  return !!start && inv.currency === 'INR' && iso(inv.invoiceDate) >= start;
}

async function sendInvoice(inv, userId) {
  if (!(await tracksInvoice(inv))) return false;
  await withCompany(inv.companyId, async (tx) => {
    const { inv: now } = await loadInvoice(tx, inv.companyId, inv.invoiceId);
    if (now.status === 'CANCELLED') stop('This invoice is cancelled.');
    // Sending a paid invoice again must not turn it back to unpaid
    await tx.invoice.update({ where: { invoiceId: inv.invoiceId }, data: { sentAt: new Date(), ...(now.status === 'DRAFT' && { status: 'SENT' }) } });
    if (!(await standing(tx, 'INVOICE', inv.invoiceId)).length && ['DRAFT', 'SENT'].includes(now.status)) await postInvoiceTx(tx, inv.companyId, inv.invoiceId, userId);
  });
  return true;
}

// The old dialog sends the total received so far; the accounts need this payment only
async function markPaid(inv, b, userId) {
  if (!(await tracksInvoice(inv))) return null;
  return withCompany(inv.companyId, async (tx) => {
    const { inv: now, total } = await loadInvoice(tx, inv.companyId, inv.invoiceId), posted = (await standing(tx, 'INVOICE', inv.invoiceId)).length > 0;
    if (now.status === 'CANCELLED') stop('This invoice is cancelled.');
    if (!posted && ['PAID', 'PARTIAL'].includes(now.status)) stop('Bring this invoice into the accounts from the Finance Hub first.');
    const tds = paise(b.tdsAmount, 'TDS'), bank = b.paidAmount === undefined || b.paidAmount === null || b.paidAmount === '' ? total - tds : paise(b.paidAmount);
    const addBank = bank - paise(now.paidAmount), addTds = tds ? tds - paise(now.tdsAmount) : 0;
    if (addBank < 0 || addTds < 0) stop('To reduce a recorded payment, reverse it in the Finance Hub.');
    if (!addBank && !addTds) stop('Enter the total received so far, including this payment.');
    const banks = await tx.finBankAccount.findMany({ where: { companyId: inv.companyId, isActive: true }, select: { bankAccountId: true } });
    const bankAccountId = b.bankAccountId || (banks.length === 1 ? banks[0].bankAccountId : stop('Record this payment in the Finance Hub, where you can choose the bank account.'));
    if (!posted) {
      if (now.status === 'DRAFT') await tx.invoice.update({ where: { invoiceId: inv.invoiceId }, data: { status: 'SENT' } });
      await postInvoiceTx(tx, inv.companyId, inv.invoiceId, userId);
    }
    await recordReceiptTx(tx, inv.companyId, inv.invoiceId, { bankAccountId, date: b.paymentDate || new Date(Date.now() + 5.5 * 3600000), bankAmount: addBank / 100, tdsAmount: addTds / 100, method: b.paymentMethod, reference: b.transactionId }, userId);
    const out = await tx.invoice.findUnique({ where: { invoiceId: inv.invoiceId } });
    return { status: out.status, paidAmount: out.paidAmount, tdsAmount: out.tdsAmount || 0 };
  });
}

// data: the columns the old edit form wants to write. Returns false when the accounts are not involved.
async function updateInvoice(inv, data, user) {
  const posted = await isPosted('INVOICE', inv.invoiceId);
  if (!posted && !(await tracksInvoice(inv))) return false;
  await withCompany(inv.companyId, async (tx) => {
    const { inv: now } = await loadInvoice(tx, inv.companyId, inv.invoiceId), next = { ...data };
    // Status follows sending, payment and cancelling, never a plain edit
    if (next.status !== undefined && next.status !== now.status) stop('Use Send, Mark as paid or Cancel to change the status of this invoice.');
    delete next.status;
    if (next.invoiceNumber && next.invoiceNumber !== now.invoiceNumber && await tx.invoice.count({ where: { companyId: inv.companyId, invoiceNumber: next.invoiceNumber } })) stop('This invoice number is already used.');
    const money = ['subtotal', 'totalGst', 'grandTotal'].some((k) => next[k] !== undefined && paise(next[k]) !== paise(now[k])) || (next.invoiceDate && iso(next.invoiceDate) !== iso(now.invoiceDate));
    const [j] = await standing(tx, 'INVOICE', inv.invoiceId);
    if (j && money) {
      if (!isAdmin(user)) stop('This invoice is in the accounts. Ask an admin to change its amount or date.');
      if (await tx.finReceipt.count({ where: { invoiceId: inv.invoiceId, status: 'POSTED' } })) stop('This invoice has payments. Reverse them in the Finance Hub before changing its amount or date.');
      await reverse(tx, j.journalId, { date: j.date, userId: user.userId, reason: 'Invoice edited' });
    }
    await tx.invoice.update({ where: { invoiceId: inv.invoiceId }, data: next });
    if (j && money) {
      await audit(tx, { companyId: inv.companyId, userId: user.userId, action: 'EDIT', entity: 'INVOICE', entityId: inv.invoiceId, before: { taxable: now.subtotal, gst: now.totalGst, date: iso(now.invoiceDate) }, after: { taxable: next.subtotal ?? now.subtotal, gst: next.totalGst ?? now.totalGst, date: iso(next.invoiceDate || now.invoiceDate) } });
      await postInvoiceTx(tx, inv.companyId, inv.invoiceId, user.userId);
    }
  });
  return true;
}

async function cancelInvoice(inv, user, { date, reason = 'Cancelled from the Invoices screen' } = {}) {
  if (!(await isPosted('INVOICE', inv.invoiceId))) return false;
  if (!isAdmin(user)) stop('This invoice is in the accounts. Ask an admin to cancel it.');
  await withCompany(inv.companyId, async (tx) => {
    if (await tx.finReceipt.count({ where: { invoiceId: inv.invoiceId, status: 'POSTED' } })) stop('This invoice has payments. Reverse them in the Finance Hub before cancelling.');
    const [j] = await standing(tx, 'INVOICE', inv.invoiceId);
    if (j) await reverse(tx, j.journalId, { date: date || new Date(Math.max(j.date, day(iso(Date.now() + 5.5 * 3600000)))), userId: user.userId, reason });
    await tx.invoice.update({ where: { invoiceId: inv.invoiceId }, data: { status: 'CANCELLED' } });
    await audit(tx, { companyId: inv.companyId, userId: user.userId, action: 'REVERSE', entity: 'INVOICE', entityId: inv.invoiceId, reason });
  });
  return true;
}

// Who paid an expense is not asked on the old screen, so new ones wait in the Finance
// Hub for that. Once in the accounts, only its notes and labels can change here.
async function guardExpense(companyId, expenseId, data) {
  if (!(await isPosted('EXPENSE', expenseId))) return;
  const e = await prisma.expense.findFirst({ where: { expenseId, companyId } });
  if (!e) return;
  if (!data) stop('This expense is in the accounts. Reverse it in the Finance Hub instead.');
  if (data.status && data.status !== e.status) stop('This expense is in the accounts. Mark it paid or reverse it in the Finance Hub.');
  if (['amount', 'gstAmount'].some((k) => data[k] !== undefined && paise(data[k]) !== paise(e[k])) || (data.date && iso(data.date) !== iso(e.date)))
    stop('This expense is in the accounts. To change its amount or date, reverse it in the Finance Hub and add it again.');
}

module.exports = { sendInvoice, markPaid, updateInvoice, cancelInvoice, guardExpense };
