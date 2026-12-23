'use strict';
// Copies the Finance Hub into a Google Sheet, one way: every night and from the Super Admin's button.
// Needs FINANCE_SHEET_ID and FINANCE_SHEET_KEY_FILE (a Google service account key the sheet is shared with).
const fs = require('fs');
const jwt = require('jsonwebtoken');
const cron = require('node-cron');
const archiver = require('archiver');
const prisma = require('../../lib/prisma');
const { FinanceError, paise } = require('./money');
const { TYPES } = require('./exportFile');
const H = require('./hub');

const T = (key, label) => ({ key, label, type: 'text' }), M = (key, label) => ({ key, label, type: 'money' }), D = (key, label = 'Date') => ({ key, label, type: 'date' });
const minus = (a, ...b) => b.reduce((x, y) => x - paise(y), paise(a)) / 100;
const clock = (d) => d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const newest = (key) => (a, b) => String(b[key]).localeCompare(String(a[key]));

// The seven tabs, from the same figures as the screens
async function build(at = new Date()) {
  const user = { role: 'SUPER_ADMIN' }, cos = (await H.companiesFor(user)).filter((c) => c.startDate);
  if (!cos.length) throw new FinanceError('Set up the accounts first.');
  const r = { from: cos.map((c) => c.startDate).sort()[0], to: H.today() };
  const [ov, inv, exp, ent, out, rules] = await Promise.all([H.overview(user, r), H.invoices(cos), H.expenses(cos, r), H.entries(cos, r), H.withdrawals(cos, { r }), Promise.all(cos.map((c) => H.currentRule(c.companyId)))]);
  const live = ov.companies.filter((c) => c.startDate), now = (k) => H.sum(live, (c) => c.now[k]);
  const bills = inv.filter((i) => i.posted), taken = out.filter((w) => w.kind === 'PROFIT' && w.status === 'PAID');
  const payments = bills.flatMap((i) => i.receipts.filter((x) => x.status === 'POSTED' && H.inRange(x.date, r)).map((x) => { const gst = minus(x.settled, x.taxablePart); return { ...x, company: i.company, number: i.number, client: i.client, gst, net: minus(x.bankAmount, gst) }; }));
  // As on the Overview: with one split for every company, the profit of all of them is shared as one sum
  const pct = (i, id) => H.num(rules[i]?.lines.find((l) => l.memberId === id)?.percent), pool = Math.max(0, now('distributable'));
  const people = ov.members.filter((m) => m.isActive || m.withdrawn || m.earned), one = people.every((m) => cos.every((_, i) => pct(i, m.memberId) === pct(0, m.memberId)));
  const members = people.map((m) => { const share = H.sum([m.earned, one ? Math.round(paise(pool) * pct(0, m.memberId) / 100) / 100 : m.waiting], (x) => x); return { name: m.name, percent: one ? pct(0, m.memberId) : null, share, taken: m.withdrawn, left: minus(share, m.withdrawn) }; });
  // Whatever the members do not get is the company's, and so is a loss
  const profit = H.sum([now('distributable'), ov.company.earned, ...people.map((m) => m.earned)], (x) => x), own = minus(profit, ...members.map((m) => m.share)), drawn = H.sum(members, (m) => m.taken);
  members.push({ name: 'Company', percent: one ? Math.round((100 - members.reduce((a, m) => a + m.percent, 0)) * 1000) / 1000 : null, share: own, taken: 0, left: own }, { name: 'Total', percent: null, share: profit, taken: drawn, left: minus(profit, drawn) });
  // What is still owed to each, and what was taken beyond the share, apart from each other
  const total = members.pop(), split = members.map((m) => ({ ...m, give: Math.max(0, m.left), back: Math.max(0, -m.left) }));
  split.push({ ...total, give: H.sum(split, (m) => m.give), back: H.sum(split, (m) => m.back) });
  const gstDue = H.sum(live, (c) => Math.max(0, c.now.gstDue));
  const line = (label, value) => ({ label, value });
  return [
    { title: 'Overview', columns: [T('label', 'Finance overview'), M('value', 'Amount')], rows: [
      line('Last sync', clock(at)), line('Period', `${r.from.split('-').reverse().join('/')} to ${r.to.split('-').reverse().join('/')}`),
      line('Invoice Grand Total', ov.billing.billed), line('Invoice Sub Total', ov.billing.taxable), line('Invoice GST Total', ov.billing.gst), line('Payment Received Total', ov.billing.received), line('GST in Payment Received', ov.billing.gstCollected), line('TDS Deducted by Client', ov.tds.deducted), line('Net Total', ov.billing.net),
      line('Expenses', now('expense')), line('Profit taken by members', H.sum(taken, (w) => w.amount)), line('Balance from these entries', now('bank')), line('GST to be paid', gstDue), line('Money there is now, after GST and bills', minus(now('bank'), gstDue, now('payable'), now('reimbursements'))), line('Holding amount', now('reserve')), line('Profit', minus(now('income'), now('expense'))), line('Company share of the profit', own),
      line('Note', 'These tabs are written again at every sync. Keep your own notes in another tab.')] },
    { title: 'Invoices', columns: [T('company', 'Company'), T('number', 'Invoice'), T('client', 'Party'), D('date'), D('dueDate', 'Due date'), M('taxable', 'Sub total'), M('gst', 'GST'), M('total', 'Total'), M('received', 'Received'), M('tds', 'TDS'), M('outstanding', 'Pending'), T('status', 'Status')], rows: bills },
    { title: 'Payments', columns: [D('date'), T('company', 'Company'), T('number', 'Invoice'), T('client', 'Party'), M('bankAmount', 'Received'), M('gst', 'GST in it'), M('tds', 'TDS by client'), M('net', 'Net earning')], rows: payments.sort(newest('date')) },
    { title: 'Without invoice', columns: [D('date'), T('company', 'Company'), T('name', 'For'), T('type', 'Type'), M('amount', 'Sub total'), M('gst', 'GST'), M('tds', 'TDS by client'), M('received', 'Total less TDS'), T('direction', 'Direction'), T('status', 'Status'), T('description', 'Comment')], rows: ent.filter((e) => e.status !== 'REVERSED') },
    { title: 'Expenses', columns: [D('date'), T('company', 'Company'), T('description', 'Expense for'), T('category', 'Category'), M('total', 'Amount'), T('status', 'Status')], rows: exp },
    { title: 'Profit taken', columns: [D('paidOn'), T('member', 'Member'), T('company', 'Company'), M('amount', 'Amount')], rows: taken.sort(newest('paidOn')) },
    { title: 'Members', columns: [T('name', 'Whose'), { key: 'percent', label: 'Share %', type: 'number' }, M('share', 'Share'), M('taken', 'Already taken'), M('give', 'Still to be given'), M('back', 'Taken extra, to give back')], rows: split },
  ];
}

