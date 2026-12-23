'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { hubApi } from '@/lib/api';
import { Btn, Card, Files, Note, Page, Seg, Table, Tag, amount, date, money, saveBlob, short, total, useDialog, useHub, useLoad } from '@/components/finance-hub/kit';
import { DIRECT, Payment, Receive } from '@/components/finance-hub/receive';

export default function Invoices() {
  const h = useHub(), [status, setStatus] = useState('ALL'), [q, setQ] = useState(''), [openId, setOpen] = useState('');
  const load = useLoad('invoices', { companyId: h.companyId }), extra = useLoad('entries', h.filter), after = () => { load.reload(); extra.reload(); }, direct = (extra.data || []).filter((e: any) => e.type === DIRECT && e.status !== 'REVERSED'), dlg = useDialog(after);
  const s = q.trim().toLowerCase(), draft = (i: any) => !i.posted && i.status === 'DRAFT', all = (load.data || []).filter((i: any) => draft(i) || i.posted && (i.date >= h.range.from && i.date <= h.range.to || i.outstanding > 0)), rows = all.filter((i: any) => (status === 'ALL' || i.status === status) && (!s || `${i.number} ${i.client} ${i.project || ''}`.toLowerCase().includes(s)));
  // Drafts assigned to Finance are listed too, but they are not in the accounts, so no total counts them
  const counted = rows.filter((i: any) => !draft(i)), drafts = rows.length - counted.length;
  const inv = (load.data || []).find((i: any) => i.invoiceId === openId);
  const paid = [...(extra.data || []).filter((e: any) => e.type === DIRECT && e.status === 'PAID').map((e: any) => ({ receiptId: e.entryId, date: e.date, bankAmount: e.received, gst: e.gst, tds: e.tds, inv: { number: DIRECT, client: e.name, companyId: e.companyId }, path: 'entries' })), ...(load.data || []).filter((i: any) => i.posted).flatMap((i: any) => i.receipts.filter((r: any) => r.status === 'POSTED' && r.date >= h.range.from && r.date <= h.range.to).map((r: any) => ({ ...r, gst: Math.round((r.settled - r.taxablePart) * 100) / 100, inv: i, path: 'receipts' }))).reverse()].sort((x: any, y: any) => y.date.localeCompare(x.date));
  const pdf = async (i: any) => { try { saveBlob(await hubApi.invoicePdf(i.companyId, i.invoiceId)); } catch (e: any) { h.toast(e.message, 'err'); } };
  return (
    <Page title="Income and invoices" sub="One invoice can take any number of payments" actions={!h.setup.readOnly && <Link className="fh-btn pri" href="/dashboard/finance-hub/invoices/new">Add invoice</Link>} load={load}>
      <Receive all={load.data || []} after={after} />
      <Card title="Payments entered">
        <Table id={(r) => r.receiptId} rows={paid} empty="No payments entered yet." foot={paid.length ? ['Total', '', money(total(paid, 'bankAmount')), money(total(paid, 'gst')), money(total(paid, 'tds')), money(Math.round((total(paid, 'bankAmount') - total(paid, 'gst')) * 100) / 100), ''] : undefined} cols={[['Date', (r) => date(r.date)], ['Invoice', (r) => <>{r.inv.number}<small>{r.inv.client}</small></>], ['Received', (r) => amount(r.bankAmount), true], ['GST in it', (r) => amount(r.gst), true], ['TDS by client', (r) => amount(r.tds), true], ['Net Earning', (r) => amount(Math.round((r.bankAmount - r.gst) * 100) / 100), true],
          ['', (r) => <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(r.inv.companyId, `${r.path}/${r.receiptId}/reverse`, { reason, date: r.date }), `${money(r.bankAmount)} received from ${r.inv.client} will be taken out of the accounts.`)}>Reverse</Btn>]]} />
      </Card>
      <Card>
        <div className="fh-head" style={{ alignItems: 'center', marginBottom: 14 }}><Seg label="Status" value={status} onChange={setStatus} options={[['ALL', 'All'], ['PENDING', 'Pending'], ['PARTIAL', 'Partial'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid'], ['DRAFT', 'Draft']]} /><div className="fh-acts"><label className="fh-field"><input type="search" aria-label="Search invoices" placeholder="Invoice, client or project" value={q} onChange={(e) => setQ(e.target.value)} /></label><b>{counted.length} invoices, {money(total(counted, 'outstanding'))} outstanding{drafts > 0 && `, ${drafts} draft${drafts > 1 ? 's' : ''} not counted`}</b></div></div>
        <Table id={(i) => i.invoiceId} rows={rows} foot={counted.length ? ['Total', '', ...['taxable', 'gst', 'total', 'received', 'tds', 'outstanding'].map((k) => money(total(counted, k))), ''] : undefined} empty="No invoices match." cols={[['Invoice', (i) => <><button className="fh-link" onClick={() => setOpen(i.invoiceId)}>{i.number}</button><small>{date(i.date)}</small></>], ['Client', (i) => <>{i.client}<small>{[short(i.company), i.project].filter(Boolean).join(', ')}</small></>], ['Sub total', (i) => amount(i.taxable), true], ['GST', (i) => amount(i.gst), true], ['Bill total', (i) => amount(i.total), true], ['Received', (i) => amount(i.received), true], ['TDS', (i) => amount(i.tds), true], ['Outstanding', (i) => amount(i.outstanding), true], ['Status', (i) => <Tag s={i.status} />]]} />
      </Card>
      {extra.error && <Note tone="bad">{extra.error}</Note>}
      {!!direct.length && <Card title="Received without an invoice"><Table id={(e) => e.entryId} rows={direct} foot={['Total', '', '', money(total(direct, 'amount')), money(total(direct, 'gst')), money(total(direct, 'total')), money(total(direct, 'tds')), money(total(direct, 'received')), '']} cols={[['Date', (e) => date(e.date)], ['Client', (e) => <>{e.name}{e.description && <small>{e.description}</small>}</>], ['Company', (e) => short(e.company)], ['Sub total', (e) => amount(e.amount), true], ['GST', (e) => amount(e.gst), true], ['Total', (e) => amount(e.total), true], ['TDS by client', (e) => amount(e.tds), true], ['Received', (e) => amount(e.received), true], ['', (e) => <Btn sm onClick={() => dlg.undo('Reverse this amount', (reason) => hubApi.co(e.companyId, `entries/${e.entryId}/reverse`, { reason }), `${e.name}, ${money(e.total)}, will be taken out of the accounts.`)}>Reverse</Btn>]]} /></Card>}
      <Modal open={!!inv} onClose={() => setOpen('')} size="xl" title={inv ? `${inv.number}, ${inv.client}` : ''}>{inv && <div className="fh-form">
        <div className="fh-head"><p className="fh-sub">{money(inv.taxable)} + {money(inv.gst)} GST = {money(inv.total)}. Due {date(inv.dueDate, true)}.</p><div className="fh-acts"><Tag s={inv.status} /><Btn sm onClick={() => pdf(inv)}>PDF</Btn>
          {inv.posted && <Btn sm onClick={() => dlg.undo(`Remove ${inv.number} from the Finance Hub`, (reason) => hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/remove`, { reason }), 'Its payments here go too. The CRM invoice itself does not change. Press Finance on it in the CRM to bring both back.')}>Remove</Btn>}</div></div>
        {draft(inv) && <Note tone="warn">This is a draft, so it is not counted in the accounts yet. Send it from the CRM&apos;s <Link className="fh-link" href="/dashboard/invoices">Invoices page</Link> and it is counted at once.</Note>}
        {inv.posted && <Table id={(r) => r.receiptId} rows={inv.receipts} empty="No payments yet." cols={[['Date', (r) => <>{date(r.date)}{r.status === 'REVERSED' && <small>Reversed</small>}</>], ['Reference', (r) => <>{r.reference || 'None'}<small>{r.method}</small></>], ['Received', (r) => amount(r.bankAmount), true], ['TDS', (r) => amount(r.tds), true], ['Charges and discount', (r) => amount(r.charges + r.discount + r.other), true], ['Settled', (r) => amount(r.settled), true], ['Proof', (r) => <Files cid={inv.companyId} type="RECEIPT" id={r.receiptId} add={r.status === 'POSTED'} />], ['', (r) => r.status === 'POSTED' && <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(inv.companyId, `receipts/${r.receiptId}/reverse`, { reason }), `${money(r.settled)} will become outstanding again.`)}>Reverse</Btn>]]} />}
        {inv.outstanding > 0 && !h.setup.readOnly && <><h2>Record a payment</h2><Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} /></>}
      </div>}</Modal>
      {dlg.node}
    </Page>
  );
}
