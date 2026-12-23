'use client';
// The Receive payment form, on the overview and on Income & invoices
import Link from 'next/link';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Note, Rows, Seg, attach, canPick, money, moneyIn, short, total, useFormCompany, useHub } from '@/components/finance-hub/kit';

const NONE = { bankAmount: '', tdsAmount: '', bankCharges: '', discount: '', otherDeductions: '', reference: '', notes: '', file: null };

export function Payment({ inv, after }: { inv: any; after: () => void }) {
  const h = useHub(), co = h.company(inv.companyId), sections = co.tdsSections, first = { ...NONE, date: h.setup.today, bankAccountId: moneyIn(co), method: co.paymentMethods[0], tdsSection: sections[0]?.name };
  const [v, setV] = useState<any>(first), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const n = (k: string) => Math.round((Number(v[k]) || 0) * 100), settled = (n('bankAmount') + n('tdsAmount') + n('bankCharges') + n('discount') + n('otherDeductions')) / 100, left = Math.round((inv.outstanding - settled) * 100) / 100;
  // The GST part, worked out the way the server posts it, so part payments add up to the bill's GST
  const live = inv.receipts.filter((r: any) => r.status === 'POSTED'), p = (x: number) => Math.round(x * 100), now = p(settled), before = p(total(live, 'settled'));
  const gst = now > 0 && left >= 0 ? (now - (Math.round(p(inv.taxable) * (before + now) / p(inv.total)) - p(total(live, 'taxablePart')))) / 100 : 0;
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
      <Fields v={{ ...v, gst: money(gst) }} set={(x) => setV((o: any) => ({ ...o, ...x }))} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, num('bankAmount', 'Received Amount Total'), { k: 'gst', label: 'GST in this payment', readOnly: true, optional: true, hint: 'Worked out from the invoice' }, { ...num('tdsAmount', 'TDS Deducted by Client'), hint: 'Money the client kept back as TDS' }, { k: 'tdsSection', label: 'TDS section', type: 'select', options: sections.map((s: any) => [s.name, `${s.name}, ${s.rate}%`]), hide: !n('tdsAmount') }, ...(more ? [{ k: 'method', label: 'Method', type: 'select', options: co.paymentMethods }, { k: 'reference', label: 'Transaction reference', optional: true }, num('bankCharges', 'Bank charges'), num('discount', 'Discount or settlement'), num('otherDeductions', 'Other deductions'), { k: 'file', label: 'Payment proof', type: 'file', optional: true }, { k: 'notes', label: 'Notes', optional: true }] as any[] : [])]} />
      {!more && <div><button type="button" className="fh-link" onClick={() => setMore(true)}>Add method, reference, proof, charges or notes</button></div>}
      <Rows rows={[['Settled by this payment', settled], ['Outstanding after this', left, true]]} />
      {twin ? <Note tone="bad">This reference is already recorded on this invoice.</Note> : left < 0 ? <Note tone="bad">This is {money(-left)} more than the outstanding amount.</Note> : settled > 0 && <Note tone="good">{left === 0 ? 'This closes the invoice as Paid.' : 'The invoice will show as Partial.'}</Note>}
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={settled <= 0 || left < 0 || twin}>Save payment</Btn></div>
    </form>
  );
}

// Money that came in without an invoice number: only a company and the amounts
export const DIRECT = 'Without invoice';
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
export function Receive({ all, after, byInvoice }: { all: any[]; after: () => void; byInvoice?: boolean }) {
  const h = useHub(), [way, setWay] = useState(byInvoice ? 'INVOICE' : 'DIRECT'), [id, setId] = useState(''), live = all.filter((i) => canPick(i, h.company(i.companyId)) || i.posted), due = live.filter((i) => i.posted && i.outstanding > 0), fresh = live.filter((i) => !i.posted), paid = live.filter((i) => i.outstanding <= 0);
  const inv = live.find((i) => i.invoiceId === id), ready = inv && h.company(inv.companyId)?.startDate, name = (i: any) => <option key={i.invoiceId} value={i.invoiceId}>{i.number}, {i.client}</option>;
  return (
    <Card title="Receive payment" sub={way === 'DIRECT' ? 'Choose the company, then enter the amounts' : 'Choose the invoice, then enter the date and the amount that came in'} actions={!byInvoice && <Seg label="Payment is" value={way} onChange={setWay} options={[['DIRECT', DIRECT], ['INVOICE', 'By invoice number']]} />}>
      {way === 'DIRECT' ? <Direct after={after} /> : <div className="fh-grid">
        <div className="s5 fh-form">
          <label className="fh-field"><span>Invoice number</span><select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose</option>{!!due.length && <optgroup label="Payment due">{due.map(name)}</optgroup>}{!!fresh.length && <optgroup label="Assigned to Finance, not added yet">{fresh.map(name)}</optgroup>}{!!paid.length && <optgroup label="Paid">{paid.map(name)}</optgroup>}</select></label>
          {inv ? <Rows rows={[['Sub total, without GST', inv.taxable], ['GST', inv.gst], ['Bill total', inv.total, true], ['Received so far', inv.received], ['TDS deducted so far', inv.tds], ['Outstanding', inv.outstanding, true]]} /> : <p className="fh-sub">The sub total, GST and bill total show here.</p>}
        </div>
        {inv && <div className="s7">{inv.outstanding <= 0 ? <Note tone="good">This invoice is fully paid. Nothing is left to receive.</Note> : !ready ? <Note tone="warn">Set the accounts start date of {short(inv.company)} first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note> : <Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} />}</div>}
      </div>}
    </Card>
  );
}