// One zip with a CSV for each tab
async function csvZip() {
  const zip = archiver('zip'), out = [], done = new Promise((ok, no) => zip.on('data', (d) => out.push(d)).on('end', () => ok(Buffer.concat(out))).on('error', no));
  for (const t of await build()) zip.append(TYPES.csv[1]({ ...t, totals: {} }), { name: `${t.title}.csv` });
  zip.finalize();
  return done;
}

// ── Google ───────────────────────────────────────────────────
const configured = () => !!(process.env.FINANCE_SHEET_ID && process.env.FINANCE_SHEET_KEY_FILE);
const TOKEN = 'https://oauth2.googleapis.com/token', API = 'https://sheets.googleapis.com/v4/spreadsheets/';
async function ask(url, options) {
  let res, body;
  try { res = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) }); body = await res.json(); } catch { throw new FinanceError('Google did not answer. Try again in a minute.'); }
  if (res.ok) return body;
  console.error('[finance-sheet]', res.status, body?.error?.message || body?.error);
  if (url === TOKEN) throw new FinanceError('Google did not accept the key. A new key is needed.');
  throw new FinanceError(res.status === 403 ? 'Google did not allow it. Share the sheet with the service account as Editor.' : res.status === 404 ? 'The Google Sheet was not found.' : 'Google could not save the sheet. Try again in a minute.');
}
async function login() {
  let key;
  try { key = JSON.parse(fs.readFileSync(process.env.FINANCE_SHEET_KEY_FILE, 'utf8')); } catch { throw new FinanceError('The Google key file could not be read on the server.'); }
  const assertion = jwt.sign({ scope: 'https://www.googleapis.com/auth/spreadsheets' }, key.private_key, { algorithm: 'RS256', issuer: key.client_email, audience: TOKEN, expiresIn: 600 });
  return (await ask(TOKEN, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).access_token;
}

const MONEY = '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;#,##0.00';
// Text goes in as text, so a name that starts with = never runs as a formula
function cell(v, c) {
  if (v === null || v === undefined || v === '') return {};
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v }, ...(c.type === 'money' && { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: MONEY } } }) };
  if (c.type === 'date') return { userEnteredValue: { numberValue: Math.round(Date.parse(v + 'T00:00:00Z') / 86400000) + 25569 }, userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } };
  return { userEnteredValue: { stringValue: String(v) } };
}
// One request for all tabs: Google applies all of it or nothing. Tabs with other names are not touched.
function requests(tabs, sheets) {
  const used = new Set(sheets.map((s) => s.properties.sheetId)); let next = 1;
  return tabs.flatMap((t) => {
    let id = sheets.find((s) => s.properties.title === t.title)?.properties.sheetId; const add = id === undefined;
    if (add) { while (used.has(next)) next++; id = next; used.add(id); }
    const gridProperties = { rowCount: Math.max(100, t.rows.length + 20), columnCount: Math.max(12, t.columns.length), frozenRowCount: 1 };
    const head = { values: t.columns.map((c) => ({ userEnteredValue: { stringValue: c.label }, userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.92, green: 0.94, blue: 0.98 } } })) };
    return [
      add ? { addSheet: { properties: { sheetId: id, title: t.title, gridProperties } } } : { updateSheetProperties: { properties: { sheetId: id, gridProperties }, fields: 'gridProperties(rowCount,columnCount,frozenRowCount)' } },
      { updateCells: { range: { sheetId: id }, rows: [head, ...t.rows.map((x) => ({ values: t.columns.map((c) => cell(x[c.key], c)) }))], fields: 'userEnteredValue,userEnteredFormat' } },
      { autoResizeDimensions: { dimensions: { sheetId: id, dimension: 'COLUMNS', startIndex: 0, endIndex: t.columns.length } } },
    ];
  });
}

