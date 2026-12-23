// backend/controllers/financeHubController.js — API for the Finance Hub dashboard
const prisma = require('../lib/prisma');
const { FinanceError, paise, rupees, show } = require('../services/finance/money');
const { day, withCompany, audit } = require('../services/finance/ledger');
const P = require('../services/finance/posting');
const R = require('../services/finance/records');
const F = require('../services/finance/profit');
const H = require('../services/finance/hub');
const B = require('../services/finance/bankMatch');
const reports = require('../services/finance/reports');
const sheet = require('../services/finance/sheetSync');
const { TYPES } = require('../services/finance/exportFile');

const need = (v, message) => { if (!v) throw new FinanceError(message); return v; };
const text = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) || null : null);
const list = (v) => (Array.isArray(v) ? v : []);

function fail(res, err) {
  if (err instanceof FinanceError) return res.status({ FORBIDDEN: 403, DUPLICATE: 409, IN_ACCOUNTS: 409 }[err.code] || 400).json({ success: false, error: { code: err.code, message: err.message } });
  if (err.code === 'P2002') return res.status(409).json({ success: false, error: { code: 'DUPLICATE', message: 'This is already recorded.' } });
  console.error('[finance-hub]', err);
  return res.status(500).json({ success: false, error: { message: 'Something went wrong. Nothing was saved.' } });
}
const handle = (fn) => async (req, res) => {
  try {
    if (req.body && req.body.customValues !== undefined) req.body.customValues = cleanCustom(req.body.customValues);
    const data = await fn(req, req.params.companyId, req.user?.userId);
    return res.json({ success: true, data: data ?? null });
  } catch (err) { return fail(res, err); }
};
const cleanCustom = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [k.slice(0, 80), text(x, 500)]).filter(([, x]) => x !== null)) : {});
const superOnly = (req) => { if (req.user.role !== 'SUPER_ADMIN') throw new FinanceError('Only a Super Admin can change this.', 'FORBIDDEN'); };

// ── Reading (one company, or all the ones this login may see) ─
exports.overview = handle((req) => H.overview(req.user, req.query));
exports.tax = handle((req) => H.tax(req.user, req.query));
exports.profit = handle((req) => H.profit(req.user, req.query));
exports.bank = handle((req) => H.bank(req.user, req.query));
exports.invoices = handle(async (req) => H.invoices(await H.companiesFor(req.user, req.query.companyId), req.query, { all: true }));
exports.expenses = handle(async (req) => {
  const cos = await H.companiesFor(req.user, req.query.companyId), r = H.range(req.query);
  const [rows, all, paid] = await Promise.all([H.expenses(cos, r, { category: req.query.category }), H.members(cos, await H.positions(cos, r)), H.withdrawals(cos, { r })]);
  return { range: r, expenses: rows, taken: paid.filter((w) => w.kind === 'PROFIT' && w.status === 'PAID'), reimbursements: all.members.filter((m) => m.reimbursementDue > 0).map((m) => ({ memberId: m.memberId, name: m.name, amount: m.reimbursementDue })) };
});
exports.entries = handle(async (req) => H.entries(await H.companiesFor(req.user, req.query.companyId), H.range(req.query)));

const DEFAULT_CATEGORIES = { INCOME: ['Services', 'Software', 'Consulting', 'Other income'], EXPENSE: ['RENT', 'SALARY', 'SOFTWARE', 'TRAVEL', 'VENDOR', 'UTILITIES', 'TAX', 'MARKETING', 'OTHER'] };
const DEFAULT_SECTIONS = [{ name: '194J', rate: 10 }, { name: '194C', rate: 2 }, { name: '194I', rate: 10 }, { name: '194H', rate: 2 }];

