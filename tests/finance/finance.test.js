'use strict';
if (!process.env.FINANCE_TEST_DB) throw new Error('Run with: npm run test:finance (uses a throwaway database)');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../../backend/lib/prisma');
const { split, invoiceTotals, paise } = require('../../backend/services/finance/money');
const P = require('../../backend/services/finance/posting');
const F = require('../../backend/services/finance/profit');
const { post, dr, cr, withCompany } = require('../../backend/services/finance/ledger');

after(() => prisma.$disconnect());
const U = null, D = '2026-04-10', LATER = '2026-12-23', R = (n) => n * 100;
let n = 0;
const pos = (c, range) => F.position(prisma, c.id, range);
const fails = (promise, pattern) => assert.rejects(promise, (e) => { assert.match(e.message, pattern); return true; });

async function company({ opening = 0, reserve, policy, shares = [30, 35, 35], from = '2026-04-01' } = {}) {
  const k = ++n;
  const co = await prisma.company.create({ data: { name: `Co ${k}`, slug: `co-${k}`, apiKey: `k${k}`, apiSecret: 's' } });
  const c = { id: co.companyId };
  if (reserve !== undefined || policy) await prisma.finSettings.create({ data: { companyId: c.id, ...(reserve !== undefined && { minReserve: reserve }), ...(policy && { reservePolicy: policy }) } });
  c.bank = (await P.createBankAccount(c.id, { name: 'HDFC', openingBalance: opening, openingDate: '2026-04-01' }, U)).bankAccountId;
  c.y = (await prisma.finMember.create({ data: { name: `Yuvraj ${k}` } })).memberId;
  c.s = (await prisma.finMember.create({ data: { name: `Sagar ${k}` } })).memberId;
  if (shares) await F.setShares(c.id, { effectiveFrom: from, shares: [{ memberId: null, percent: shares[0] }, { memberId: c.y, percent: shares[1] }, { memberId: c.s, percent: shares[2] }] }, U);
  return c;
}
async function invoice(c, taxable, { gst = 18, date = D, posted = true, status = 'SENT' } = {}) {
  const tax = taxable * gst / 100;
  const i = await prisma.invoice.create({ data: { companyId: c.id, invoiceNumber: `INV-${++n}`, clientName: 'Client', inFinance: true, items: [], subtotal: taxable, totalGst: tax, grandTotal: taxable + tax, invoiceDate: new Date(date), dueDate: new Date(LATER), status } });
  if (posted) await P.postInvoice(c.id, i.invoiceId, U);
  return i;
}
const receive = (c, i, b) => P.recordReceipt(c.id, i.invoiceId, { date: D, bankAccountId: c.bank, ...b }, U);
async function expense(c, amount, { gst = 0, date = D, ...detail } = {}) {
  const e = await prisma.finExpense.create({ data: { companyId: c.id, date: new Date(date), category: 'OTHER', description: 'Expense', amount, gstAmount: gst } });
  await P.postExpense(c.id, e.expenseId, 'pending' in detail ? {} : { bankAccountId: detail.paidByMemberId ? undefined : c.bank, ...detail }, U);
  return e;
}
const earn = async (c, amount, o = {}) => { const i = await invoice(c, amount, { gst: 0, ...o }); await receive(c, i, { bankAmount: amount, date: o.date || D }); return i; };

test('money: exact splits and rounding', () => {
  assert.deepEqual(split(R(150000), [30, 35, 35]), [R(45000), R(52500), R(52500)]);
  assert.deepEqual(split(100, [33.333, 33.333, 33.334]).reduce((a, b) => a + b), 100);
  assert.throws(() => split(100, [30, 35, 34]), /100%/);
  assert.equal(paise('1.005'), 101);
  assert.throws(() => paise('abc'), /valid/);
});

