'use client';
// The Receive payment form, on the overview and on Income & invoices
import Link from 'next/link';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Note, Rows, Seg, attach, canPick, money, moneyIn, short, total, useFormCompany, useHub } from '@/components/finance-hub/kit';

// Clients usually deduct 10% of the sub total, in whole rupees; it is filled in and can be changed
const tenPercent = (paise: number) => Math.round(Math.max(0, paise) / 1000) * 100;
const Tick = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) => <label className="flex items-center gap-2" style={{ fontSize: 14, fontWeight: 500, cursor: 'pointer' }}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{children}</label>;
const NONE = { bankAmount: '', tdsAmount: null, bankCharges: '', discount: '', otherDeductions: '', reference: '', notes: '', file: null };

export function Payment({ inv, after }: { inv: any; after: () => void }) {
  const h = useHub(), co = h.company(inv.companyId), sections = co.tdsSections, first = { ...NONE, date: h.setup.today, bankAccountId: moneyIn(co), method: co.paymentMethods[0], tdsSection: sections[0]?.name };
  const [v, setV] = useState<any>(first), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const n = (k: string) => Math.round((Number(v[k]) || 0) * 100), extras = n('bankCharges') + n('discount') + n('otherDeductions');
  // Never more than what is still open, and a rupee or two of rounding is taken up so the invoice closes
  const ten = tenPercent(Math.round((inv.taxable - inv.tds * 10) * 100)), room = Math.max(0, Math.round(inv.outstanding * 100) - n('bankAmount') - extras), usual = Math.abs(room - ten) <= 200 ? room : Math.min(ten, room);
  const typed = v.tdsAmount !== null, tds = typed ? n('tdsAmount') : usual, entered = n('bankAmount') > 0 || extras > 0 || (typed && tds > 0);
  const settled = !entered ? 0 : (n('bankAmount') + tds + extras) / 100, left = Math.round((inv.outstanding - settled) * 100) / 100;
  // The invoice's GST that has not come in yet, unless "Change GST" is ticked. `low` and `high` keep all payments equal to the bill.
  const live = inv.receipts.filter((r: any) => r.status === 'POSTED'), p = (x: any) => Math.round((Number(x) || 0) * 100), now = p(settled), gotTaxable = p(total(live, 'taxablePart')), gstLeft = p(inv.gst) - (p(total(live, 'settled')) - gotTaxable);
  const high = Math.max(0, Math.min(now, gstLeft)), low = Math.max(0, now - (p(inv.taxable) - gotTaxable)), auto = now > 0 ? high : gstLeft, gst = v.own ? p(v.gst) : auto, wrongGst = now > 0 && left >= 0 && (gst < low || gst > high);
  const twin = v.reference && inv.receipts.some((r: any) => r.status === 'POSTED' && r.reference?.toLowerCase() === v.reference.trim().toLowerCase());
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const { file, own, ...rest } = v, b = { ...rest, tdsAmount: tds / 100, gstAmount: gst / 100 };
      // An invoice not in the accounts yet is added along with its first payment
      if (!inv.posted) await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/import`, {});
      const r = await hubApi.co(inv.companyId, `invoices/${inv.invoiceId}/receipts`, b); await attach(inv.companyId, 'RECEIPT', r.receiptId, file, h.toast); h.toast('Payment saved.'); setV(first); after(); }
    catch (err: any) { setError(err.message); if (!inv.posted) after(); } finally { setBusy(false); }
  };
  const num = (k: string, label: string) => ({ k, label, type: 'number' as const, optional: true, placeholder: '0' });
  return (
    <form className="fh-form" onSubmit={save}>
      <Fields v={{ ...v, tdsAmount: typed ? v.tdsAmount : String(tds / 100), net: money(entered ? (n('bankAmount') - gst) / 100 : 0), ...(!v.own && { gst: money(auto / 100) }) }} set={(x) => setV((o: any) => ({ ...o, ...x }))} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, num('bankAmount', 'Received Amount Total'), v.own ? { k: 'gst', label: 'GST in this payment', type: 'number', optional: true, placeholder: '0' } : { k: 'gst', label: 'GST in this payment', readOnly: true, optional: true, hint: 'From the invoice' }, { ...num('tdsAmount', 'TDS Deducted by Client'), readOnly: !typed, hint: typed ? 'Money the client kept back as TDS' : '10% of the sub total' }, { k: 'tdsSection', label: 'TDS section', type: 'select', options: sections.map((s: any) => [s.name, `${s.name}, ${s.rate}%`]), hide: !tds }, { k: 'net', label: 'Net Earning', readOnly: true, optional: true, hint: 'Received less GST: the money you can use' }, ...(more ? [{ k: 'method', label: 'Method', type: 'select', options: co.paymentMethods }, { k: 'reference', label: 'Transaction reference', optional: true }, num('bankCharges', 'Bank charges'), num('discount', 'Discount or settlement'), num('otherDeductions', 'Other deductions'), { k: 'file', label: 'Payment proof', type: 'file', optional: true }, { k: 'notes', label: 'Notes', optional: true }] as any[] : [])]} />
      <div className="fh-acts" style={{ gap: 20 }}><Tick on={!!v.own} set={(own) => setV((o: any) => ({ ...o, own, gst: String(auto / 100) }))}>Change GST</Tick><Tick on={typed} set={(on) => setV((o: any) => ({ ...o, tdsAmount: on ? String(tds / 100) : null }))}>Change TDS</Tick></div>
      {!more && <div><button type="button" className="fh-link" onClick={() => setMore(true)}>Add method, reference, proof, charges or notes</button></div>}
      <Rows rows={[['Settled by this payment', settled], ['Outstanding after this', left, true]]} />
      {twin ? <Note tone="bad">This reference is already recorded on this invoice.</Note> : left < 0 ? <Note tone="bad">This is {money(-left)} more than the outstanding amount.</Note> : settled > 0 && <Note tone="good">{left === 0 ? 'This closes the invoice as Paid.' : 'The invoice will show as Partial.'}</Note>}
      {wrongGst && <Note tone="bad">{low === high ? `This payment closes the invoice, so its GST must be ${money(low / 100)}.` : `The GST in this payment must be between ${money(low / 100)} and ${money(high / 100)}.`}</Note>}
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={settled <= 0 || left < 0 || twin || wrongGst}>Save payment</Btn></div>
    </form>
  );
}

// Money that came in without an invoice number: only a company and the amounts
export const DIRECT = 'Without invoice';
function Direct({ after }: { after: () => void }) {
  const h = useHub(), { co, setCo, options } = useFormCompany(), blank = { date: h.setup.today, sub: '', gst: '', total: '', tds: null, client: '', reference: '' };
  const [v, setV] = useState<any>(blank), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const p = (x: any) => Math.round((Number(x) || 0) * 100), sub = p(v.sub), gst = p(v.gst), typed = v.tds !== null, tds = typed ? p(v.tds) : tenPercent(sub);
  // Sub total and GST make the total; a typed total gives the sub total
  const set = (x: any) => { if (x.companyId) return setCo(x.companyId); setV((o: any) => { const n = { ...o, ...x }, s = (paise: number) => (paise ? String(paise / 100) : '');
    if ('total' in x) n.sub = s(p(n.total) - p(n.gst)); else if ('sub' in x || 'gst' in x) n.total = s(p(n.sub) + p(n.gst)); return n; }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await hubApi.co(co.companyId, 'entries', { name: v.client.trim() || 'Income without invoice', type: DIRECT, treatment: 'INCOME', amount: sub / 100, gstAmount: gst / 100, tdsAmount: tds / 100, date: v.date, bankAccountId: moneyIn(co), description: v.reference }); h.toast('Amount saved.'); setV({ ...blank, date: v.date }); after(); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  if (!co) return <Note tone="warn">Set the accounts start date first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note>;
  return (
    <form className="fh-form" onSubmit={save}>
      <Fields v={{ ...v, tds: typed ? v.tds : sub > 0 ? String(tds / 100) : '', companyId: co.companyId, received: money((sub + gst - tds) / 100), net: money((sub - tds) / 100) }} set={set} fields={[{ k: 'companyId', label: 'Company', type: 'select', options }, { k: 'date', label: 'Payment date', type: 'date' }, { k: 'sub', label: 'Sub total, without GST', type: 'number', placeholder: '0' }, { k: 'gst', label: 'GST amount', type: 'number', optional: true, placeholder: '0' }, { k: 'total', label: 'Total amount', type: 'number', placeholder: '0', hint: 'Sub total + GST, before TDS' }, { k: 'tds', label: 'TDS Deducted by Client', type: 'number', optional: true, placeholder: '0', readOnly: !typed, hint: typed ? 'Money the client kept back as TDS' : '10% of the sub total' }, { k: 'received', label: 'Received Amount', readOnly: true, optional: true, hint: 'Total amount less TDS' }, { k: 'net', label: 'Net Earning', readOnly: true, optional: true, hint: 'Received less GST: the money you can use' }, { k: 'client', label: 'Client name', optional: true, placeholder: 'Optional' }, { k: 'reference', label: 'Transaction reference', optional: true, placeholder: 'Optional' }]} />
      <Tick on={typed} set={(on) => setV((o: any) => ({ ...o, tds: on ? String(tds / 100) : null }))}>Change TDS</Tick>
      {sub < 0 && <Note tone="bad">GST cannot be more than the total amount.</Note>}
      {sub > 0 && tds > sub && <Note tone="bad">TDS cannot be more than the sub total.</Note>}
      <p className="fh-sub">If the money is for an invoice listed below, use By invoice number. Otherwise it is counted twice.</p>
      {error && <Note tone="bad">{error}</Note>}
      <div><Btn pri type="submit" busy={busy} disabled={sub <= 0 || tds > sub}>Save amount</Btn></div>
    </form>
  );
}

// The same fields before an invoice is chosen, so it is clear what will be asked
const Blank = () => <fieldset className="fh-form" disabled style={{ opacity: 0.6 }}>
  <Fields v={{}} set={() => {}} fields={[{ k: 'date', label: 'Payment date', type: 'date' }, { k: 'bank', label: 'Received Amount Total', placeholder: '0' }, { k: 'gst', label: 'GST in this payment', placeholder: '₹0' }, { k: 'tds', label: 'TDS Deducted by Client', placeholder: '0' }, { k: 'net', label: 'Net Earning', placeholder: '₹0' }]} />
  <p className="fh-sub">Choose the invoice number first, then these can be filled in.</p>
</fieldset>;

// Pick an invoice number, see its bill, then enter what came in
export function Receive({ all, after, byInvoice }: { all: any[]; after: () => void; byInvoice?: boolean }) {
  const h = useHub(), [way, setWay] = useState(byInvoice ? 'INVOICE' : 'DIRECT'), [id, setId] = useState(''), live = all.filter((i) => canPick(i, h.company(i.companyId)) || i.posted), due = live.filter((i) => i.posted && i.outstanding > 0), fresh = live.filter((i) => !i.posted), paid = live.filter((i) => i.outstanding <= 0);
  const inv = live.find((i) => i.invoiceId === id), ready = inv && h.company(inv.companyId)?.startDate, name = (i: any) => <option key={i.invoiceId} value={i.invoiceId}>{i.number}, {i.client}</option>;
  if (h.setup.readOnly) return null;
  return (
    <Card title="Receive payment" sub={way === 'DIRECT' ? 'Choose the company, then enter the amounts' : 'Choose the invoice, then enter the date and the amount that came in'} actions={!byInvoice && <Seg label="Payment is" value={way} onChange={setWay} options={[['DIRECT', DIRECT], ['INVOICE', 'By invoice number']]} />}>
      {way === 'DIRECT' ? <Direct after={after} /> : <div className="fh-grid">
        <div className="s5 fh-form">
          <label className="fh-field"><span>Invoice number</span><select value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose</option>{!!due.length && <optgroup label="Payment due">{due.map(name)}</optgroup>}{!!fresh.length && <optgroup label="Assigned to Finance, not added yet">{fresh.map(name)}</optgroup>}{!!paid.length && <optgroup label="Paid">{paid.map(name)}</optgroup>}</select></label>
          {inv ? <Rows rows={[['Sub total, without GST', inv.taxable], ['GST', inv.gst], ['Bill total', inv.total, true], ['Received so far', inv.received], ['TDS deducted so far', inv.tds], ['Outstanding', inv.outstanding, true]]} /> : <p className="fh-sub">The sub total, GST and bill total show here.</p>}
        </div>
        <div className="s7">{!inv ? <Blank /> : inv.outstanding <= 0 ? <Note tone="good">This invoice is fully paid. Nothing is left to receive.</Note> : !ready ? <Note tone="warn">Set the accounts start date of {short(inv.company)} first. <Link href="/dashboard/finance-hub/settings">Open finance settings</Link></Note> : <Payment key={inv.invoiceId + inv.outstanding} inv={inv} after={after} />}</div>
      </div>}
    </Card>
  );
}
