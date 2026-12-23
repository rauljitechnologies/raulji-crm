'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Files, Note, Page, Rows, Seg, Table, Tag, amount, attach, date, money, moneyIn, saveBlob, short, total, useDialog, useHub, useLoad } from '@/components/finance-hub/kit';

const NONE = { bankAmount: '', tdsAmount: '', bankCharges: '', discount: '', otherDeductions: '', reference: '', notes: '', file: null };

function Payment({ inv, after }: { inv: any; after: () => void }) {
  const h = useHub(), co = h.company(inv.companyId), sections = co.tdsSections, first = { ...NONE, date: h.setup.today, bankAccountId: moneyIn(co), method: co.paymentMethods[0], tdsSection: sections[0]?.name };
  const [v, setV] = useState<any>(first), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const n = (k: string) => Math.round((Number(v[k]) || 0) * 100), settled = (n('bankAmount') + n('tdsAmount') + n('bankCharges') + n('discount') + n('otherDeductions')) / 100, left = Math.round((inv.outstanding - settled) * 100) / 100;
  const twin = v.reference && inv.receipts.some((r: any) => r.status === 'POSTED' && r.reference?.toLowerCase() === v.reference.trim().toLowerCase());
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const { file, ...b } = v;
      // An invoice not in the accounts yet is added along with its first payment
      if (!inv.posted) await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/import`, { bankAccountId: moneyIn(co) });
      const r = await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/receipts`, b); await attach(inv.companyId, 'RECEIPT', r.receiptId, file, h.toast); h.toast('Payment saved.'); setV(first); after(); }
    catch (err: any) { setError(err.message); if (!inv.posted) after(); } finally { setBusy(false); }
  };
  const num = (k: string, label: string) => ({ k, label, type: 'number' as const, optional: true, placeholder: '0' });
  return (
    <form className="fh-form" onSubmit={save}>
      <Fields v={v} set={(p) => setV((o: any) => ({ ...o, ...p }))} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, num('bankAmount', 'Amount received'), num('tdsAmount', 'TDS cut, if any'), { k: 'method', label: 'Method', type: 'select', options: co.paymentMethods }, { k: 'reference', label: 'Transaction reference', optional: true }, { k: 'tdsSection', label: 'TDS section', type: 'select', options: sections.map((s: any) => [s.name, `${s.name}, ${s.rate}%`]), hide: !n('tdsAmount') }, ...(more ? [num('bankCharges', 'Bank charges'), num('discount', 'Discount or settlement'), num('otherDeductions', 'Other deductions'), { k: 'file', label: 'Payment proof', type: 'file', optional: true }, { k: 'notes', label: 'Notes', optional: true }] as any[] : [])]} />
      {!more && <div><button type="button" className="fh-link" onClick={() => setMore(true)}>Add proof, charges, discount or notes</button></div>}
      <Rows rows={[['Settled by this payment', settled], ['Outstanding after this', left, true]]} />
      {twin ? <Note tone="bad">This reference is already recorded on this invoice.</Note> : left < 0 ? <Note tone="bad">This is {money(-left)} more than the outstanding amount.</Note> : settled > 0 && <Note tone="good">{left === 0 ? 'This closes the invoice as Paid.' : 'The invoice will show as Partial.'}</Note>}
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={settled <= 0 || left < 0 || twin}>Save payment</Btn></div>
    </form>
  );
}

// Pick an invoice number, see its bill, then enter what came in
function Receive({ all, after }: { all: any[]; after: () => void }) {
  const h = useHub(), [id, setId] = useState(''), live = all.filter((i) => !['DRAFT', 'CANCELLED'].includes(i.status)), due = live.filter((i) => i.outstanding > 0), paid = live.filter((i) => i.outstanding <= 0);
  const inv = live.find((i) => i.invoiceId === id), ready = inv && h.company(inv.companyId)?.startDate, name = (i: any) => <option key={i.invoiceId} value={i.invoiceId}>{i.number}, {i.client}</option>;
  return (
    <Card title="Receive payment" sub="Choose the invoice, then enter the date and the amount that came in">
      <div className="fh-grid">
        <div className="s5 fh-form">
          <label className="fh-field"><span>Invoice number</span><select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose</option>{!!due.length && <optgroup label="Payment due">{due.map(name)}</optgroup>}{!!paid.length && <optgroup label="Paid">{paid.map(name)}</optgroup>}</select></label>
          {inv ? <Rows rows={[['Sub total, without GST', inv.taxable], ['GST', inv.gst], ['Bill total', inv.total, true], ['Received so far', inv.received], ['TDS cut so far', inv.tds], ['Outstanding', inv.outstanding, true]]} /> : <p className="fh-sub">The sub total, GST and bill total show here.</p>}
        </div>
        {inv && <div className="s7">{inv.outstanding <= 0 ? <Note tone="good">This invoice is fully paid. Nothing is left to receive.</Note> : !ready ? <Note tone="warn">Set the accounts start date of {short(inv.company)} first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note> : <Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} />}</div>}
      </div>
    </Card>
  );
}

