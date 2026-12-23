'use client';
import Link from 'next/link';
import { Card, Page, date, money, useHub, useLoad } from '@/components/finance-hub/kit';

export default function Overview() {
  const h = useHub(), load = useLoad('overview', h.filter), d = load.data;
  if (!h.active.length) return <Page title="Finance overview" filter={false}><Card title="Set up the accounts first"><p style={{ maxWidth: 560, lineHeight: 1.6 }}>Choose the date the accounts start from. Everything on this page is worked out from there.</p><p style={{ marginTop: 16 }}><Link className="fh-btn pri" href="/dashboard/finance-hub/settings">Open finance settings</Link></p></Card></Page>;
  const b = d?.billing;
  const totals: [string, number, string][] = d?.total ? [
    ['Invoice Grand Total', b.billed, 'Sub total + GST'], ['Invoice Sub Total', b.taxable, 'Without GST'], ['Invoice GST Total', b.gst, 'GST on the invoices'],
    ['Payment Received Total', b.received, 'Money that has come in'], ['GST in Payment Received', b.gstCollected, 'Part of the payment received'], ['TDS Cut Total', d.tds.deducted, 'Cut by clients'],
  ] : [];
  return (
    <Page title="Finance overview" sub={`${date(h.range.from, true)} to ${date(h.range.to, true)}`} load={load}>
      {!!totals.length && <>
        <div className="fh-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}>{totals.map(([l, v, s]) => <div key={l} className="fh-card fh-kpi"><span>{l}</span><b>{money(v)}</b><small>{s}</small></div>)}</div>
        <Card>
          <span className="fh-sub" style={{ fontWeight: 600 }}>Net Total</span>
          <div className="fh-hero">{money(b.net)}</div>
          <p style={{ color: 'var(--text-2)', lineHeight: 1.5 }}>Payment received {money(b.received)} − GST {money(b.gstCollected)}. Expenses and money taken by members are not subtracted here.</p>
        </Card>
      </>}
    </Page>
  );
}
