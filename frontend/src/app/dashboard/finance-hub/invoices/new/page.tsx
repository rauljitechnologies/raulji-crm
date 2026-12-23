'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, NeedSetup, Note, Page, Rows, customFields, customValues, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

export default function NewInvoice() {
  const h = useHub(), router = useRouter(), { co, setCo, options } = useFormCompany(), past = useLoad(co ? 'invoices' : null, { companyId: co?.companyId });
  const plus = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const [v, setV] = useState<any>({ invoiceDate: h.setup.today, dueDate: plus(h.setup.today, 30), gstType: 'CGST_SGST', gstPercent: '18', tdsPercent: '', price: 'EX', override: false }), [t, setT] = useState<any>(null), [error, setError] = useState(''), [busy, setBusy] = useState('');
  const set = (p: any) => setV((o: any) => ({ ...o, ...p })), body = useMemo(() => ({ ...v, inclusive: v.price === 'IN', gstOverride: v.override ? v.gstOverride : '' }), [v]);
  const clients = useMemo(() => new Map<string, string>((past.data || []).map((i: any) => [i.client, i.clientGst || ''])), [past.data]);
  // The server works out the totals, so what is shown is what will be saved
  useEffect(() => {
    if (!(Number(body.amount) > 0)) { setT(null); setError(''); return; }
    let live = true; const id = setTimeout(() => hubApi.send('calc', { amount: body.amount, inclusive: body.inclusive, discount: body.discount, gstPercent: body.gstPercent, gstType: body.gstType, tdsPercent: body.tdsPercent, gstOverride: body.gstOverride }).then((x) => { if (live) { setT(x); setError(''); } }).catch((e) => { if (live) { setT(null); setError(e.message); } }), 200);
    return () => { live = false; clearTimeout(id); };
  }, [body]);
  const pick = (p: any) => {
    if (p.clientName !== undefined && clients.get(p.clientName)) p = { ...p, clientGst: clients.get(p.clientName) };
    const g = p.clientGst;
    if (g && co?.gst && g.length >= 2) p = { ...p, gstType: g.slice(0, 2) === co.gst.slice(0, 2) ? 'CGST_SGST' : 'IGST' };
    set(p);
  };
  const save = async (draft: boolean) => {
    if (busy) return; setBusy(draft ? 'draft' : 'issue'); setError('');
    try { await hubApi.co(co.companyId, 'invoices', { ...body, draft, customValues: customValues(v) }); h.toast(draft ? 'Draft saved.' : 'Invoice created.'); router.push('/dashboard/finance-hub/invoices'); } catch (e: any) { setError(e.message); setBusy(''); }
  };
  if (!co) return <Page title="Create invoice" filter={false}><NeedSetup /></Page>;
  const exempt = v.gstType === 'EXEMPT';
  return (
    <Page title="Create invoice" sub="Totals are worked out as you type" filter={false}>
      <form className="fh-grid" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        <Card className="s8" title="Invoice details"><div className="fh-form">
          <Fields v={{ ...v, companyId: co.companyId }} set={(p) => (p.companyId ? setCo(p.companyId) : pick(p))} fields={[
            { k: 'companyId', label: 'Company', type: 'select', options }, { k: 'clientName', label: 'Client', list: [...clients.keys()] }, { k: 'clientGst', label: 'Client GSTIN', optional: true }, { k: 'project', label: 'Project or service', optional: true }, { k: 'invoiceNumber', label: 'Invoice number', optional: true, placeholder: 'Next number' }, { k: 'invoiceDate', label: 'Invoice date', type: 'date' }, { k: 'dueDate', label: 'Due date', type: 'date' }, { k: 'hsnCode', label: 'HSN/SAC code', optional: true }, { k: 'description', label: 'Description', wide: true },
            { k: 'amount', label: 'Amount', type: 'number' }, { k: 'price', label: 'This amount is', type: 'select', options: [['EX', 'Without GST'], ['IN', 'Including GST']], hide: exempt }, { k: 'discount', label: 'Discount', type: 'number', optional: true, placeholder: '0' }, { k: 'gstType', label: 'GST type', type: 'select', options: [['CGST_SGST', 'CGST + SGST, same state'], ['IGST', 'IGST, other state'], ['EXEMPT', 'No GST']] }, { k: 'gstPercent', label: 'GST rate %', type: 'number', hide: exempt, list: co.gstRates.map(String) }, { k: 'tdsPercent', label: 'Expected TDS %', type: 'number', optional: true, placeholder: '0', list: co.tdsSections.map((s: any) => String(s.rate)) },
            { k: 'gstOverride', label: 'GST amount', type: 'number', hide: !v.override }, { k: 'overrideReason', label: 'Reason for changing GST', hide: !v.override }, ...customFields(co, 'INVOICE'), { k: 'notes', label: 'Notes', type: 'area', optional: true }]} />
          <label className="flex items-center gap-2" style={{ fontWeight: 600 }}><input type="checkbox" checked={v.override} onChange={(e) => set({ override: e.target.checked, gstOverride: t ? String(t.gst) : '' })} />Change the GST amount by hand</label>
        </div></Card>
        <Card className="s4" title="Totals"><div className="fh-form">
          <Rows rows={t ? [['Taxable amount', t.taxable], v.gstType === 'CGST_SGST' && ['CGST', t.cgst], v.gstType === 'CGST_SGST' && ['SGST', t.sgst], v.gstType === 'IGST' && ['IGST', t.igst], ['Invoice total', t.total, true], ['Expected TDS', t.tds], ['Expected in bank', t.expected, true]] : [['Invoice total', 0, true]]} />
          {v.override && <Note tone="warn">The change and its reason are kept in the audit log.</Note>}{error && <Note tone="bad">{error}</Note>}
          <div className="fh-acts"><Btn pri type="submit" busy={busy === 'issue'} disabled={!t || !!busy}>Create invoice</Btn><Btn onClick={(e: any) => e.currentTarget.form.reportValidity() && save(true)} busy={busy === 'draft'} disabled={!t || !!busy}>Save as draft</Btn></div>
        </div></Card>
      </form>
    </Page>
  );
}
