'use strict';
// Profit, distribution between the company and members, and withdrawals.
const { FinanceError, paise, positive, rupees, show, split } = require('./money');
const { day, withCompany, dr, cr, post, reverse, standing, balances, audit } = require('./ledger');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const settingsFor = async (tx, companyId) =>
  (await tx.finSettings.findUnique({ where: { companyId } })) || { basis: 'CASH', minReserve: 40000, reservePolicy: 'APPROVAL' };

// The holding amount stays in the account, so it comes off the profit before anyone gets a share.
// It is not an expense, and it never turns a profit into a loss.
const toShare = (profit, reserve) => (profit > 0 ? Math.max(0, profit - Math.max(0, reserve)) : profit);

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
    toShare: toShare(cashProfit - t.PROFIT_DISTRIBUTED, reserve),
    receivable: t.RECEIVABLE, payable, gstOutput: -t.GST_OUTPUT, gstInput: t.GST_INPUT, gstPaid: t.GST_PAID, gstDue, tdsReceivable: t.TDS_RECEIVABLE,
    bank: t.BANK, bankAccounts: bank, reserve, shortfall: Math.max(0, reserve - t.BANK), reimbursements,
    // GST credit carried forward is not cash, so a negative due never adds to free money
    free: t.BANK - reserve - Math.max(0, gstDue) - payable - reimbursements,
    memberProfit: profit, memberReimbursement: reimbursement,
  };
  for (const k in out) if (out[k] === 0) out[k] = 0;   // -0 would print as "-0"
  return out;
}

// A split saved again for the same date replaces the earlier one
const NEWEST_SPLIT = [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }];

// ── Share rules ──────────────────────────────────────────────
// shares: [{ memberId: null | id, percent }], null being the company itself
async function setShares(companyId, { effectiveFrom, shares }, userId) {
  return withCompany(companyId, (tx) => saveSplit(tx, companyId, day(effectiveFrom, 'Effective date'), shares, userId));
}
async function saveSplit(tx, companyId, from, shares, userId) {
  if (!Array.isArray(shares) || !shares.length) throw new FinanceError('Add at least one share.');
  split(0, shares.map((s) => s.percent));
  if (new Set(shares.map((s) => s.memberId || 'company')).size !== shares.length) throw new FinanceError('Each member can appear only once.');
  const ids = shares.map((s) => s.memberId).filter(Boolean);
  if (await tx.finMember.count({ where: { memberId: { in: ids }, isActive: true } }) !== ids.length) throw new FinanceError('A member is missing or inactive.');
  const last = await lastDistribution(tx, companyId);
  if (last && from <= last.upTo) throw new FinanceError('Profit up to this date is already distributed. Choose a later date.');
  const rule = await tx.finShareRule.create({ data: { companyId, effectiveFrom: from, createdByUserId: userId || null, lines: { create: shares.map((s) => ({ memberId: s.memberId || null, percent: s.percent })) } } });
  await audit(tx, { companyId, userId, action: 'CREATE', entity: 'SHARE_RULE', entityId: rule.ruleId, after: { effectiveFrom: from.toISOString().slice(0, 10), shares } });
  return rule;
}

const contact = (b) => {
  const phone = String(b.phone ?? '').replace(/[\s()-]/g, '') || null, email = String(b.email ?? '').trim().toLowerCase() || null;
  if (phone && !/^\+?\d{10,15}$/.test(phone)) throw new FinanceError('Enter a valid mobile number, at least 10 digits.');
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new FinanceError('Enter a valid email address.');
  return { phone, email };
};

