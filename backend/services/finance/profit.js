'use strict';
// Profit, distribution between the company and members, and withdrawals.
const { FinanceError, paise, positive, rupees, show, split } = require('./money');
const { day, withCompany, dr, cr, post, reverse, standing, balances, audit } = require('./ledger');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const settingsFor = async (tx, companyId) =>
  (await tx.finSettings.findUnique({ where: { companyId } })) || { basis: 'CASH', minReserve: 40000, reservePolicy: 'APPROVAL' };

// Everything the dashboard shows for a company, in paise
async function position(tx, companyId, range = {}) {
  const { total: t, bank, profit, reimbursement } = await balances(tx, companyId, range);
  const reserve = paise((await settingsFor(tx, companyId)).minReserve);
  const cashProfit = -t.INCOME - t.EXPENSE, gstDue = -(t.GST_OUTPUT + t.GST_INPUT + t.GST_PAID);
  const payable = -t.PAYABLE, reimbursements = -t.MEMBER_REIMBURSEMENT;
  const out = {
    income: -t.INCOME, incomePending: -t.INCOME_PENDING, expense: t.EXPENSE, expensePending: t.EXPENSE_PENDING,
    cashProfit, accrualProfit: cashProfit - t.INCOME_PENDING - t.EXPENSE_PENDING,
    distributed: t.PROFIT_DISTRIBUTED, distributable: cashProfit - t.PROFIT_DISTRIBUTED, companyProfit: -t.COMPANY_PROFIT,
    receivable: t.RECEIVABLE, payable, gstOutput: -t.GST_OUTPUT, gstInput: t.GST_INPUT, gstPaid: t.GST_PAID, gstDue, tdsReceivable: t.TDS_RECEIVABLE,
    bank: t.BANK, bankAccounts: bank, reserve, shortfall: Math.max(0, reserve - t.BANK), reimbursements,
    // GST credit carried forward is not cash, so a negative due never adds to free money
    free: t.BANK - reserve - Math.max(0, gstDue) - payable - reimbursements,
    memberProfit: profit, memberReimbursement: reimbursement,
  };
  for (const k in out) if (out[k] === 0) out[k] = 0;   // -0 would print as "-0"
  return out;
}

// ── Share rules ──────────────────────────────────────────────
// shares: [{ memberId: null | id, percent }], null being the company itself
async function setShares(companyId, { effectiveFrom, shares }, userId) {
  const from = day(effectiveFrom, 'Effective date');
  if (!Array.isArray(shares) || !shares.length) throw new FinanceError('Add at least one share.');
  split(0, shares.map((s) => s.percent));
  if (new Set(shares.map((s) => s.memberId || 'company')).size !== shares.length) throw new FinanceError('Each member can appear only once.');
  return withCompany(companyId, async (tx) => {
    const ids = shares.map((s) => s.memberId).filter(Boolean);
    if (await tx.finMember.count({ where: { memberId: { in: ids }, isActive: true } }) !== ids.length) throw new FinanceError('A member is missing or inactive.');
    const last = await lastDistribution(tx, companyId);
    if (last && from <= last.upTo) throw new FinanceError('Profit up to this date is already distributed. Choose a later date.');
    if (await tx.finShareRule.findUnique({ where: { companyId_effectiveFrom: { companyId, effectiveFrom: from } } })) throw new FinanceError('A split already starts on this date. Choose another date.', 'DUPLICATE');
    const rule = await tx.finShareRule.create({ data: { companyId, effectiveFrom: from, createdByUserId: userId || null, lines: { create: shares.map((s) => ({ memberId: s.memberId || null, percent: s.percent })) } } });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'SHARE_RULE', entityId: rule.ruleId, after: { effectiveFrom: from.toISOString().slice(0, 10), shares } });
    return rule;
  });
}

const lastDistribution = (tx, companyId) => tx.finDistribution.findFirst({ where: { companyId, status: 'FINAL' }, orderBy: [{ upTo: 'desc' }, { createdAt: 'desc' }] });

// ── Distribution ─────────────────────────────────────────────
// Distributable profit is cumulative (all cash profit up to the date, less what was
// already distributed). A loss, or a late correction to an old month, therefore
// carries into the next distribution and finalised ones never change.
async function previewDistribution(tx, companyId, upTo) {
  const to = day(upTo, 'Date'), last = await lastDistribution(tx, companyId);
  if (last && to <= last.upTo) throw new FinanceError('Profit up to this date is already distributed.');
  const { cashProfit } = await position(tx, companyId, { to });
  const { distributed } = await position(tx, companyId);
  const available = cashProfit - distributed;
  const rules = await tx.finShareRule.findMany({ where: { companyId, effectiveFrom: { lte: to } }, orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { member: true } } } });
  const rule = need(rules[0], 'Set the profit split first.');
  const first = last ? null : await tx.finJournal.findFirst({ where: { companyId, lines: { some: { account: { in: ['INCOME', 'EXPENSE'] } } } }, orderBy: { date: 'asc' } });
  const start = last ? new Date(last.upTo.getTime() + 86400000) : first ? first.date : to;
  if (rule.effectiveFrom > start) {
    const until = new Date(rule.effectiveFrom.getTime() - 86400000).toISOString().slice(0, 10);
    throw new FinanceError(rules.length > 1 ? `The split changes inside this period. Distribute up to ${until} first.` : 'The profit split must start on or before the first income or expense.', 'SPLIT_CHANGED');
  }
  const lines = [...rule.lines].sort((a, b) => (a.memberId ? 1 : 0) - (b.memberId ? 1 : 0) || a.member?.name.localeCompare(b.member?.name));
  const parts = (amount) => { const s = split(amount, lines.map((l) => l.percent)); return lines.map((l, i) => ({ memberId: l.memberId, name: l.member?.name || 'Company', percent: Number(l.percent), amount: s[i] })); };
  return { upTo: to, available, parts, lines: available > 0 ? parts(available) : [] };
}