// Everything the forms need to offer choices
exports.setup = handle(async (req) => {
  const [cos, others] = await Promise.all([H.companiesFor(req.user), H.companiesFor(req.user, null, { others: true })]), ids = H.ids(cos);
  const [settings, categories, fields, accounts, members, splits, dists] = await Promise.all([
    prisma.finSettings.findMany({ where: { companyId: { in: ids } } }), prisma.finCategory.findMany({ where: { companyId: { in: ids } }, orderBy: { name: 'asc' } }),
    prisma.finCustomField.findMany({ where: { companyId: { in: ids } }, orderBy: { label: 'asc' } }),
    prisma.finBankAccount.findMany({ where: { companyId: { in: ids } }, orderBy: { createdAt: 'asc' } }), prisma.finMember.findMany({ orderBy: { createdAt: 'asc' }, include: { user: { select: { userId: true, name: true } } } }),
    prisma.finShareRule.findMany({ where: { companyId: { in: ids } }, orderBy: F.NEWEST_SPLIT, include: { lines: true } }), prisma.finDistribution.findMany({ where: { companyId: { in: ids }, status: 'FINAL' }, orderBy: { upTo: 'desc' }, select: { companyId: true, upTo: true } }),
  ]);
  // A new share counts from the start of the present split, unless profit since then is already distributed
  const shareFrom = (c, rule, last) => { const from = rule ? H.iso(rule.effectiveFrom) : c.startDate; if (!last || from > H.iso(last.upTo)) return from; const next = H.iso(new Date(last.upTo.getTime() + 86400000)); return next > H.today() ? next : H.today(); };
  return {
    role: req.user.role, readOnly: !!req.user.hubOnly, today: H.today(), otherCompanies: (req.user.hubOnly ? [] : others).map((c) => ({ companyId: c.companyId, name: c.name })),
    companies: cos.map((c) => {
      const s = settings.find((x) => x.companyId === c.companyId), own = categories.filter((x) => x.companyId === c.companyId);
      const names = (kind) => { const mine = own.filter((x) => x.kind === kind), off = new Set(mine.filter((x) => !x.isActive).map((x) => x.name)); return [...new Set([...DEFAULT_CATEGORIES[kind], ...mine.map((x) => x.name)])].map((name) => ({ name, isActive: !off.has(name) })); };
      const rule = splits.find((x) => x.companyId === c.companyId), last = dists.find((x) => x.companyId === c.companyId);
      return { ...c, shares: (rule?.lines || []).map((l) => ({ memberId: l.memberId, percent: Number(l.percent) })), shareFrom: shareFrom(c, rule, last), minReserve: Number(s?.minReserve ?? 40000), reservePolicy: s?.reservePolicy || 'APPROVAL', gstRates: s?.gstRates || [0, 5, 12, 18, 28, 40], tdsSections: s?.tdsSections?.length ? s.tdsSections : DEFAULT_SECTIONS, paymentMethods: s?.paymentMethods || ['BANK', 'UPI', 'CASH'],
        categories: { INCOME: names('INCOME'), EXPENSE: names('EXPENSE') }, customFields: fields.filter((x) => x.companyId === c.companyId), bankAccounts: accounts.filter((x) => x.companyId === c.companyId).map(({ bankAccountId, name, bankName, last4, isActive }) => ({ bankAccountId, name, bankName, last4, isActive })) };
    }),
    members: members.map((m) => ({ memberId: m.memberId, name: m.name, isActive: m.isActive, user: m.user, ...(req.user.role === 'SUPER_ADMIN' && { phone: m.phone, email: m.email }) })),
  };
});