test('invoice totals: inclusive, exclusive, exempt, custom rate, override', () => {
  const ex = invoiceTotals({ amount: 50000, gstPercent: 18, tdsPercent: 10 });
  assert.deepEqual([ex.taxable, ex.cgst, ex.sgst, ex.total, ex.tds, ex.expected], [50000, 4500, 4500, 59000, 5000, 54000].map(R));
  const inc = invoiceTotals({ amount: 59000, inclusive: true, gstPercent: 18, gstType: 'IGST', tdsPercent: 10 });
  assert.deepEqual([inc.taxable, inc.igst, inc.total, inc.expected], [50000, 9000, 59000, 54000].map(R));
  for (const amount of [999.99, 100.01, 1]) assert.equal(invoiceTotals({ amount, inclusive: true, gstPercent: 18 }).total, paise(amount));
  assert.equal(invoiceTotals({ amount: 1000, gstPercent: 18, gstType: 'EXEMPT' }).gst, 0);
  assert.equal(invoiceTotals({ amount: 1000, gstPercent: 3.5 }).gst, R(35));
  assert.equal(invoiceTotals({ amount: 1000, gstPercent: 18, gstOverride: 179 }).total, R(1179));
});

test('the brief: 6,00,000 collected less 4,50,000 expenses shares out 45,000 / 52,500 / 52,500', async () => {
  const c = await company({ reserve: 0 });
  await receive(c, await invoice(c, 600000), { bankAmount: 648000, tdsAmount: 60000 });
  await expense(c, 450000);
  const p = await pos(c);
  assert.equal(p.cashProfit, R(150000));
  assert.equal(p.gstDue, R(108000));            // GST is a liability, not income
  assert.equal(p.tdsReceivable, R(60000));      // TDS is an asset, not an expense
  await F.distribute(c.id, { upTo: LATER }, U);
  const q = await pos(c);
  assert.deepEqual([q.companyProfit, q.memberProfit[c.y], q.memberProfit[c.s], q.distributable], [R(45000), R(52500), R(52500), 0]);
  await fails(F.distribute(c.id, { upTo: '2026-12-24' }, U), /no profit/i);
});

test('partial payments: status, outstanding, TDS and exact taxable split', async () => {
  const c = await company(), i = await invoice(c, 100000);
  assert.equal((await pos(c)).cashProfit, 0);
  assert.equal((await pos(c)).accrualProfit, R(100000));
  await receive(c, i, { bankAmount: 32400, tdsAmount: 3000, reference: 'N1' });
  assert.equal((await pos(c)).income, R(30000));
  await fails(receive(c, i, { bankAmount: 90000, reference: 'N2' }), /outstanding/);
  await receive(c, i, { bankAmount: 33333.33, reference: 'N3' });
  await receive(c, i, { bankAmount: 49266.67, reference: 'N4' });
  const p = await pos(c);
  assert.deepEqual([p.income, p.incomePending, p.receivable], [R(100000), 0, 0]);
  const row = await prisma.invoice.findUnique({ where: { invoiceId: i.invoiceId } });
  assert.deepEqual([row.status, row.paidAmount, row.tdsAmount], ['SENT', null, null]);  // the CRM's invoice is left alone
});

test('bank charges, discount and other deductions reduce profit, not GST', async () => {
  const c = await company(), i = await invoice(c, 100000);
  await receive(c, i, { bankAmount: 107000, bankCharges: 500, discount: 10000, otherDeductions: 500 });
  const p = await pos(c);
  assert.deepEqual([p.cashProfit, p.gstDue, p.bank, p.receivable], [R(89000), R(18000), R(107000), 0]);
});

test('duplicates are refused: posting, payment reference, vendor bill, repeated TDS', async () => {
  const c = await company(), i = await invoice(c, 100000);
  await fails(P.postInvoice(c.id, i.invoiceId, U), /already posted/);
  await receive(c, i, { bankAmount: 1000, reference: 'UTR-77' });
  await fails(receive(c, i, { bankAmount: 2000, reference: 'utr-77' }), /already recorded/);
  assert.equal((await pos(c)).bank, R(1000));   // the refused payment left nothing behind
  await fails(receive(c, i, { bankAmount: 0, tdsAmount: 100001 }), /TDS is more/);
  const e = await expense(c, 500, { vendor: 'Webhost', vendorInvoiceNo: 'W1' });
  await fails(P.postExpense(c.id, e.expenseId, { bankAccountId: c.bank }, U), /already posted/);
  await fails(expense(c, 900, { vendor: 'WEBHOST', vendorInvoiceNo: 'w1' }), /already recorded/);
});

