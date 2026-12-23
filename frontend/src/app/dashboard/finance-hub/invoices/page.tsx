'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Files, Note, Page, Rows, Seg, Table, Tag, accountsOf, amount, attach, date, money, saveBlob, short, total, useDialog, useHub, useLoad } from '@/components/finance-hub/kit';

const NONE = { bankAmount: '', tdsAmount: '', bankCharges: '', discount: '', otherDeductions: '', reference: '', notes: '', file: null };

function Payment({ inv, after }: { inv: any; after: () => void }) {
  const h = useHub(), co = h.company(inv.companyId), banks = accountsOf(co), sections = co.tdsSections, first = { ...NONE, date: h.setup.today, bankAccountId: banks[0]?.[0] || '', method: co.paymentMethods[0], tdsSection: sections[0]?.name };
  const [v, setV] = useState<any>(first), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const n = (k: string) => Math.round((Number(v[k]) || 0) * 100), settled = (n('bankAmount') + n('tdsAmount') + n('bankCharges') + n('discount') + n('otherDeductions')) / 100, left = Math.round((inv.outstanding - settled) * 100) / 100;
  const twin = v.reference && inv.receipts.some((r: any) => r.status === 'POSTED' && r.reference?.toLowerCase() === v.reference.trim().toLowerCase());
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const { file, ...b } = v, r = await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/receipts`, b); await attach(inv.companyId, 'RECEIPT', r.receiptId, file, h.toast); h.toast('Payment saved.'); setV(first); after(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const num = (k: string, label: string) => ({ k, label, type: 'number' as const, optional: true, placeholder: '0' });
  return (
    <form className="fh-form" onSubmit={save}><h2>Record a payment</h2>
      <Fields v={v} set={(p) => setV((o: any) => ({ ...o, ...p }))} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, num('bankAmount', 'Received in bank'), num('tdsAmount', 'TDS deducted'), num('bankCharges', 'Bank charges'), num('discount', 'Discount or settlement'), num('otherDeductions', 'Other deductions'), { k: 'bankAccountId', label: 'Bank account', type: 'select', options: banks }, { k: 'method', label: 'Method', type: 'select', options: co.paymentMethods }, { k: 'reference', label: 'Transaction reference', optional: true }, { k: 'tdsSection', label: 'TDS section', type: 'select', options: sections.map((s: any) => [s.name, `${s.name}, ${s.rate}%`]), hide: !n('tdsAmount') }, { k: 'file', label: 'Payment proof', type: 'file', optional: true }, { k: 'notes', label: 'Notes', optional: true }]} />
      <Rows rows={[['Settled by this payment', settled], ['Outstanding after this', left, true]]} />
      {twin ? <Note tone="bad">This reference is already recorded on this invoice.</Note> : left < 0 ? <Note tone="bad">This is {money(-left)} more than the outstanding amount.</Note> : settled > 0 && <Note tone="good">{left === 0 ? 'This closes the invoice as Paid.' : 'The invoice will show as Partial.'}</Note>}
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={settled <= 0 || left < 0 || twin}>Save payment</Btn></div>
    </form>
  );
}

export default function Invoices() {
  const h = useHub(), [status, setStatus] = useState('ALL'), [q, setQ] = useState(''), [openId, setOpen] = useState('');
  const load = useLoad('invoices', { companyId: h.companyId }), wait = useLoad('waiting', { companyId: h.companyId }), after = () => { load.reload(); wait.reload(); }, dlg = useDialog(after);
  const s = q.trim().toLowerCase(), all = (load.data || []).filter((i: any) => i.date >= h.range.from && i.date <= h.range.to || i.outstanding > 0), rows = all.filter((i: any) => (status === 'ALL' ? i.status !== 'CANCELLED' : i.status === status) && (!s || `${i.number} ${i.client} ${i.project || ''}`.toLowerCase().includes(s)));
  const inv = (load.data || []).find((i: any) => i.invoiceId === openId);
  const bring = (i: any) => { const co = h.company(i.companyId), money_ = i.received > 0 || i.tds > 0; return dlg.open({ title: `Add ${i.number} to the accounts`, start: { bankAccountId: accountsOf(co)[0]?.[0] || '' }, button: 'Add to accounts', done: 'Added to the accounts.', fields: money_ ? [{ k: 'bankAccountId', label: 'Payment came into', type: 'select', options: accountsOf(co) }] : [], text: () => <Rows rows={[['Client', i.client], ['Total', i.total], ['Received in bank', i.received], ['TDS', i.tds], ['Outstanding', i.outstanding]]} />, run: (v) => hubApi.co(i.companyId, `invoices/${i.invoiceId}/import`, v) }); };
  const pdf = async (i: any) => { try { saveBlob(await hubApi.invoicePdf(i.companyId, i.invoiceId)); } catch (e: any) { h.toast(e.message, 'err'); } };
  return (
    <Page title="Income and invoices" sub="One invoice can take any number of payments" actions={<Link className="fh-btn pri" href="/dashboard/finance-hub/invoices/new">Create invoice</Link>} load={load}>
      {!!wait.data?.invoices.length && <Card title="Not in the accounts yet" sub="Made on the CRM's Invoices screen, or before the hub started">
        <Table id={(i) => i.invoiceId} rows={wait.data.invoices} cols={[['Invoice', (i) => <>{i.number}<small>{date(i.date)}</small></>], ['Client', (i) => i.client], ['Company', (i) => short(i.company)], ['Total', (i) => amount(i.total), true], ['Received + TDS', (i) => amount(i.settled), true], ['', (i) => <Btn sm onClick={() => bring(i)}>Add to accounts</Btn>, true]]} /></Card>}
      <Card>
        <div className="fh-head" style={{ alignItems: 'center', marginBottom: 14 }}><Seg label="Status" value={status} onChange={setStatus} options={[['ALL', 'All'], ['PENDING', 'Pending'], ['PARTIAL', 'Partial'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid'], ['DRAFT', 'Draft'], ['CANCELLED', 'Cancelled']]} /><div className="fh-acts"><label className="fh-field"><input type="search" aria-label="Search invoices" placeholder="Invoice, client or project" value={q} onChange={(e) => setQ(e.target.value)} /></label><b>{rows.length} invoices, {money(total(rows, 'outstanding'))} outstanding</b></div></div>
        <Table id={(i) => i.invoiceId} rows={rows} empty="No invoices match." cols={[['Invoice', (i) => <><button className="fh-link" onClick={() => setOpen(i.invoiceId)}>{i.number}</button><small>{date(i.date)}</small></>], ['Client', (i) => <>{i.client}{i.project && <small>{i.project}</small>}</>], ['Company', (i) => short(i.company)], ['Total', (i) => amount(i.total), true], ['Received + TDS', (i) => amount(i.settled), true], ['Outstanding', (i) => amount(i.outstanding), true], ['Status', (i) => <Tag s={i.status} />]]} />
      </Card>
      <Modal open={!!inv} onClose={() => setOpen('')} size="xl" title={inv ? `${inv.number}, ${inv.client}` : ''}>{inv && <div className="fh-form">
        <div className="fh-head"><p className="fh-sub">{money(inv.taxable)} + {money(inv.gst)} GST = {money(inv.total)}. Due {date(inv.dueDate, true)}.</p><div className="fh-acts"><Tag s={inv.status} /><Btn sm onClick={() => pdf(inv)}>PDF</Btn>
          {inv.status === 'DRAFT' && <Btn sm pri onClick={async () => { try { await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/issue`); h.toast('Invoice issued.'); after(); } catch (e: any) { h.toast(e.message, 'err'); } }}>Issue invoice</Btn>}
          {inv.status !== 'CANCELLED' && !inv.receipts.some((r: any) => r.status === 'POSTED') && <Btn sm onClick={() => dlg.undo(`Cancel ${inv.number}`, (reason) => hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/cancel`, { reason }))}>Cancel invoice</Btn>}</div></div>
        <Table id={(r) => r.receiptId} rows={inv.receipts} empty="No payments yet." cols={[['Date', (r) => <>{date(r.date)}{r.status === 'REVERSED' && <small>Reversed</small>}</>], ['Reference', (r) => <>{r.reference || 'None'}<small>{r.account}, {r.method}</small></>], ['In bank', (r) => amount(r.bankAmount), true], ['TDS', (r) => amount(r.tds), true], ['Charges and discount', (r) => amount(r.charges + r.discount + r.other), true], ['Settled', (r) => amount(r.settled), true], ['Proof', (r) => <Files cid={inv.companyId} type="RECEIPT" id={r.receiptId} add={r.status === 'POSTED'} />], ['', (r) => r.status === 'POSTED' && <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(inv.companyId, `receipts/${r.receiptId}/reverse`, { reason }), `${money(r.settled)} will become outstanding again.`)}>Reverse</Btn>]]} />
        {inv.outstanding > 0 && (inv.posted ? <Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} /> : <Note tone="warn">Add this invoice to the accounts before recording a payment. {h.company(inv.companyId)?.startDate && <button className="fh-link" onClick={() => bring(inv)}>Add it now</button>}</Note>)}
      </div>}</Modal>
      {dlg.node}
    </Page>
  );
}
