'use strict';
// Read side of the Finance Hub. Amounts leave here in rupees.
const { Prisma } = require('@prisma/client');
const prisma = require('../../lib/prisma');
const { FinanceError, paise } = require('./money');
const { day } = require('./ledger');
const { position } = require('./profit');

const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
// "Today" is the business day in India, whatever the server's clock is set to
const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const sum = (rows, f) => rows.reduce((a, r) => a + paise(f(r)), 0) / 100;
const yearStart = (d = today()) => `${Number(d.slice(0, 4)) - (d.slice(5, 7) < '04' ? 1 : 0)}-04-01`;
const range = (q = {}) => {
  const from = iso(day(q.from || yearStart(q.to || today()), 'From date')), to = iso(day(q.to || today(), 'To date'));
  if (from > to) throw new FinanceError('The from date is after the to date.');
  return { from, to };
};
const ids = (cos) => cos.map((c) => c.companyId);
const inRange = (d, r) => { const x = iso(d); return x >= r.from && x <= r.to; };

// The hub's companies this login may see, narrowed to one when asked. `others` gives
// the companies that could still be added.
async function companiesFor(user, companyId, { others = false } = {}) {
  const inHub = { finSettings: { is: { OR: [{ inHub: true }, { startDate: { not: null } }] } } };
  const list = await prisma.company.findMany({
    where: { deletedAt: null, status: 'ACTIVE', ...(others ? { NOT: inHub } : inHub), ...(user.role === 'SUPER_ADMIN' ? {} : { OR: [{ companyId: user.companyId || '' }, { members: { some: { userId: user.userId } } }] }) },
    select: { companyId: true, name: true, gst: true, finSettings: { select: { startDate: true, minReserve: true, reservePolicy: true, basis: true } } }, orderBy: { name: 'asc' },
  });
  const cos = list.map(({ finSettings: s, ...c }) => ({ ...c, startDate: iso(s?.startDate), basis: s?.basis || 'CASH' }));
  if (!companyId || companyId === 'ALL') return cos;
  const one = cos.filter((c) => c.companyId === companyId);
  if (!one.length) throw new FinanceError('Company not found.', 'FORBIDDEN');
  return one;
}

const toRupees = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? v / 100 : toRupees(v)]));
function addUp(list) {
  const out = {};
  for (const o of list) for (const [k, v] of Object.entries(o)) out[k] = typeof v === 'number' ? (paise(out[k]) + paise(v)) / 100 : addUp([out[k] || {}, v]);
  return out;
}

// Balances as they stand on `to`; income and expense for the period only
async function positions(cos, r) {
  return Promise.all(cos.map(async (c) => {
    const [now, flow] = await Promise.all([position(prisma, c.companyId, { to: r.to }), position(prisma, c.companyId, r)]);
    const f = {};
    for (const k of ['income', 'incomePending', 'expense', 'expensePending', 'cashProfit', 'accrualProfit', 'gstOutput', 'gstInput', 'gstPaid', 'tdsReceivable']) f[k] = flow[k];
    return { companyId: c.companyId, now: toRupees(now), period: toRupees(f) };
  }));
}