const ENTITY = 'GOOGLE_SHEET';
let running = null;
// A second press while one is running waits for the same result
const sync = (userId = null) => (running ||= run(userId).finally(() => { running = null; }));
async function run(userId) {
  if (!configured()) throw new FinanceError('The Google Sheet is not connected yet.');
  const at = new Date(), id = process.env.FINANCE_SHEET_ID;
  const note = (action, after) => prisma.finAudit.create({ data: { userId, action, entity: ENTITY, entityId: id, after: { at: at.toISOString(), ...after } } });
  try {
    const tabs = await build(at), headers = { Authorization: `Bearer ${await login()}`, 'Content-Type': 'application/json' }, url = API + encodeURIComponent(id);
    const { sheets } = await ask(`${url}?fields=sheets.properties(sheetId,title)`, { headers });
    await ask(`${url}:batchUpdate`, { method: 'POST', headers, body: JSON.stringify({ requests: requests(tabs, sheets) }) });
    await note('SYNC', { rows: tabs.slice(1).reduce((a, t) => a + t.rows.length, 0) });
  } catch (err) { await note('SYNC_FAILED', { error: err instanceof FinanceError ? err.message : 'Something went wrong.' }).catch(() => {}); throw err; }
}

async function status() {
  if (!configured()) return { connected: false };
  const mine = (action) => prisma.finAudit.findFirst({ where: { entity: ENTITY, entityId: process.env.FINANCE_SHEET_ID, action }, orderBy: { createdAt: 'desc' } });
  const [done, failed] = await Promise.all([mine('SYNC'), mine('SYNC_FAILED')]), since = done && new Date(done.after.at);
  const changed = since ? (await Promise.all([prisma.finAudit.count({ where: { entity: { not: ENTITY }, createdAt: { gt: since } } }), prisma.finJournal.count({ where: { createdAt: { gt: since } } })])).some(Boolean) : true;
  return { connected: true, url: `https://docs.google.com/spreadsheets/d/${process.env.FINANCE_SHEET_ID}/edit`, last: done && { at: done.after.at, rows: done.after.rows, auto: !done.userId }, error: failed && (!done || failed.createdAt > done.createdAt) ? failed.after.error : null, changed };
}

function start() {
  if (!configured()) return console.log('[finance-sheet] Not connected: FINANCE_SHEET_ID or FINANCE_SHEET_KEY_FILE is missing.');
  cron.schedule('30 23 * * *', async () => {
    for (let i = 1; i <= 3; i++) {
      try { await sync(); return console.log('[finance-sheet] Nightly sync done.'); } catch (err) { console.error(`[finance-sheet] Nightly sync failed (${i} of 3): ${err.message}`); }
      if (i < 3) await new Promise((r) => setTimeout(r, 5 * 60000));
    }
  }, { timezone: 'Asia/Kolkata' });
  console.log('[finance-sheet] Nightly sync at 11:30 PM IST.');
}

module.exports = { build, csvZip, sync, status, start };
