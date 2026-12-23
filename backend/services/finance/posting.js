'use strict';
// Turns invoices, payments, expenses, transfers and custom entries into ledger postings.
const { FinanceError, paise, nonNegative, positive, rupees, show } = require('./money');
const { day, withCompany, dr, cr, post, reverse, standing, balances, audit } = require('./ledger');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const text = (v) => { const s = String(v ?? '').trim(); return s || null; };
const duplicate = (message) => (err) => { if (err.code === 'P2002') throw new FinanceError(message, 'DUPLICATE'); throw err; };

async function member(tx, memberId) {
  return need(await tx.finMember.findUnique({ where: { memberId: String(memberId) } }), 'Member not found.');
}

// ── Bank accounts and transfers ──────────────────────────────
async function createBankAccount(companyId, b, userId) {
  const opening = paise(b.openingBalance, 'Opening balance'), name = need(text(b.name), 'Bank account name is required.');
  const date = day(b.openingDate, 'Opening date');
  return withCompany(companyId, async (tx) => {
    const acc = await tx.finBankAccount.create({ data: { companyId, name, bankName: text(b.bankName), last4: text(b.last4) } }).catch(duplicate('A bank account with this name already exists.'));
    const bank = { bankAccountId: acc.bankAccountId };
    if (opening) await post(tx, { companyId, date, kind: 'OPENING', sourceType: 'BANK_ACCOUNT', sourceId: acc.bankAccountId, userId, lines: [dr('BANK', opening, bank), cr('CAPITAL', opening)] });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'BANK_ACCOUNT', entityId: acc.bankAccountId, after: { name, opening: rupees(opening) } });
    return acc;
  });
}

async function transfer(companyId, { fromId, toId, amount, date, reference }, userId) {
  const p = positive(amount, 'Amount');
  if (!fromId || !toId || fromId === toId) throw new FinanceError('Choose two different bank accounts.');
  return withCompany(companyId, async (tx) => {
    const have = (await balances(tx, companyId)).bank[fromId] || 0;
    if (p > have) throw new FinanceError(`That account only has ${show(have)}.`);
    const j = await post(tx, { companyId, date, kind: 'TRANSFER', sourceType: 'TRANSFER', sourceId: toId, memo: text(reference), userId, lines: [dr('BANK', p, { bankAccountId: toId }), cr('BANK', p, { bankAccountId: fromId })] });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'TRANSFER', entityId: j.journalId, after: { fromId, toId, amount: rupees(p) } });
    return j;
  });
}

// ── Invoices ─────────────────────────────────────────────────
async function loadInvoice(tx, companyId, invoiceId) {
  const inv = need(await tx.invoice.findFirst({ where: { invoiceId, companyId } }), 'Invoice not found.');
  if (inv.currency !== 'INR') throw new FinanceError('Only INR invoices can be posted.');
  return { inv, taxable: paise(inv.subtotal), gst: paise(inv.totalGst), total: paise(inv.subtotal) + paise(inv.totalGst) };
}

// The old invoice and expense screens can still edit amounts. Refuse to build on a
// posting that no longer matches its record; reversing and posting again fixes it.
async function postedAs(tx, sourceType, sourceId, account, expected) {
  const [j] = await standing(tx, sourceType, sourceId);
  if (!j) return false;
  const lines = await tx.finJournalLine.findMany({ where: { journalId: j.journalId, account } });
  if (Math.abs(lines.reduce((a, l) => a + paise(l.debit) - paise(l.credit), 0)) !== expected)
    throw new FinanceError('The amount was edited after posting. Reverse it and post it again.', 'CHANGED');
  return true;
}

const postInvoice = (companyId, invoiceId, userId) => withCompany(companyId, (tx) => postInvoiceTx(tx, companyId, invoiceId, userId));
async function postInvoiceTx(tx, companyId, invoiceId, userId) {
  const { inv, taxable, gst, total } = await loadInvoice(tx, companyId, invoiceId);
  if (['DRAFT', 'CANCELLED'].includes(inv.status)) throw new FinanceError('Draft and cancelled invoices are not posted.');
  if (total <= 0 || total !== paise(inv.grandTotal)) throw new FinanceError('Invoice total does not equal taxable amount plus GST.');
  if ((await standing(tx, 'INVOICE', invoiceId)).length) throw new FinanceError('This invoice is already posted.', 'DUPLICATE');
  const j = await post(tx, { companyId, date: inv.invoiceDate, kind: 'INVOICE', sourceType: 'INVOICE', sourceId: invoiceId, memo: inv.invoiceNumber, userId, lines: [dr('RECEIVABLE', total), cr('INCOME_PENDING', taxable), cr('GST_OUTPUT', gst)] });
  await audit(tx, { companyId, userId, action: 'POST', entity: 'INVOICE', entityId: invoiceId, after: { taxable: rupees(taxable), gst: rupees(gst) } });
  return j;
}