// A member's own login sees only their own share, in the companies they have a share in
exports.me = handle(async (req) => {
  const m = await prisma.finMember.findUnique({ where: { userId: req.user.userId } });
  if (!m) return null;
  const cos = (await prisma.company.findMany({ where: { deletedAt: null, OR: [{ finShareRules: { some: { lines: { some: { memberId: m.memberId } } } } }, { finWithdrawals: { some: { memberId: m.memberId } } }, { finJournals: { some: { lines: { some: { memberId: m.memberId } } } } }] }, select: { companyId: true, name: true, gst: true }, orderBy: { name: 'asc' } }));
  const rows = await Promise.all(cos.map(async (c) => {
    const [pos, rule] = await Promise.all([H.positions([c], { from: '1900-01-01', to: '9999-12-31' }), H.currentRule(c.companyId)]);
    const { members: [x] } = await H.members([c], pos, m.memberId), line = rule?.lines.find((l) => l.memberId === m.memberId);
    return { companyId: c.companyId, company: c.name, percent: line ? Number(line.percent) : 0, earned: x.earned, waiting: x.waiting, withdrawn: x.withdrawn, reimbursed: x.reimbursed, left: x.left, reimbursementDue: x.reimbursementDue };
  }));
  // The companies together, as on the Overview
  const { members: [both] } = await H.members(cos, await H.positions(cos, { from: '1900-01-01', to: '9999-12-31' }), m.memberId);
  return { name: m.name, companies: rows, total: { ...H.addUp(rows.map(({ companyId, company, percent, ...x }) => x)), waiting: both.waiting }, withdrawals: (await H.withdrawals(cos, { memberId: m.memberId })).map(({ reason, bankAccountId, account, ...w }) => w) };
});

// ── Invoices and payments ────────────────────────────────────
exports.importInvoice = handle(async (req, c, u) => { await R.importInvoice(c, req.params.id, req.body, u); });
exports.removeInvoice = handle(async (req, c, u) => { await P.reverseInvoice(c, req.params.id, { reason: req.body.reason }, u); await prisma.invoice.update({ where: { invoiceId: req.params.id }, data: { inFinance: false } }); });
exports.recordReceipt = handle(async (req, c, u) => ({ receiptId: (await P.recordReceipt(c, req.params.id, req.body, u)).receiptId }));
exports.reverseReceipt = handle(async (req, c, u) => { await P.reverseReceipt(c, req.params.id, { date: req.body.date || H.today(), reason: req.body.reason }, u); });
exports.updateTds = handle((req, c, u) => withCompany(c, async (tx) => {
  const r = need(await tx.finReceipt.findFirst({ where: { receiptId: req.params.id, companyId: c, status: 'POSTED', tdsAmount: { gt: 0 } } }), 'TDS record not found.');
  const tdsCertificate = text(req.body.certificate), tdsStatus = req.body.status === 'VERIFIED' ? 'VERIFIED' : tdsCertificate ? 'CERTIFICATE' : 'PENDING';
  if (tdsStatus === 'VERIFIED' && !tdsCertificate) throw new FinanceError('Enter the certificate number before verifying.');
  const data = { tdsCertificate, tdsStatus, tdsSection: text(req.body.section) || r.tdsSection };
  await tx.finReceipt.update({ where: { receiptId: r.receiptId }, data });
  await audit(tx, { companyId: c, userId: u, action: 'UPDATE', entity: 'TDS', entityId: r.receiptId, before: { tdsCertificate: r.tdsCertificate, tdsStatus: r.tdsStatus }, after: data });
}));

