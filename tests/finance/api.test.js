'use strict';
if (!process.env.FINANCE_TEST_DB) throw new Error('Run with: npm run test:finance (uses a throwaway database)');
process.env.JWT_SECRET = 'test-only';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const prisma = require('../../backend/lib/prisma');

let server, base, A, B, admin, outsider, boss, sagar, bank, bankB, sm, ym;
const Q = 'from=2026-04-01&to=2027-03-31';
async function call(user, method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(user && { Authorization: 'Bearer ' + jwt.sign({ userId: user.userId, role: user.role, companyId: user.companyId }, 'test-only') }) }, body: body && JSON.stringify(body) });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, ...(type.includes('json') ? await res.json() : { file: Buffer.from(await res.arrayBuffer()) }) };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.success, `${a[1]} ${a[2]}: ${r.status} ${r.error?.message}`); return r.data; };
const no = async (status, pattern, ...a) => { const r = await call(...a); assert.equal(r.status, status, `${a[2]}: ${JSON.stringify(r)}`); assert.match(r.error.message, pattern); };
const co = (c) => `/companies/${c}/finance-hub`;
const see = async (path, user = boss) => ok(user, 'GET', `/finance-hub/${path}${path.includes('?') ? '&' : '?'}${Q}`);

// The CRM's own Invoices screen makes the invoice; the hub only picks it
const crmInvoice = async (user, c, { clientName, amount, gstPercent = 18, invoiceDate, dueDate }) => {
  const i = await ok(user, 'POST', `/companies/${c}/invoices`, { clientName, invoiceDate, dueDate, items: [{ description: 'Work', quantity: 1, unitPrice: amount, gstPercent }] });
  await prisma.invoice.update({ where: { invoiceId: i.invoiceId }, data: { status: 'SENT', inFinance: true } });
  return i.invoiceId;
};

