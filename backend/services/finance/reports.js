'use strict';
// Every report is { title, columns: [{ key, label, type }], rows, totals }, so the
// screen and the CSV, Excel and PDF files all come from the same numbers.
const prisma = require('../../lib/prisma');
const { FinanceError, paise } = require('./money');
const { day } = require('./ledger');
const H = require('./hub');

const col = (key, label, type = 'text') => ({ key, label, type });
const M = (key, label) => col(key, label, 'money'), D = (key, label = 'Date') => col(key, label, 'date');
const live = (list, r) => list.filter((i) => i.posted && H.inRange(i.date, r));
const receiptsOf = (inv, r) => inv.filter((i) => i.posted).flatMap((i) => i.receipts.filter((x) => x.status === 'POSTED' && H.inRange(x.date, r)).map((x) => ({ ...x, company: i.company, client: i.client, number: i.number })));
const group = (rows, key, make) => [...rows.reduce((m, x) => m.set(x[key], [...(m.get(x[key]) || []), x]), new Map())].map(([k, l]) => make(k, l));

// Bank movements by kind, used by the daily summary and cash flow
async function bankMoves(cos, r) {
  const lines = await prisma.finJournalLine.findMany({ where: { account: 'BANK', journal: { companyId: { in: H.ids(cos) }, date: { gte: day(r.from), lte: day(r.to) } } }, include: { journal: true } });
  return lines.map((l) => ({ date: H.iso(l.journal.date), month: H.iso(l.journal.date).slice(0, 7), kind: l.journal.kind, amount: (paise(l.debit) - paise(l.credit)) / 100 }));
}
const part = (l, kinds, sign = 1) => sign * H.sum(l.filter((x) => kinds.includes(x.kind)), (x) => x.amount) || 0;
const FLOW = [M('receipts', 'Client receipts'), M('expenses', 'Expenses'), M('gst', 'GST paid'), M('withdrawals', 'Paid to members'), M('other', 'Owner money and other'), M('net', 'Net change')];
const flow = (l) => ({ receipts: part(l, ['RECEIPT']), expenses: part(l, ['EXPENSE', 'EXPENSE_PAYMENT'], -1), gst: part(l, ['GST_PAYMENT'], -1), withdrawals: part(l, ['WITHDRAWAL'], -1), other: part(l, ['OPENING', 'ENTRY', 'ENTRY_PAYMENT', 'TRANSFER']), net: H.sum(l, (x) => x.amount) });

const PL = [M('income', 'Income collected'), M('expense', 'Expenses paid'), M('profit', 'Cash profit'), M('billed', 'Income billed'), M('incurred', 'Expenses incurred'), M('accrual', 'Accrual profit')];