// ── Expenses, entries, GST ───────────────────────────────────
const back = (req) => ({ date: req.body.date || H.today(), reason: req.body.reason });
exports.createExpense = handle(async (req, c, u) => ({ expenseId: (await R.createExpense(c, req.body, u)).expenseId }));
exports.payExpense = handle(async (req, c, u) => { await P.payExpense(c, req.params.id, req.body, u); });
exports.editExpense = handle(async (req, c, u) => { await P.editExpense(c, req.params.id, req.body, u); });
exports.reverseExpense = handle(async (req, c, u) => { await P.reverseExpense(c, req.params.id, back(req), u); });
exports.createEntry = handle(async (req, c, u) => ({ entryId: (await P.createEntry(c, req.body, u)).entryId }));
exports.settleEntry = handle(async (req, c, u) => { await P.settleEntry(c, req.params.id, req.body, u); });
exports.reverseEntry = handle(async (req, c, u) => { await P.reverseEntry(c, req.params.id, back(req), u); });
exports.payGst = handle(async (req, c, u) => { await P.payGst(c, req.body, u); });
exports.fileGst = handle((req, c, u) => withCompany(c, async (tx) => {
  const key = { companyId: c, year: Number(req.body.year), month: Number(req.body.month) }, filed = req.body.filed !== false, reference = text(req.body.reference);
  if (!(key.month >= 1 && key.month <= 12 && key.year >= 2017 && key.year <= 2100)) throw new FinanceError('Choose the GST month.');
  if (!filed) need(text(req.body.reason), 'A reason is required to reopen a return.');
  const data = filed ? { filingStatus: 'FILED', filedOn: day(req.body.date || H.today()), reference } : { filingStatus: 'OPEN', filedOn: null };
  const p = await tx.finGstPeriod.upsert({ where: { companyId_year_month: key }, create: { ...key, ...data }, update: data });
  await audit(tx, { companyId: c, userId: u, action: filed ? 'FILE' : 'REOPEN', entity: 'GST_PERIOD', entityId: p.periodId, after: { ...key, reference }, reason: text(req.body.reason, 500) });
}));

// ── Bank ─────────────────────────────────────────────────────
exports.setBankBalance = handle((req, c, u) => { superOnly(req); return P.setBankBalance(c, { balance: req.body.balance, date: H.today() }, u); });
exports.createBankAccount = handle(async (req, c, u) => { const start = (await prisma.finSettings.findUnique({ where: { companyId: c } }))?.startDate; return { bankAccountId: (await P.createBankAccount(c, { ...req.body, openingDate: req.body.openingDate || start }, u)).bankAccountId }; });
exports.updateBankAccount = handle((req, c, u) => withCompany(c, async (tx) => {
  const a = need(await tx.finBankAccount.findFirst({ where: { bankAccountId: req.params.id, companyId: c } }), 'Bank account not found.');
  const data = { name: text(req.body.name) || a.name, bankName: req.body.bankName === undefined ? a.bankName : text(req.body.bankName), last4: req.body.last4 === undefined ? a.last4 : text(req.body.last4, 4), isActive: req.body.isActive === undefined ? a.isActive : !!req.body.isActive };
  if (!data.isActive && a.isActive && ((await F.position(tx, c)).bankAccounts[a.bankAccountId] || 0) !== 0) throw new FinanceError('Move the balance out before closing this account.');
  await tx.finBankAccount.update({ where: { bankAccountId: a.bankAccountId }, data });
  await audit(tx, { companyId: c, userId: u, action: 'UPDATE', entity: 'BANK_ACCOUNT', entityId: a.bankAccountId, before: { name: a.name, isActive: a.isActive }, after: data });
}));
exports.transfer = handle(async (req, c, u) => { await P.transfer(c, req.body, u); });
exports.reconciliation = handle((req, c) => H.reconciliation(c, req.params.id));
exports.uploadStatement = handle((req, c, u) => B.uploadStatement(c, req.params.id, req.body.rows, u));
exports.matchBank = handle(async (req, c, u) => { await B.match(c, req.params.id, req.body, u); });

