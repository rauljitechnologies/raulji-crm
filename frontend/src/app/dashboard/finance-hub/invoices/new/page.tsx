'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Note, Page, Rows, Tag, accountsOf, customFields, customValues, date, money, short, useHub, useLoad } from '@/components/finance-hub/kit';

// Invoices are made on the CRM's Invoices screen; here one is only picked by its number
export default function AddInvoice() {
  const h = useHub(), router = useRouter(), cos = h.setup.companies, [cid, setCid] = useState(h.companyId === 'ALL' ? '' : h.companyId), co = h.company(cid) || h.active[0] || cos[0];
  const load = useLoad(co ? 'invoices' : null, { companyId: co?.companyId }), [v, setV] = useState<any>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const open = (load.data || []).filter((i: any) => i.companyId === co.companyId && !i.posted && !['DRAFT', 'CANCELLED'].includes(i.status)), before = (i: any) => !!co.startDate && i.date < co.startDate && i.outstanding <= 0;
  const list = open.filter((i: any) => !before(i)), settled = open.length - list.length, drafts = (load.data || []).filter((i: any) => i.status === 'DRAFT').length;
  const inv = list.find((i: any) => i.invoiceId === v.invoiceId), banks = co ? accountsOf(co) : [], paid = !!inv && inv.received + inv.tds > 0;
  if (!co) return <Page title="Add invoice" filter={false}><Note tone="warn">Add a company first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note></Page>;
  const set = (p: any) => { setError(''); if (p.companyId) { setCid(p.companyId); setV({}); } else setV((o: any) => ({ ...o, ...p })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !inv) return; setBusy(true); setError('');
    try { await hubApi.co(co.companyId, `invoices/${inv.invoiceId}/import`, { bankAccountId: paid ? v.bankAccountId || banks[0]?.[0] : undefined, project: v.project, customValues: customValues(v) }); h.toast(`${inv.number} added to the accounts.`); router.push('/dashboard/finance-hub/invoices'); }
    catch (err: any) { setError(err.message); setBusy(false); }
  };
  const noBank = paid && !banks.length;
  return (
    <Page title="Add invoice" sub="Pick an invoice that is already in the CRM" filter={false} load={load}>
      <form className="fh-grid" onSubmit={save}>
        <Card className="s7" title="Choose the invoice"><div className="fh-form">
          <Fields v={{ bankAccountId: banks[0]?.[0], ...v, companyId: co.companyId }} set={set} fields={[
            { k: 'companyId', label: 'Company', type: 'select', options: cos.map((c: any) => [c.companyId, short(c.name)]) },
            { k: 'invoiceId', label: 'Invoice number', type: 'select', options: [['', list.length ? 'Choose' : 'No invoice to add'], ...list.map((i: any) => [i.invoiceId, `${i.number}, ${i.client}, ${money(i.total)}`] as [string, string])] },
            { k: 'bankAccountId', label: 'Payment came into', type: 'select', options: banks, hide: !paid || noBank },
            { k: 'project', label: 'Project or service', optional: true, hide: !inv }, ...(inv ? customFields(co, 'INVOICE') : [])]} />
          <p className="fh-sub">{[drafts > 0 && `${drafts} draft ${drafts === 1 ? 'invoice shows' : 'invoices show'} here once sent.`, settled > 0 && `${settled} paid before the start date ${settled === 1 ? 'is' : 'are'} already in the opening balance.`].filter(Boolean).join(' ')} New invoices are made on the CRM&apos;s <Link className="fh-link" href="/dashboard/invoices">Invoices page</Link>.</p>
        </div></Card>
        <Card className="s5" title={inv ? inv.number : 'Invoice details'} actions={inv && <Tag s={inv.status} />}><div className="fh-form">
          {inv ? <Rows rows={[['Client', inv.client], ['Invoice date', date(inv.date, true)], ['Taxable amount', inv.taxable], ['GST', inv.gst], ['Invoice total', inv.total, true], ['Received in bank', inv.received], ['TDS', inv.tds], ['Outstanding', inv.outstanding, true]]} /> : <p className="fh-sub">Choose an invoice number to see its amounts.</p>}
          {!co.startDate ? <Note tone="warn">Set the accounts start date of {short(co.name)} before adding invoices. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note> : noBank && <Note tone="warn">This invoice has a payment. Add a bank account first. <Link href="/dashboard/finance-hub/bank">Open bank accounts</Link></Note>}
          {error && <Note tone="bad">{error}</Note>}
          <div><Btn pri type="submit" busy={busy} disabled={!inv || !co.startDate || noBank}>Add to accounts</Btn></div>
        </div></Card>
      </form>
    </Page>
  );
}