before(async () => {
  const app = express(); app.use(express.json({ limit: '10mb' })); app.use(require('../../backend/routes'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const mk = async (k, gst) => (await prisma.company.create({ data: { name: `Api ${k}`, slug: `api-${k}`, apiKey: `api${k}`, apiSecret: 's', gst } })).companyId;
  A = await mk('A', '24AAAAA0000A1Z5'); B = await mk('B', null);
  const u = (name, role, companyId) => prisma.user.create({ data: { name, email: `${name}@test.local`, password: 'x', role, companyId } });
  boss = await u('boss', 'SUPER_ADMIN', A); admin = await u('admin', 'ADMIN', A); outsider = await u('outsider', 'ADMIN', B); sagar = await u('sagar', 'SALES_REP', A);
});
after(async () => { server.close(); await prisma.$disconnect(); });

test('access: login, role and company are all checked', async () => {
  await no(401, /token/i, null, 'GET', '/finance-hub/overview');
  await no(403, /permission/i, sagar, 'GET', '/finance-hub/overview');
  await no(403, /company/i, outsider, 'GET', `/finance-hub/overview?companyId=${A}`);
  await no(403, /company/i, outsider, 'POST', `${co(A)}/expenses`, {});
  await no(403, /Super Admin/, admin, 'PUT', `${co(A)}/settings`, { minReserve: 0 });
  await no(403, /Super Admin/, admin, 'POST', `${co(A)}/shares`, { effectiveFrom: '2026-04-01', shares: [] });
  assert.equal(await ok(admin, 'GET', '/finance-hub/me'), null);
});

test('a CRM invoice keeps every payment, and a wrong one can be corrected or removed', async () => {
  const { invoiceId: id } = await ok(admin, 'POST', `/companies/${A}/invoices`, { clientName: 'Parts', invoiceDate: '2026-02-10', items: [{ description: 'x', quantity: 1, unitPrice: 15500 }] });
  const pay = (b) => [admin, 'PUT', `/companies/${A}/invoices/${id}/mark-paid`, { paymentDate: '2026-02-12', ...b }];
  const row = async () => { const i = await ok(admin, 'GET', `/companies/${A}/invoices/${id}`); return [i.status, i.paidAmount, i.tdsAmount, i.transactionId, i.payments.map((p) => p.amount)]; };
  // paid the old way, with the money typed as the reference: one payment that can be corrected
  await ok(...pay({ paidAmount: 15500, transactionId: '5500' }));
  assert.deepEqual(await row(), ['PAID', 15500, null, '5500', [15500]]);
  assert.equal((await ok(...pay({ mode: 'edit', paymentId: 'first', paidAmount: 5500, transactionId: '' }))).due, 10000);
  assert.deepEqual(await row(), ['PARTIAL', 5500, null, null, [5500]]);
  for (const b of [{ paidAmount: 0 }, { paidAmount: 'x' }, { paidAmount: 10002 }, { paidAmount: 5, tdsAmount: -1 }]) await no(400, /valid amount|more than/, ...pay({ mode: 'add', ...b }));
  await no(404, /no longer/, ...pay({ mode: 'edit', paymentId: 'nope', paidAmount: 5 }));
  const { payments } = await ok(...pay({ mode: 'add', paidAmount: 4000, transactionId: 'U1', paymentDate: '2026-03-05' })), u1 = payments[1].id;
  assert.deepEqual(await row(), ['PARTIAL', 9500, null, 'U1', [5500, 4000]]);
  // the old Finance page counts each part in its own month
  const m = (await ok(admin, 'GET', `/companies/${A}/finance/overview?year=2026`)).months.map((x) => x.earnings);
  assert.deepEqual([m[1], m[2]], [5500, 4000]);
  const twice = (await Promise.all([1, 2].map(() => call(...pay({ mode: 'add', paidAmount: 100 }))))).filter((r) => r.status === 200).length;
  assert.ok(twice >= 1); let now = await row(); assert.equal(now[1], 9500 + 100 * twice);
  for (const p of (await ok(admin, 'GET', `/companies/${A}/invoices/${id}`)).payments.filter((p) => p.amount === 100)) await ok(...pay({ mode: 'remove', paymentId: p.id }));
  await ok(...pay({ mode: 'add', paidAmount: 5000, tdsAmount: 1000, transactionId: 'U2', paymentDate: '2026-04-05' }));
  assert.deepEqual(await row(), ['PAID', 14500, 1000, 'U1, U2', [5500, 4000, 5000]]);
  const html = await require('../../backend/services/pdfService').buildInvoiceHtml(id); assert.match(html, /Payment 3, /); assert.match(html, /TDS Deducted/);
  await no(400, /more than/, ...pay({ mode: 'add', paidAmount: 2 }));
  await ok(...pay({ mode: 'remove', paymentId: u1 }));
  assert.deepEqual(await row(), ['PARTIAL', 10500, 1000, 'U2', [5500, 5000]]);
  for (const p of (await ok(admin, 'GET', `/companies/${A}/invoices/${id}`)).payments) await ok(...pay({ mode: 'remove', paymentId: p.id }));
  assert.deepEqual(await row(), ['SENT', null, null, null, []]);
  await prisma.invoice.update({ where: { invoiceId: id }, data: { status: 'CANCELLED' } });
  await no(409, /cancelled/, ...pay({ mode: 'add', paidAmount: 5 }));
  await prisma.invoice.delete({ where: { invoiceId: id } });
});

test('before set-up the old screens behave exactly as they did', async () => {
  const inv = await ok(admin, 'POST', `/companies/${B}/invoices`.replace(B, A), { clientName: 'Old', invoiceDate: '2026-02-10', items: [{ description: 'x', quantity: 1, unitPrice: 1000, gstPercent: 18 }] });
  await ok(admin, 'PUT', `/companies/${A}/invoices/${inv.invoiceId}/mark-paid`, { paidAmount: 500, paymentDate: '2026-02-12' });
  const r = await ok(admin, 'PUT', `/companies/${A}/invoices/${inv.invoiceId}/mark-paid`, { paidAmount: 1180, paymentDate: '2026-02-12' });
  assert.equal(r.status, 'PAID');
  assert.equal(await prisma.finJournal.count({ where: { companyId: A } }), 0);
});

test('only companies added to the hub are shown', async () => {
  let s = await see('setup', outsider);
  assert.deepEqual(s.companies, []); assert.deepEqual(s.otherCompanies.map((c) => c.companyId), [B]);
  await no(403, /not found/, outsider, 'GET', `/finance-hub/overview?companyId=${B}`);
  await no(403, /company/i, outsider, 'PUT', `${co(A)}/settings`, { inHub: true });
  await ok(outsider, 'PUT', `${co(B)}/settings`, { inHub: true });
  s = await see('setup', outsider);
  assert.deepEqual(s.companies.map((c) => c.companyId), [B]); assert.deepEqual(s.otherCompanies, []);
  assert.deepEqual((await see('overview', outsider)).companies.map((c) => c.companyId), [B]);
  await ok(outsider, 'PUT', `${co(B)}/settings`, { inHub: false });
  assert.deepEqual((await see('setup', outsider)).companies, []);
});

test('set-up: start date, bank, members, split', async () => {
  bank = (await ok(boss, 'POST', `${co(A)}/bank-accounts`, { name: 'HDFC', openingBalance: 100000, openingDate: '2026-04-01' })).bankAccountId;
  bankB = (await ok(boss, 'POST', `${co(B)}/bank-accounts`, { name: 'SBI', openingBalance: 5000, openingDate: '2026-04-01' })).bankAccountId;
  for (const c of [A, B]) await ok(boss, 'PUT', `${co(c)}/settings`, { startDate: '2026-04-01', minReserve: 40000 });
  ym = (await ok(boss, 'POST', '/finance-hub/members', { name: 'Api Yuvraj', userId: admin.userId })).memberId;
  sm = (await ok(boss, 'POST', '/finance-hub/members', { name: 'Api Sagar', userId: sagar.userId })).memberId;
  await no(400, /100/, boss, 'POST', `${co(A)}/shares`, { effectiveFrom: '2026-04-01', shares: [{ memberId: null, percent: 30 }, { memberId: ym, percent: 35 }] });
  await ok(boss, 'POST', `${co(A)}/shares`, { effectiveFrom: '2026-04-01', shares: [{ memberId: null, percent: 30 }, { memberId: ym, percent: 35 }, { memberId: sm, percent: 35 }] });
  await no(400, /start date cannot change/, boss, 'PUT', `${co(A)}/settings`, { startDate: '2026-05-01' });
  const s = (await see('setup')).companies.find((c) => c.companyId === A);
  assert.equal(s.startDate, '2026-04-01'); assert.equal(s.minReserve, 40000); assert.equal(s.bankAccounts.length, 1);
});

let inv;
test('a CRM invoice picked in the hub: part payments, proof, limits', async () => {
  await no(400, /stays in the Finance Hub/, boss, 'PUT', `${co(A)}/settings`, { inHub: false });
  assert.equal((await call(admin, 'POST', `${co(A)}/invoices`, { clientName: 'x', amount: 1 })).status, 404);
  inv = await crmInvoice(admin, A, { clientName: 'Acme', amount: 100000, invoiceDate: '2026-05-01', dueDate: '2026-05-31' });
  const count = await prisma.invoice.count(), pick = [admin, 'POST', `${co(A)}/invoices/${inv}/import`, { project: 'Site', customValues: { 'PO number': '77', bad: { a: 1 } } }];
  await ok(...pick);
  await no(409, /already posted/, ...pick);
  assert.equal(await prisma.invoice.count(), count);
  const extra = await prisma.finInvoiceDetail.findUnique({ where: { invoiceId: inv } });
  assert.deepEqual(extra.customValues, { 'PO number': '77' }); assert.equal(extra.project, 'Site');
  const pay = (b) => [admin, 'POST', `${co(A)}/invoices/${inv}/receipts`, { bankAccountId: bank, date: '2026-05-10', ...b }];
  const { receiptId } = await ok(...pay({ bankAmount: 50000, tdsAmount: 5000, reference: 'UTR1', tdsSection: '194J' }));
  await no(409, /reference/, ...pay({ bankAmount: 10, reference: 'utr1' }));
  await no(400, /outstanding/, ...pay({ bankAmount: 63001 }));
  await no(400, /before the accounts start/, ...pay({ bankAmount: 10, date: '2026-03-31' }));
  await no(400, /bank account/i, ...pay({ bankAmount: 10, bankAccountId: bankB }));
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]).toString('base64');
  const file = { entityType: 'RECEIPT', entityId: receiptId, fileName: 'proof ₹.png', mimeType: 'image/png', data: png };
  await no(400, /PDF, JPG/, admin, 'POST', `${co(A)}/attachments`, { ...file, data: Buffer.from('<script>').toString('base64') });
  await no(400, /not found/, outsider, 'POST', `${co(B)}/attachments`, file);
  const a = await ok(admin, 'POST', `${co(A)}/attachments`, file);
  assert.equal((await call(admin, 'GET', `${co(A)}/attachments/${a.attachmentId}/file`)).type, 'image/png');
  assert.equal((await call(outsider, 'GET', `${co(B)}/attachments/${a.attachmentId}/file`)).status, 404);
  let row = (await see(`invoices?companyId=${A}`)).find((i) => i.invoiceId === inv);
  assert.equal(row.status, 'OVERDUE'); assert.equal(row.outstanding, 63000);
  await ok(...pay({ bankAmount: 58000, tdsAmount: 5000, reference: 'UTR2' }));
  row = (await see('invoices?status=PAID')).find((i) => i.invoiceId === inv);
  assert.equal(row.outstanding, 0); assert.equal(row.tds, 10000);
  await no(400, /certificate/, admin, 'PUT', `${co(A)}/receipts/${receiptId}/tds`, { status: 'VERIFIED' });
  await ok(admin, 'PUT', `${co(A)}/receipts/${receiptId}/tds`, { status: 'VERIFIED', certificate: 'C1' });
  const t = await see(`tax?companyId=${A}`);
  assert.equal(t.tds.find((x) => x.receiptId === receiptId).tdsStatus, 'VERIFIED'); assert.equal(t.due, 18000);
});

