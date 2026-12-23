'use strict';
// Turns invoices, payments, expenses, transfers and custom entries into ledger postings.
const { FinanceError, paise, nonNegative, positive, rupees, show } = require('./money');
const { day, withCompany, dr, cr, post, reverse, standing, balances, audit } = require('./ledger');
const { gstTypeOf } = require('./hub');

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

// The real bank balance on `date`, typed in by hand. The part the entries do not explain is
// kept as the opening balance, so later entries move on from the real figure. Entering
// it again replaces the earlier one, and profit and GST are never touched.
async function setBankBalance(companyId, { balance, date }, userId) {
  need(text(balance), 'Enter the bank balance.');
  const real = nonNegative(balance, 'Bank balance');
  return withCompany(companyId, async (tx) => {
    const start = need((await tx.finSettings.findUnique({ where: { companyId } }))?.startDate, 'Set the accounts start date first.');
    const acc = need(await tx.finBankAccount.findFirst({ where: { companyId }, orderBy: { createdAt: 'asc' } }), 'Set the accounts start date first.');
    const old = (await standing(tx, 'BANK_BALANCE', companyId))[0], before = (await balances(tx, companyId, { to: date })).total.BANK;
    if (old) await reverse(tx, old.journalId, { date: old.date, userId, reason: 'Bank balance entered again' });
    const gap = real - (await balances(tx, companyId, { to: date })).total.BANK;
    if (gap) await post(tx, { companyId, date: start, kind: 'OPENING', sourceType: 'BANK_BALANCE', sourceId: companyId, memo: 'Bank balance entered', userId, lines: [dr('BANK', gap, { bankAccountId: acc.bankAccountId }), cr('CAPITAL', gap)] });
    await audit(tx, { companyId, userId, action: 'UPDATE', entity: 'BANK_BALANCE', entityId: companyId, before: { bank: rupees(before) }, after: { bank: rupees(real), date } });
    return { balance: rupees(real) };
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
// The CRM's invoice is only read when it is picked. Its bill is copied then, and from
// that point the hub works from the copy; it never writes to the CRM's invoice.
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const billOf = (i) => ({ invoiceNumber: i.invoiceNumber, clientName: i.clientName, clientGst: i.clientGst, invoiceDate: iso(i.invoiceDate), dueDate: iso(i.dueDate), subtotal: i.subtotal, totalGst: i.totalGst, grandTotal: i.grandTotal, description: i.items?.[0]?.description || '' });

async function loadInvoice(tx, companyId, invoiceId) {
  const row = need(await tx.invoice.findFirst({ where: { invoiceId, companyId }, include: { finDetail: true } }), 'Invoice not found.');
  const inv = row.finDetail?.bill && (await standing(tx, 'INVOICE', invoiceId)).length ? { ...row, ...row.finDetail.bill } : row;
  if (inv.currency !== 'INR') throw new FinanceError('Only INR invoices can be posted.');
  return { inv, taxable: paise(inv.subtotal), gst: paise(inv.totalGst), total: paise(inv.subtotal) + paise(inv.totalGst) };
}

// A posting must match the record it was made from
async function postedAs(tx, sourceType, sourceId, account, expected) {
  const [j] = await standing(tx, sourceType, sourceId);
  if (!j) return false;
  const lines = await tx.finJournalLine.findMany({ where: { journalId: j.journalId, account } });
  if (Math.abs(lines.reduce((a, l) => a + paise(l.debit) - paise(l.credit), 0)) !== expected)
    throw new FinanceError('The amount does not match what was posted. Remove it and add it again.', 'CHANGED');
  return true;
}

const postInvoice = (companyId, invoiceId, userId) => withCompany(companyId, (tx) => postInvoiceTx(tx, companyId, invoiceId, userId));
async function postInvoiceTx(tx, companyId, invoiceId, userId) {
  const { inv, taxable, gst, total } = await loadInvoice(tx, companyId, invoiceId);
  if (['DRAFT', 'CANCELLED'].includes(inv.status)) throw new FinanceError('Draft and cancelled invoices are not posted.');
  if (!inv.inFinance) throw new FinanceError('This invoice is not assigned to Finance. Assign it on the CRM Invoices page first.');
  // Money settled before the start date is outside these accounts; an unpaid older bill is still owed
  const start = (await tx.finSettings.findUnique({ where: { companyId }, select: { startDate: true } }))?.startDate;
  if (start && inv.status === 'PAID' && day(iso(inv.invoiceDate)) < start) throw new FinanceError(`This invoice was paid and is dated before the accounts start on ${iso(start)}, so it is not counted in Finance.`);
  if (total <= 0 || total !== paise(inv.grandTotal)) throw new FinanceError('Invoice total does not equal taxable amount plus GST.');
  if ((await standing(tx, 'INVOICE', invoiceId)).length) throw new FinanceError('This invoice is already posted.', 'DUPLICATE');
  const co = await tx.company.findUnique({ where: { companyId }, select: { gst: true } }), copy = { gstType: gstTypeOf({ ...inv, finDetail: null }, co.gst), bill: billOf(inv) };
  await tx.finInvoiceDetail.upsert({ where: { invoiceId }, create: { invoiceId, companyId, ...copy }, update: copy });
  const j = await post(tx, { companyId, date: inv.finDetail?.bill ? await undoDate(tx, companyId, day(iso(inv.invoiceDate))) : inv.invoiceDate, kind: 'INVOICE', sourceType: 'INVOICE', sourceId: invoiceId, memo: inv.invoiceNumber, userId, lines: [dr('RECEIVABLE', total), cr('INCOME_PENDING', taxable), cr('GST_OUTPUT', gst)] });
  await audit(tx, { companyId, userId, action: 'POST', entity: 'INVOICE', entityId: invoiceId, after: { taxable: rupees(taxable), gst: rupees(gst) } });
  const was = inv.finDetail?.bill, sameBill = !!was && paise(was.subtotal) === taxable && paise(was.totalGst) === gst;
  return { ...j, ...(await restoreReceipts(tx, companyId, invoiceId, sameBill, userId)) };
}

// Undoing something, or bringing it back, belongs on its own date, so the months stay
// right. Once that month's GST is filed or its profit distributed, today's date is used.
async function undoDate(tx, companyId, date) {
  const d = new Date(date), now = new Date(Math.max(d, day(iso(Date.now() + 5.5 * 3600000))));
  const filed = await tx.finGstPeriod.count({ where: { companyId, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, filingStatus: 'FILED' } });
  return filed || await tx.finDistribution.count({ where: { companyId, status: 'FINAL', upTo: { gte: d } } }) ? now : d;
}

// Takes an invoice out of the hub, together with its payments. They are kept as REMOVED
// and come back when the same bill is added again.
async function reverseInvoice(companyId, invoiceId, { reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const [j] = await standing(tx, 'INVOICE', invoiceId);
    need(j, 'This invoice is not in the accounts.');
    for (const r of await tx.finReceipt.findMany({ where: { invoiceId, status: 'POSTED' }, orderBy: { createdAt: 'desc' } })) {
      const { date } = await tx.finJournal.findUnique({ where: { journalId: r.journalId } });
      await reverse(tx, r.journalId, { date: await undoDate(tx, companyId, date), userId, reason });
      await tx.finReceipt.update({ where: { receiptId: r.receiptId }, data: { status: 'REMOVED' } });
      await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'RECEIPT', entityId: r.receiptId, reason });
    }
    await reverse(tx, j.journalId, { date: await undoDate(tx, companyId, j.date), userId, reason });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'INVOICE', entityId: invoiceId, reason });
  });
}