export default function Invoices() {
  const h = useHub(), [status, setStatus] = useState('ALL'), [q, setQ] = useState(''), [openId, setOpen] = useState('');
  const load = useLoad('invoices', { companyId: h.companyId }), wait = useLoad('waiting', { companyId: h.companyId }), after = () => { load.reload(); wait.reload(); }, dlg = useDialog(after);
  const s = q.trim().toLowerCase(), all = (load.data || []).filter((i: any) => i.date >= h.range.from && i.date <= h.range.to || i.outstanding > 0), rows = all.filter((i: any) => (status === 'ALL' ? i.status !== 'CANCELLED' : i.status === status) && (!s || `${i.number} ${i.client} ${i.project || ''}`.toLowerCase().includes(s)));
  const inv = (load.data || []).find((i: any) => i.invoiceId === openId);
  const bring = (i: any) => { const co = h.company(i.companyId);return dlg.open({ title: `Add ${i.number} to the accounts`, button: 'Add to accounts', done: 'Added to the accounts.', fields: [], text: () => <Rows rows={[['Client', i.client], ['Total', i.total], ['Received', i.received], ['TDS', i.tds], ['Outstanding', i.outstanding]]} />, run: () => hubApi.co(i.companyId, `invoices/${i.invoiceId}/import`, { bankAccountId: moneyIn(co) }) }); };
  const pdf = async (i: any) => { try { saveBlob(await hubApi.invoicePdf(i.companyId, i.invoiceId)); } catch (e: any) { h.toast(e.message, 'err'); } };
  return (
    <Page title="Income and invoices" sub="One invoice can take any number of payments" actions={<Link className="fh-btn pri" href="/dashboard/finance-hub/invoices/new">Add invoice</Link>} load={load}>
      <Receive all={load.data || []} after={after} />
      {!!wait.data?.invoices.length && <Card title="Not in the accounts yet" sub="Made on the CRM's Invoices screen, or before the hub started">
        <Table id={(i) => i.invoiceId} rows={wait.data.invoices} cols={[['Invoice', (i) => <>{i.number}<small>{date(i.date)}</small></>], ['Client', (i) => i.client], ['Company', (i) => short(i.company)], ['Total', (i) => amount(i.total), true], ['Received + TDS', (i) => amount(i.settled), true], ['', (i) => <Btn sm onClick={() => bring(i)}>Add to accounts</Btn>, true]]} /></Card>}
      <Card>
        <div className="fh-head" style={{ alignItems: 'center', marginBottom: 14 }}><Seg label="Status" value={status} onChange={setStatus} options={[['ALL', 'All'], ['PENDING', 'Pending'], ['PARTIAL', 'Partial'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid'], ['DRAFT', 'Draft'], ['CANCELLED', 'Cancelled']]} /><div className="fh-acts"><label className="fh-field"><input type="search" aria-label="Search invoices" placeholder="Invoice, client or project" value={q} onChange={(e) => setQ(e.target.value)} /></label><b>{rows.length} invoices, {money(total(rows, 'outstanding'))} outstanding</b></div></div>
        <Table id={(i) => i.invoiceId} rows={rows} foot={rows.length ? ['Total', '', ...['taxable', 'gst', 'total', 'received', 'tds', 'outstanding'].map((k) => money(total(rows, k))), ''] : undefined} empty="No invoices match." cols={[['Invoice', (i) => <><button className="fh-link" onClick={() => setOpen(i.invoiceId)}>{i.number}</button><small>{date(i.date)}</small></>], ['Client', (i) => <>{i.client}<small>{[short(i.company), i.project].filter(Boolean).join(', ')}</small></>], ['Sub total', (i) => amount(i.taxable), true], ['GST', (i) => amount(i.gst), true], ['Bill total', (i) => amount(i.total), true], ['Received', (i) => amount(i.received), true], ['TDS', (i) => amount(i.tds), true], ['Outstanding', (i) => amount(i.outstanding), true], ['Status', (i) => <Tag s={i.status} />]]} />
      </Card>
      <Modal open={!!inv} onClose={() => setOpen('')} size="xl" title={inv ? `${inv.number}, ${inv.client}` : ''}>{inv && <div className="fh-form">
        <div className="fh-head"><p className="fh-sub">{money(inv.taxable)} + {money(inv.gst)} GST = {money(inv.total)}. Due {date(inv.dueDate, true)}.</p><div className="fh-acts"><Tag s={inv.status} /><Btn sm onClick={() => pdf(inv)}>PDF</Btn>
          {inv.status === 'DRAFT' && <Btn sm pri onClick={async () => { try { await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/issue`); h.toast('Invoice issued.'); after(); } catch (e: any) { h.toast(e.message, 'err'); } }}>Issue invoice</Btn>}
          {inv.status !== 'CANCELLED' && !inv.receipts.some((r: any) => r.status === 'POSTED') && <Btn sm onClick={() => dlg.undo(`Cancel ${inv.number}`, (reason) => hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/cancel`, { reason }))}>Cancel invoice</Btn>}</div></div>
        <Table id={(r) => r.receiptId} rows={inv.receipts} empty="No payments yet." cols={[['Date', (r) => <>{date(r.date)}{r.status === 'REVERSED' && <small>Reversed</small>}</>], ['Reference', (r) => <>{r.reference || 'None'}<small>{r.method}</small></>], ['Received', (r) => amount(r.bankAmount), true], ['TDS', (r) => amount(r.tds), true], ['Charges and discount', (r) => amount(r.charges + r.discount + r.other), true], ['Settled', (r) => amount(r.settled), true], ['Proof', (r) => <Files cid={inv.companyId} type="RECEIPT" id={r.receiptId} add={r.status === 'POSTED'} />], ['', (r) => r.status === 'POSTED' && <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(inv.companyId, `receipts/${r.receiptId}/reverse`, { reason }), `${money(r.settled)} will become outstanding again.`)}>Reverse</Btn>]]} />
        {inv.outstanding > 0 && (inv.posted ? <><h2>Record a payment</h2><Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} /></> : <Note tone="warn">Add this invoice to the accounts before recording a payment. {h.company(inv.companyId)?.startDate && <button className="fh-link" onClick={() => bring(inv)}>Add it now</button>}</Note>)}
      </div>}</Modal>
      {dlg.node}
    </Page>
  );
}