test('the CRM and the hub never change each other', async () => {
  const old = (m, id, path, b) => ok(admin, m, `/companies/${A}/invoices/${id}${path}`, b), crm = (id) => prisma.invoice.findUnique({ where: { invoiceId: id } });
  const id = await crmInvoice(admin, A, { clientName: 'Beta', amount: 20000, invoiceDate: '2026-06-01', dueDate: '2026-06-30' }), before = await crm(id);
  const row = async () => (await see(`invoices?companyId=${A}`)).find((i) => i.invoiceId === id), journals = () => prisma.finJournal.count({ where: { companyId: A } });
  assert.deepEqual([(await row()).posted, (await row()).status, (await row()).taxable], [false, 'NOT_ADDED', 20000]);
  await ok(admin, 'POST', `${co(A)}/invoices/${id}/import`, {});
  await ok(admin, 'POST', `${co(A)}/invoices/${id}/receipts`, { bankAccountId: bank, date: '2026-06-09', bankAmount: 21600, tdsAmount: 2000 });
  assert.equal((await row()).status, 'PAID');
  assert.deepEqual(await crm(id), before);
  // nothing done to the CRM's invoice reaches the hub
  const n = await journals(), hub = await row();
  await old('PUT', id, '', { clientName: 'Changed', items: [{ description: 'x', quantity: 1, unitPrice: 5, gstPercent: 18 }] });
  await old('PUT', id, '/mark-paid', { paidAmount: 5, paymentDate: '2026-06-05' });
  await old('DELETE', id, '');
  assert.equal((await crm(id)).status, 'CANCELLED');
  assert.equal(await journals(), n);
  assert.deepEqual({ ...(await row()), crmPaid: hub.crmPaid }, hub);
  // taking an invoice out of the hub leaves the CRM alone, and it can be picked again
  const g = await crmInvoice(admin, A, { clientName: 'Gamma', amount: 5000, invoiceDate: '2026-06-01', dueDate: '2026-06-30' });
  await ok(admin, 'POST', `${co(A)}/invoices/${g}/import`, {});
  await no(400, /reason/, admin, 'POST', `${co(A)}/invoices/${g}/remove`, {});
  await ok(admin, 'POST', `${co(A)}/invoices/${g}/remove`, { reason: 'Wrong one' });
  assert.equal((await crm(g)).status, 'SENT');
  await prisma.invoice.update({ where: { invoiceId: g }, data: { clientName: 'Gamma Ltd' } });
  await ok(admin, 'PUT', `/companies/${A}/invoices/${g}/finance`, { inFinance: true });
  assert.equal((await see('invoices')).find((i) => i.invoiceId === g).client, 'Gamma Ltd');
  await ok(admin, 'POST', `${co(A)}/invoices/${g}/remove`, { reason: 'Wrong one' });
  assert.equal((await see(`overview?companyId=${A}`)).total.now.receivable, 0);
});

test('hub expenses are its own, with reimbursement', async () => {
  await ok(admin, 'POST', `/companies/${A}/expenses`, { date: '2026-06-10', category: 'TRAVEL', description: 'CRM taxi', amount: 900 });
  const crm = await prisma.expense.count();
  await ok(admin, 'POST', `${co(A)}/expenses`, { date: '2026-06-10', category: 'TRAVEL', description: 'Taxi', amount: 1500, paidByMemberId: sm });
  const bill = { date: '2026-06-12', category: 'SOFTWARE', description: 'Hosting', amount: 10000, gstPercent: 18, itcEligible: true, vendor: 'V', vendorInvoiceNo: '9', bankAccountId: bank };
  await ok(admin, 'POST', `${co(A)}/expenses`, bill);
  await no(409, /already recorded/, admin, 'POST', `${co(A)}/expenses`, bill);
  assert.equal(await prisma.expense.count(), crm);
  const x = await see(`expenses?companyId=${A}`);
  assert.deepEqual(x.expenses.map((e) => e.description).sort(), ['Hosting', 'Taxi']);
  assert.deepEqual(x.reimbursements.map((m) => m.amount), [1500]);
  assert.equal(x.expenses.find((r) => r.description === 'Hosting').cost, 10000);
});

test('profit, withdrawals and what a member can see', async () => {
  // income 120000, expense 11500
  const p = await see(`profit?companyId=${A}`);
  assert.equal(p.total.distributable, 108500);
  // 40,000 stays in the account, so 68,500 is shared
  assert.deepEqual([p.company.held, p.company.toShare, p.members.find((m) => m.memberId === sm).waiting], [40000, 68500, 23975]);
  assert.equal((await ok(boss, 'GET', `${co(A)}/distributions/preview?upTo=2026-06-30`)).available, 68500);
  await ok(boss, 'PUT', `${co(A)}/settings`, { minReserve: 0 });
  await no(403, /Super Admin/, admin, 'POST', `${co(A)}/distributions`, { upTo: '2026-06-30' });
  await ok(boss, 'POST', `${co(A)}/distributions`, { upTo: '2026-06-30' });
  await ok(boss, 'PUT', `${co(A)}/settings`, { minReserve: 40000 });
  const ask = (memberId, amount) => ok(admin, 'POST', `${co(A)}/withdrawals`, { memberId, bankAccountId: bank, amount });
  const act = (user, id, a, b = {}) => [user, 'POST', `${co(A)}/withdrawals/${id}/${a}`, b];
  const own = await ask(ym, 1000);
  await no(403, /own withdrawal/, ...act(admin, own.withdrawalId, 'approve'));
  await ok(...act(boss, own.withdrawalId, 'reject', { reason: 'later' }));
  const w = await ask(sm, 37975);
  await ok(...act(admin, w.withdrawalId, 'approve'));
  await ok(...act(admin, w.withdrawalId, 'pay', { date: '2026-07-01', reference: 'W1' }));
  const me = await ok(sagar, 'GET', '/finance-hub/me');
  assert.equal(me.total.earned, 37975); assert.equal(me.total.left, 0); assert.equal(me.total.reimbursementDue, 1500);
  assert.deepEqual(me.withdrawals.map((x) => x.member), ['Api Sagar']);
  assert.ok(!JSON.stringify(me).includes('Yuvraj'));
});

test('GST payment and filing', async () => {
  await no(400, /due/, admin, 'POST', `${co(A)}/gst/pay`, { year: 2026, month: 5, amount: 99999, bankAccountId: bank, date: '2026-06-18' });
  await ok(admin, 'POST', `${co(A)}/gst/pay`, { year: 2026, month: 5, amount: 18000, bankAccountId: bank, date: '2026-06-18', reference: 'CH1' });
  await ok(admin, 'POST', `${co(A)}/gst/file`, { year: 2026, month: 5, reference: 'ARN1' });
  const m = (await see(`tax?companyId=${A}`)).months.find((x) => x.month === '2026-05');
  assert.deepEqual([m.output, m.paid, m.filed, m.dueDate, m.paidOn], [18000, 18000, true, '2026-06-20', '2026-06-18']);
});