// Adds a person, new or already a member, to a company's split. Their share comes out
// of the company's own, so the split still adds up to 100%.
async function addMember(companyId, b, userId) {
  const percent = Math.round(Number(b.percent) * 1000) / 1000, details = contact(b), name = String(b.name ?? '').trim().slice(0, 80);
  if (b.percent === '' || b.percent == null || !(percent >= 0 && percent <= 100)) throw new FinanceError('Sharing % must be between 0 and 100.');
  if (!b.memberId) need(name, 'Name is required.');
  return withCompany(companyId, async (tx) => {
    let memberId = b.memberId;
    if (!memberId) {
      if (await tx.finMember.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) throw new FinanceError(`${name} is already a member. Choose the name under Person.`, 'DUPLICATE');
      memberId = (await tx.finMember.create({ data: { name, ...details } })).memberId;
      await audit(tx, { companyId, userId, action: 'CREATE', entity: 'MEMBER', entityId: memberId, after: { name } });
    }
    if (!percent) return { memberId };
    const rule = await tx.finShareRule.findFirst({ where: { companyId }, orderBy: NEWEST_SPLIT, include: { lines: true } });
    const lines = (rule?.lines || [{ memberId: null, percent: 100 }]).map((l) => ({ memberId: l.memberId, percent: Number(l.percent) }));
    if (lines.some((l) => l.memberId === memberId)) throw new FinanceError('This member already has a share in this company. Change it in the profit split.', 'DUPLICATE');
    const own = lines.find((l) => !l.memberId)?.percent || 0;
    if (percent > own) throw new FinanceError(`Only ${own}% is left with the company. Lower another share first.`);
    const from = day(b.effectiveFrom, 'Start date of the share');
    if (rule && from < rule.effectiveFrom) throw new FinanceError(`The present split starts on ${rule.effectiveFrom.toISOString().slice(0, 10)}. Choose that date or a later one.`);
    await saveSplit(tx, companyId, from, [{ memberId: null, percent: Math.round((own - percent) * 1000) / 1000 }, ...lines.filter((l) => l.memberId), { memberId, percent }], userId);
    return { memberId };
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
  const { distributed, reserve } = await position(tx, companyId);
  const available = toShare(cashProfit - distributed, reserve);
  const rules = await tx.finShareRule.findMany({ where: { companyId, effectiveFrom: { lte: to } }, orderBy: NEWEST_SPLIT, include: { lines: { include: { member: true } } } });
  const rule = need(rules[0], 'Set the profit split first.');
  const first = last ? null : await tx.finJournal.findFirst({ where: { companyId, lines: { some: { account: { in: ['INCOME', 'EXPENSE'] } } } }, orderBy: { date: 'asc' } });
  const start = last ? new Date(last.upTo.getTime() + 86400000) : first ? first.date : to;
  if (rule.effectiveFrom > start) {
    const until = new Date(rule.effectiveFrom.getTime() - 86400000).toISOString().slice(0, 10);
    throw new FinanceError(rules.some((x) => x.effectiveFrom < rule.effectiveFrom) ? `The split changes inside this period. Distribute up to ${until} first.` : 'The profit split must start on or before the first income or expense.', 'SPLIT_CHANGED');
  }
  const lines = [...rule.lines].sort((a, b) => (a.memberId ? 1 : 0) - (b.memberId ? 1 : 0) || a.member?.name.localeCompare(b.member?.name));
  const parts = (amount) => { const s = split(amount, lines.map((l) => l.percent)); return lines.map((l, i) => ({ memberId: l.memberId, name: l.member?.name || 'Company', percent: Number(l.percent), amount: s[i] })); };
  return { upTo: to, available, parts, lines: available > 0 ? parts(available) : [] };
}

async function distribute(companyId, { upTo, amount }, userId) {
  return withCompany(companyId, async (tx) => {
    const v = await previewDistribution(tx, companyId, upTo);
    const p = amount === undefined || amount === null || amount === '' ? v.available : positive(amount, 'Amount');
    if (v.available <= 0) throw new FinanceError('There is no profit to distribute after the holding amount.');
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
  // Money owed back to members is already set aside in `free`, so a reimbursement does not use it up
  const free = pos.free - held((o) => o.kind === 'PROFIT') + (reimburse ? p : 0);
  const hard = p > owed ? `Only ${show(Math.max(owed, 0))} is payable to this member.` : null;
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
    if (short && !w.overrideReason && reservePolicy !== 'WARN') throw new FinanceError(`The safe balance has changed: this is now ${show(short)} more than the safe balance. Reject it and request again.`, 'RESERVE');
    const p = paise(w.amount);
    await post(tx, { companyId, date: paidOn, kind: 'WITHDRAWAL', sourceType: 'WITHDRAWAL', sourceId: withdrawalId, memo: reference, userId,
      lines: [dr(w.kind === 'REIMBURSEMENT' ? 'MEMBER_REIMBURSEMENT' : 'MEMBER_PROFIT', p, { memberId: w.memberId }), cr('BANK', p, { bankAccountId: w.bankAccountId })] });
    await audit(tx, { companyId, userId, action: 'PAY', entity: 'WITHDRAWAL', entityId: withdrawalId, after: { reference: reference || null } });
    return tx.finWithdrawal.update({ where: { withdrawalId }, data: { status: 'PAID', paidOn, reference: reference || null } });
  });
}

// Money a member has already taken from their profit, recorded in one step. It may be
// more than what is distributed so far: the next distribution then makes up for it.
// One entry for profit a member has taken: checks it against the safe balance and posts it
async function drawingTx(tx, companyId, { m, bankAccountId, amount, date, comment }, by, withdrawalId) {
  const { short } = await checkWithdrawal(tx, { companyId, memberId: m.memberId, kind: 'PROFIT', amount: rupees(amount), withdrawalId }), { reservePolicy } = await settingsFor(tx, companyId);
  if (short && reservePolicy === 'BLOCK') throw new FinanceError(`This is ${show(short)} more than the safe balance, and the company blocks that.`, 'RESERVE');
  if (short && reservePolicy === 'APPROVAL' && !comment) throw new FinanceError(`This is ${show(short)} more than the safe balance. Write a comment to record it.`, 'RESERVE');
  const data = { memberId: m.memberId, amount: rupees(amount), paidOn: date, reference: comment, overrideReason: short ? comment : null };
  const w = withdrawalId ? await tx.finWithdrawal.update({ where: { withdrawalId }, data })
    : await tx.finWithdrawal.create({ data: { ...data, companyId, bankAccountId, kind: 'PROFIT', status: 'PAID', requestedByUserId: by.userId || null, approvedByUserId: by.userId || null } });
  await post(tx, { companyId, date, kind: 'WITHDRAWAL', sourceType: 'WITHDRAWAL', sourceId: w.withdrawalId, memo: comment || `Profit taken by ${m.name}`, userId: by.userId, lines: [dr('MEMBER_PROFIT', amount, { memberId: m.memberId }), cr('BANK', amount, { bankAccountId })] });
  return { w, short };
}
const drawing = (b) => ({ amount: positive(b.amount, 'Amount'), date: day(b.date, 'Date'), comment: String(b.comment || '').trim().slice(0, 500) || null });

async function recordDrawing(companyId, b, by) {
  const d = drawing(b);
  return withCompany(companyId, async (tx) => {
    const m = need(await tx.finMember.findFirst({ where: { memberId: String(b.memberId), isActive: true } }), 'Member not found.');
    if (by.role !== 'SUPER_ADMIN' && m.userId && m.userId === by.userId) throw new FinanceError('Ask another admin to record money you took yourself.', 'FORBIDDEN');
    const bank = need(await tx.finBankAccount.findFirst({ where: { bankAccountId: String(b.bankAccountId), companyId, isActive: true } }), 'Bank account not found.');
    const { w, short } = await drawingTx(tx, companyId, { ...d, m, bankAccountId: bank.bankAccountId }, by);
    await audit(tx, { companyId, userId: by.userId, action: 'PAY', entity: 'WITHDRAWAL', entityId: w.withdrawalId, after: { amount: rupees(d.amount), short: rupees(short) }, reason: d.comment });
    return w;
  });
}

// Corrects profit already taken. Changing only the comment leaves the accounts alone.
async function editDrawing(companyId, withdrawalId, b, by) {
  const d = drawing(b), iso = (x) => x.toISOString().slice(0, 10);
  return withCompany(companyId, async (tx) => {
    const old = need(await tx.finWithdrawal.findFirst({ where: { withdrawalId, companyId, status: 'PAID', kind: 'PROFIT' } }), 'Entry not found. It may have been reversed.');
    const m = need(await tx.finMember.findFirst({ where: { memberId: String(b.memberId), OR: [{ isActive: true }, { memberId: old.memberId }] } }), 'Member not found.');
    if (paise(old.amount) === d.amount && iso(old.paidOn) === iso(d.date) && old.memberId === m.memberId) {
      if (old.overrideReason && !d.comment) throw new FinanceError('This was more than the safe balance, so it needs a comment.', 'RESERVE');
      await tx.finWithdrawal.update({ where: { withdrawalId }, data: { reference: d.comment, ...(old.overrideReason && { overrideReason: d.comment }) } });
    } else {
      const [j] = await standing(tx, 'WITHDRAWAL', withdrawalId);
      await reverse(tx, j.journalId, { date: j.date, userId: by.userId, reason: 'Entry edited' });
      await drawingTx(tx, companyId, { ...d, m, bankAccountId: old.bankAccountId }, by, withdrawalId);
    }
    await audit(tx, { companyId, userId: by.userId, action: 'UPDATE', entity: 'WITHDRAWAL', entityId: withdrawalId, before: { memberId: old.memberId, amount: Number(old.amount), date: iso(old.paidOn), comment: old.reference }, after: { memberId: m.memberId, amount: rupees(d.amount), date: iso(d.date), comment: d.comment } });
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

module.exports = { NEWEST_SPLIT, position, toShare, setShares, addMember, contact, previewDistribution, distribute, reverseDistribution, requestWithdrawal, approveWithdrawal, rejectWithdrawal, payWithdrawal, recordDrawing, editDrawing, reverseWithdrawal };