async function distribute(companyId, { upTo, amount }, userId) {
  return withCompany(companyId, async (tx) => {
    const v = await previewDistribution(tx, companyId, upTo);
    const p = amount === undefined || amount === null || amount === '' ? v.available : positive(amount, 'Amount');
    if (v.available <= 0) throw new FinanceError('There is no profit to distribute.');
    if (p > v.available) throw new FinanceError(`Only ${show(v.available)} profit can be distributed.`);
    const lines = v.parts(p);
    const j = await post(tx, { companyId, date: v.upTo, kind: 'DISTRIBUTION', sourceType: 'DISTRIBUTION', sourceId: companyId, userId,
      lines: [dr('PROFIT_DISTRIBUTED', p), ...lines.map((l) => (l.memberId ? cr('MEMBER_PROFIT', l.amount, { memberId: l.memberId }) : cr('COMPANY_PROFIT', l.amount)))] });
    const d = await tx.finDistribution.create({ data: { companyId, upTo: v.upTo, amount: rupees(p), journalId: j.journalId, createdByUserId: userId || null,
      lines: { create: lines.map((l) => ({ memberId: l.memberId, percent: l.percent, amount: rupees(l.amount) })) } }, include: { lines: true } });
    await audit(tx, { companyId, userId, action: 'CREATE', entity: 'DISTRIBUTION', entityId: d.distributionId, after: { amount: rupees(p) } });
    return d;
  });
}

async function reverseDistribution(companyId, distributionId, { date, reason }, userId) {
  need(reason, 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    const last = await lastDistribution(tx, companyId);
    if (!last || last.distributionId !== distributionId) throw new FinanceError('Only the latest distribution can be reversed.');
    await reverse(tx, last.journalId, { date, userId, reason });
    if (Object.values((await balances(tx, companyId)).profit).some((b) => b < 0)) throw new FinanceError('Members have already withdrawn from this distribution.');
    await tx.finDistribution.update({ where: { distributionId }, data: { status: 'REVERSED' } });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'DISTRIBUTION', entityId: distributionId, reason });
  });
}

// ── Withdrawals and reimbursements ───────────────────────────
// `hard` problems always stop it; a reserve shortfall follows the company's policy.
async function checkWithdrawal(tx, w) {
  const pos = await position(tx, w.companyId), p = paise(w.amount), reimburse = w.kind === 'REIMBURSEMENT';
  const others = await tx.finWithdrawal.findMany({ where: { companyId: w.companyId, status: 'APPROVED', NOT: { withdrawalId: w.withdrawalId || '' } } });
  const held = (f) => others.filter(f).reduce((a, o) => a + paise(o.amount), 0);
  const owed = ((reimburse ? pos.memberReimbursement : pos.memberProfit)[w.memberId] || 0) - held((o) => o.memberId === w.memberId && o.kind === w.kind);
  const inBank = (pos.bankAccounts[w.bankAccountId] || 0) - held((o) => o.bankAccountId === w.bankAccountId);
  // Money owed back to members is already set aside in `free`, so a reimbursement does not use it up
  const free = pos.free - held((o) => o.kind === 'PROFIT') + (reimburse ? p : 0);
  const hard = p > owed ? `Only ${show(Math.max(owed, 0))} is payable to this member.` : p > inBank ? `That account only has ${show(Math.max(inBank, 0))} available.` : null;
  return { hard, free, short: Math.max(0, p - free) };
}

async function requestWithdrawal(companyId, b, userId) {
  const amount = positive(b.amount, 'Amount'), kind = b.kind === 'REIMBURSEMENT' ? 'REIMBURSEMENT' : 'PROFIT';
  return withCompany(companyId, async (tx) => {
    need(await tx.finMember.findUnique({ where: { memberId: String(b.memberId) } }), 'Member not found.');
    need(await tx.finBankAccount.findFirst({ where: { bankAccountId: String(b.bankAccountId), companyId, isActive: true } }), 'Bank account not found.');
    const data = { companyId, memberId: b.memberId, bankAccountId: b.bankAccountId, kind, amount: rupees(amount) };
    const check = await checkWithdrawal(tx, data);
    if (check.hard) throw new FinanceError(check.hard);
    const w = await tx.finWithdrawal.create({ data: { ...data, requestedByUserId: userId || null } });
    await audit(tx, { companyId, userId, action: 'REQUEST', entity: 'WITHDRAWAL', entityId: w.withdrawalId, after: { kind, amount: rupees(amount) } });
    return { ...w, short: check.short };
  });
}