// Payments that left with the invoice come back with it, unless the bill has changed since
async function restoreReceipts(tx, companyId, invoiceId, sameBill, userId) {
  const gone = await tx.finReceipt.findMany({ where: { invoiceId, status: 'REMOVED' }, orderBy: { createdAt: 'asc' } });
  if (gone.length) await tx.finReceipt.updateMany({ where: { invoiceId, status: 'REMOVED' }, data: { status: 'REVERSED' } });
  if (!sameBill) return { restored: 0, dropped: gone.length };
  for (const g of gone) {
    const r = await recordReceiptTx(tx, companyId, invoiceId, { ...g, gstAmount: rupees(paise(g.settled) - paise(g.taxablePart)) }, userId, await undoDate(tx, companyId, g.date));
    await tx.finReceipt.update({ where: { receiptId: r.receiptId }, data: { tdsCertificate: g.tdsCertificate, tdsStatus: g.tdsStatus } });
    await tx.finAttachment.updateMany({ where: { entityType: 'RECEIPT', entityId: g.receiptId }, data: { entityId: r.receiptId } });
  }
  return { restored: gone.length, dropped: 0 };
}

const receiptSum = async (tx, invoiceId) => {
  const rows = await tx.finReceipt.findMany({ where: { invoiceId, status: 'POSTED' }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  const add = (k) => rows.reduce((a, r) => a + paise(r[k]), 0);
  return { rows, settled: add('settled'), taxable: add('taxablePart'), tds: add('tdsAmount'), bank: add('bankAmount') };
};

const recordReceipt = (companyId, invoiceId, b, userId) => withCompany(companyId, (tx) => recordReceiptTx(tx, companyId, invoiceId, b, userId));
async function recordReceiptTx(tx, companyId, invoiceId, b, userId, ledgerDate) {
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
  // unless the GST in this payment was given. Together the payments must match the bill.
  const gstLeft = total - taxable - (before.settled - before.taxable), low = Math.max(0, settled - (taxable - before.taxable)), high = Math.min(settled, gstLeft);
  const given = b.gstAmount !== undefined && b.gstAmount !== null && b.gstAmount !== '', share = settled - (Math.round(taxable * (before.settled + settled) / total) - before.taxable);
  const gst = given ? nonNegative(b.gstAmount, 'GST') : Math.min(high, Math.max(low, share));
  if (gst < low || gst > high) throw new FinanceError(low === high ? `The GST in this payment must be ${show(low)} to match the invoice.` : `The GST in this payment must be between ${show(low)} and ${show(high)}.`);
  const taxablePart = settled - gst;
  const ref = { bankAccountId: need(text(b.bankAccountId), 'Bank account is required.') };
  const j = await post(tx, { companyId, date: ledgerDate || date, kind: 'RECEIPT', sourceType: 'INVOICE_RECEIPT', sourceId: invoiceId, memo: inv.invoiceNumber, userId, lines: [
    dr('BANK', bank, ref), dr('TDS_RECEIVABLE', tds), dr('EXPENSE', charges + discount + other), cr('RECEIVABLE', settled),
    dr('INCOME_PENDING', taxablePart), cr('INCOME', taxablePart),
  ] });
  const r = await tx.finReceipt.create({ data: {
    companyId, invoiceId, date, ...ref, method: text(b.method) || 'BANK', reference: text(b.reference), bankAmount: rupees(bank), tdsAmount: rupees(tds), bankCharges: rupees(charges),
    discount: rupees(discount), otherDeductions: rupees(other), settled: rupees(settled), taxablePart: rupees(taxablePart), tdsSection: tds ? text(b.tdsSection) : null, tdsStatus: tds ? 'PENDING' : null,
    notes: text(b.notes), journalId: j.journalId, createdByUserId: userId || null,
  } }).catch(duplicate('This transaction reference is already recorded.'));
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
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'RECEIPT', entityId: receiptId, reason });
  });
}

