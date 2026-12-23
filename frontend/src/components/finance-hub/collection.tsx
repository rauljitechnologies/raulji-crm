'use client';
// Collection and pending on the overview: every financial year, then every client by name
import Link from 'next/link';
import { useState } from 'react';
import { Card, Note, Seg, Table, amount, date, money, short, total, useHub } from '@/components/finance-hub/kit';
import { DIRECT } from '@/components/finance-hub/receive';

const KEYS = ['billed', 'received', 'cut', 'pending'] as const;
const yearOf = (d: string) => { const y = +d.slice(0, 4) - (d.slice(5, 7) < '04' ? 1 : 0); return `${y}-${String(y + 1).slice(2)}`; };
const share = (r: any) => (r.billed > 0 ? `${Math.floor(((r.billed - r.pending) / r.billed) * 100)}% cleared` : '');

// An invoice belongs to the year of its date, and so does everything paid on it,
// so in every row: billed = received + TDS and deductions + pending
function rowsOf(invoices: any[], entries: any[]) {
  const cut = (total: number, received: number, pending: number) => Math.round((total - received - pending) * 100) / 100;
  return [
    ...invoices.filter((i) => i.posted).map((i) => ({ id: i.invoiceId, year: yearOf(i.date), number: i.number, client: i.client, company: i.company, date: i.date, dueDate: i.dueDate, late: i.status === 'OVERDUE', billed: i.total, received: i.received, cut: cut(i.total, i.received, i.outstanding), pending: i.outstanding })),
    ...entries.filter((e) => e.type === DIRECT && e.status === 'PAID').map((e) => ({ id: e.entryId, year: yearOf(e.date), number: DIRECT, client: e.name === DIRECT ? '' : e.name, company: e.company, date: e.date, dueDate: null, late: false, billed: e.total, received: e.received, cut: cut(e.total, e.received, 0), pending: 0 })),
  ];
}
function groupBy(rows: any[], key: (r: any) => string) {
  const m = new Map<string, any[]>(); rows.forEach((r) => m.set(key(r), [...(m.get(key(r)) || []), r]));
  return [...m].map(([k, list]) => ({ key: k, list, ...Object.fromEntries(KEYS.map((x) => [x, total(list, x)])) })) as any[];
}

export function Collection({ invoices, entries }: { invoices: any[]; entries: any[] }) {
  const { setup } = useHub(), [year, setYear] = useState('ALL'), rows = rowsOf(invoices, entries), years = groupBy(rows, (r) => r.year).sort((a, b) => b.key.localeCompare(a.key));
  const now = years.some((y) => y.key === year) ? year : 'ALL', shown = rows.filter((r) => now === 'ALL' || r.year === now), drafts = invoices.filter((i) => !i.posted && i.status === 'DRAFT');
  const clients = groupBy(shown, (r) => r.client.trim().replace(/\s+/g, ' ').toUpperCase()).sort((a, b) => b.pending - a.pending || b.billed - a.billed), owing = clients.filter((c) => c.pending > 0);
  const foot = (list: any[]) => ['Total', ...KEYS.map((k) => money(total(list, k)))], sums: any[] = [['Total bill', (r: any) => amount(r.billed), true], ['Collection', (r: any) => amount(r.received), true], ['TDS and deductions', (r: any) => amount(r.cut), true], ['Pending', (r: any) => <b style={{ color: r.pending > 0 ? 'var(--danger-ink)' : 'var(--success-ink)' }}>{money(r.pending)}</b>, true]];
  return <>
    <Card title="Financial year wise" sub="By invoice date, for all years. The period above does not change this.">
      <Table id={(y) => y.key} rows={years} empty="No invoices in the accounts yet." foot={years.length > 1 ? foot(years) : undefined} cols={[['Financial year', (y) => <>{y.key}<small>{y.list.length} {y.list.length === 1 ? 'bill' : 'bills'}, {share(y)}</small></>], ...sums] as any} />
      {!!drafts.length && <div style={{ marginTop: 14 }}><Note>{drafts.length} draft {drafts.length > 1 ? 'invoices' : 'invoice'} of {money(total(drafts, 'total'))} {drafts.length > 1 ? 'are' : 'is'} not counted until sent.</Note></div>}
    </Card>
    {!!rows.length && <Card title="Party wise collection and pending" sub={owing.length ? `${money(total(owing, 'pending'))} is pending from ${owing.length} ${owing.length === 1 ? 'party' : 'parties'}` : 'Nothing is pending'} actions={years.length > 1 && <Seg label="Financial year" value={now} onChange={setYear} options={[['ALL', 'All years'], ...years.map((y) => [y.key, y.key])]} />}>
      <Table id={(c) => c.key || 'none'} rows={clients} foot={foot(clients)} cols={[['Party', (c) => <>{c.list.find((r: any) => r.client)?.client || 'Name not entered'}<small>{[...new Set(c.list.map((r: any) => short(r.company)))].join(', ')}</small>
        {c.list.filter((r: any) => r.pending > 0).map((r: any) => <small key={r.id} style={{ color: r.late ? 'var(--danger-ink)' : undefined }}>{r.number}: {money(r.pending)} pending, {r.late ? 'was due' : 'due'} {date(r.dueDate, true)}</small>)}</>], ...sums] as any} />
      {!setup.readOnly && <p className="fh-sub" style={{ marginTop: 12 }}>Enter a payment with Receive payment below or on <Link className="fh-link" href="/dashboard/finance-hub/invoices">Income and invoices</Link>, and the pending amount goes down.</p>}
    </Card>}
  </>;
}
