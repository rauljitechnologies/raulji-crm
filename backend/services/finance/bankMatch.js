'use strict';
// Bank statement upload and matching against the ledger
const { FinanceError, paise } = require('./money');
const { day, withCompany, audit } = require('./ledger');
const { reconciliation, iso } = require('./hub');

const account = async (tx, companyId, bankAccountId) => {
  const a = await tx.finBankAccount.findFirst({ where: { bankAccountId, companyId } });
  if (!a) throw new FinanceError('Bank account not found.');
  return a;
};

async function uploadStatement(companyId, bankAccountId, rows, userId) {
  if (!Array.isArray(rows) || !rows.length) throw new FinanceError('The statement has no rows.');
  if (rows.length > 5000) throw new FinanceError('Upload at most 5,000 rows at a time.');
  const clean = rows.map((r, i) => {
    try {
      const debit = Math.abs(paise(r.debit, 'Debit')), credit = Math.abs(paise(r.credit, 'Credit'));
      if (!debit === !credit) throw new FinanceError('needs either a debit or a credit');
      return { date: day(r.date), description: String(r.description || '').trim().slice(0, 500), debit: debit / 100, credit: credit / 100, balance: r.balance === '' || r.balance == null ? null : paise(r.balance, 'Balance') / 100, type: debit ? 'DEBIT' : 'CREDIT' };
    } catch (e) { throw new FinanceError(`Row ${i + 1}: ${e.message}`); }
  });
  // Banks export newest first or oldest first; store oldest first so the last balance is the latest
  if (clean[0].date > clean[clean.length - 1].date) clean.reverse();
  const added = await withCompany(companyId, async (tx) => {
    const acc = await account(tx, companyId, bankAccountId);
    const key = (t) => [iso(t.date), paise(t.debit), paise(t.credit), t.description, t.balance === null ? '' : paise(t.balance)].join('|');
    const seen = new Map();
    for (const t of await tx.bankTransaction.findMany({ where: { statement: { finLink: { bankAccountId } } } })) seen.set(key(t), (seen.get(key(t)) || 0) + 1);
    // Overlapping uploads: skip rows already stored, but keep true repeats inside one file
    const fresh = clean.filter((t) => { const n = seen.get(key(t)) || 0; if (n) seen.set(key(t), n - 1); return !n; });
    if (!fresh.length) return 0;
    const s = await tx.bankStatement.create({ data: { companyId, bankName: acc.bankName || acc.name, accountLast4: acc.last4, fromDate: fresh[0].date, toDate: fresh[fresh.length - 1].date, rowCount: fresh.length, transactions: { create: fresh }, finLink: { create: { bankAccountId } } } });
    await audit(tx, { companyId, userId, action: 'UPLOAD', entity: 'STATEMENT', entityId: s.statementId, after: { rows: fresh.length } });
    return fresh.length;
  });
  return { added, skipped: clean.length - added, matched: await autoMatch(companyId, bankAccountId, userId) };
}

// Same amount within three days, and only when there is exactly one candidate each way
async function autoMatch(companyId, bankAccountId, userId) {
  const { ledger, txns } = await reconciliation(companyId, bankAccountId);
  const L = ledger.filter((l) => !l.txnId), T = txns.filter((t) => t.status === 'UNMATCHED');
  const near = (l, t) => paise(l.amount) === paise(t.amount) && Math.abs(new Date(l.date) - new Date(t.date)) <= 3 * 86400000;
  let n = 0;
  for (const t of T) {
    const c = L.filter((l) => near(l, t));
    if (c.length === 1 && T.filter((x) => near(c[0], x)).length === 1) { await match(companyId, bankAccountId, { txnId: t.txnId, lineId: c[0].lineId }, userId); n++; }
  }
  return n;
}

async function match(companyId, bankAccountId, { txnId, lineId, action }, userId) {
  return withCompany(companyId, async (tx) => {
    const t = await tx.bankTransaction.findFirst({ where: { txnId: String(txnId), statement: { companyId, finLink: { bankAccountId } } }, include: { finMatch: true } });
    if (!t) throw new FinanceError('Statement line not found.');
    if (action === 'unmatch' || action === 'ignore') {
      if (t.finMatch) await tx.finBankMatch.delete({ where: { txnId } });
      await tx.bankTransaction.update({ where: { txnId }, data: { status: action === 'ignore' ? 'IGNORED' : 'UNMATCHED' } });
    } else {
      const l = await tx.finJournalLine.findFirst({ where: { lineId: String(lineId), bankAccountId }, include: { bankMatch: true } });
      if (!l) throw new FinanceError('Ledger entry not found.');
      if (t.finMatch || l.bankMatch) throw new FinanceError('One of these is already matched.');
      if (paise(l.debit) - paise(l.credit) !== paise(t.credit) - paise(t.debit)) throw new FinanceError('The amounts are different.');
      await tx.finBankMatch.create({ data: { txnId, lineId } });
      await tx.bankTransaction.update({ where: { txnId }, data: { status: 'MATCHED' } });
    }
    await audit(tx, { companyId, userId, action: (action || 'match').toUpperCase(), entity: 'BANK_LINE', entityId: txnId });
  });
}

module.exports = { uploadStatement, autoMatch, match };