// For cancelling, or before editing amounts (reverse, edit, post again)
async function reverseInvoice(companyId, invoiceId, { date, reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    await loadInvoice(tx, companyId, invoiceId);
    if (await tx.finReceipt.count({ where: { invoiceId, status: 'POSTED' } })) throw new FinanceError('Reverse the payments on this invoice first.');
    const [j] = await standing(tx, 'INVOICE', invoiceId);
    await reverse(tx, need(j, 'This invoice is not posted.').journalId, { date, userId, reason });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'INVOICE', entityId: invoiceId, reason });
  });
}

const receiptSum = async (tx, invoiceId) => {
  const rows = await tx.finReceipt.findMany({ where: { invoiceId, status: 'POSTED' }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  const add = (k) => rows.reduce((a, r) => a + paise(r[k]), 0);
  return { rows, settled: add('settled'), taxable: add('taxablePart'), tds: add('tdsAmount'), bank: add('bankAmount') };
};

// Keep the columns the existing invoice screens read in step with the receipts
async function syncInvoice(tx, inv, total) {
  const s = await receiptSum(tx, inv.invoiceId), last = s.rows[s.rows.length - 1];
  await tx.invoice.update({ where: { invoiceId: inv.invoiceId }, data: {
    paidAmount: s.rows.length ? s.bank / 100 : null, tdsAmount: s.tds ? s.tds / 100 : null, paidAt: last ? last.date : null,
    paymentMethod: last ? last.method : null, transactionId: last ? last.reference : null,
    status: !s.rows.length ? 'SENT' : s.settled >= total ? 'PAID' : 'PARTIAL',
  } });
}

const recordReceipt = (companyId, invoiceId, b, userId) => withCompany(companyId, (tx) => recordReceiptTx(tx, companyId, invoiceId, b, userId));
async function recordReceiptTx(tx, companyId, invoiceId, b, userId) {
  const bank = nonNegative(b.bankAmount, 'Bank amount'), tds = nonNegative(b.tdsAmount, 'TDS'), charges = nonNegative(b.bankCharges, 'Bank charges');
  const discount = nonNegative(b.discount, 'Discount'), other = nonNegative(b.otherDeductions, 'Other deductions');
  const settled = bank + tds + charges + discount + other;
  if (!settled) throw new FinanceError('Enter the amount received.');
  const date = day(b.date, 'Payment date');
  const { inv, taxable, total } = await loadInvoice(tx, companyId, invoiceId);
  if (!(await postedAs(tx, 'INVOICE', invoiceId, 'RECEIVABLE', total))) throw new FinanceError('Post the invoice before recording a payment.');
  const before = await receiptSum(tx, invoiceId);
  if (settled > total - before.settled) throw new FinanceError(`Only ${show(total - before.settled)} is outstanding on this invoice.`);
  if (before.tds + tds > taxable) throw new FinanceError('TDS is more than the taxable amount.');
  // Taxable part is cumulative, so part payments add up to exactly the invoice's taxable amount
  const taxablePart = Math.round(taxable * (before.settled + settled) / total) - before.taxable;
  const ref = { bankAccountId: need(text(b.bankAccountId), 'Bank account is required.') };
  const j = await post(tx, { companyId, date, kind: 'RECEIPT', sourceType: 'INVOICE_RECEIPT', sourceId: invoiceId, memo: inv.invoiceNumber, userId, lines: [
    dr('BANK', bank, ref), dr('TDS_RECEIVABLE', tds), dr('EXPENSE', charges + discount + other), cr('RECEIVABLE', settled),
    dr('INCOME_PENDING', taxablePart), cr('INCOME', taxablePart),
  ] });
  const r = await tx.finReceipt.create({ data: {
    companyId, invoiceId, date, ...ref, method: text(b.method) || 'BANK', reference: text(b.reference), bankAmount: rupees(bank), tdsAmount: rupees(tds), bankCharges: rupees(charges),
    discount: rupees(discount), otherDeductions: rupees(other), settled: rupees(settled), taxablePart: rupees(taxablePart), tdsSection: tds ? text(b.tdsSection) : null, tdsStatus: tds ? 'PENDING' : null,
    notes: text(b.notes), journalId: j.journalId, createdByUserId: userId || null,
  } }).catch(duplicate('This transaction reference is already recorded.'));
  await syncInvoice(tx, inv, total);
  await audit(tx, { companyId, userId, action: 'CREATE', entity: 'RECEIPT', entityId: r.receiptId, after: { invoiceId, settled: rupees(settled), bank: rupees(bank), tds: rupees(tds) } });
  return r;
}

async function reverseReceipt(companyId, receiptId, { date, reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const r = need(await tx.finReceipt.findFirst({ where: { receiptId, companyId, status: 'POSTED' } }), 'Payment not found.');
    // The split of later payments was worked out on top of this one
    const later = await tx.finReceipt.count({ where: { invoiceId: r.invoiceId, status: 'POSTED', createdAt: { gt: r.createdAt } } });
    if (later) throw new FinanceError('Reverse the newer payments on this invoice first.');
    await reverse(tx, r.journalId, { date, userId, reason });
    await tx.finReceipt.update({ where: { receiptId }, data: { status: 'REVERSED' } });
    const { inv, total } = await loadInvoice(tx, companyId, r.invoiceId);
    await syncInvoice(tx, inv, total);
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'RECEIPT', entityId: receiptId, reason });
  });
}