test('bank statement: upload twice, auto-match, ignore', async () => {
  const up = (rows) => ok(admin, 'POST', `${co(A)}/bank-accounts/${bank}/statement`, { rows });
  const rows = [{ date: '2026-05-11', description: 'ACME', credit: 50000, debit: '', balance: 150000 }, { date: '2026-06-18', description: 'GST', debit: 18000, credit: 0, balance: 132000 }, { date: '2026-06-20', description: 'Bank fee', debit: 12, balance: 131988 }];
  assert.deepEqual(await up(rows), { added: 3, skipped: 0, matched: 2 });
  assert.deepEqual(await up(rows), { added: 0, skipped: 3, matched: 0 });
  let r = await ok(admin, 'GET', `${co(A)}/bank-accounts/${bank}/reconcile`);
  assert.equal(r.statement, 131988); assert.equal(r.book, (await see(`bank?companyId=${A}`)).total);
  const fee = r.txns.find((t) => t.status === 'UNMATCHED'), line = r.ledger.find((l) => !l.txnId);
  await no(400, /amounts are different/, admin, 'POST', `${co(A)}/bank-accounts/${bank}/match`, { txnId: fee.txnId, lineId: line.lineId });
  await ok(admin, 'POST', `${co(A)}/bank-accounts/${bank}/match`, { txnId: fee.txnId, action: 'ignore' });
  await no(400, /not found/, outsider, 'POST', `${co(B)}/bank-accounts/${bankB}/match`, { txnId: fee.txnId, action: 'ignore' });
});

test('dashboard adds up across companies', async () => {
  await ok(boss, 'POST', `${co(B)}/entries`, { name: 'Interest', treatment: 'INCOME', amount: 700, date: '2026-07-02', bankAccountId: bankB });
  const all = await see('overview'), a = await see(`overview?companyId=${A}`), b = await see(`overview?companyId=${B}`);
  for (const k of ['bank', 'gstDue', 'free', 'receivable']) assert.equal(Math.round(all.total.now[k] * 100), Math.round((a.total.now[k] + b.total.now[k]) * 100), k);
  assert.equal(all.total.period.income, 120700);
  assert.equal(all.months.reduce((s, m) => s + m.income, 0), 120700);
  assert.equal(all.months.length, 12);
  assert.equal(all.tds.deducted, 12000); assert.equal(all.tds.verified, 5000);
});

test('no bank account is ever asked for', async () => {
  const c = (await prisma.company.create({ data: { name: 'Api C', slug: 'api-c', apiKey: 'apic', apiSecret: 's' } })).companyId;
  await ok(boss, 'PUT', `${co(c)}/settings`, { startDate: '2026-04-01', minReserve: 0 });
  await ok(boss, 'PUT', `${co(c)}/settings`, { startDate: '2026-04-01' });
  const accounts = (await see('setup')).companies.find((x) => x.companyId === c).bankAccounts;
  assert.equal(accounts.length, 1);
  const i = await crmInvoice(boss, c, { clientName: 'Solo', amount: 1000, invoiceDate: '2026-05-01', dueDate: '2026-05-31' });
  await ok(boss, 'POST', `${co(c)}/invoices/${i}/import`, {});
  await ok(boss, 'POST', `${co(c)}/invoices/${i}/receipts`, { bankAccountId: accounts[0].bankAccountId, date: '2026-05-02', bankAmount: 1180 });
  assert.equal((await see(`overview?companyId=${c}`)).total.now.bank, 1180);
  // the net total is what was received less the GST in it; expenses and withdrawals stay out of it
  const net = async () => { const b = (await see(`overview?companyId=${c}`)).billing; return [b.received, b.gstCollected, b.net]; }, bankAccountId = accounts[0].bankAccountId;
  const two = await crmInvoice(boss, c, { clientName: 'Tds', amount: 1000, invoiceDate: '2026-05-05', dueDate: '2026-05-31' });
  await ok(boss, 'POST', `${co(c)}/invoices/${two}/import`, {});
  await ok(boss, 'POST', `${co(c)}/invoices/${two}/receipts`, { bankAccountId, date: '2026-05-06', bankAmount: 1080, tdsAmount: 100 });
  assert.deepEqual(await net(), [2260, 360, 1900]);
  await ok(boss, 'POST', `${co(c)}/drawings`, { memberId: sm, bankAccountId, amount: 300, date: '2026-06-10', comment: 'Taken' });
  assert.deepEqual(await net(), [2260, 360, 1900]);
  const o = await see(`overview?companyId=${c}`);
  assert.deepEqual([o.billing.billed, o.billing.taxable, o.billing.gst, o.tds.deducted], [2360, 2000, 360, 100]);
  await prisma.company.update({ where: { companyId: c }, data: { status: 'INACTIVE' } });
});

test('add member: contact, share out of the company part, same-day changes', async () => {
  const add = (b, c = B, who = boss) => [who, 'POST', `${co(c)}/members`, { effectiveFrom: '2026-04-01', ...b }], shares = async () => Object.fromEntries((await see('profit?companyId=' + B)).rules[0].lines.map((l) => [l.name, l.percent]));
  await no(403, /Super Admin/, ...add({ name: 'X', percent: 10 }, A, admin));
  await no(400, /mobile/, ...add({ name: 'Asha', phone: '123', percent: 30 }));
  await no(400, /email/, ...add({ name: 'Asha', email: 'asha', percent: 30 }));
  await no(400, /between 0 and 100/, ...add({ name: 'Asha', percent: '' }));
  const { memberId } = await ok(...add({ name: 'Asha', phone: '98765 43210', email: 'Asha@Example.com', percent: 30 }));
  await no(409, /already a member/, ...add({ name: 'asha', percent: 5 }));
  await no(409, /already has a share/, ...add({ memberId, percent: 5 }));
  await no(400, /Only 70% is left/, ...add({ name: 'Too much', percent: 71 }));
  assert.equal(await prisma.finMember.count({ where: { name: 'Too much' } }), 0);
  await no(400, /present split starts on 2026-04-01/, ...add({ name: 'Early', percent: 5, effectiveFrom: '2026-03-01' }));
  await ok(...add({ memberId: sm, percent: 33.333 }));
  assert.deepEqual(await shares(), { Company: 36.667, 'Api Sagar': 33.333, Asha: 30 });
  await ok(boss, 'POST', `${co(B)}/shares`, { effectiveFrom: '2026-04-01', shares: [{ memberId: null, percent: 50 }, { memberId, percent: 50 }] });
  assert.deepEqual(await shares(), { Company: 50, Asha: 50 });
  await ok(boss, 'PUT', `${co(B)}/settings`, { minReserve: 0 });
  assert.deepEqual((await ok(boss, 'GET', `${co(B)}/distributions/preview?upTo=2026-07-31`)).lines.map((l) => [l.name, l.amount]), [['Company', 350], ['Asha', 350]]);
  await ok(boss, 'PUT', `${co(B)}/settings`, { minReserve: 40000 });
  const find = async (who) => (await see('setup', who)).members.find((m) => m.memberId === memberId);
  assert.deepEqual([(await find(boss)).phone, (await find(boss)).email], ['9876543210', 'asha@example.com']);
  assert.equal((await find(admin)).phone, undefined);
  await ok(boss, 'PUT', `/finance-hub/members/${memberId}`, { name: 'Asha P', phone: '', email: 'a@b.co' });
  assert.deepEqual([(await find(boss)).name, (await find(boss)).phone, (await find(boss)).email], ['Asha P', null, 'a@b.co']);
});