// approver: { userId, role }
async function approveWithdrawal(companyId, withdrawalId, { reason } = {}, approver) {
  return withCompany(companyId, async (tx) => {
    const w = need(await tx.finWithdrawal.findFirst({ where: { withdrawalId, companyId, status: 'REQUESTED' }, include: { member: true } }), 'No open request found.');
    if (approver.role !== 'SUPER_ADMIN' && approver.role !== 'ADMIN') throw new FinanceError('Only an admin can approve this.', 'FORBIDDEN');
    if (approver.role === 'ADMIN' && w.member.userId && w.member.userId === approver.userId) throw new FinanceError('You cannot approve your own withdrawal.', 'FORBIDDEN');
    const { hard, short } = await checkWithdrawal(tx, w), { reservePolicy } = await settingsFor(tx, companyId);
    if (hard) throw new FinanceError(hard);
    const why = String(reason || '').trim() || null;
    if (short && reservePolicy === 'BLOCK') throw new FinanceError(`This is ${show(short)} more than the safe balance, and the company blocks that.`, 'RESERVE');
    if (short && reservePolicy === 'APPROVAL' && !why) throw new FinanceError(`This is ${show(short)} more than the safe balance. Give a reason to approve it.`, 'RESERVE');
    await audit(tx, { companyId, userId: approver.userId, action: 'APPROVE', entity: 'WITHDRAWAL', entityId: withdrawalId, after: { short: rupees(short) }, reason: why });
    return tx.finWithdrawal.update({ where: { withdrawalId }, data: { status: 'APPROVED', approvedByUserId: approver.userId || null, overrideReason: short ? why : null } });
  });
}

async function rejectWithdrawal(companyId, withdrawalId, { reason }, userId) {
  need(reason, 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    need(await tx.finWithdrawal.findFirst({ where: { withdrawalId, companyId, status: { in: ['REQUESTED', 'APPROVED'] } } }), 'No open request found.');
    await audit(tx, { companyId, userId, action: 'REJECT', entity: 'WITHDRAWAL', entityId: withdrawalId, reason });
    return tx.finWithdrawal.update({ where: { withdrawalId }, data: { status: 'REJECTED' } });
  });
}

async function payWithdrawal(companyId, withdrawalId, { date, reference }, userId) {
  const paidOn = day(date, 'Payment date');
  return withCompany(companyId, async (tx) => {
    const w = need(await tx.finWithdrawal.findFirst({ where: { withdrawalId, companyId, status: 'APPROVED' } }), 'This withdrawal is not approved.');
    // Balances may have changed since approval. A new reserve shortfall needs a fresh approval.
    const { hard, short } = await checkWithdrawal(tx, w), { reservePolicy } = await settingsFor(tx, companyId);
    if (hard) throw new FinanceError(hard);
    if (short && !w.overrideReason && reservePolicy !== 'WARN') throw new FinanceError(`The bank balance has changed: this is now ${show(short)} more than the safe balance. Reject it and request again.`, 'RESERVE');
    const p = paise(w.amount);
    await post(tx, { companyId, date: paidOn, kind: 'WITHDRAWAL', sourceType: 'WITHDRAWAL', sourceId: withdrawalId, memo: reference, userId,
      lines: [dr(w.kind === 'REIMBURSEMENT' ? 'MEMBER_REIMBURSEMENT' : 'MEMBER_PROFIT', p, { memberId: w.memberId }), cr('BANK', p, { bankAccountId: w.bankAccountId })] });
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'WITHDRAWAL', entityId: withdrawalId, after: { reference: reference || null } });
    return tx.finWithdrawal.update({ where: { withdrawalId }, data: { status: 'PAID', paidOn, reference: reference || null } });
  });
}

async function reverseWithdrawal(companyId, withdrawalId, { date, reason }, userId) {
  need(reason, 'A reason is required.');
  return withCompany(companyId, async (tx) => {
    need(await tx.finWithdrawal.findFirst({ where: { withdrawalId, companyId, status: 'PAID' } }), 'No paid withdrawal found.');
    const [j] = await standing(tx, 'WITHDRAWAL', withdrawalId);
    await reverse(tx, j.journalId, { date, userId, reason });
    await audit(tx, { companyId, userId, action: 'REVERSE', entity: 'WITHDRAWAL', entityId: withdrawalId, reason });
    return tx.finWithdrawal.update({ where: { withdrawalId }, data: { status: 'REVERSED' } });
  });
}

module.exports = { position, setShares, previewDistribution, distribute, reverseDistribution, requestWithdrawal, approveWithdrawal, rejectWithdrawal, payWithdrawal, reverseWithdrawal };