// ── Expenses ─────────────────────────────────────────────────
// In the expenses table `amount` is before GST and `gstAmount` is on top of it.
const expenseParts = (e, itc) => {
  const base = paise(e.amount), gst = paise(e.gstAmount);
  return { cost: itc ? base : base + gst, input: itc ? gst : 0, bill: base + gst };
};

// paidByMemberId: a member paid personally. bankAccountId: the company paid. Neither: still to pay.
const postExpense = (companyId, expenseId, b, userId) => withCompany(companyId, (tx) => postExpenseTx(tx, companyId, expenseId, b, userId));
async function postExpenseTx(tx, companyId, expenseId, b, userId) {
  const e = need(await tx.expense.findFirst({ where: { expenseId, companyId } }), 'Expense not found.');
  if (e.status === 'CANCELLED') throw new FinanceError('This expense is cancelled.');
  if ((await standing(tx, 'EXPENSE', expenseId)).length) throw new FinanceError('This expense is already posted.', 'DUPLICATE');
  if (b.paidByMemberId && b.bankAccountId) throw new FinanceError('Choose either a member or a bank account, not both.');
  if (b.paidByMemberId) await member(tx, b.paidByMemberId);
  const itc = !!b.itcEligible, { cost, input, bill } = expenseParts(e, itc), paid = !!(b.paidByMemberId || b.bankAccountId);
  if (bill <= 0) throw new FinanceError('Expense amount must be more than zero.');
  const paidOn = paid ? day(b.paidOn || e.date, 'Payment date') : null;
  const detail = { companyId, vendor: text(b.vendor), vendorInvoiceNo: text(b.vendorInvoiceNo), itcEligible: itc, paidByMemberId: b.paidByMemberId || null, bankAccountId: b.bankAccountId || null, status: paid ? 'PAID' : 'PENDING', paidOn, customValues: b.customValues || {} };
  await tx.finExpenseDetail.upsert({ where: { expenseId }, create: { expenseId, ...detail }, update: detail }).catch(duplicate('This vendor bill is already recorded.'));
  const other = b.paidByMemberId ? cr('MEMBER_REIMBURSEMENT', bill, { memberId: b.paidByMemberId }) : b.bankAccountId ? cr('BANK', bill, { bankAccountId: b.bankAccountId }) : cr('PAYABLE', bill);
  const j = await post(tx, { companyId, date: paidOn || e.date, kind: 'EXPENSE', sourceType: 'EXPENSE', sourceId: expenseId, memo: e.description, userId, lines: [dr(paid ? 'EXPENSE' : 'EXPENSE_PENDING', cost), dr('GST_INPUT', input), other] });
  await tx.expense.update({ where: { expenseId }, data: { status: paid ? 'PAID' : 'PENDING' } });
  await audit(tx, { companyId, userId, action: 'POST', entity: 'EXPENSE', entityId: expenseId, after: { cost: rupees(cost), input: rupees(input), paidByMemberId: detail.paidByMemberId } });
  return j;
}