test('income without an invoice: GST is apart from profit and can be reversed', async () => {
  const crm = await prisma.invoice.count(), read = async () => { const o = await see(`overview?companyId=${B}`); return [o.total.now.bank, o.total.now.gstDue, o.total.period.income, o.billing.taxable, o.billing.gst, o.billing.billed, o.billing.received, o.billing.gstCollected]; };
  const before = await read(), b = { name: 'Walk-in', type: 'Without invoice', treatment: 'INCOME', amount: 1000.5, gstAmount: 180.09, date: '2026-08-05', bankAccountId: bankB };
  await no(400, /GST can only/, boss, 'POST', `${co(B)}/entries`, { ...b, treatment: 'EXPENSE' });
  await no(400, /./, boss, 'POST', `${co(B)}/entries`, { ...b, gstAmount: -1 });
  const { entryId } = await ok(boss, 'POST', `${co(B)}/entries`, b);
  const add = [1180.59, 180.09, 1000.5, 1000.5, 180.09, 1180.59, 1180.59, 180.09];
  assert.deepEqual((await read()).map((x, i) => Math.round((x - before[i]) * 100) / 100), add);
  const e = (await see(`entries?companyId=${B}`)).find((x) => x.entryId === entryId);
  assert.deepEqual([e.amount, e.gst, e.total], [1000.5, 180.09, 1180.59]);
  await ok(boss, 'POST', `${co(B)}/entries/${entryId}/reverse`, { reason: 'Typed twice', date: '2026-08-05' });
  assert.deepEqual(await read(), before);
  // TDS the client kept back: less money in the bank, the same income and GST
  await no(400, /TDS is more/, boss, 'POST', `${co(B)}/entries`, { ...b, tdsAmount: 1000.51 });
  await no(400, /TDS can only/, boss, 'POST', `${co(B)}/entries`, { ...b, tdsAmount: 5, bankAccountId: undefined });
  const tdsNow = async () => { const o = await see(`overview?companyId=${B}`), t = await see(`tax?companyId=${B}`); return [o.tds.deducted, o.total.now.tdsReceivable, o.billing.net, t.tds.reduce((s, x) => s + x.tds, 0)]; }, tds0 = await tdsNow();
  const cut = await ok(boss, 'POST', `${co(B)}/entries`, { ...b, tdsAmount: 100 });
  assert.deepEqual((await read()).map((x, i) => Math.round((x - before[i]) * 100) / 100), [1080.59, 180.09, 1000.5, 1000.5, 180.09, 1180.59, 1080.59, 180.09]);
  assert.deepEqual((await tdsNow()).map((x, i) => Math.round((x - tds0[i]) * 100) / 100), [100, 100, 900.5, 100]);
  await ok(boss, 'POST', `${co(B)}/entries/${cut.entryId}/reverse`, { reason: 'Test', date: '2026-08-05' });
  assert.deepEqual([await read(), await tdsNow()], [before, tds0]);
  const later = await ok(boss, 'POST', `${co(B)}/entries`, { ...b, bankAccountId: undefined });
  await ok(boss, 'POST', `${co(B)}/entries/${later.entryId}/settle`, { bankAccountId: bankB, date: '2026-08-06' });
  assert.equal(Math.round(((await read())[0] - before[0]) * 100), 118059);
  await ok(boss, 'POST', `${co(B)}/entries/${later.entryId}/reverse`, { reason: 'Test', date: '2026-08-06' });
  assert.equal(await prisma.invoice.count(), crm);
});

test('assigning an invoice to Finance counts it, and taking it back undoes that', async () => {
  const make = async (over) => { const id = await crmInvoice(admin, A, { clientName: 'Delta', amount: 1000, invoiceDate: '2026-06-01', dueDate: '2026-06-30' }); await prisma.invoice.update({ where: { invoiceId: id }, data: { inFinance: false, ...over } }); return id; };
  const put = (id, inFinance, who = admin) => [who, 'PUT', `/companies/${A}/invoices/${id}/finance`, { inFinance }], billed = async () => (await see(`overview?companyId=${A}`)).billing.billed;
  const state = async (id) => (await ok(admin, 'GET', `/companies/${A}/invoices?limit=500`)).invoices.find((i) => i.invoiceId === id)?.finance, listed = async (id) => (await see(`invoices?companyId=${A}`)).some((i) => i.invoiceId === id);
  const start = await billed(), id = await make();
  assert.deepEqual([await listed(id), await state(id)], [false, 'NO']);
  await no(400, /not assigned to Finance/, admin, 'POST', `${co(A)}/invoices/${id}/import`, {});
  assert.equal((await call(...put(id, true, sagar))).status, 403);
  assert.equal((await ok(...put(id, true))).finance, 'ADDED');
  assert.equal((await ok(...put(id, true))).finance, 'ADDED');
  assert.deepEqual([await listed(id), await state(id), await billed()], [true, 'ADDED', start + 1180]);
  await ok(admin, 'POST', `${co(A)}/invoices/${id}/receipts`, { bankAccountId: bank, date: '2026-06-09', bankAmount: 100 });
  const { receiptId: second } = await ok(admin, 'POST', `${co(A)}/invoices/${id}/receipts`, { bankAccountId: bank, date: '2026-07-09', bankAmount: 50, tdsAmount: 20, reference: 'RR2' });
  await ok(admin, 'PUT', `${co(A)}/receipts/${second}/tds`, { certificate: 'C1' });
  // removing takes the payments along, month by month, and assigning again brings them back
  const months = async () => (await see(`overview?companyId=${A}`)).months.map((m) => [m.month, m.income, m.gstOutput]), full = await see(`overview?companyId=${A}`), was = await months();
  assert.equal((await ok(...put(id, false))).finance, 'NO');
  const none = await months(); assert.notDeepEqual(none, was);
  assert.equal(await prisma.finReceipt.count({ where: { invoiceId: id, status: 'POSTED' } }), 0);
  assert.deepEqual(await ok(...put(id, true)), { finance: 'ADDED', restored: 2, dropped: 0 });
  assert.deepEqual([await months(), (await see(`overview?companyId=${A}`)).billing, (await see(`overview?companyId=${A}`)).total], [was, full.billing, full.total]);
  assert.deepEqual((await prisma.finReceipt.findMany({ where: { invoiceId: id, status: 'POSTED' }, orderBy: { date: 'asc' } })).map((r) => [Number(r.bankAmount), Number(r.tdsAmount), r.reference, r.tdsCertificate]), [[100, 0, null, null], [50, 20, 'RR2', 'C1']]);
  await ok(...put(id, false));
  assert.deepEqual(await months(), none);
  // a changed bill does not take old payments back
  await prisma.invoice.update({ where: { invoiceId: id }, data: { subtotal: 2000, totalGst: 360, grandTotal: 2360 } });
  assert.deepEqual(await ok(...put(id, true)), { finance: 'ADDED', restored: 0, dropped: 2 });
  await ok(...put(id, false));
  assert.deepEqual(await ok(...put(id, true)), { finance: 'ADDED', restored: 0, dropped: 0 });
  assert.equal((await ok(...put(id, false))).finance, 'NO');
  assert.deepEqual([await listed(id), await billed()], [false, start]);
  // a draft waits until it is sent, and an edit after that changes nothing in the hub
  const d = await make({ status: 'DRAFT' });
  assert.deepEqual([(await ok(...put(d, true))).finance, await billed()], ['YES', start]);
  await ok(admin, 'POST', `/companies/${A}/invoices/${d}/send`, {});
  assert.deepEqual([await state(d), await billed()], ['ADDED', start + 1180]);
  await ok(admin, 'PUT', `/companies/${A}/invoices/${d}`, { items: [{ description: 'x', quantity: 1, unitPrice: 5, gstPercent: 18 }] });
  assert.equal(await billed(), start + 1180);
  await ok(...put(d, false));
  // an unassigned one is never added by the CRM's own buttons
  const u = await make();
  await ok(admin, 'PUT', `/companies/${A}/invoices/${u}/mark-paid`, { paidAmount: 1180 });
  assert.deepEqual([await state(u), await billed()], ['NO', start]);
  const old = await make({ status: 'PAID', invoiceDate: new Date('2026-01-01') });
  await no(409, /before the accounts start/, ...put(old, true));
  const dead = await make({ status: 'CANCELLED' });
  await no(409, /cancelled/, ...put(dead, true));
  assert.deepEqual([await state(old), await state(dead)], ['NO', 'NO']);
});