test('reversing a payment restores the invoice; history stays', async () => {
  const c = await company(), i = await invoice(c, 1000);
  const a = await receive(c, i, { bankAmount: 500, reference: 'A' }), b = await receive(c, i, { bankAmount: 680, reference: 'B' });
  await fails(P.reverseReceipt(c.id, a.receiptId, { date: D, reason: 'x' }, U), /newer/);
  await P.reverseReceipt(c.id, b.receiptId, { date: D, reason: 'Bounced' }, U);
  await P.reverseReceipt(c.id, a.receiptId, { date: D, reason: 'Bounced' }, U);
  await fails(P.reverseReceipt(c.id, a.receiptId, { date: D, reason: 'again' }, U), /not found/);
  const p = await pos(c);
  assert.deepEqual([p.bank, p.income, p.receivable], [0, 0, R(1180)]);
  assert.equal(await prisma.finJournal.count({ where: { companyId: c.id } }), 5);
  await receive(c, i, { bankAmount: 500, reference: 'A' });  // the reference is free again
});

test('expenses: input credit, pending bills, members paying personally', async () => {
  const c = await company({ opening: 10000 });
  await expense(c, 1000, { gst: 180, itcEligible: true });
  await expense(c, 1000, { gst: 180 });
  let p = await pos(c);
  assert.deepEqual([p.expense, p.gstInput, p.bank], [R(2180), R(180), R(7640)]);
  const bill = await expense(c, 500, { pending: true });
  p = await pos(c);
  assert.deepEqual([p.payable, p.expensePending, p.expense], [R(500), R(500), R(2180)]);
  await P.payExpense(c.id, bill.expenseId, { bankAccountId: c.bank, paidOn: D }, U);
  await fails(P.payExpense(c.id, bill.expenseId, { bankAccountId: c.bank, paidOn: D }, U), /unpaid/);
  const own = await expense(c, 4000, { gst: 720, itcEligible: true, paidByMemberId: c.s });
  p = await pos(c);
  assert.deepEqual([p.payable, p.expense, p.bank, p.memberReimbursement[c.s]], [0, R(6680), R(7140), R(4720)]);
  await P.reverseExpense(c.id, own.expenseId, { date: D, reason: 'Wrong bill' }, U);
  assert.equal((await pos(c)).reimbursements, 0);
});

test('an amount edited in the CRM reaches the hub only when picked again', async () => {
  const c = await company(), i = await invoice(c, 1000);
  await prisma.invoice.update({ where: { invoiceId: i.invoiceId }, data: { subtotal: 2000, totalGst: 360, grandTotal: 2360 } });
  await fails(receive(c, i, { bankAmount: 1181 }), /1,180 is outstanding/);
  await P.reverseInvoice(c.id, i.invoiceId, { date: D, reason: 'Amount changed' }, U);
  await P.postInvoice(c.id, i.invoiceId, U);
  assert.equal((await pos(c)).receivable, R(2360));
});

test('custom entries follow their treatment', async () => {
  const c = await company({ opening: 1000 }), base = { date: D };
  await P.createEntry(c.id, { ...base, name: 'Scrap sale', treatment: 'INCOME', amount: 500, bankAccountId: c.bank }, U);
  await P.createEntry(c.id, { ...base, name: 'Fee', treatment: 'EXPENSE', percent: 2.5, baseAmount: 10000, bankAccountId: c.bank }, U);
  await P.createEntry(c.id, { ...base, name: 'GST correction', treatment: 'GST', direction: 'DECREASE', amount: 40 }, U);
  await P.createEntry(c.id, { ...base, name: 'TDS found', treatment: 'TDS', amount: 70 }, U);
  await P.createEntry(c.id, { ...base, name: 'Owner money', treatment: 'CAPITAL', amount: 5000, bankAccountId: c.bank }, U);
  const owed = await P.createEntry(c.id, { ...base, name: 'Owed', treatment: 'OWED', amount: 90, memberId: c.y }, U);
  let p = await pos(c);
  assert.deepEqual([p.cashProfit, p.bank, p.gstDue, p.tdsReceivable, p.reimbursements], [R(250), R(6250), R(-40), R(70), R(90)]);
  assert.equal(p.free, R(6250 - 40000 - 90));   // GST credit is not spendable cash
  await P.reverseEntry(c.id, owed.entryId, { date: D, reason: 'Mistake' }, U);
  const due = await P.createEntry(c.id, { ...base, name: 'Rent due', treatment: 'EXPENSE', amount: 100 }, U);
  assert.equal((await pos(c)).payable, R(100));
  await P.settleEntry(c.id, due.entryId, { bankAccountId: c.bank, date: D }, U);
  p = await pos(c);
  assert.deepEqual([p.payable, p.cashProfit, p.reimbursements], [0, R(150), 0]);
  await fails(P.createEntry(c.id, { ...base, name: 'x', treatment: 'MAGIC', amount: 1 }, U), /treated/);
});