// ── Expenses ─────────────────────────────────────────────────
// In the hub's expenses `amount` is before GST and `gstAmount` is on top of it.
const expenseParts = (e, itc) => {
  const base = paise(e.amount), gst = paise(e.gstAmount);
  return { cost: itc ? base : base + gst, input: itc ? gst : 0, bill: base + gst };
};

// paidByMemberId: a member paid personally. bankAccountId: the company paid. Neither: still to pay.
const postExpense = (companyId, expenseId, b, userId) => withCompany(companyId, (tx) => postExpenseTx(tx, companyId, expenseId, b, userId));
async function postExpenseTx(tx, companyId, expenseId, b, userId, ledgerDate) {
  const e = need(await tx.finExpense.findFirst({ where: { expenseId, companyId } }), 'Expense not found.');
  if ((await standing(tx, 'EXPENSE', expenseId)).length) throw new FinanceError('This expense is already posted.', 'DUPLICATE');
  if (b.paidByMemberId && b.bankAccountId) throw new FinanceError('Choose either a member or a bank account, not both.');
  if (b.paidByMemberId) await member(tx, b.paidByMemberId);
  const itc = !!b.itcEligible, { cost, input, bill } = expenseParts(e, itc), paid = !!(b.paidByMemberId || b.bankAccountId);
  if (bill <= 0) throw new FinanceError('Expense amount must be more than zero.');
  const paidOn = paid ? day(b.paidOn || e.date, 'Payment date') : null;
  const detail = { companyId, vendor: text(b.vendor), vendorInvoiceNo: text(b.vendorInvoiceNo), itcEligible: itc, paidByMemberId: b.paidByMemberId || null, bankAccountId: b.bankAccountId || null, status: paid ? 'PAID' : 'PENDING', paidOn, customValues: b.customValues || {} };
  await tx.finExpenseDetail.upsert({ where: { expenseId }, create: { expenseId, ...detail }, update: detail }).catch(duplicate('This vendor bill is already recorded.'));
  const other = b.paidByMemberId ? cr('MEMBER_REIMBURSEMENT', bill, { memberId: b.paidByMemberId }) : b.bankAccountId ? cr('BANK', bill, { bankAccountId: b.bankAccountId }) : cr('PAYABLE', bill);
  const j = await post(tx, { companyId, date: ledgerDate || paidOn || e.date, kind: 'EXPENSE', sourceType: 'EXPENSE', sourceId: expenseId, memo: e.description, userId, lines: [dr(paid ? 'EXPENSE' : 'EXPENSE_PENDING', cost), dr('GST_INPUT', input), other] });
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
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'EXPENSE', entityId: expenseId, after: { bill: rupees(bill) } });
    return j;
  });
}