const REPORTS = {
  daily: ['Daily financial summary', async (c, r) => ({ columns: [D('date'), ...FLOW], rows: group((await bankMoves(c, r)).sort((a, b) => a.date.localeCompare(b.date)), 'date', (date, l) => ({ date, ...flow(l) })) })],
  'monthly-income': ['Monthly income', async (c, r) => ({ columns: [col('month', 'Month'), ...PL], rows: (await H.byMonth(H.ids(c), r)).map((m) => ({ ...m, accrual: (paise(m.billed) - paise(m.incurred)) / 100 })) })],
  'yearly-income': ['Yearly income', async (c, r) => ({ columns: [col('year', 'Financial year'), ...PL], rows: group((await H.byMonth(H.ids(c), r)).map((m) => { const y = Number(m.month.slice(0, 4)) - (m.month.slice(5) < '04' ? 1 : 0); return { ...m, year: `${y}-${String(y + 1).slice(2)}` }; }), 'year', (year, l) => { const s = (k) => H.sum(l, (x) => x[k]); return { year, income: s('income'), expense: s('expense'), profit: s('profit'), billed: s('billed'), incurred: s('incurred'), accrual: (paise(s('billed')) - paise(s('incurred'))) / 100 }; }) })],
  'profit-loss': ['Company profit and loss', async (c, r) => { const pos = await H.positions(c, r); return { columns: [col('company', 'Company'), ...PL], rows: c.map((co, i) => { const p = pos[i].period; return { company: co.name, income: p.income, expense: p.expense, profit: p.cashProfit, billed: (paise(p.income) + paise(p.incomePending)) / 100, incurred: (paise(p.expense) + paise(p.expensePending)) / 100, accrual: p.accrualProfit }; }) }; }],
  'client-billing': ['Client-wise billing', async (c, r) => ({ columns: [col('client', 'Client'), col('count', 'Invoices', 'number'), M('taxable', 'Taxable'), M('gst', 'GST'), M('total', 'Billed'), M('received', 'Received'), M('tds', 'TDS'), M('outstanding', 'Outstanding')], rows: group(live(await H.invoices(c), r), 'client', (client, l) => ({ client, count: l.length, ...Object.fromEntries(['taxable', 'gst', 'total', 'received', 'tds', 'outstanding'].map((k) => [k, H.sum(l, (x) => x[k])])) })).sort((a, b) => b.total - a.total) })],
  outstanding: ['Outstanding invoices', async (c, r) => ({ columns: [col('number', 'Invoice'), col('company', 'Company'), col('client', 'Client'), D('date'), D('dueDate', 'Due'), M('total', 'Total'), M('settled', 'Settled'), M('outstanding', 'Outstanding'), col('status', 'Status')], rows: live(await H.invoices(c), r).filter((i) => i.outstanding > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate)) })],
  gst: ['GST report', async (c, r, q, user) => ({ columns: [col('month', 'Month'), M('output', 'Output GST'), M('input', 'Input credit'), M('net', 'Net payable'), M('paid', 'Paid'), D('dueDate', 'Due'), col('filing', 'Return')], rows: (await H.tax(user, q)).months.map((m) => ({ ...m, filing: m.filed ? 'Filed' : 'Open' })) })],
  tds: ['TDS report', async (c, r, q, user) => ({ columns: [D('date'), col('company', 'Company'), col('client', 'Client'), col('number', 'Invoice'), col('section', 'Section'), M('taxablePart', 'Taxable paid'), col('rate', 'Rate %', 'number'), M('tds', 'TDS'), col('certificate', 'Certificate'), col('tdsStatus', 'Status')], rows: (await H.tax(user, q)).tds })],
  expenses: ['Expense report', async (c, r, q) => ({ columns: [D('date'), col('company', 'Company'), col('category', 'Category'), col('description', 'Description'), col('vendor', 'Vendor'), col('paidBy', 'Paid by'), M('base', 'Base'), M('gst', 'GST'), M('itc', 'Input credit'), M('total', 'Total'), col('status', 'Status')], rows: (await H.expenses(c, r, q)).filter((e) => e.posted).reverse() })],
  members: ['Member profit statement', async (c, r, q) => { const { members } = await H.members(c, await H.positions(c, r), q.memberId); return { note: 'Balances up to the end date.', columns: [col('name', 'Member'), M('earned', 'Earned'), M('withdrawn', 'Withdrawn'), M('left', 'Profit left'), M('reimbursed', 'Reimbursed'), M('reimbursementDue', 'Reimbursement due'), D('lastWithdrawal', 'Last withdrawal')], rows: members }; }],
  withdrawals: ['Withdrawal statement', async (c, r, q) => ({ columns: [D('paidOn', 'Paid on'), col('member', 'Member'), col('company', 'Company'), col('account', 'Bank account'), col('reference', 'Reference'), M('amount', 'Amount')], rows: (await H.withdrawals(c, { memberId: q.memberId, r })).filter((w) => w.status === 'PAID' && w.kind === 'PROFIT') })],
  reimbursements: ['Reimbursement report', async (c, r, q) => {
    const lines = await prisma.finJournalLine.findMany({ where: { account: 'MEMBER_REIMBURSEMENT', ...(q.memberId && { memberId: q.memberId }), journal: { companyId: { in: H.ids(c) }, date: { gte: day(r.from), lte: day(r.to) } } }, include: { journal: true, member: true }, orderBy: { journal: { date: 'asc' } } });
    return { columns: [D('date'), col('member', 'Member'), col('memo', 'Details'), M('added', 'Paid for company'), M('repaid', 'Paid back')], rows: lines.map((l) => ({ date: H.iso(l.journal.date), member: l.member.name, memo: l.journal.memo || (l.journal.kind === 'WITHDRAWAL' ? 'Reimbursement' : ''), added: H.num(l.credit), repaid: H.num(l.debit) })) };
  }],
  reconciliation: ['Bank reconciliation', async (c) => {
    const rows = [], name = Object.fromEntries(c.map((x) => [x.companyId, x.name]));
    for (const a of await prisma.finBankAccount.findMany({ where: { companyId: { in: H.ids(c) } }, orderBy: { createdAt: 'asc' } })) { const x = await H.reconciliation(a.companyId, a.bankAccountId); rows.push({ company: name[a.companyId], account: a.name, book: x.book, statement: x.statement, difference: x.difference, statementDate: x.statementDate, unmatchedBank: x.txns.filter((t) => t.status === 'UNMATCHED').length, unmatchedBook: x.ledger.filter((l) => !l.txnId).length }); }
    return { note: 'Balances as they stand now.', columns: [col('company', 'Company'), col('account', 'Account'), M('book', 'CRM balance'), M('statement', 'Statement balance'), M('difference', 'Difference'), D('statementDate', 'Statement date'), col('unmatchedBank', 'Unmatched in statement', 'number'), col('unmatchedBook', 'Unmatched in CRM', 'number')], rows };
  }],
  'cash-flow': ['Cash flow', async (c, r) => ({ columns: [col('month', 'Month'), ...FLOW], rows: group((await bankMoves(c, r)).sort((a, b) => a.date.localeCompare(b.date)), 'month', (month, l) => ({ month, ...flow(l) })) })],
  distributions: ['Profit distribution', async (c, r, q, user) => ({ columns: [D('upTo', 'Profit up to'), col('company', 'Company'), col('name', 'Beneficiary'), col('percent', 'Share %', 'number'), M('amount', 'Amount')], rows: (await H.profit(user, { ...q, from: undefined })).distributions.filter((d) => d.status === 'FINAL' && H.inRange(d.upTo, r)).flatMap((d) => d.lines.filter((l) => !q.memberId || l.memberId === q.memberId).map((l) => ({ upTo: d.upTo, company: d.company, ...l }))) })],
};
const FILTERS = { expenses: ['category', 'member'], members: ['member'], withdrawals: ['member'], reimbursements: ['member'], distributions: ['member'] };
const NO_TOTAL = new Set(['reconciliation:statement', 'reconciliation:difference']);
const list = () => Object.entries(REPORTS).map(([key, [title]]) => ({ key, title, filters: FILTERS[key] || [] }));

async function run(user, key, q) {
  if (!Object.hasOwn(REPORTS, key)) throw new FinanceError('Report not found.');
  const cos = await H.companiesFor(user, q.companyId), r = H.range(q), [title, build] = REPORTS[key];
  const out = cos.length ? await build(cos, r, q, user) : { columns: [], rows: [] };
  const rows = out.rows.map((x) => Object.fromEntries(out.columns.map((c) => [c.key, x[c.key] ?? null])));
  const totals = Object.fromEntries(out.columns.filter((c) => c.type === 'money' && !NO_TOTAL.has(`${key}:${c.key}`)).map((c) => [c.key, H.sum(rows, (x) => x[c.key])]));
  return { key, title, range: r, company: cos.length === 1 ? cos[0].name : 'All companies', note: out.note || null, columns: out.columns, rows, totals };
}

module.exports = { list, run };
