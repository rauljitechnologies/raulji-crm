// Reads a bank's CSV statement. Banks name their columns differently and often put
// account details above the header, so the header row is found by its column names.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [], first = text.split('\n').slice(0, 30).join('\n'), sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function toIso(s: string): string | null {
  const t = s.trim().split(/[ T](?=\d{1,2}:)/)[0];
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return t;
  m = t.match(/^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ,]+(\d{2}|\d{4})$/); if (!m) return null;   // Indian banks write the day first
  const mo = /^\d/.test(m[2]) ? Number(m[2]) : MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
  return mo >= 1 && mo <= 12 ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
const number = (s?: string) => { const t = (s || '').replace(/[₹,\s]|inr|rs\.?/gi, ''), n = Number(t.replace(/(cr|dr)\.?$/i, '').replace(/^\((.*)\)$/, '-$1')); return t && Number.isFinite(n) ? (/dr\.?$/i.test(t) ? -Math.abs(n) : n) : null; };

export function parseStatement(text: string) {
  const rows = parseCsv(text.replace(/^\ufeff/, '')), low = (r: string[]) => r.map((c) => c.trim().toLowerCase());
  const at = (h: string[], re: RegExp) => h.findIndex((c) => re.test(c));
  const head = rows.findIndex((r) => { const h = low(r); return at(h, /date/) >= 0 && (at(h, /debit|withdraw/) >= 0 || at(h, /amount/) >= 0); });
  if (head < 0) throw new Error('No header row found. The file needs a date column and debit/credit or amount columns.');
  const h = low(rows[head]), col = { date: at(h, /date/), text: at(h, /narration|description|particular|remark|details/), debit: at(h, /debit|withdraw/), credit: at(h, /credit|deposit/), amount: at(h, /amount/), kind: at(h, /^(dr ?\/ ?cr|cr ?\/ ?dr|type|transaction type)/), balance: at(h, /balance/) };
  const out: any[] = [], split = col.debit >= 0 && col.credit >= 0 && col.debit !== col.credit; let skipped = 0;
  for (const r of rows.slice(head + 1)) {
    const date = toIso(r[col.date] || '');
    let debit = 0, credit = 0;
    if (split) { debit = Math.abs(number(r[col.debit]) || 0); credit = Math.abs(number(r[col.credit]) || 0); }
    else { const raw = r[col.amount] || '', n = number(raw) || 0; if (n < 0 || /^(dr|debit)/i.test((r[col.kind] || '').trim())) debit = Math.abs(n); else credit = n; }
    if (!date || (!debit && !credit)) { if (r.some((c) => c.trim())) skipped++; continue; }
    out.push({ date, description: (r[col.text] || '').trim(), debit, credit, balance: col.balance >= 0 ? number(r[col.balance]) : null });
  }
  if (!out.length) throw new Error('No transactions were found in this file.');
  return { rows: out, skipped };
}