async function payExpense(companyId, expenseId, b, userId) {
  return withCompany(companyId, async (tx) => {
    const d = need(await tx.finExpenseDetail.findFirst({ where: { expenseId, companyId, status: 'PENDING' }, include: { expense: true } }), 'No unpaid bill found.');
    if (!b.paidByMemberId === !b.bankAccountId) throw new FinanceError('Choose who paid: a member or a bank account.');
    if (b.paidByMemberId) await member(tx, b.paidByMemberId);
    const { cost, bill } = expenseParts(d.expense, d.itcEligible), paidOn = day(b.paidOn, 'Payment date');
    await postedAs(tx, 'EXPENSE', expenseId, 'PAYABLE', bill);
    const j = await post(tx, { companyId, date: paidOn, kind: 'EXPENSE_PAYMENT', sourceType: 'EXPENSE', sourceId: expenseId, memo: d.expense.description, userId, lines: [
      dr('PAYABLE', bill), b.paidByMemberId ? cr('MEMBER_REIMBURSEMENT', bill, { memberId: b.paidByMemberId }) : cr('BANK', bill, { bankAccountId: b.bankAccountId }),
      dr('EXPENSE', cost), cr('EXPENSE_PENDING', cost),
    ] });
    await tx.finExpenseDetail.update({ where: { expenseId }, data: { status: 'PAID', paidOn, paidByMemberId: b.paidByMemberId || null, bankAccountId: b.bankAccountId || null } });
    await tx.expense.update({ where: { expenseId }, data: { status: 'PAID' } });
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'EXPENSE', entityId: expenseId, after: { bill: rupees(bill) } });
    return j;
  });
}

async function reverseExpense(companyId, expenseId, { date, reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const d = need(await tx.finExpenseDetail.findFirst({ where: { expenseId, companyId, status: { not: 'REVERSED' } } }), 'Expense not found.');
    for (const j of (await standing(tx, 'EXPENSE', expenseId)).reverse()) await reverse(tx, j.journalId, { date, userId, reason });
    if (d.paidByMemberId && ((await balances(tx, companyId)).reimbursement[d.paidByMemberId] || 0) < 0) throw new FinanceError('This expense was already reimbursed. Reverse the reimbursement first.');
    await tx.finExpenseDetail.update({ where: { expenseId }, data: { status: 'REVERSED' } });
    await tx.expense.update({ where: { expenseId }, data: { status: 'CANCELLED' } });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'EXPENSE', entityId: expenseId, reason });
  });
}

// ── Custom entries ───────────────────────────────────────────
function entryLines(treatment, up, p, { bankAccountId, memberId }) {
  const s = up ? p : -p, bank = { bankAccountId }, who = { memberId };
  switch (treatment) {
    case 'INCOME':  return bankAccountId ? [dr('BANK', p, bank), cr('INCOME', p)] : [dr('RECEIVABLE', p), cr('INCOME_PENDING', p)];
    case 'EXPENSE': return memberId ? [dr('EXPENSE', p), cr('MEMBER_REIMBURSEMENT', p, who)] : bankAccountId ? [dr('EXPENSE', p), cr('BANK', p, bank)] : [dr('EXPENSE_PENDING', p), cr('PAYABLE', p)];
    case 'GST':     return [dr('ADJUSTMENT', s), cr('GST_OUTPUT', s)];                 // INCREASE = more GST to pay
    case 'TDS':     return [dr('TDS_RECEIVABLE', s), cr('ADJUSTMENT', s)];             // INCREASE = more credit
    case 'OWED':    return [dr('ADJUSTMENT', s), cr('MEMBER_REIMBURSEMENT', s, who)];  // INCREASE = company owes more
    case 'CAPITAL': return [dr('BANK', s, bank), cr('CAPITAL', s)];                    // owner money in or out
    default: throw new FinanceError('Choose how this entry should be treated.');
  }
}