test('bank transfers are neither income nor expense', async () => {
  const c = await company({ opening: 1000 });
  const k = (await P.createBankAccount(c.id, { name: 'Kotak', openingDate: D }, U)).bankAccountId;
  await P.transfer(c.id, { fromId: c.bank, toId: k, amount: 400, date: D }, U);
  const p = await pos(c);
  assert.deepEqual([p.bank, p.bankAccounts[k], p.cashProfit], [R(1000), R(400), 0]);
  await fails(P.transfer(c.id, { fromId: c.bank, toId: k, amount: 700, date: D }, U), /only has/);
});

test('companies stay separate', async () => {
  const a = await company({ opening: 100 }), b = await company({ opening: 900 });
  await fails(P.transfer(a.id, { fromId: a.bank, toId: b.bank, amount: 10, date: D }, U), /does not belong/);
  const i = await invoice(a, 100);
  await fails(P.recordReceipt(b.id, i.invoiceId, { date: D, bankAccountId: b.bank, bankAmount: 10 }, U), /not found/);
  await fails(P.recordReceipt(a.id, i.invoiceId, { date: D, bankAccountId: b.bank, bankAmount: 10 }, U), /does not belong/);
  assert.equal((await pos(b)).bank, R(900));
});

test('GST: payable is output less input less paid, and cannot be overpaid', async () => {
  const c = await company({ opening: 50000 });
  await invoice(c, 100000);
  await expense(c, 10000, { gst: 1800, itcEligible: true });
  await fails(P.payGst(c.id, { year: 2026, month: 4, amount: 17000, bankAccountId: c.bank, date: D }, U), /16,200 GST is due/);
  await P.payGst(c.id, { year: 2026, month: 4, amount: 16200, bankAccountId: c.bank, date: D }, U);
  const p = await pos(c);
  assert.deepEqual([p.gstDue, p.cashProfit], [0, R(-10000)]);
});

test('losses carry forward and finalised distributions never change', async () => {
  const c = await company({ opening: 100000, reserve: 0 });
  await expense(c, 1000, { date: '2026-04-10' });
  await fails(F.distribute(c.id, { upTo: '2026-04-30' }, U), /no profit/i);
  await earn(c, 5000, { date: '2026-05-10' });
  const d = await F.distribute(c.id, { upTo: '2026-05-31' }, U);
  assert.equal(Number(d.amount), 4000);
  await expense(c, 500, { date: '2026-04-20' });       // late bill for a closed month
  await earn(c, 1500, { date: '2026-06-10' });
  assert.equal(Number((await F.distribute(c.id, { upTo: '2026-06-30' }, U)).amount), 1000);
  assert.equal(Number((await prisma.finDistribution.findUnique({ where: { distributionId: d.distributionId } })).amount), 4000);
  await fails(F.distribute(c.id, { upTo: '2026-06-30' }, U), /already distributed/);
});