// ── Profit and members ───────────────────────────────────────
exports.setShares = handle(async (req, c, u) => { superOnly(req); await F.setShares(c, { effectiveFrom: req.body.effectiveFrom, shares: list(req.body.shares).map((s) => ({ memberId: text(s?.memberId), percent: s?.percent })) }, u); });
exports.previewDistribution = handle(async (req, c) => { const p = await F.previewDistribution(prisma, c, req.query.upTo || H.today()); return { available: p.available / 100, lines: p.lines.map((l) => ({ ...l, amount: l.amount / 100 })) }; });
exports.distribute = handle(async (req, c, u) => { superOnly(req); await F.distribute(c, req.body, u); });
exports.reverseDistribution = handle(async (req, c, u) => { superOnly(req); await F.reverseDistribution(c, req.params.id, back(req), u); });
exports.requestWithdrawal = handle(async (req, c, u) => { const w = await F.requestWithdrawal(c, req.body, u); return { withdrawalId: w.withdrawalId, short: w.short / 100 }; });
exports.recordDrawing = handle(async (req, c) => ({ withdrawalId: (await F.recordDrawing(c, req.body, req.user)).withdrawalId }));
exports.editDrawing = handle(async (req, c) => { superOnly(req); await F.editDrawing(c, req.params.id, req.body, req.user); });
exports.withdrawalAction = handle(async (req, c, u) => {
  const { id, action } = req.params, who = { userId: u, role: req.user.role };
  const run = { approve: () => F.approveWithdrawal(c, id, req.body, who), reject: () => F.rejectWithdrawal(c, id, req.body, u), pay: () => F.payWithdrawal(c, id, req.body, u), reverse: () => { superOnly(req); return F.reverseWithdrawal(c, id, back(req), u); } };
  if (!Object.hasOwn(run, action)) throw new FinanceError('Unknown action.');
  await run[action]();
});
exports.addMember = handle((req, c, u) => { superOnly(req); const b = req.body; return F.addMember(c, { memberId: text(b.memberId), name: text(b.name, 80), phone: text(b.phone), email: text(b.email, 201), percent: b.percent, effectiveFrom: b.effectiveFrom }, u); });
exports.saveMember = handle(async (req, _c, u) => {
  superOnly(req);
  const id = req.params.id, name = need(text(req.body.name, 80), 'Name is required.'), userId = text(req.body.userId);
  if (userId) need(await prisma.user.findUnique({ where: { userId }, select: { userId: true } }), 'Login not found.');
  return prisma.$transaction(async (tx) => {
    const before = id ? need(await tx.finMember.findUnique({ where: { memberId: id } }), 'Member not found.') : null, after = { name, userId, isActive: req.body.isActive !== false }, data = { ...after, ...(('phone' in req.body || 'email' in req.body) && F.contact({ phone: text(req.body.phone), email: text(req.body.email, 201) })) };
    const m = before ? await tx.finMember.update({ where: { memberId: id }, data }) : await tx.finMember.create({ data });
    await audit(tx, { userId: u, action: before ? 'UPDATE' : 'CREATE', entity: 'MEMBER', entityId: m.memberId, before: before && { name: before.name, userId: before.userId, isActive: before.isActive }, after });
    return { memberId: m.memberId };
  });
});