test('the real bank balance can be entered, and later entries move on from it', async () => {
  const read = async () => { const c = (await see(`overview?companyId=${B}`)).companies[0]; return c; }, set = (balance, who = boss) => [who, 'PUT', `${co(B)}/bank-balance`, { balance }], start = await read();
  assert.equal(start.balanceSetOn, null);
  await no(403, /Super Admin/, admin, 'PUT', `${co(A)}/bank-balance`, { balance: 5 });
  for (const bad of ['', -1, 'x']) assert.equal((await call(...set(bad))).status, 400);
  assert.deepEqual((await read()).now, start.now);
  await ok(...set(90000.5)); let c = await read();
  assert.equal(c.now.bank, 90000.5); assert.ok(c.balanceSetOn);
  assert.deepEqual([c.now.cashProfit, c.now.gstDue, c.now.distributable], [start.now.cashProfit, start.now.gstDue, start.now.distributable]);
  assert.equal(c.now.free, Math.round((start.now.free + 90000.5 - start.now.bank) * 100) / 100);
  const { withdrawalId } = await ok(boss, 'POST', `${co(B)}/drawings`, { memberId: sm, bankAccountId: bankB, amount: 500, date: '2026-08-10', comment: 'Taken' });
  c = await read(); assert.equal(c.now.bank, 89500.5); assert.equal(Math.round(Object.values(c.cash).reduce((a, x) => a + x, 0) * 100) / 100, 89500.5); assert.equal(c.cash.WITHDRAWAL, -500);
  // entering it again replaces the first one instead of adding to it
  await ok(...set(100)); assert.equal((await read()).now.bank, 100);
  await ok(...set(0)); assert.equal((await read()).now.bank, 0);
  await ok(boss, 'POST', `${co(B)}/withdrawals/${withdrawalId}/reverse`, { reason: 'test' });
  await ok(...set(start.now.bank)); c = await read(); assert.deepEqual({ ...c.now, memberProfit: {} }, { ...start.now, memberProfit: {} }); assert.equal(c.now.memberProfit[sm], 0);
});

test('a Finance Hub only login sees the whole hub, nothing else, and changes nothing', async () => {
  const viewer = await prisma.user.create({ data: { name: 'viewer', email: 'viewer@test.local', password: 'x', role: 'SALES_REP', companyId: A } });
  assert.equal((await call(viewer, 'GET', `/companies/${A}/leads`)).status, 200);
  await no(403, /permission/i, viewer, 'GET', '/finance-hub/overview');
  // the lock works at once, on the token the login already has
  const lock = (role) => prisma.user.update({ where: { userId: viewer.userId }, data: { ...(role && { role }), permissions: { leads: true, hubOnly: true } } });
  await lock();
  const setup = await ok(viewer, 'GET', '/finance-hub/setup');
  assert.deepEqual([setup.readOnly, setup.otherCompanies], [true, []]);
  assert.ok([A, B].every((c) => setup.companies.some((x) => x.companyId === c)));
  assert.ok(setup.members.every((m) => m.phone === undefined && m.email === undefined));
  assert.deepEqual((await see('overview?companyId=ALL', viewer)).total, (await see('overview?companyId=ALL')).total);
  for (const k of ['invoices', 'expenses', 'entries', 'tax', 'profit', 'reports', 'reports/profit-loss']) await see(k, viewer);
  await ok(viewer, 'GET', `${co(B)}/attachments?entityType=EXPENSE&entityId=x`);
  // every other route of the CRM, and everything that writes, is refused
  const routes = require('../../backend/routes').stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => ({ m: m.toUpperCase(), path: l.route.path, guarded: l.route.stack.some((x) => x.handle === require('../../backend/middleware/auth').authenticate) }))).filter((r) => r.guarded);
  assert.ok(routes.length > 100);
  const count = async () => [await prisma.finJournal.count(), await prisma.finAudit.count(), await prisma.invoice.count(), await prisma.lead.count()], was = await count();
  for (const role of ['SALES_REP', 'ADMIN']) {
    await lock(role); let refused = 0;
    for (const r of routes) {
      if (r.m === 'GET' && (/finance-hub/.test(r.path) || r.path === '/auth/me')) continue;
      const path = r.path.replace(':companyId', A).replace(/:\w+/g, 'x'), res = await call({ ...viewer, role }, r.m, path, r.m === 'GET' ? undefined : {});
      assert.deepEqual([res.status, res.error?.code], [403, 'AUTH_006'], `${r.m} ${path}`); refused++;
    }
    assert.ok(refused > 100);
  }
  for (const path of [`/COMPANIES/${A}/LEADS`, `/companies/${A}/finance-hub/../leads`, `/companies/${A}/leads?x=/finance-hub/setup`]) assert.equal((await call(viewer, 'GET', path)).status, 403, path);
  assert.deepEqual(await count(), was);
  // saving the ordinary switches does not lift the lock
  await ok(boss, 'PUT', `/companies/${A}/users/${viewer.userId}/permissions`, { permissions: { leads: true, invoices: true } });
  assert.equal((await call(viewer, 'GET', `/companies/${A}/leads`)).status, 403);
  await prisma.user.update({ where: { userId: viewer.userId }, data: { role: 'SALES_REP', permissions: {} } });
  assert.equal((await call(viewer, 'GET', `/companies/${A}/leads`)).status, 200);
});