test('a new split applies only from its date', async () => {
  const c = await company({ reserve: 0 });
  await earn(c, 1000, { date: '2026-04-10' });
  const shares = [{ memberId: null, percent: 40 }, { memberId: c.y, percent: 30 }, { memberId: c.s, percent: 30 }];
  await fails(F.setShares(c.id, { effectiveFrom: '2026-07-01', shares: shares.slice(1) }, U), /100%/);
  await F.setShares(c.id, { effectiveFrom: '2026-07-01', shares }, U);
  await earn(c, 1000, { date: '2026-07-10' });
  await fails(F.distribute(c.id, { upTo: '2026-07-31' }, U), /up to 2026-06-30 first/);
  await F.distribute(c.id, { upTo: '2026-06-30' }, U);
  await F.distribute(c.id, { upTo: '2026-07-31' }, U);
  const p = await pos(c);
  assert.deepEqual([p.companyProfit, p.memberProfit[c.y]], [R(700), R(650)]);
  await fails(F.setShares(c.id, { effectiveFrom: '2026-07-15', shares }, U), /already distributed/);
});

test('the holding amount is kept before profit is shared', async () => {
  assert.deepEqual([F.toShare(R(100), R(40)), F.toShare(R(30), R(40)), F.toShare(R(-5), R(40)), F.toShare(R(30), 0)], [R(60), 0, R(-5), R(30)]);
  const c = await company({ reserve: 40000 });
  await earn(c, 30000);
  assert.equal((await pos(c)).toShare, 0);
  await fails(F.distribute(c.id, { upTo: LATER }, U), /after the holding amount/);
  await earn(c, 30000);
  await fails(F.distribute(c.id, { upTo: LATER, amount: 20001 }, U), /Only .*20,000/);
  await F.distribute(c.id, { upTo: LATER }, U);
  const p = await pos(c);
  assert.deepEqual([p.memberProfit[c.y], p.companyProfit, p.toShare, p.distributable], [R(7000), R(6000), 0, R(40000)]);
});

const admin = { userId: null, role: 'ADMIN' };
async function ready({ reserve = 40000, ...o } = {}) { const c = await company({ ...o, reserve: 0 }); await earn(c, 100000); await F.distribute(c.id, { upTo: LATER }, U); await prisma.finSettings.update({ where: { companyId: c.id }, data: { minReserve: reserve } }); return c; }
const ask = (c, amount, o = {}) => F.requestWithdrawal(c.id, { memberId: c.y, bankAccountId: c.bank, amount, ...o }, U);

test('withdrawals: member balance, approval, payment, reversal', async () => {
  const c = await ready();                              // 1,00,000 in bank, 40,000 reserve, Yuvraj has 35,000
  await fails(ask(c, 35001), /35,000 is payable/);
  const w = await ask(c, 20000);
  await fails(F.payWithdrawal(c.id, w.withdrawalId, { date: D }, U), /not approved/);
  await fails(F.approveWithdrawal(c.id, w.withdrawalId, {}, { role: 'SALES_REP' }), /admin/);
  await F.approveWithdrawal(c.id, w.withdrawalId, {}, admin);
  await fails(ask(c, 15001), /15,000 is payable/);      // the approved amount is already held
  await F.payWithdrawal(c.id, w.withdrawalId, { date: D, reference: 'N9' }, U);
  await fails(F.payWithdrawal(c.id, w.withdrawalId, { date: D }, U), /not approved/);
  let p = await pos(c);
  assert.deepEqual([p.memberProfit[c.y], p.bank, p.cashProfit], [R(15000), R(80000), R(100000)]);
  const [d] = await prisma.finDistribution.findMany({ where: { companyId: c.id } });
  await fails(F.reverseDistribution(c.id, d.distributionId, { date: D, reason: 'x' }, U), /already withdrawn/);
  await F.reverseWithdrawal(c.id, w.withdrawalId, { date: D, reason: 'Failed transfer' }, U);
  await F.reverseDistribution(c.id, d.distributionId, { date: D, reason: 'Redo' }, U);
  p = await pos(c);
  assert.deepEqual([p.bank, p.distributable], [R(100000), R(100000)]);
});

test('an admin cannot approve their own withdrawal', async () => {
  const c = await ready(), u = await prisma.user.create({ data: { name: 'Y', email: `y${n}@example.com`, password: 'x' } });
  await prisma.finMember.update({ where: { memberId: c.y }, data: { userId: u.userId } });
  const w = await ask(c, 100);
  await fails(F.approveWithdrawal(c.id, w.withdrawalId, {}, { userId: u.userId, role: 'ADMIN' }), /own withdrawal/);
});

