'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Note, Page, Rows, canPick, customFields, customValues, date, money, short, useHub, useLoad } from '@/components/finance-hub/kit';

// Invoices are made on the CRM's Invoices screen; here one is only picked by its number
export default function AddInvoice() {
  const h = useHub(), router = useRouter(), cos = h.setup.companies, [cid, setCid] = useState(h.companyId === 'ALL' ? '' : h.companyId), co = h.company(cid) || h.active[0] || cos[0];
  const load = useLoad(co ? 'invoices' : null, { companyId: 'ALL' }), [v, setV] = useState<any>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  // Every invoice of the company is listed, so its number is always found; only some can still be added
  const list = (load.data || []).filter((i: any) => i.companyId === co?.companyId && (i.posted || i.status !== 'CANCELLED')), ready = (i: any) => canPick(i, co), draft = (i: any) => !i.posted && i.status === 'DRAFT';
  const group = (label: string, test: (i: any) => boolean) => ({ label, group: list.filter(test).map((i: any) => [i.invoiceId, `${i.number}, ${i.client}, ${money(i.total)}`]) });
  const inv = list.find((i: any) => i.invoiceId === v.invoiceId);
  if (!co) return <Page title="Add invoice" filter={false}><Note tone="warn">Add a company first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note></Page>;
  const set = (p: any) => { setError(''); if (p.companyId) { setCid(p.companyId); setV({}); } else setV((o: any) => ({ ...o, ...p })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !inv || !ready(inv)) return; setBusy(true); setError('');
    try { await hubApi.co(co.companyId, `invoices/${inv.invoiceId}/import`, { project: v.project, customValues: customValues(v) }); h.toast(`${inv.number} added to the accounts.`); router.push('/dashboard/finance-hub/invoices'); }
    catch (err: any) { setError(err.message); setBusy(false); }
  };
  return (
    <Page title="Add invoice" sub="Pick an invoice that is already in the CRM" filter={false} load={load}>
      <form className="fh-grid" onSubmit={save}>
        <Card className="s7" title="Choose the invoice"><div className="fh-form">
          <Fields v={{ ...v, companyId: co.companyId }} set={set} fields={[
            { k: 'companyId', label: 'Company', type: 'select', options: cos.map((c: any) => [c.companyId, short(c.name)]) },
            { k: 'invoiceId', label: 'Invoice number', type: 'select', options: [['', list.length ? 'Choose' : load.data ? 'No invoice assigned to Finance' : 'Loading'], group('Ready to add', ready), group('Already added', (i) => i.posted), group('Draft in the CRM', draft), group('Paid before the start date', (i) => !i.posted && !ready(i) && !draft(i))] },
            { k: 'project', label: 'Project or service', optional: true, hide: !inv || !ready(inv) }, ...(inv && ready(inv) ? customFields(co, 'INVOICE') : [])]} />
          <p className="fh-sub">Only invoices assigned to Finance show here. Press Finance on an invoice on the CRM&apos;s <Link className="fh-link" href="/dashboard/invoices">Invoices page</Link> and it is counted at once.</p>
        </div></Card>
        <Card className="s5" title={inv ? inv.number : 'Invoice details'}><div className="fh-form">
          {inv ? <Rows rows={[['Client', inv.client], ['Invoice date', date(inv.date, true)], ['Sub total, without GST', inv.taxable], ['GST', inv.gst], ['Bill total', inv.total, true], ...(inv.posted ? [['Received', inv.received], ['TDS cut', inv.tds], ['Outstanding', inv.outstanding, true]] : [])]} /> : <p className="fh-sub">Choose an invoice number to see its amounts.</p>}
          {!co.startDate && <Note tone="warn">Set the accounts start date of {short(co.name)} before adding invoices. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note>}
          {inv?.posted && <Note tone="good">This invoice is already in the accounts.{inv.outstanding > 0 && ' Enter its payment with Receive payment.'}</Note>}
          {inv && draft(inv) && <Note tone="warn">This is a draft. Send it from the CRM&apos;s Invoices page, then add it here.</Note>}
          {inv && !inv.posted && !draft(inv) && !ready(inv) && <Note>This was paid before the accounts start on {date(co.startDate, true)}, so it is not counted here.</Note>}
          {inv && ready(inv) && <p className="fh-sub">Only the bill is copied. Enter its payment with Receive payment.</p>}
          {error && <Note tone="bad">{error}</Note>}
          <div>{inv?.posted ? <Link className="fh-btn pri" href="/dashboard/finance-hub/invoices">{inv.outstanding > 0 ? 'Receive payment' : 'Open invoices'}</Link> : <Btn pri type="submit" busy={busy} disabled={!inv || !ready(inv) || !co.startDate}>Add to accounts</Btn>}</div>
        </div></Card>
      </form>
    </Page>
  );
}
