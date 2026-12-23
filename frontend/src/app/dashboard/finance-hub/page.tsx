'use client';
import Link from 'next/link';
import { hubApi } from '@/lib/api';
import { Btn, Card, Note, Page, Table, amount, date, money, total, useDialog, useHub, useLoad } from '@/components/finance-hub/kit';
import { Cash } from '@/components/finance-hub/cash';
import { Collection } from '@/components/finance-hub/collection';
import { DIRECT, Receive } from '@/components/finance-hub/receive';
import { SheetCard } from '@/components/finance-hub/sheet';
import { Spending } from '@/components/finance-hub/spending';

export default function Overview() {
  const h = useHub(), load = useLoad('overview', h.filter), bills = useLoad('invoices', { companyId: h.companyId }), direct = useLoad('entries', h.filter), ever = useLoad('entries', { companyId: h.companyId, from: '2000-01-01', to: h.setup.today }), costs = useLoad('expenses', h.filter), d = load.data;
  const after = () => { load.reload(); bills.reload(); direct.reload(); ever.reload(); costs.reload(); }, dlg = useDialog(after);
  if (!h.active.length) return <Page title="Finance overview" filter={false}><Card title="Set up the accounts first"><p style={{ maxWidth: 560, lineHeight: 1.6 }}>Choose the date the accounts start from. Everything on this page is worked out from there.</p><p style={{ marginTop: 16 }}><Link className="fh-btn pri" href="/dashboard/finance-hub/settings">Open finance settings</Link></p></Card></Page>;
  const b = d?.billing;
  const totals: [string, number, string][] = d?.total ? [
    ['Invoice Grand Total', b.billed, 'From the CRM invoices'], ['Invoice Sub Total', b.taxable, 'From the CRM invoices'], ['Invoice GST Total', b.gst, 'From the CRM invoices'],
    ['Payment Received Total', b.received, 'From the payments entered below'], ['GST in Payment Received', b.gstCollected, 'Part of the payment received'], ['TDS Deducted by Client', d.tds.deducted, 'From the payments entered below'],
  ] : [];
  const paid = [...(direct.data || []).filter((e: any) => e.type === DIRECT && e.status === 'PAID').map((e: any) => ({ receiptId: e.entryId, date: e.date, bankAmount: e.received, gst: e.gst, tds: e.tds, inv: { number: DIRECT, client: e.name, companyId: e.companyId }, path: 'entries' })), ...(bills.data || []).filter((i: any) => i.posted).flatMap((i: any) => i.receipts.filter((r: any) => r.status === 'POSTED' && r.date >= h.range.from && r.date <= h.range.to).map((r: any) => ({ ...r, gst: Math.round((r.settled - r.taxablePart) * 100) / 100, inv: i, path: 'receipts' }))).reverse()].sort((x: any, y: any) => y.date.localeCompare(x.date));
  return (
    <Page title="Finance overview" sub={`${date(h.range.from, true)} to ${date(h.range.to, true)}`} load={load}>
      {!!totals.length && <>
        {h.superAdmin && <SheetCard />}
        <Cash companies={d.companies} members={d.members} company={d.company} to={h.range.to} />
        <div className="fh-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}>{totals.map(([l, v, s]) => <div key={l} className="fh-card fh-kpi"><span>{l}</span><b>{money(v)}</b><small>{s}</small></div>)}</div>
        <Card>
          <span className="fh-sub" style={{ fontWeight: 600 }}>Net Total</span>
          <div className="fh-hero">{money(b.net)}</div>
          <p style={{ color: 'var(--text-2)', lineHeight: 1.5 }}>Payment received {money(b.received)} − GST {money(b.gstCollected)}. Expenses and money taken by members are not subtracted here.</p>
        </Card>
        {bills.data && ever.data && <Collection invoices={bills.data} entries={ever.data} />}
        {costs.data && <Spending data={costs.data} period={`${date(h.range.from, true)} to ${date(h.range.to, true)}`} />}
        {(bills.error || ever.error || costs.error) && <Note tone="bad">{bills.error || ever.error || costs.error}</Note>}
        {bills.data && <Receive all={bills.data} after={after} byInvoice />}
        <Card title="Payments entered">
          <Table id={(r) => r.receiptId} rows={paid} empty="No payments entered yet." foot={paid.length ? ['Total', '', money(total(paid, 'bankAmount')), money(total(paid, 'gst')), money(total(paid, 'tds')), money(Math.round((total(paid, 'bankAmount') - total(paid, 'gst')) * 100) / 100), ''] : undefined} cols={[['Date', (r) => date(r.date)], ['Invoice', (r) => <>{r.inv.number}<small>{r.inv.client}</small></>], ['Received', (r) => amount(r.bankAmount), true], ['GST in it', (r) => amount(r.gst), true], ['TDS by client', (r) => amount(r.tds), true], ['Net Earning', (r) => amount(Math.round((r.bankAmount - r.gst) * 100) / 100), true],
            ['', (r) => <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(r.inv.companyId, `${r.path}/${r.receiptId}/reverse`, { reason, date: r.date }), `${money(r.bankAmount)} received from ${r.inv.client} will be taken out of the accounts.`)}>Reverse</Btn>]]} />
        </Card>
        {dlg.node}
      </>}
    </Page>
  );
}