test('minimum balance: approval with a reason, block, or warn', async () => {
  for (const [policy, reason, allowed] of [['APPROVAL', '', false], ['APPROVAL', 'Urgent', true], ['BLOCK', 'Urgent', false], ['WARN', '', true]]) {
    const c = await ready({ reserve: 80000, policy }), w = await ask(c, 30000);
    assert.equal(w.short, R(10000));
    const go = F.approveWithdrawal(c.id, w.withdrawalId, { reason }, admin);
    if (allowed) assert.equal((await go).status, 'APPROVED'); else await fails(go, /10,000 more than the safe balance/);
  }
});

test('reserve shortfall is reported', async () => {
  const p = await pos(await company({ opening: 32500 }));
  assert.deepEqual([p.shortfall, p.free], [R(7500), R(-7500)]);
});

test('reimbursement pays back the member without touching profit', async () => {
  const c = await company({ opening: 50000 });
  await expense(c, 6000, { paidByMemberId: c.y });
  const before = await pos(c);
  const w = await ask(c, 6000, { kind: 'REIMBURSEMENT' });
  assert.equal(w.short, 0);
  await F.approveWithdrawal(c.id, w.withdrawalId, {}, admin);
  await F.payWithdrawal(c.id, w.withdrawalId, { date: D }, U);
  const p = await pos(c);
  assert.deepEqual([p.cashProfit, p.reimbursements, p.bank, p.free], [before.cashProfit, 0, R(44000), before.free]);
});

test('two approvals at once cannot spend the same money', async () => {
  const c = await ready({ reserve: 70000 });            // 30,000 is free
  const a = await ask(c, 20000), b = await ask(c, 20000, { memberId: c.s });
  const r = await Promise.allSettled([a, b].map((w) => F.approveWithdrawal(c.id, w.withdrawalId, {}, admin)));
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
});

test('the same payment sent twice at once is saved once', async () => {
  const c = await company(), i = await invoice(c, 1000);
  const r = await Promise.allSettled([1, 2].map(() => receive(c, i, { bankAmount: 100, reference: 'TWICE' })));
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await pos(c)).bank, R(100));
});

test('the database itself refuses unbalanced, edited or deleted entries', async () => {
  const c = await company({ opening: 100 });
  const j = await prisma.finJournal.findFirst({ where: { companyId: c.id }, include: { lines: true } });
  await fails(prisma.finJournal.delete({ where: { journalId: j.journalId } }), /append-only|Foreign key/i);
  await fails(prisma.finJournalLine.update({ where: { lineId: j.lines[0].lineId }, data: { debit: 5 } }), /append-only/);
  await fails(prisma.finJournalLine.create({ data: { journalId: j.journalId, account: 'CAPITAL', debit: 5 } }), /not balanced/);
  await fails(prisma.finJournal.create({ data: { companyId: c.id, date: new Date(D), kind: 'X', sourceType: 'X', sourceId: 'x' } }), /not balanced/);
  await fails(prisma.finShareRule.create({ data: { companyId: c.id, effectiveFrom: new Date('2027-01-01'), lines: { create: [{ percent: 90 }] } } }), /not 100/);
  await fails(prisma.finAudit.deleteMany({ where: { companyId: c.id } }), /append-only/);
  await fails(withCompany(c.id, (tx) => post(tx, { companyId: c.id, date: D, kind: 'X', sourceType: 'X', sourceId: 'x', lines: [dr('EXPENSE', 5), cr('CAPITAL', 4)] })), /Unbalanced/);
});

test('every change is in the audit log', async () => {
  const c = await ready(), rows = await prisma.finAudit.findMany({ where: { companyId: c.id } });
  assert.deepEqual([...new Set(rows.map((r) => r.entity))].sort(), ['BANK_ACCOUNT', 'DISTRIBUTION', 'INVOICE', 'RECEIPT', 'SHARE_RULE']);
});