// Corrects a paid expense. The accounts only change when the amount or date does: the old
// posting is reversed and the right one posted, so the history stays.
async function editExpense(companyId, expenseId, b, userId) {
  const category = need(text(b.category), 'Choose what the expense was for.'), description = need(text(b.description), 'Description is required.');
  const amount = positive(b.amount, 'Amount'), date = day(b.date, 'Expense date');
  return withCompany(companyId, async (tx) => {
    const d = need(await tx.finExpenseDetail.findFirst({ where: { expenseId, companyId, status: 'PAID' }, include: { expense: true } }), 'Expense not found. It may have been reversed.');
    const e = d.expense, moved = paise(e.amount) !== amount || iso(d.paidOn || e.date) !== iso(date), customValues = b.customValues || d.customValues;
    if (moved && paise(e.gstAmount)) throw new FinanceError('This expense has GST. Reverse it and add it again.');
    if (moved && d.paidByMemberId) throw new FinanceError('A member paid this expense. Reverse it and add it again.');
    await tx.finExpense.update({ where: { expenseId }, data: { category, description, ...(moved && { amount: rupees(amount), date }) } });
    if (moved) {
      for (const j of (await standing(tx, 'EXPENSE', expenseId)).reverse()) await reverse(tx, j.journalId, { date: await undoDate(tx, companyId, j.date), userId, reason: 'Expense edited' });
      await postExpenseTx(tx, companyId, expenseId, { ...d, paidOn: date, customValues }, userId, await undoDate(tx, companyId, date));
    } else await tx.finExpenseDetail.update({ where: { expenseId }, data: { customValues } });
    await audit(tx, { companyId, userId, action: 'UPDATE', entity: 'EXPENSE', entityId: expenseId, before: { category: e.category, description: e.description, amount: Number(e.amount), date: iso(e.date) }, after: { category, description, amount: rupees(amount), date: iso(date) } });
  });
}