test('profit a member has already taken is not an expense', async () => {
  const read = async () => { const o = (await see(`overview?companyId=${B}`)).total; return [o.now.bank, o.period.expense, o.now.distributable, o.now.memberProfit[sm] || 0]; }, post = (b, who = boss) => [who, 'POST', `${co(B)}/drawings`, { memberId: sm, bankAccountId: bankB, amount: 400, date: '2026-08-10', ...b }];
  const start = await read();
  await no(400, /Write a comment/, ...post());
  await no(400, /Amount/, ...post({ amount: 0, comment: 'x' }));
  await no(400, /before the accounts start/, ...post({ date: '2026-01-01', comment: 'x' }));
  await no(403, /another admin/, admin, 'POST', `${co(A)}/drawings`, { memberId: ym, bankAccountId: bank, amount: 5, date: '2026-08-10', comment: 'x' });
  assert.deepEqual(await read(), start);
  const { withdrawalId } = await ok(...post({ comment: 'Advance' }));
  assert.deepEqual(await read(), [start[0] - 400, start[1], start[2], start[3] - 400]);
  const e = await see(`expenses?companyId=${B}`);
  assert.deepEqual([e.taken.map((w) => [w.member, w.amount, w.reference, w.paidOn]), e.expenses.length], [[['Api Sagar', 400, 'Advance', '2026-08-10']], 0]);
  await ok(boss, 'POST', `${co(B)}/withdrawals/${withdrawalId}/reverse`, { reason: 'Test', date: '2026-08-10' });
  assert.deepEqual(await read(), start);
  assert.equal((await see(`expenses?companyId=${B}`)).taken.length, 0);
});

test('an expense or profit taken can be edited', async () => {
  const read = async () => { const o = (await see(`overview?companyId=${B}`)).total; return [o.now.bank, o.period.expense, o.now.memberProfit[sm] || 0]; }, start = await read(), at = (x, y = 0, z = 0) => [start[0] - x - y, start[1] + x, start[2] - z];
  const { expenseId } = await ok(boss, 'POST', `${co(B)}/expenses`, { category: 'SALARY', description: 'May', amount: 300, date: '2026-05-10', bankAccountId: bankB });
  const edit = (b, who = boss, c = B) => [who, 'PUT', `${co(c)}/expenses/${expenseId}`, { category: 'SALARY', description: 'May', amount: 300, date: '2026-05-10', ...b }], journals = () => prisma.finJournal.count({ where: { sourceId: expenseId } });
  await ok(...edit({ description: 'May salary' }));
  assert.equal(await journals(), 1);
  await ok(...edit({ amount: 450.5, date: '2026-06-11', description: 'June' }));
  assert.deepEqual([await read(), await journals()], [at(450.5), 3]);
  const row = (await see(`expenses?companyId=${B}`)).expenses.find((e) => e.expenseId === expenseId);
  assert.deepEqual([row.description, row.total, row.date, row.paidOn, row.posted, row.status], ['June', 450.5, '2026-06-11', '2026-06-11', true, 'PAID']);
  const m = Object.fromEntries((await see(`overview?companyId=${B}`)).months.map((x) => [x.month, x.expense]));
  assert.ok(m['2026-06'] >= 450.5);
  await no(400, /more than zero|Amount/, ...edit({ amount: 0 }));
  await no(400, /before the accounts start/, ...edit({ date: '2025-01-01' }));
  await no(403, /denied|permission/i, ...edit({}, sagar));
  await no(400, /not found/i, ...edit({ amount: 5 }, boss, A));
  assert.deepEqual(await read(), at(450.5));
  await ok(boss, 'POST', `${co(B)}/expenses/${expenseId}/reverse`, { reason: 'Test' });
  assert.deepEqual(await read(), start);
  await no(400, /not found/i, ...edit({ amount: 5 }));
  const { withdrawalId } = await ok(boss, 'POST', `${co(B)}/drawings`, { memberId: sm, bankAccountId: bankB, amount: 400, date: '2026-08-10', comment: 'Advance' });
  const taken = (b, who = boss) => [who, 'PUT', `${co(B)}/drawings/${withdrawalId}`, { memberId: sm, amount: 400, date: '2026-08-10', comment: 'Advance', ...b }];
  await ok(...taken({ amount: 250, date: '2026-08-12', comment: 'Corrected' }));
  assert.deepEqual(await read(), at(0, 250, 250));
  assert.deepEqual((await see(`expenses?companyId=${B}`)).taken.map((w) => [w.amount, w.paidOn, w.reference]), [[250, '2026-08-12', 'Corrected']]);
  await no(400, /comment/, ...taken({ amount: 260, comment: '' }));
  await no(403, /./, ...taken({ amount: 1 }, sagar));
  await ok(boss, 'POST', `${co(B)}/withdrawals/${withdrawalId}/reverse`, { reason: 'Test' });
  assert.deepEqual(await read(), start);
});

test('the GST in a payment can be given, and all payments still match the bill', async () => {
  const id = await crmInvoice(boss, B, { clientName: 'Gst', amount: 1000, invoiceDate: '2026-07-01', dueDate: '2026-07-31' }), rec = () => prisma.finReceipt.findMany({ where: { invoiceId: id, status: 'POSTED' }, orderBy: { createdAt: 'asc' } });
  await ok(boss, 'POST', `${co(B)}/invoices/${id}/import`, {});
  const pay = (b) => [boss, 'POST', `${co(B)}/invoices/${id}/receipts`, { bankAccountId: bankB, date: '2026-07-05', ...b }], parts = async () => (await rec()).map((r) => [Number(r.settled), Number(r.taxablePart)]);
  await no(400, /between ₹0 and ₹180/, ...pay({ bankAmount: 500, gstAmount: 181 }));
  await no(400, /must be ₹180/, ...pay({ bankAmount: 1180, gstAmount: 100 }));
  await ok(...pay({ bankAmount: 500, gstAmount: 180 }));
  await ok(...pay({ bankAmount: 100, gstAmount: 0 }));
  await no(400, /must be ₹0/, ...pay({ bankAmount: 580, gstAmount: 5 }));
  await prisma.invoice.update({ where: { invoiceId: id }, data: { inFinance: true } });
  await ok(boss, 'PUT', `/companies/${B}/invoices/${id}/finance`, { inFinance: false });
  await ok(boss, 'PUT', `/companies/${B}/invoices/${id}/finance`, { inFinance: true });
  assert.deepEqual(await parts(), [[500, 320], [100, 100]]);
  await ok(...pay({ bankAmount: 580 }));
  assert.deepEqual(await parts(), [[500, 320], [100, 100], [580, 580]]);
  await ok(boss, 'PUT', `/companies/${B}/invoices/${id}/finance`, { inFinance: false });
});

test('CSV text cannot start a formula', async () => {
  await ok(boss, 'POST', `${co(B)}/invoices/${await crmInvoice(boss, B, { clientName: '=HYPERLINK("x")', amount: 100, gstPercent: 0, invoiceDate: '2026-07-01', dueDate: '2026-07-31' })}/import`, {});
  const csv = (await call(boss, 'GET', `/finance-hub/reports/client-billing?${Q}&format=csv`)).file.toString('utf8');
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
});

