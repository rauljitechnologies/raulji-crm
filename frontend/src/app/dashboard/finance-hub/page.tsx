'use client';
import Link from 'next/link';
import { Card, Note, Page, date, money, useHub, useLoad } from '@/components/finance-hub/kit';
import { Cash } from '@/components/finance-hub/cash';
import { Charts } from '@/components/finance-hub/charts';
import { Collection } from '@/components/finance-hub/collection';
import { SheetCard } from '@/components/finance-hub/sheet';
import { Spending } from '@/components/finance-hub/spending';

export default function Overview() {
  const h = useHub(), load = useLoad('overview', h.filter), bills = useLoad('invoices', { companyId: h.companyId }), ever = useLoad('entries', { companyId: h.companyId, from: '2000-01-01', to: h.setup.today }), direct = useLoad('entries', h.filter), costs = useLoad('expenses', h.filter), d = load.data;
  if (!h.active.length) return <Page title="Finance overview" filter={false}><Card title="Set up the accounts first"><p style={{ maxWidth: 560, lineHeight: 1.6 }}>Choose the date the accounts start from. Everything on this page is worked out from there.</p><p style={{ marginTop: 16 }}><Link className="fh-btn pri" href="/dashboard/finance-hub/settings">Open finance settings</Link></p></Card></Page>;
  const b = d?.billing;
  const totals: [string, number, string][] = d?.total ? [
    ['Invoice Grand Total', b.billed, 'From the CRM invoices'], ['Invoice Sub Total', b.taxable, 'From the CRM invoices'], ['Invoice GST Total', b.gst, 'From the CRM invoices'],
    ['Payment Received Total', b.received, 'From the payments entered'], ['GST in Payment Received', b.gstCollected, 'Part of the payment received'], ['TDS Deducted by Client', d.tds.deducted, 'From the payments entered'],
  ] : [];
  return (
    <Page title="Finance overview" sub={`${date(h.range.from, true)} to ${date(h.range.to, true)}`} load={load}>
      {!!totals.length && <>
        {bills.data && direct.data && costs.data && <Charts d={d} bills={bills.data} direct={direct.data} costs={costs.data} />}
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
        {(bills.error || direct.error || ever.error || costs.error) && <Note tone="bad">{bills.error || direct.error || ever.error || costs.error}</Note>}
      </>}
    </Page>
  );
}
