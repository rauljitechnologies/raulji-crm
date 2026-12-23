'use strict';
const prisma = require('../../lib/prisma');
const { FinanceError, paise, rupees } = require('./money');

// Chart of accounts. Billed-but-unpaid amounts sit in the *_PENDING accounts and
// move to the settled account when money moves, so one ledger gives both views:
//   cash profit    = settled income - settled expense
//   accrual profit = the same plus the pending balances
const ACCOUNTS = [
  'BANK', 'RECEIVABLE', 'PAYABLE',
  'INCOME', 'INCOME_PENDING', 'EXPENSE', 'EXPENSE_PENDING',
  'GST_OUTPUT', 'GST_INPUT', 'GST_PAID', 'TDS_RECEIVABLE',
  'MEMBER_REIMBURSEMENT',                    // company owes a member for a personal payment
  'PROFIT_DISTRIBUTED', 'MEMBER_PROFIT', 'COMPANY_PROFIT',
  'CAPITAL', 'ADJUSTMENT',                   // opening balances / owner money; other side of tax adjustments
];

// Dates are calendar days. Accept YYYY-MM-DD or a Date and keep only the day.
function day(value, label = 'Date') {
  const text = value instanceof Date ? (isNaN(value) ? '' : value.toISOString().slice(0, 10)) : String(value || '').slice(0, 10);
  const d = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || isNaN(d) || d.toISOString().slice(0, 10) !== text) throw new FinanceError(`${label} is not valid.`);
  return d;
}

// All finance writes for a company run one at a time, so two people approving
// withdrawals together cannot both spend the same money.
function withCompany(companyId, fn) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'finance:' + companyId}))`;
    return fn(tx);
  }, { maxWait: 10000, timeout: 20000 });
}

const dr = (account, amount, ref = {}) => ({ account, debit: amount, credit: 0, ...ref });
const cr = (account, amount, ref = {}) => ({ account, debit: 0, credit: amount, ...ref });

async function post(tx, { companyId, date, kind, sourceType, sourceId, memo, userId, reversalOfId, lines }) {
  // A negative amount means the other side; zero lines are dropped
  const rows = lines.filter((l) => l.debit !== l.credit).map((l) => {
    const net = l.debit - l.credit;
    if (!ACCOUNTS.includes(l.account)) throw new Error(`Unknown account ${l.account}`);
    if (!Number.isSafeInteger(net)) throw new Error('Ledger amounts must be whole paise');
    return { account: l.account, debit: rupees(Math.max(net, 0)), credit: rupees(Math.max(-net, 0)), bankAccountId: l.bankAccountId || null, memberId: l.memberId || null, net };
  });
  if (rows.length < 2 || rows.reduce((a, r) => a + r.net, 0) !== 0) throw new Error(`Unbalanced ${kind} journal`);
  const banks = [...new Set(rows.map((r) => r.bankAccountId).filter(Boolean))];
  if (banks.length && await tx.finBankAccount.count({ where: { bankAccountId: { in: banks }, companyId } }) !== banks.length)
    throw new FinanceError('That bank account does not belong to this company.');
  // The opening balance already includes everything before the start date
  if (banks.length && kind !== 'OPENING' && !reversalOfId) {
    const s = await tx.finSettings.findUnique({ where: { companyId }, select: { startDate: true } });
    if (s?.startDate && day(date) < s.startDate) throw new FinanceError('This date is before the accounts start. That money is already in the opening balance.');
  }
  return tx.finJournal.create({
    data: {
      companyId, date: day(date), kind, sourceType, sourceId, memo: memo || null, createdByUserId: userId || null, reversalOfId: reversalOfId || null,
      lines: { create: rows.map(({ net, ...r }) => r) },
    },
  });
}

async function reverse(tx, journalId, { date, userId, reason }) {
  const j = await tx.finJournal.findUnique({ where: { journalId }, include: { lines: true, reversedBy: true } });
  if (!j) throw new FinanceError('Entry not found.');
  if (j.reversedBy || j.reversalOfId) throw new FinanceError('This entry is already reversed.');
  return post(tx, {
    companyId: j.companyId, date, kind: j.kind, sourceType: j.sourceType, sourceId: j.sourceId, memo: `Reversal: ${reason}`, userId, reversalOfId: journalId,
    lines: j.lines.map((l) => ({ account: l.account, debit: paise(l.credit), credit: paise(l.debit), bankAccountId: l.bankAccountId, memberId: l.memberId })),
  });
}

// The journals for a record that still stand (not reversed, not reversals)
const standing = (tx, sourceType, sourceId) =>
  tx.finJournal.findMany({ where: { sourceType, sourceId, reversalOfId: null, reversedBy: null }, orderBy: { createdAt: 'asc' } });

// Net debit balance, in paise, per account / bank account / member
async function balances(tx, companyId, { from, to } = {}) {
  const rows = await tx.$queryRaw`
    SELECT l.account, l.bank_account_id AS bank, l.member_id AS member, sum(l.debit - l.credit)::text AS net
    FROM fin_journal_lines l JOIN fin_journals j USING (journal_id)
    WHERE j.company_id = ${companyId}
      AND j.date >= ${from ? day(from) : new Date('1900-01-01')}::date
      AND j.date <= ${to ? day(to) : new Date('9999-12-31')}::date
    GROUP BY 1, 2, 3`;
  const total = Object.fromEntries(ACCOUNTS.map((a) => [a, 0])), bank = {}, profit = {}, reimbursement = {};
  for (const r of rows) {
    const net = paise(r.net);
    total[r.account] += net;
    if (r.account === 'BANK') bank[r.bank] = net;
    if (r.account === 'MEMBER_PROFIT') profit[r.member] = -net;
    if (r.account === 'MEMBER_REIMBURSEMENT') reimbursement[r.member] = -net;
  }
  return { total, bank, profit, reimbursement };
}

const audit = (tx, { companyId, userId, action, entity, entityId, before, after, reason }) =>
  tx.finAudit.create({ data: { companyId, userId: userId || null, action, entity, entityId, before: before ?? undefined, after: after ?? undefined, reason: reason || null } });

module.exports = { ACCOUNTS, day, withCompany, dr, cr, post, reverse, standing, balances, audit };