// ── Settings ─────────────────────────────────────────────────
exports.saveSettings = handle((req, c, u) => withCompany(c, async (tx) => {
  const b = req.body, old = await tx.finSettings.findUnique({ where: { companyId: c } }), data = {};
  if (b.startDate !== undefined) {
    const startDate = day(b.startDate, 'Start date');
    if (old?.startDate && old.startDate.getTime() !== startDate.getTime() && await tx.finJournal.count({ where: { companyId: c } })) throw new FinanceError('The start date cannot change after the accounts have entries.');
    data.startDate = startDate; data.inHub = true;
  }
  if (b.inHub !== undefined) {
    if (!b.inHub && (old?.startDate || data.startDate)) throw new FinanceError('This company has started its accounts, so it stays in the Finance Hub.');
    data.inHub = !!b.inHub;
  }
  if (b.minReserve !== undefined) { const p = paise(b.minReserve, 'Minimum reserve'); if (p < 0) throw new FinanceError('Minimum reserve cannot be negative.'); data.minReserve = rupees(p); }
  if (b.reservePolicy !== undefined) { if (!['WARN', 'APPROVAL', 'BLOCK'].includes(b.reservePolicy)) throw new FinanceError('Choose a reserve rule.'); data.reservePolicy = b.reservePolicy; }
  if (b.basis !== undefined) data.basis = b.basis === 'ACCRUAL' ? 'ACCRUAL' : 'CASH';
  if (b.gstRates !== undefined) { const r = [...new Set(list(b.gstRates).map(Number))].sort((x, y) => x - y); if (!r.length || r.some((x) => !(x >= 0 && x <= 100))) throw new FinanceError('GST rates must be between 0 and 100.'); data.gstRates = r; }
  if (b.tdsSections !== undefined) data.tdsSections = list(b.tdsSections).map((s) => { const rate = Number(s?.rate); if (!(rate >= 0 && rate <= 100)) throw new FinanceError('TDS rates must be between 0 and 100.'); return { name: need(text(s?.name, 40), 'Each TDS section needs a name.'), rate }; });
  if (b.paymentMethods !== undefined) data.paymentMethods = [...new Set(list(b.paymentMethods).map((m) => text(m, 30)).filter(Boolean))];
  if (data.minReserve !== undefined || data.reservePolicy !== undefined || data.startDate !== undefined) superOnly(req);
  await tx.finSettings.upsert({ where: { companyId: c }, create: { companyId: c, ...data }, update: data });
  // The hub does not ask for bank accounts: each company's money sits in one made here
  if (data.startDate && !(await tx.finBankAccount.count({ where: { companyId: c } }))) await tx.finBankAccount.create({ data: { companyId: c, name: 'Company' } });
  await audit(tx, { companyId: c, userId: u, action: 'UPDATE', entity: 'SETTINGS', entityId: c, before: old && Object.fromEntries(Object.keys(data).map((k) => [k, old[k]])), after: data });
}));
exports.saveCategory = handle((req, c, u) => withCompany(c, async (tx) => {
  const kind = req.body.kind === 'INCOME' ? 'INCOME' : 'EXPENSE', name = need(text(req.body.name, 60), 'Category name is required.'), isActive = req.body.isActive !== false;
  await tx.finCategory.upsert({ where: { companyId_kind_name: { companyId: c, kind, name } }, create: { companyId: c, kind, name, isActive }, update: { isActive } });
  await audit(tx, { companyId: c, userId: u, action: 'UPDATE', entity: 'CATEGORY', entityId: name, after: { kind, isActive } });
}));
exports.saveCustomField = handle((req, c, u) => withCompany(c, async (tx) => {
  const appliesTo = ['INVOICE', 'EXPENSE', 'ENTRY'].includes(req.body.appliesTo) ? req.body.appliesTo : 'ENTRY', label = need(text(req.body.label, 80), 'Field name is required.');
  const type = ['TEXT', 'NUMBER', 'DATE', 'SELECT'].includes(req.body.type) ? req.body.type : 'TEXT', options = type === 'SELECT' ? list(req.body.options).map((o) => text(o, 80)).filter(Boolean) : [], isActive = req.body.isActive !== false;
  if (type === 'SELECT' && !options.length) throw new FinanceError('Add at least one choice.');
  await tx.finCustomField.upsert({ where: { companyId_appliesTo_label: { companyId: c, appliesTo, label } }, create: { companyId: c, appliesTo, label, type, options, isActive }, update: { type, options, isActive } });
  await audit(tx, { companyId: c, userId: u, action: 'UPDATE', entity: 'CUSTOM_FIELD', entityId: label, after: { appliesTo, type, isActive } });
}));
exports.auditLog = handle(async (req) => {
  const cos = await H.companiesFor(req.user, req.query.companyId), all = !req.query.companyId || req.query.companyId === 'ALL', page = Math.max(1, Number(req.query.page) || 1);
  const where = all && req.user.role === 'SUPER_ADMIN' ? { OR: [{ companyId: { in: H.ids(cos) } }, { companyId: null }] } : { companyId: { in: H.ids(cos) } };
  const [rows, total] = await Promise.all([prisma.finAudit.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 }), prisma.finAudit.count({ where })]);
  const users = await prisma.user.findMany({ where: { userId: { in: [...new Set(rows.map((r) => r.userId).filter(Boolean))] } }, select: { userId: true, name: true } });
  return { total, page, rows: rows.map((r) => ({ ...r, user: users.find((x) => x.userId === r.userId)?.name || null, company: cos.find((x) => x.companyId === r.companyId)?.name || null })) };
});