async function createEntry(companyId, b, userId) {
  const name = need(text(b.name), 'Entry name is required.'), treatment = String(b.treatment || ''), direction = b.direction === 'DECREASE' ? 'DECREASE' : 'INCREASE';
  if (direction === 'DECREASE' && ['INCOME', 'EXPENSE'].includes(treatment)) throw new FinanceError('Use the opposite treatment, or reverse the original entry.');
  const hasPercent = b.percent !== undefined && b.percent !== null && b.percent !== '';
  const base = hasPercent ? positive(b.baseAmount, 'Base amount') : null;
  if (hasPercent && !(Number(b.percent) > 0 && Number(b.percent) <= 100)) throw new FinanceError('Percentage must be between 0 and 100.');
  const p = hasPercent ? Math.round(base * Number(b.percent) / 100) : positive(b.amount, 'Amount');
  if (treatment === 'OWED') need(b.memberId, 'Choose the member.');
  if (treatment === 'CAPITAL') need(b.bankAccountId, 'Choose the bank account.');
  if (treatment === 'EXPENSE' && b.memberId && b.bankAccountId) throw new FinanceError('Choose either a member or a bank account, not both.');
  const lines = entryLines(treatment, direction === 'INCREASE', p, b), date = day(b.date);
  const pending = ['INCOME', 'EXPENSE'].includes(treatment) && !b.bankAccountId && !(treatment === 'EXPENSE' && b.memberId);
  return withCompany(companyId, async (tx) => {
    if (b.memberId) await member(tx, b.memberId);
    const e = await tx.finEntry.create({ data: {
      companyId, name, type: text(b.type) || 'Other', category: text(b.category), treatment, direction, baseAmount: base === null ? null : rupees(base), percent: hasPercent ? Number(b.percent) : null, amount: rupees(p), date,
      status: pending ? 'PENDING' : 'PAID', bankAccountId: b.bankAccountId || null, memberId: b.memberId || null, description: text(b.description), customValues: b.customValues || {}, createdByUserId: userId || null,
    } });
    await post(tx, { companyId, date, kind: 'ENTRY', sourceType: 'ENTRY', sourceId: e.entryId, memo: name, userId, lines });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'ENTRY', entityId: e.entryId, after: { name, treatment, direction, amount: rupees(p) }, reason: text(b.description) });
    return e;
  });
}

async function settleEntry(companyId, entryId, { bankAccountId, date }, userId) {
  return withCompany(companyId, async (tx) => {
    const e = need(await tx.finEntry.findFirst({ where: { entryId, companyId, status: 'PENDING' } }), 'No pending entry found.');
    const p = paise(e.amount), bank = { bankAccountId: need(bankAccountId, 'Choose the bank account.') };
    await post(tx, { companyId, date, kind: 'ENTRY_PAYMENT', sourceType: 'ENTRY', sourceId: entryId, memo: e.name, userId, lines: e.treatment === 'INCOME'
      ? [dr('BANK', p, bank), cr('RECEIVABLE', p), dr('INCOME_PENDING', p), cr('INCOME', p)]
      : [dr('PAYABLE', p), cr('BANK', p, bank), dr('EXPENSE', p), cr('EXPENSE_PENDING', p)] });
    await tx.finEntry.update({ where: { entryId }, data: { status: 'PAID', bankAccountId } });
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'ENTRY', entityId: entryId });
  });
}

async function reverseEntry(companyId, entryId, { date, reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const e = need(await tx.finEntry.findFirst({ where: { entryId, companyId, status: { not: 'REVERSED' } } }), 'Entry not found.');
    for (const j of (await standing(tx, 'ENTRY', entryId)).reverse()) await reverse(tx, j.journalId, { date, userId, reason });
    if (e.memberId && ((await balances(tx, companyId)).reimbursement[e.memberId] || 0) < 0) throw new FinanceError('This amount was already reimbursed. Reverse the reimbursement first.');
    await tx.finEntry.update({ where: { entryId }, data: { status: 'REVERSED' } });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'ENTRY', entityId: entryId, reason });
  });
}

// ── GST ──────────────────────────────────────────────────────
async function payGst(companyId, { year, month, amount, bankAccountId, date, reference }, userId) {
  const p = positive(amount, 'Amount'), key = { companyId, year: Number(year), month: Number(month) };
  if (!(key.month >= 1 && key.month <= 12 && key.year >= 2017 && key.year <= 2100)) throw new FinanceError('Choose the GST month.');
  need(bankAccountId, 'Bank account is required.');
  return withCompany(companyId, async (tx) => {
    const t = (await balances(tx, companyId)).total, due = -(t.GST_OUTPUT + t.GST_INPUT + t.GST_PAID);
    if (p > due) throw new FinanceError(`Only ${show(Math.max(due, 0))} GST is due.`);
    const period = await tx.finGstPeriod.upsert({ where: { companyId_year_month: key }, create: key, update: {} });
    const j = await post(tx, { companyId, date, kind: 'GST_PAYMENT', sourceType: 'GST_PERIOD', sourceId: period.periodId, memo: text(reference), userId, lines: [dr('GST_PAID', p), cr('BANK', p, { bankAccountId })] });
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'GST_PERIOD', entityId: period.periodId, after: { amount: rupees(p) } });
    return j;
  });
}

module.exports = { loadInvoice, postInvoiceTx, recordReceiptTx, postExpenseTx, createBankAccount, transfer, postInvoice, reverseInvoice, recordReceipt, reverseReceipt, postExpense, payExpense, reverseExpense, createEntry, settleEntry, reverseEntry, payGst };
