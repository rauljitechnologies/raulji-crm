'use strict';
// Report -> CSV, Excel (.xlsx) or PDF
const archiver = require('archiver');

const money = (v) => (v === null ? '' : (v < 0 ? '-' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const date = (v) => (v ? v.split('-').reverse().join('/') : '');
const isNum = (c) => c.type === 'money' || c.type === 'number';
const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const totalRow = (r) => (r.rows.length && Object.keys(r.totals).length ? r.columns.map((c, i) => (i === 0 ? 'Total' : r.totals[c.key] ?? null)) : null);

function csv(r) {
  // A leading = + - @ in text would run as a formula when opened in a spreadsheet
  const cell = (v, c) => { if (v === null || v === undefined) return ''; let s = String(v); if (!(isNum(c) && typeof v === 'number') && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [r.columns.map((c) => cell(c.label, {})), ...r.rows.map((x) => r.columns.map((c) => cell(x[c.key], c)))];
  const t = totalRow(r); if (t) lines.push(t.map((v, i) => cell(v, r.columns[i])));
  return Buffer.from('\ufeff' + lines.map((l) => l.join(',')).join('\r\n') + '\r\n');
}

const name = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
function xlsx(r) {
  // styles: 0 plain, 1 bold, 2 money, 3 date, 4 bold money
  const rows = [], put = (cells) => rows.push(`<row r="${rows.length + 1}">${cells.map(([v, s, n], i) => (v === null || v === undefined || v === '' ? '' : n ? `<c r="${name(i)}${rows.length + 1}" s="${s}"><v>${v}</v></c>` : `<c r="${name(i)}${rows.length + 1}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`)).join('')}</row>`);
  const serial = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 86400000) + 25569;
  put([[r.title, 1]]); put([[`${r.company}, ${date(r.range.from)} to ${date(r.range.to)}`, 0]]); put([]);
  put(r.columns.map((c) => [c.label, 1]));
  for (const x of r.rows) put(r.columns.map((c) => { const v = x[c.key]; return typeof v === 'number' ? [v, c.type === 'money' ? 2 : 0, true] : c.type === 'date' && v ? [serial(v), 3, true] : [v, 0]; }));
  const t = totalRow(r); if (t) put(t.map((v) => (typeof v === 'number' ? [v, 4, true] : [v, 1])));
  const ns = 'http://schemas.openxmlformats.org', head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = {
    '[Content_Types].xml': `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="${xml(r.title.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${ns}/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="[&gt;=10000000]##\\,##\\,##\\,##0.00;[&gt;=100000]##\\,##\\,##0.00;#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${ns}/spreadsheetml/2006/main"><cols>${r.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.type === 'text' ? 24 : 17}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`,
  };
  if (!r.columns.length) files['xl/worksheets/sheet1.xml'] = files['xl/worksheets/sheet1.xml'].replace('<cols></cols>', '');
  return new Promise((resolve, reject) => {
    const zip = archiver('zip'), out = [];
    zip.on('data', (d) => out.push(d)).on('end', () => resolve(Buffer.concat(out))).on('error', reject);
    for (const [f, body] of Object.entries(files)) zip.append(head + body, { name: f });
    zip.finalize();
  });
}

function html(r) {
  const show = (v, c) => (c.type === 'money' ? (v === null ? '' : money(v)) : c.type === 'date' ? date(v) : xml(v)), align = (c) => (isNum(c) ? ' class="n"' : ''), t = totalRow(r);
  return `<!doctype html><meta charset="utf-8"><style>body{font:11px/1.45 Arial,sans-serif;color:#111827;margin:0}h1{font-size:18px;margin:0 0 2px}p{margin:0 0 12px;color:#4b5563}table{width:100%;border-collapse:collapse}th,td{padding:6px 7px;text-align:left;border-bottom:1px solid #dbe3ef;vertical-align:top}th{background:#f3f6fb;font-size:10px}.n{text-align:right;white-space:nowrap}tfoot td{font-weight:bold;border-top:1.5px solid #111827}tr{page-break-inside:avoid}thead{display:table-header-group}tfoot{display:table-row-group}</style>
<h1>${xml(r.title)}</h1><p>${xml(r.company)}, ${date(r.range.from)} to ${date(r.range.to)}${r.note ? '. ' + xml(r.note) : ''}</p>
<table><thead><tr>${r.columns.map((c) => `<th${align(c)}>${xml(c.label)}</th>`).join('')}</tr></thead><tbody>${r.rows.map((x) => `<tr>${r.columns.map((c) => `<td${align(c)}>${show(x[c.key], c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length || 1}">Nothing in this period.</td></tr>`}</tbody>${t ? `<tfoot><tr>${t.map((v, i) => `<td${align(r.columns[i])}>${typeof v === 'number' ? money(v) : xml(v)}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
}
// Straight to the browser engine html-pdf-node brings along: that wrapper runs the
// text through a template language, so a client named "{{x}}" would break the file
async function pdf(r) {
  const browser = await require('puppeteer').launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setContent(html(r), { waitUntil: 'load' });
    return Buffer.from(await page.pdf({ format: 'A4', landscape: r.columns.length > 6, printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } }));
  } finally { await browser.close(); }
}

const TYPES = { csv: ['text/csv; charset=utf-8', csv], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsx], pdf: ['application/pdf', pdf] };
module.exports = { TYPES };