// ── Google Sheet copy, Super Admin only ──────────────────────
exports.sheetStatus = handle((req) => { superOnly(req); return sheet.status(); });
exports.sheetSync = handle(async (req) => { superOnly(req); await sheet.sync(req.user.userId); return sheet.status(); });
exports.sheetCsv = async (req, res) => { try { superOnly(req); return sendFile(res, 'application/zip', `finance_${H.today()}.zip`, await sheet.csvZip()); } catch (err) { return fail(res, err); } };

// ── Attachments (payment proofs, bills) ──────────────────────
const MIME = { 'application/pdf': (b) => b.slice(0, 5).toString('latin1') === '%PDF-', 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, 'image/png': (b) => b.slice(0, 8).toString('hex') === '89504e470d0a1a0a', 'image/webp': (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' };
const OWNER = { RECEIPT: ['finReceipt', 'receiptId'], EXPENSE: ['finExpense', 'expenseId'], ENTRY: ['finEntry', 'entryId'], WITHDRAWAL: ['finWithdrawal', 'withdrawalId'] };
exports.attach = handle(async (req, c, u) => {
  const { entityType, entityId, mimeType } = req.body, [model, key] = Object.hasOwn(OWNER, entityType) ? OWNER[entityType] : [];
  need(model && await prisma[model].findFirst({ where: { [key]: String(entityId), companyId: c }, select: { [key]: true } }), 'Record not found.');
  const data = Buffer.from(String(req.body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!data.length) throw new FinanceError('The file is empty.');
  if (data.length > 5 * 1024 * 1024) throw new FinanceError('Files can be up to 5 MB.');
  if (!Object.hasOwn(MIME, mimeType) || !MIME[mimeType](data)) throw new FinanceError('Upload a PDF, JPG, PNG or WEBP file.');
  return prisma.$transaction(async (tx) => {
    const a = await tx.finAttachment.create({ data: { companyId: c, entityType, entityId: String(entityId), fileName: text(req.body.fileName) || 'file', mimeType, size: data.length, data, uploadedByUserId: u } });
    await audit(tx, { companyId: c, userId: u, action: 'UPLOAD', entity: entityType, entityId: String(entityId), after: { fileName: a.fileName } });
    return { attachmentId: a.attachmentId };
  });
});
exports.attachments = handle((req, c) => prisma.finAttachment.findMany({ where: { companyId: c, entityType: String(req.query.entityType), entityId: String(req.query.entityId) }, select: { attachmentId: true, fileName: true, mimeType: true, size: true, createdAt: true }, orderBy: { createdAt: 'asc' } }));
const sendFile = (res, type, name, body, inline) => { res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w. -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` }); return res.send(body); };
exports.attachmentFile = async (req, res) => {
  try {
    const a = await prisma.finAttachment.findFirst({ where: { attachmentId: req.params.id, companyId: req.params.companyId } });
    if (!a) return res.status(404).json({ success: false, error: { message: 'File not found.' } });
    return sendFile(res, a.mimeType, a.fileName, Buffer.from(a.data), true);
  } catch (err) { return fail(res, err); }
};

// ── Reports ──────────────────────────────────────────────────
exports.reportList = handle(() => reports.list());
exports.report = async (req, res) => {
  try {
    const r = await reports.run(req.user, req.params.key, req.query), f = req.query.format;
    if (!f) return res.json({ success: true, data: r });
    if (!Object.hasOwn(TYPES, f)) throw new FinanceError('Choose PDF, Excel or CSV.');
    return sendFile(res, TYPES[f][0], `${r.key}_${r.range.from}_${r.range.to}.${f}`, await TYPES[f][1](r));
  } catch (err) { return fail(res, err); }
};