test('all 14 reports: screen, CSV and Excel carry the same rows', async () => {
  const list = await ok(boss, 'GET', '/finance-hub/reports');
  assert.equal(list.length, 14);
  for (const { key } of list) {
    const r = await see(`reports/${key}`);
    assert.ok(r.rows.length, `${key} has no rows`);
    const csv = (await call(boss, 'GET', `/finance-hub/reports/${key}?${Q}&format=csv`)).file.toString('utf8');
    assert.equal(csv.trim().split('\r\n').length, 1 + r.rows.length + (Object.keys(r.totals).length ? 1 : 0), key);
    assert.equal((await call(boss, 'GET', `/finance-hub/reports/${key}?${Q}&format=xlsx`)).file.slice(0, 2).toString(), 'PK');
  }
  assert.equal((await see('reports/monthly-income')).totals.income, 120700);
  assert.equal((await see('reports/daily')).totals.net, (await see('bank')).total);
  assert.deepEqual((await see(`reports/withdrawals?memberId=${ym}`)).rows, []);
  await no(400, /not found/, boss, 'GET', '/finance-hub/reports/constructor');
});

test('settings, categories, custom fields and the audit trail', async () => {
  await ok(admin, 'PUT', `${co(A)}/categories`, { kind: 'EXPENSE', name: 'Legal' });
  await ok(admin, 'PUT', `${co(A)}/categories`, { kind: 'EXPENSE', name: 'RENT', isActive: false });
  await ok(admin, 'PUT', `${co(A)}/custom-fields`, { appliesTo: 'ENTRY', label: 'Branch', type: 'SELECT', options: ['Surat', 'Pune'] });
  await no(400, /GST rates/, admin, 'PUT', `${co(A)}/settings`, { gstRates: [18, 140] });
  const s = (await see('setup')).companies.find((c) => c.companyId === A);
  assert.ok(s.categories.EXPENSE.find((c) => c.name === 'Legal').isActive); assert.equal(s.categories.EXPENSE.find((c) => c.name === 'RENT').isActive, false);
  assert.deepEqual(s.customFields[0].options, ['Surat', 'Pune']);
  const log = await see(`audit?companyId=${A}`);
  assert.ok(log.total > 20); assert.equal(log.rows[0].user, 'admin');
  assert.ok(!(await see('audit', outsider)).rows.some((r) => r.companyId !== B));
});

test('the Google Sheet copy: Super Admin only, all or nothing, and other tabs stay', async (t) => {
  await no(403, /Super Admin/, admin, 'GET', '/finance-hub/sheet'); await no(403, /Super Admin/, admin, 'POST', '/finance-hub/sheet/sync'); await no(403, /Super Admin/, admin, 'GET', '/finance-hub/sheet/csv');
  assert.deepEqual(await ok(boss, 'GET', '/finance-hub/sheet'), { connected: false });
  await no(400, /not connected/, boss, 'POST', '/finance-hub/sheet/sync');
  const fs = require('fs'), file = require('path').join(require('os').tmpdir(), `sheet-key-${process.pid}.json`), { privateKey, publicKey } = require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048 });
  fs.writeFileSync(file, JSON.stringify({ client_email: 'x@test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  Object.assign(process.env, { FINANCE_SHEET_ID: 'sheet1', FINANCE_SHEET_KEY_FILE: file });
  const real = globalThis.fetch, sent = []; let deny = false;
  t.after(() => { globalThis.fetch = real; fs.unlinkSync(file); delete process.env.FINANCE_SHEET_ID; delete process.env.FINANCE_SHEET_KEY_FILE; });
  globalThis.fetch = async (url, o = {}) => {
    if (!String(url).includes('googleapis')) return real(url, o);
    const reply = (status, body) => new Response(JSON.stringify(body), { status });
    if (url.includes('oauth2')) { assert.equal(jwt.verify(o.body.get('assertion'), publicKey, { algorithms: ['RS256'] }).iss, 'x@test'); return reply(200, { access_token: 'T' }); }
    assert.equal(o.headers.Authorization, 'Bearer T');
    if (!url.endsWith(':batchUpdate')) return reply(200, { sheets: [{ properties: { sheetId: 0, title: 'My notes' } }, { properties: { sheetId: 1, title: 'Invoices' } }] });
    if (deny) return reply(403, { error: { message: 'no' } });
    sent.push(JSON.parse(o.body).requests); return reply(200, {});
  };
  const s = await ok(boss, 'POST', '/finance-hub/sheet/sync'), req = sent[0], write = (id) => req.find((x) => x.updateCells?.range.sheetId === id).updateCells.rows;
  assert.equal(s.changed, false); assert.equal(s.error, null); assert.equal(s.last.auto, false);
  assert.deepEqual(req.filter((x) => x.addSheet).map((x) => x.addSheet.properties.title), ['Overview', 'Payments', 'Without invoice', 'Expenses', 'Profit taken', 'Members']);
  assert.ok(!JSON.stringify(req).includes('"sheetId":0'));
  const all = (await ok(boss, 'GET', '/finance-hub/invoices')).filter((i) => i.posted);
  assert.equal(write(1).length, 1 + all.length); assert.ok(!JSON.stringify(req).includes('formulaValue'));
  // the overview tab carries the figures of the screen
  const id = req.find((x) => x.addSheet?.properties.title === 'Overview').addSheet.properties.sheetId, start = (await see('setup')).companies.map((c) => c.startDate).filter(Boolean).sort()[0], today = (await see('setup')).today;
  const scr = await ok(boss, 'GET', `/finance-hub/overview?from=${start}&to=${today}`), val = (k) => write(id).find((x) => x.values[0].userEnteredValue.stringValue === k).values[1].userEnteredValue.numberValue;
  assert.equal(val('Payment Received Total'), scr.billing.received); assert.equal(val('Net Total'), scr.billing.net); assert.equal(val('Invoice Grand Total'), scr.billing.billed);
  // members, company and total: nothing of the profit is lost between them
  const mid = req.find((x) => x.addSheet?.properties.title === 'Members').addSheet.properties.sheetId, rows = write(mid).slice(1).map((x) => x.values.map((v) => v.userEnteredValue?.numberValue ?? v.userEnteredValue?.stringValue)), tot = rows.at(-1), rest = rows.slice(0, -1);
  assert.equal(rest.at(-1)[0], 'Company'); assert.equal(tot[0], 'Total');
  for (const k of [2, 3, 4, 5]) assert.equal(Math.round(rest.reduce((a, x) => a + x[k], 0) * 100), Math.round(tot[k] * 100));
  for (const x of rows) assert.equal(Math.round((x[4] - x[5]) * 100), Math.round((x[2] - x[3]) * 100));
  assert.equal(val('Company share of the profit'), rest.at(-1)[2]);
  await ok(admin, 'PUT', `${co(A)}/categories`, { kind: 'EXPENSE', name: 'Sheet test' });
  deny = true; await no(400, /as Editor/, boss, 'POST', '/finance-hub/sheet/sync');
  const bad = await ok(boss, 'GET', '/finance-hub/sheet'); assert.match(bad.error, /as Editor/); assert.equal(bad.last.at, s.last.at);
  deny = false; const n = sent.length; await Promise.all([1, 2].map(() => ok(boss, 'POST', '/finance-hub/sheet/sync'))); assert.ok(sent.length - n >= 1); assert.equal((await ok(boss, 'GET', '/finance-hub/sheet')).error, null);
  assert.equal((await call(boss, 'GET', '/finance-hub/sheet/csv')).file.slice(0, 2).toString(), 'PK');
});