async function reverseExpense(companyId, expenseId, { date, reason }, userId) {
  need(text(reason), 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const d = need(await tx.finExpenseDetail.findFirst({ where: { expenseId, companyId, status: { not: 'REVERSED' } } }), 'Expense not found.');
    for (const j of (await standing(tx, 'EXPENSE', expenseId)).reverse()) await reverse(tx, j.journalId, { date, userId, reason });
    if (d.paidByMemberId && ((await balances(tx, companyId)).reimbursement[d.paidByMemberId] || 0) < 0) throw new FinanceError('This expense was already reimbursed. Reverse the reimbursement first.');
    await tx.finExpenseDetail.update({ where: { expenseId }, data: { status: 'REVERSED' } });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'EXPENSE', entityId: expenseId, reason });
  });
}

// ── Custom entries ───────────────────────────────────────────
function entryLines(treatment, up, p, { bankAccountId, memberId }, gst = 0, tds = 0) {
  const s = up ? p : -p, bank = { bankAccountId }, who = { memberId };
  switch (treatment) {
    case 'INCOME':  return [dr('TDS_RECEIVABLE', tds), bankAccountId ? dr('BANK', p + gst - tds, bank) : dr('RECEIVABLE', p + gst), cr(bankAccountId ? 'INCOME' : 'INCOME_PENDING', p), cr('GST_OUTPUT', gst)];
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
  const gst = nonNegative(b.gstAmount, 'GST'), tds = nonNegative(b.tdsAmount, 'TDS');
  if (gst && treatment !== 'INCOME') throw new FinanceError('GST can only be added to income.');
  if (tds && (treatment !== 'INCOME' || !b.bankAccountId)) throw new FinanceError('TDS can only be added to income that has come in.');
  if (tds > p) throw new FinanceError('TDS is more than the amount before GST.');
  if (treatment === 'OWED') need(b.memberId, 'Choose the member.');
  if (treatment === 'CAPITAL') need(b.bankAccountId, 'Choose the bank account.');
  if (treatment === 'EXPENSE' && b.memberId && b.bankAccountId) throw new FinanceError('Choose either a member or a bank account, not both.');
  const lines = entryLines(treatment, direction === 'INCREASE', p, b, gst, tds), date = day(b.date);
  const pending = ['INCOME', 'EXPENSE'].includes(treatment) && !b.bankAccountId && !(treatment === 'EXPENSE' && b.memberId);
  return withCompany(companyId, async (tx) => {
    if (b.memberId) await member(tx, b.memberId);
    const e = await tx.finEntry.create({ data: {
      companyId, name, type: text(b.type) || 'Other', category: text(b.category), treatment, direction, baseAmount: base === null ? null : rupees(base), percent: hasPercent ? Number(b.percent) : null, amount: rupees(p), gstAmount: rupees(gst), tdsAmount: rupees(tds), date,
      status: pending ? 'PENDING' : 'PAID', bankAccountId: b.bankAccountId || null, memberId: b.memberId || null, description: text(b.description), customValues: b.customValues || {}, createdByUserId: userId || null,
    } });
    await post(tx, { companyId, date, kind: 'ENTRY', sourceType: 'ENTRY', sourceId: e.entryId, memo: name, userId, lines });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'ENTRY', entityId: e.entryId, after: { name, treatment, direction, amount: rupees(p), gst: rupees(gst), tds: rupees(tds) }, reason: text(b.description) });
    return e;
  });
}

async function settleEntry(companyId, entryId, { bankAccountId, date }, userId) {
  return withCompany(companyId, async (tx) => {
    const e = need(await tx.finEntry.findFirst({ where: { entryId, companyId, status: 'PENDING' } }), 'No pending entry found.');
    const p = paise(e.amount), all = p + paise(e.gstAmount), bank = { bankAccountId: need(bankAccountId, 'Choose the bank account.') };
    await post(tx, { companyId, date, kind: 'ENTRY_PAYMENT', sourceType: 'ENTRY', sourceId: entryId, memo: e.name, userId, lines: e.treatment === 'INCOME'
      ? [dr('BANK', all, bank), cr('RECEIVABLE', all), dr('INCOME_PENDING', p), cr('INCOME', p)]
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

module.exports = { postInvoiceTx, postExpenseTx, createBankAccount, setBankBalance, transfer, postInvoice, reverseInvoice, recordReceipt, reverseReceipt, postExpense, payExpense, editExpense, reverseExpense, createEntry, settleEntry, reverseEntry, payGst };