async function byMonth(companyIds, r) {
  const rows = await prisma.$queryRaw`
    SELECT to_char(j.date, 'YYYY-MM') AS month, l.account, sum(l.debit - l.credit)::text AS net
    FROM fin_journal_lines l JOIN fin_journals j USING (journal_id)
    WHERE j.company_id IN (${Prisma.join(companyIds)}) AND j.date BETWEEN ${day(r.from)}::date AND ${day(r.to)}::date
    GROUP BY 1, 2`;
  const months = [];
  for (let m = r.from.slice(0, 7); m <= r.to.slice(0, 7) && months.length < 120;) {
    const get = (a) => paise(rows.find((x) => x.month === m && x.account === a)?.net);
    const income = -get('INCOME'), expense = get('EXPENSE');
    months.push({ month: m, income: income / 100, expense: expense / 100, profit: (income - expense) / 100, billed: (income - get('INCOME_PENDING')) / 100, incurred: (expense + get('EXPENSE_PENDING')) / 100, gstOutput: -get('GST_OUTPUT') / 100, gstInput: get('GST_INPUT') / 100 });
    const [y, n] = m.split('-').map(Number);
    m = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`;
  }
  return months;
}

const postedIds = async (sourceType, companyIds) => new Set((await prisma.finJournal.findMany({
  where: { companyId: { in: companyIds }, sourceType, reversalOfId: null, reversedBy: null }, select: { sourceId: true },
})).map((j) => j.sourceId));

const GST_NAME = { CGST_SGST: 'CGST + SGST', IGST: 'IGST', EXEMPT: 'Exempt' };
function gstTypeOf(inv, companyGst) {
  if (inv.finDetail) return inv.finDetail.gstType;
  if (!inv.totalGst) return 'EXEMPT';
  return companyGst && inv.clientGst && companyGst.slice(0, 2) === inv.clientGst.slice(0, 2) ? 'CGST_SGST' : 'IGST';
}

async function invoices(cos, { status, search } = {}, extra = {}) {
  if (!cos.length) return [];
  const [rows, posted] = await Promise.all([
    prisma.invoice.findMany({
      where: { companyId: { in: ids(cos) }, ...extra, ...(search && { OR: [{ invoiceNumber: { contains: search, mode: 'insensitive' } }, { clientName: { contains: search, mode: 'insensitive' } }] }) },
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
      include: { finDetail: true, finReceipts: { orderBy: { createdAt: 'asc' }, include: { bankAccount: { select: { name: true } } } } },
    }),
    postedIds('INVOICE', ids(cos)),
  ]);
  const co = Object.fromEntries(cos.map((c) => [c.companyId, c])), now = today();
  const out = rows.map((i) => {
    const live = i.finReceipts.filter((r) => r.status === 'POSTED'), isPosted = posted.has(i.invoiceId), total = paise(i.subtotal) + paise(i.totalGst);
    const settled = isPosted ? live.reduce((a, r) => a + paise(r.settled), 0) : paise(i.paidAmount) + paise(i.tdsAmount), dead = ['CANCELLED', 'DRAFT'].includes(i.status);
    const outstanding = dead ? 0 : Math.max(0, total - settled);
    return {
      invoiceId: i.invoiceId, companyId: i.companyId, company: co[i.companyId].name, number: i.invoiceNumber, client: i.clientName, clientGst: i.clientGst, project: i.finDetail?.project || null,
      description: i.items?.[0]?.description || '', date: iso(i.invoiceDate), dueDate: iso(i.dueDate), taxable: i.subtotal, gst: i.totalGst, total: total / 100, gstType: gstTypeOf(i, co[i.companyId].gst),
      settled: settled / 100, received: isPosted ? sum(live, (r) => r.bankAmount) : num(i.paidAmount), tds: isPosted ? sum(live, (r) => r.tdsAmount) : num(i.tdsAmount), outstanding: outstanding / 100, posted: isPosted, currency: i.currency,
      status: dead ? i.status : outstanding === 0 ? 'PAID' : iso(i.dueDate) < now ? 'OVERDUE' : settled ? 'PARTIAL' : 'PENDING',
      receipts: i.finReceipts.map((r) => ({ receiptId: r.receiptId, date: iso(r.date), method: r.method, reference: r.reference, account: r.bankAccount.name, bankAmount: num(r.bankAmount), tds: num(r.tdsAmount), charges: num(r.bankCharges), discount: num(r.discount), other: num(r.otherDeductions), settled: num(r.settled), taxablePart: num(r.taxablePart), section: r.tdsSection, certificate: r.tdsCertificate, tdsStatus: r.tdsStatus, notes: r.notes, status: r.status })),
    };
  });
  return status && status !== 'ALL' ? out.filter((i) => i.status === status) : out;
}

async function expenses(cos, r, { category, memberId } = {}) {
  const [rows, posted] = await Promise.all([
    prisma.expense.findMany({ where: { companyId: { in: ids(cos) }, status: { not: 'CANCELLED' }, ...(r && { date: { gte: day(r.from), lt: new Date(day(r.to).getTime() + 86400000) } }), ...(category && { category }), ...(memberId && { finDetail: { paidByMemberId: memberId } }) }, orderBy: { date: 'desc' }, include: { finDetail: { include: { paidByMember: true, bankAccount: true } } } }),
    postedIds('EXPENSE', ids(cos)),
  ]);
  const co = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  return rows.map((e) => { const d = e.finDetail; return {
    expenseId: e.expenseId, companyId: e.companyId, company: co[e.companyId], date: iso(e.date), description: e.description, category: e.category, vendor: d?.vendor || null, vendorInvoiceNo: d?.vendorInvoiceNo || null,
    base: e.amount, gst: e.gstAmount, total: (paise(e.amount) + paise(e.gstAmount)) / 100, itc: d?.itcEligible ? e.gstAmount : 0, cost: d?.itcEligible ? e.amount : (paise(e.amount) + paise(e.gstAmount)) / 100,
    paidBy: d?.paidByMember?.name || d?.bankAccount?.name || null, status: d?.status || e.status, dueDate: iso(e.dueDate), paidOn: iso(d?.paidOn), posted: posted.has(e.expenseId),
  }; });
}

async function entries(cos, r) {
  const co = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  return (await prisma.finEntry.findMany({ where: { companyId: { in: ids(cos) }, ...(r && { date: { gte: day(r.from), lte: day(r.to) } }) }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], include: { member: true, bankAccount: true } }))
    .map((e) => ({ entryId: e.entryId, companyId: e.companyId, company: co[e.companyId], name: e.name, type: e.type, category: e.category, treatment: e.treatment, direction: e.direction, amount: num(e.amount), percent: e.percent === null ? null : num(e.percent), date: iso(e.date), status: e.status, member: e.member?.name || null, account: e.bankAccount?.name || null, description: e.description, customValues: e.customValues }));
}

// Everything each member earned, took out and is still owed
async function members(cos, pos, memberId) {
  const [people, earned, paid, rules] = await Promise.all([
    prisma.finMember.findMany({ where: memberId ? { memberId } : {}, orderBy: { createdAt: 'asc' }, include: { user: { select: { userId: true, name: true, email: true } } } }),
    prisma.finDistributionLine.findMany({ where: { distribution: { companyId: { in: ids(cos) }, status: 'FINAL' } } }),
    prisma.finWithdrawal.findMany({ where: { companyId: { in: ids(cos) }, status: 'PAID' }, orderBy: { paidOn: 'desc' } }),
    Promise.all(cos.map((c) => currentRule(c.companyId))),
  ]);
  // Profit made but not distributed yet, at today's split: shown apart from what is already earned
  const waiting = (id) => cos.reduce((a, c, i) => {
    const left = pos.find((p) => p.companyId === c.companyId)?.now.distributable || 0, line = rules[i]?.lines.find((l) => (l.memberId || null) === id);
    return a + (left > 0 && line ? Math.round(paise(left) * num(line.percent) / 100) : 0);
  }, 0) / 100;
  const total = addUp(pos.map((p) => p.now));
  const list = people.map((m) => ({
    memberId: m.memberId, name: m.name, isActive: m.isActive, login: m.user, earned: sum(earned.filter((l) => l.memberId === m.memberId), (l) => l.amount), waiting: waiting(m.memberId),
    withdrawn: sum(paid.filter((w) => w.memberId === m.memberId && w.kind === 'PROFIT'), (w) => w.amount), reimbursed: sum(paid.filter((w) => w.memberId === m.memberId && w.kind === 'REIMBURSEMENT'), (w) => w.amount),
    left: total.memberProfit?.[m.memberId] || 0, reimbursementDue: total.memberReimbursement?.[m.memberId] || 0, lastWithdrawal: iso(paid.find((w) => w.memberId === m.memberId)?.paidOn),
  }));
  return { members: list, company: { earned: sum(earned.filter((l) => !l.memberId), (l) => l.amount), waiting: waiting(null) } };
}

const currentRule = (companyId, at = today()) => prisma.finShareRule.findFirst({ where: { companyId, effectiveFrom: { lte: day(at) } }, orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { member: { select: { name: true } } } } } });

async function withdrawals(cos, { memberId, r } = {}) {
  const co = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  return (await prisma.finWithdrawal.findMany({ where: { companyId: { in: ids(cos) }, ...(memberId && { memberId }) }, orderBy: { createdAt: 'desc' }, include: { member: true, bankAccount: true } }))
    .filter((w) => !r || inRange(w.paidOn || w.createdAt, r))
    .map((w) => ({ withdrawalId: w.withdrawalId, companyId: w.companyId, company: co[w.companyId], memberId: w.memberId, member: w.member.name, kind: w.kind, amount: num(w.amount), account: w.bankAccount.name, bankAccountId: w.bankAccountId, status: w.status, reference: w.reference, reason: w.overrideReason, requestedOn: iso(w.createdAt), paidOn: iso(w.paidOn) }));
}

// CRM records from the start date onwards that are not in the accounts yet
async function waitingToPost(cos) {
  const live = cos.filter((c) => c.startDate);
  if (!live.length) return { invoices: [], expenses: [] };
  const start = Object.fromEntries(live.map((c) => [c.companyId, c.startDate]));
  const [inv, exp] = await Promise.all([invoices(live), expenses(live)]);
  return {
    invoices: inv.filter((i) => !i.posted && !['DRAFT', 'CANCELLED'].includes(i.status) && (i.date >= start[i.companyId] || i.outstanding > 0)).map(({ receipts, ...i }) => i),
    expenses: exp.filter((e) => !e.posted && e.date >= start[e.companyId]),
  };
}

async function overview(user, q) {
  const cos = await companiesFor(user, q.companyId), r = range(q);
  if (!cos.length) return { range: r, companies: [], total: null, months: [], attention: [], recent: [], members: [], company: {} };
  const [pos, months, inv, exp, waiting, asks, recent] = await Promise.all([positions(cos, r), byMonth(ids(cos), r), invoices(cos), expenses(cos), waitingToPost(cos), withdrawals(cos),
    prisma.finJournal.findMany({ where: { companyId: { in: ids(cos) }, lines: { some: { account: 'BANK' } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 8, include: { lines: { where: { account: 'BANK' }, include: { bankAccount: { select: { name: true } } } } } })]);
  const people = await members(cos, pos), posted = inv.filter((i) => i.posted), name = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  const receipts = posted.flatMap((i) => i.receipts.filter((x) => x.status === 'POSTED' && inRange(x.date, r)));
  const attention = [
    ...posted.filter((i) => i.outstanding > 0).map((i) => ({ kind: i.status === 'OVERDUE' ? 'OVERDUE' : 'RECEIVABLE', label: `${i.number}, ${i.client}`, due: i.dueDate, amount: i.outstanding })),
    ...exp.filter((e) => e.posted && e.status === 'PENDING').map((e) => ({ kind: 'BILL', label: e.description, due: e.dueDate, amount: e.total })),
    ...asks.filter((w) => w.status === 'REQUESTED').map((w) => ({ kind: 'WITHDRAWAL', label: `${w.member}, ${w.kind === 'PROFIT' ? 'withdrawal' : 'reimbursement'} request`, due: w.requestedOn, amount: w.amount })),
    ...pos.filter((p) => p.now.gstDue > 0).map((p) => ({ kind: 'GST', label: `GST payable, ${name[p.companyId]}`, due: null, amount: p.now.gstDue })),
  ].sort((a, b) => (a.kind === 'OVERDUE' ? 0 : 1) - (b.kind === 'OVERDUE' ? 0 : 1) || String(a.due || '9').localeCompare(String(b.due || '9')));
  return {
    range: r, companies: cos.map((c) => ({ ...c, ...pos.find((p) => p.companyId === c.companyId) })), total: { now: addUp(pos.map((p) => p.now)), period: addUp(pos.map((p) => p.period)) }, months,
    billing: { taxable: sum(posted.filter((i) => inRange(i.date, r)), (i) => i.taxable), gst: sum(posted.filter((i) => inRange(i.date, r)), (i) => i.gst), billed: sum(posted.filter((i) => inRange(i.date, r)), (i) => i.total), received: sum(receipts, (x) => x.bankAmount), deductions: sum(receipts, (x) => (paise(x.charges) + paise(x.discount) + paise(x.other)) / 100), gstCollected: sum(receipts, (x) => (paise(x.settled) - paise(x.taxablePart)) / 100) },
    tds: { deducted: sum(receipts, (x) => x.tds), verified: sum(receipts.filter((x) => x.tdsStatus === 'VERIFIED'), (x) => x.tds), pending: sum(receipts.filter((x) => x.tds && x.tdsStatus === 'PENDING'), (x) => x.tds) },
    ...people, attention: attention.slice(0, 12), waiting: { invoices: waiting.invoices.length, expenses: waiting.expenses.length },
    pendingWithdrawals: sum(asks.filter((w) => ['REQUESTED', 'APPROVED'].includes(w.status)), (w) => w.amount),
    recent: recent.map((j) => ({ journalId: j.journalId, date: iso(j.date), kind: j.kind, reversal: !!j.reversalOfId, memo: j.memo, company: name[j.companyId], account: j.lines.map((l) => l.bankAccount.name).join(' / '), amount: sum(j.lines, (l) => l.debit) - sum(j.lines, (l) => l.credit) })),
  };
}

async function tax(user, q) {
  const cos = await companiesFor(user, q.companyId), r = range(q);
  if (!cos.length) return { months: [], tds: [], byType: [], due: 0 };
  const [months, pos, periods, paid, inv] = await Promise.all([byMonth(ids(cos), r), positions(cos, r), prisma.finGstPeriod.findMany({ where: { companyId: { in: ids(cos) } } }),
    prisma.finJournalLine.findMany({ where: { account: 'GST_PAID', journal: { companyId: { in: ids(cos) }, date: { lte: day(r.to) } } }, include: { journal: true } }), invoices(cos)]);
  const gst = months.map((m) => {
    const [y, n] = m.month.split('-').map(Number), mine = periods.filter((p) => p.year === y && p.month === n), keys = new Set(mine.map((p) => p.periodId));
    const lines = paid.filter((l) => keys.has(l.journal.sourceId)), amount = (sum(lines, (l) => l.debit) * 100 - sum(lines, (l) => l.credit) * 100) / 100;
    const net = (paise(m.gstOutput) - paise(m.gstInput)) / 100, next = n === 12 ? [y + 1, 1] : [y, n + 1];
    return { month: m.month, output: m.gstOutput, input: m.gstInput, net, paid: amount, dueDate: `${next[0]}-${String(next[1]).padStart(2, '0')}-20`, filedBy: mine.filter((p) => p.filingStatus === 'FILED').length, filed: mine.length > 0 && cos.filter((c) => c.startDate || cos.length === 1).every((c) => mine.some((p) => p.companyId === c.companyId && p.filingStatus === 'FILED')), reference: mine[0]?.reference || null, paidOn: iso(lines.at(-1)?.journal.date) };
  });
  const posted = inv.filter((i) => i.posted && inRange(i.date, r));
  const byType = Object.keys(GST_NAME).map((t) => { const l = posted.filter((i) => i.gstType === t); return { type: GST_NAME[t], invoices: l.length, taxable: sum(l, (i) => i.taxable), gst: sum(l, (i) => i.gst) }; }).filter((t) => t.invoices);
  const tds = inv.filter((i) => i.posted).flatMap((i) => i.receipts.filter((x) => x.status === 'POSTED' && x.tds > 0 && inRange(x.date, r)).map((x) => ({ ...x, companyId: i.companyId, company: i.company, number: i.number, client: i.client, rate: x.taxablePart ? Math.round(x.tds / x.taxablePart * 10000) / 100 : 0 })));
  return { range: r, months: gst, byType, tds, due: addUp(pos.map((p) => p.now)).gstDue, tdsReceivable: addUp(pos.map((p) => p.now)).tdsReceivable };
}

async function profit(user, q) {
  const cos = await companiesFor(user, q.companyId), r = range(q);
  const pos = await positions(cos, { from: '1900-01-01', to: r.to });
  const [people, asks, dists, rules] = await Promise.all([members(cos, pos), withdrawals(cos), prisma.finDistribution.findMany({ where: { companyId: { in: ids(cos) } }, orderBy: { createdAt: 'desc' }, include: { lines: { include: { member: { select: { name: true } } } } } }),
    prisma.finShareRule.findMany({ where: { companyId: { in: ids(cos) } }, orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { member: { select: { name: true } } } } } })]);
  const lines = (l) => l.map((x) => ({ memberId: x.memberId, name: x.member?.name || 'Company', percent: num(x.percent), ...(x.amount !== undefined && { amount: num(x.amount) }) })).sort((a, b) => (a.memberId ? 1 : 0) - (b.memberId ? 1 : 0) || a.name.localeCompare(b.name));
  const name = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  return { ...people, positions: pos.map((p) => ({ companyId: p.companyId, company: name[p.companyId], ...p.now })), total: addUp(pos.map((p) => p.now)), withdrawals: asks,
    distributions: dists.map((d) => ({ distributionId: d.distributionId, companyId: d.companyId, company: name[d.companyId], upTo: iso(d.upTo), amount: num(d.amount), status: d.status, lines: lines(d.lines) })),
    rules: rules.map((x) => ({ ruleId: x.ruleId, companyId: x.companyId, company: name[x.companyId], effectiveFrom: iso(x.effectiveFrom), lines: lines(x.lines) })) };
}

async function bank(user, q) {
  const cos = await companiesFor(user, q.companyId), r = range(q), name = Object.fromEntries(cos.map((c) => [c.companyId, c.name]));
  const [accounts, pos, flows] = await Promise.all([prisma.finBankAccount.findMany({ where: { companyId: { in: ids(cos) } }, orderBy: { createdAt: 'asc' } }), positions(cos, r), cos.length ? prisma.$queryRaw`
    SELECT CASE WHEN j.date < ${day(r.from)}::date OR j.kind = 'OPENING' THEN 'OPENING' ELSE j.kind END AS kind, sum(l.debit - l.credit)::text AS net
    FROM fin_journal_lines l JOIN fin_journals j USING (journal_id) WHERE l.account = 'BANK' AND j.company_id IN (${Prisma.join(ids(cos))}) AND j.date <= ${day(r.to)}::date GROUP BY 1` : []]);
  const now = addUp(pos.map((p) => p.now));
  return { range: r, accounts: accounts.map((a) => ({ bankAccountId: a.bankAccountId, companyId: a.companyId, company: name[a.companyId], name: a.name, bankName: a.bankName, last4: a.last4, isActive: a.isActive, balance: now.bankAccounts?.[a.bankAccountId] || 0 })),
    companies: pos.map((p) => ({ companyId: p.companyId, company: name[p.companyId], ...p.now })), total: now.bank || 0, flows: flows.map((f) => ({ kind: f.kind, amount: num(f.net) })) };
}

// Ledger lines and statement lines for one account, side by side
async function reconciliation(companyId, bankAccountId) {
  const acc = await prisma.finBankAccount.findFirst({ where: { bankAccountId, companyId } });
  if (!acc) throw new FinanceError('Bank account not found.');
  const [lines, links] = await Promise.all([
    prisma.finJournalLine.findMany({ where: { bankAccountId }, include: { journal: true, bankMatch: true } }),
    prisma.finStatementLink.findMany({ where: { bankAccountId }, include: { statement: { include: { transactions: { include: { finMatch: true } } } } } }),
  ]);
  const ledger = lines.map((l) => ({ lineId: l.lineId, date: iso(l.journal.date), at: l.journal.createdAt, kind: l.journal.kind, reversal: !!l.journal.reversalOfId, memo: l.journal.memo, amount: num(l.debit) - num(l.credit), txnId: l.bankMatch?.txnId || null })).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  const txns = links.flatMap((k) => k.statement.transactions).map((t, i) => ({ txnId: t.txnId, date: iso(t.date), order: i, description: t.description, amount: (paise(t.credit) - paise(t.debit)) / 100, balance: t.balance, status: t.finMatch ? 'MATCHED' : t.status === 'IGNORED' ? 'IGNORED' : 'UNMATCHED', lineId: t.finMatch?.lineId || null })).sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order);
  const book = sum(ledger, (l) => l.amount), last = txns.find((t) => t.balance !== null);
  return { account: { bankAccountId, name: acc.name }, book, statement: last ? last.balance : null, statementDate: last?.date || null, difference: last ? (paise(book) - paise(last.balance)) / 100 : null, ledger, txns };
}

module.exports = { gstTypeOf, iso, today, num, sum, range, ids, inRange, companiesFor, positions, addUp, byMonth, invoices, expenses, entries, members, currentRule, withdrawals, waitingToPost, overview, tax, profit, bank, reconciliation, GST_NAME };
