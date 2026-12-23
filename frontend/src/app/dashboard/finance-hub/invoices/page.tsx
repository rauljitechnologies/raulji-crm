'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Modal } from '@/components/ui';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Files, Note, Page, Rows, Seg, Table, Tag, amount, attach, canPick, date, money, moneyIn, saveBlob, short, total, useDialog, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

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
      if (!inv.posted) await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/import`, {});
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

// Money that came in without an invoice number: only a company and the amounts
const DIRECT = 'Without invoice';
function Direct({ after }: { after: () => void }) {
  const h = useHub(), { co, setCo, options } = useFormCompany(), blank = { date: h.setup.today, sub: '', gst: '', total: '', client: '', reference: '' };
  const [v, setV] = useState<any>(blank), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const p = (x: any) => Math.round((Number(x) || 0) * 100), sub = p(v.sub), gst = p(v.gst);
  // Sub total and GST make the total; a typed total gives the sub total
  const set = (x: any) => { if (x.companyId) return setCo(x.companyId); setV((o: any) => { const n = { ...o, ...x }, s = (paise: number) => (paise ? String(paise / 100) : '');
    if ('total' in x) n.sub = s(p(n.total) - p(n.gst)); else if ('sub' in x || 'gst' in x) n.total = s(p(n.sub) + p(n.gst)); return n; }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await hubApi.co(co.companyId, 'entries', { name: v.client.trim() || 'Income without invoice', type: DIRECT, treatment: 'INCOME', amount: sub / 100, gstAmount: gst / 100, date: v.date, bankAccountId: moneyIn(co), description: v.reference }); h.toast('Amount saved.'); setV({ ...blank, date: v.date }); after(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  if (!co) return <Note tone="warn">Set the accounts start date first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note>;
  return (
    <form className="fh-form" onSubmit={save}>
      <Fields v={{ ...v, companyId: co.companyId }} set={set} fields={[{ k: 'companyId', label: 'Company', type: 'select', options }, { k: 'date', label: 'Payment date', type: 'date' }, { k: 'sub', label: 'Sub total, without GST', type: 'number', placeholder: '0' }, { k: 'gst', label: 'GST amount', type: 'number', optional: true, placeholder: '0' }, { k: 'total', label: 'Total amount', type: 'number', placeholder: '0' }, { k: 'client', label: 'Client name', optional: true, placeholder: 'Optional' }, { k: 'reference', label: 'Transaction reference', optional: true, placeholder: 'Optional' }]} />
      {sub < 0 && <Note tone="bad">GST cannot be more than the total amount.</Note>}
      <p className="fh-sub">If the money is for an invoice listed below, use By invoice number. Otherwise it is counted twice.</p>
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={sub <= 0}>Save amount</Btn></div>
    </form>
  );
}

// Pick an invoice number, see its bill, then enter what came in
function Receive({ all, after }: { all: any[]; after: () => void }) {
  const h = useHub(), [way, setWay] = useState('DIRECT'), [id, setId] = useState(''), live = all.filter((i) => canPick(i, h.company(i.companyId)) || i.posted), due = live.filter((i) => i.posted && i.outstanding > 0), fresh = live.filter((i) => !i.posted), paid = live.filter((i) => i.outstanding <= 0);
  const inv = live.find((i) => i.invoiceId === id), ready = inv && h.company(inv.companyId)?.startDate, name = (i: any) => <option key={i.invoiceId} value={i.invoiceId}>{i.number}, {i.client}</option>;
  return (
    <Card title="Receive payment" sub={way === 'DIRECT' ? 'Choose the company, then enter the amounts' : 'Choose the invoice, then enter the date and the amount that came in'} actions={<Seg label="Payment is" value={way} onChange={setWay} options={[['DIRECT', DIRECT], ['INVOICE', 'By invoice number']]} />}>
      {way === 'DIRECT' ? <Direct after={after} /> : <div className="fh-grid">
        <div className="s5 fh-form">
          <label className="fh-field"><span>Invoice number</span><select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose</option>{!!due.length && <optgroup label="Payment due">{due.map(name)}</optgroup>}{!!fresh.length && <optgroup label="Assigned to Finance, not added yet">{fresh.map(name)}</optgroup>}{!!paid.length && <optgroup label="Paid">{paid.map(name)}</optgroup>}</select></label>
          {inv ? <Rows rows={[['Sub total, without GST', inv.taxable], ['GST', inv.gst], ['Bill total', inv.total, true], ['Received so far', inv.received], ['TDS cut so far', inv.tds], ['Outstanding', inv.outstanding, true]]} /> : <p className="fh-sub">The sub total, GST and bill total show here.</p>}
        </div>
        {inv && <div className="s7">{inv.outstanding <= 0 ? <Note tone="good">This invoice is fully paid. Nothing is left to receive.</Note> : !ready ? <Note tone="warn">Set the accounts start date of {short(inv.company)} first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note> : <Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} />}</div>}
      </div>}
    </Card>
  );
}

export default function Invoices() {
  const h = useHub(), [status, setStatus] = useState('ALL'), [q, setQ] = useState(''), [openId, setOpen] = useState('');
  const load = useLoad('invoices', { companyId: h.companyId }), extra = useLoad('entries', h.filter), after = () => { load.reload(); extra.reload(); }, direct = (extra.data || []).filter((e: any) => e.type === DIRECT && e.status !== 'REVERSED'), dlg = useDialog(after);
  const s = q.trim().toLowerCase(), all = (load.data || []).filter((i: any) => i.posted && (i.date >= h.range.from && i.date <= h.range.to || i.outstanding > 0)), rows = all.filter((i: any) => (status === 'ALL' || i.status === status) && (!s || `${i.number} ${i.client} ${i.project || ''}`.toLowerCase().includes(s)));
  const inv = (load.data || []).find((i: any) => i.invoiceId === openId);
  const pdf = async (i: any) => { try { saveBlob(await hubApi.invoicePdf(i.companyId, i.invoiceId)); } catch (e: any) { h.toast(e.message, 'err'); } };
  return (
    <Page title="Income and invoices" sub="One invoice can take any number of payments" actions={<Link className="fh-btn pri" href="/dashboard/finance-hub/invoices/new">Add invoice</Link>} load={load}>
      <Receive all={load.data || []} after={after} />
      <Card>
        <div className="fh-head" style={{ alignItems: 'center', marginBottom: 14 }}><Seg label="Status" value={status} onChange={setStatus} options={[['ALL', 'All'], ['PENDING', 'Pending'], ['PARTIAL', 'Partial'], ['OVERDUE', 'Overdue'], ['PAID', 'Paid']]} /><div className="fh-acts"><label className="fh-field"><input type="search" aria-label="Search invoices" placeholder="Invoice, client or project" value={q} onChange={(e) => setQ(e.target.value)} /></label><b>{rows.length} invoices, {money(total(rows, 'outstanding'))} outstanding</b></div></div>
        <Table id={(i) => i.invoiceId} rows={rows} foot={rows.length ? ['Total', '', ...['taxable', 'gst', 'total', 'received', 'tds', 'outstanding'].map((k) => money(total(rows, k))), ''] : undefined} empty="No invoices match." cols={[['Invoice', (i) => <><button className="fh-link" onClick={() => setOpen(i.invoiceId)}>{i.number}</button><small>{date(i.date)}</small></>], ['Client', (i) => <>{i.client}<small>{[short(i.company), i.project].filter(Boolean).join(', ')}</small></>], ['Sub total', (i) => amount(i.taxable), true], ['GST', (i) => amount(i.gst), true], ['Bill total', (i) => amount(i.total), true], ['Received', (i) => amount(i.received), true], ['TDS', (i) => amount(i.tds), true], ['Outstanding', (i) => amount(i.outstanding), true], ['Status', (i) => <Tag s={i.status} />]]} />
      </Card>
      {extra.error && <Note tone="bad">{extra.error}</Note>}
      {!!direct.length && <Card title="Received without an invoice"><Table id={(e) => e.entryId} rows={direct} foot={['Total', '', '', money(total(direct, 'amount')), money(total(direct, 'gst')), money(total(direct, 'total')), '']} cols={[['Date', (e) => date(e.date)], ['Client', (e) => <>{e.name}{e.description && <small>{e.description}</small>}</>], ['Company', (e) => short(e.company)], ['Sub total', (e) => amount(e.amount), true], ['GST', (e) => amount(e.gst), true], ['Total', (e) => amount(e.total), true], ['', (e) => <Btn sm onClick={() => dlg.undo('Reverse this amount', (reason) => hubApi.co(e.companyId, `entries/${e.entryId}/reverse`, { reason }), `${e.name}, ${money(e.total)}, will be taken out of the accounts.`)}>Reverse</Btn>]]} /></Card>}
      <Modal open={!!inv} onClose={() => setOpen('')} size="xl" title={inv ? `${inv.number}, ${inv.client}` : ''}>{inv && <div className="fh-form">
        <div className="fh-head"><p className="fh-sub">{money(inv.taxable)} + {money(inv.gst)} GST = {money(inv.total)}. Due {date(inv.dueDate, true)}.</p><div className="fh-acts"><Tag s={inv.status} /><Btn sm onClick={() => pdf(inv)}>PDF</Btn>
          {!inv.receipts.some((r: any) => r.status === 'POSTED') && <Btn sm onClick={() => dlg.undo(`Remove ${inv.number} from the Finance Hub`, (reason) => hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/remove`, { reason }), 'The CRM invoice itself does not change. To count it again, press Finance on it in the CRM.')}>Remove</Btn>}</div></div>
        <Table id={(r) => r.receiptId} rows={inv.receipts} empty="No payments yet." cols={[['Date', (r) => <>{date(r.date)}{r.status === 'REVERSED' && <small>Reversed</small>}</>], ['Reference', (r) => <>{r.reference || 'None'}<small>{r.method}</small></>], ['Received', (r) => amount(r.bankAmount), true], ['TDS', (r) => amount(r.tds), true], ['Charges and discount', (r) => amount(r.charges + r.discount + r.other), true], ['Settled', (r) => amount(r.settled), true], ['Proof', (r) => <Files cid={inv.companyId} type="RECEIPT" id={r.receiptId} add={r.status === 'POSTED'} />], ['', (r) => r.status === 'POSTED' && <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => hubApi.co(inv.companyId, `receipts/${r.receiptId}/reverse`, { reason }), `${money(r.settled)} will become outstanding again.`)}>Reverse</Btn>]]} />
        {inv.outstanding > 0 && <><h2>Record a payment</h2><Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} /></>}
      </div>}</Modal>
      {dlg.node}
    </Page>
  );
}
