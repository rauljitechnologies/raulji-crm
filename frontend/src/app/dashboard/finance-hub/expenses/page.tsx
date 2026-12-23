'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Files, NeedSetup, Note, Page, Rows, Seg, Table, Tag, accountsOf, amount, attach, customFields, customValues, date, label, money, short, total, useDialog, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

const EMPTY = { description: '', vendor: '', vendorInvoiceNo: '', amount: '', gstPercent: '', itc: 'NO', reference: '', dueDate: '', notes: '', file: null };

export default function Expenses() {
  const h = useHub(), load = useLoad('expenses', h.filter), wait = useLoad('waiting', { companyId: h.companyId }), after = () => { load.reload(); wait.reload(); }, dlg = useDialog(after), { co, setCo, options } = useFormCompany();
  const cats = (co?.categories.EXPENSE || []).filter((c: any) => c.isActive).map((c: any) => [c.name, label(c.name)]);
  const [v, setV] = useState<any>({ ...EMPTY, date: h.setup.today }), [by, setBy] = useState('CO'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const people = h.setup.members.filter((m: any) => m.isActive), who = people.find((m: any) => m.memberId === by), banks = accountsOf(co), bank = banks.find((b: any) => b[0] === v.bankAccountId)?.[0] || banks[0]?.[0];
  const base = Math.round((Number(v.amount) || 0) * 100), gst = Math.round(base * (Number(v.gstPercent) || 0) / 100), bill = (base + gst) / 100, itc = v.itc === 'YES' ? gst / 100 : 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const { file, itc: _, ...b } = v, r = await hubApi.co(co.companyId, 'expenses', { ...b, itcEligible: v.itc === 'YES', customValues: customValues(v), bankAccountId: by === 'CO' ? bank : undefined, paidByMemberId: who?.memberId });
      await attach(co.companyId, 'EXPENSE', r.expenseId, file, h.toast); h.toast('Expense saved.'); setV({ ...EMPTY, date: v.date, category: v.category, bankAccountId: v.bankAccountId }); after();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  // Who paid is asked for a CRM expense being added, and for a pending bill being paid
  const settle = (e: any, path: string, title: string) => {
    const c = h.company(e.companyId), payers = [...accountsOf(c).map(([id, n]: any) => [`B:${id}`, `Company, ${n}`]), ...people.map((m: any) => [`M:${m.memberId}`, m.name])], post = path === 'post';
    dlg.open({ title, start: { who: payers[0]?.[0], paidOn: post ? e.date : h.setup.today, itc: 'NO' }, button: post ? 'Add to accounts' : 'Mark paid',
      fields: (x) => [{ k: 'who', label: 'Paid by', type: 'select', options: post ? [...payers, ['', 'Not paid yet']] : payers }, { k: 'paidOn', label: 'Payment date', type: 'date', hide: !x.who }, { k: 'itc', label: 'GST input credit', type: 'select', options: [['NO', 'Not eligible'], ['YES', 'Eligible']], hide: !post || !e.gst }, { k: 'vendor', label: 'Vendor', optional: true, hide: !post }, { k: 'vendorInvoiceNo', label: 'Vendor invoice number', optional: true, hide: !post }],
      text: (x) => <Rows rows={[[e.description, e.total], x.who?.[0] === 'M' && ['Added to pending reimbursement', e.total, true]]} />,
      run: (x) => hubApi.co(e.companyId, `expenses/${e.expenseId}/${path}`, { paidOn: x.paidOn, itcEligible: x.itc === 'YES', vendor: x.vendor, vendorInvoiceNo: x.vendorInvoiceNo, [x.who?.[0] === 'M' ? 'paidByMemberId' : 'bankAccountId']: x.who?.slice(2) || undefined }) });
  };
  const rows = (load.data?.expenses || []).filter((e: any) => e.posted), cat = useMemo(() => [...rows.reduce((m: Map<string, number>, e: any) => m.set(e.category, (m.get(e.category) || 0) + e.cost), new Map())].sort((a: any, b: any) => b[1] - a[1]), [load.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page title="Expenses" sub="Pick who paid, and reimbursements take care of themselves" actions={<Link className="fh-btn" href="/dashboard/expenses">Import CSV</Link>} load={load}>
      {!co ? <NeedSetup /> : <form className="fh-grid" onSubmit={save}>
        <Card className="s8" title="Add expense"><div className="fh-form">
          <Fields v={{ ...v, companyId: co.companyId, bankAccountId: bank }} set={(p) => (p.companyId ? setCo(p.companyId) : setV((o: any) => ({ ...o, ...p })))} fields={[
            { k: 'companyId', label: 'Company', type: 'select', options }, { k: 'category', label: 'Category', type: 'select', options: [['', 'Choose'], ...cats] }, { k: 'description', label: 'Description' }, { k: 'vendor', label: 'Vendor', optional: true }, { k: 'vendorInvoiceNo', label: 'Vendor invoice number', optional: true }, { k: 'date', label: 'Expense date', type: 'date' }, { k: 'amount', label: 'Base amount', type: 'number' }, { k: 'gstPercent', label: 'GST rate %', type: 'number', optional: true, placeholder: '0', list: co.gstRates.map(String) }, { k: 'itc', label: 'Input credit', type: 'select', options: [['NO', 'Not eligible'], ['YES', 'Eligible']], hide: !gst },
            { k: 'bankAccountId', label: 'Bank account', type: 'select', options: banks, hide: by !== 'CO' }, { k: 'method', label: 'Payment method', type: 'select', options: co.paymentMethods, hide: by === 'LATER' }, { k: 'dueDate', label: 'Due date', type: 'date', optional: true, hide: by !== 'LATER' }, { k: 'reference', label: 'Reference', optional: true }, { k: 'file', label: 'Receipt', type: 'file', optional: true }, ...customFields(co, 'EXPENSE'), { k: 'notes', label: 'Notes', type: 'area', optional: true }]} />
          <div className="fh-field"><span>Paid by</span><div><Seg label="Paid by" value={by} onChange={setBy} options={[['CO', 'Company'], ...people.map((m: any) => [m.memberId, m.name]), ['LATER', 'Not paid yet']]} /></div></div>
        </div></Card>
        <Card className="s4" title="What this will record"><div className="fh-form">
          <Rows rows={[['Total bill', bill], ['GST input credit', itc], ['Reduces profit by', Math.round((bill - itc) * 100) / 100, true], ['Leaves the bank now', by === 'CO' ? bill : 0], who && [`Owed to ${who.name}`, bill], by === 'LATER' && ['Pending bill', bill]]} />
          {who && bill > 0 && <Note tone="good">{who.name} paid personally. {money(bill)} is added to pending reimbursements, and the expense is counted once.</Note>}
          {error && <Note tone="bad">{error}</Note>}
          <div><Btn pri type="submit" busy={busy} disabled={!base}>Save expense</Btn></div>
        </div></Card>
      </form>}
      {!!wait.data?.expenses.length && <Card title="Not in the accounts yet" sub="Added on the CRM's Expenses screen. Say who paid to include them."><Table id={(e) => e.expenseId} rows={wait.data.expenses} cols={[['Date', (e) => date(e.date)], ['Expense', (e) => <>{e.description}<small>{label(e.category)}</small></>], ['Company', (e) => short(e.company)], ['Total', (e) => amount(e.total), true], ['', (e) => <Btn sm onClick={() => settle(e, 'post', 'Add to the accounts')}>Add to accounts</Btn>, true]]} /></Card>}
      <div className="fh-grid">
        <Card className="s8" title="Expenses" sub={`${money(total(rows, 'base'))} before GST`}><Table id={(e) => e.expenseId} rows={rows} empty="No expenses in this period." foot={['Total', '', '', money(total(rows, 'base')), money(total(rows, 'itc')), '', '']} cols={[['Date', (e) => date(e.date)], ['Expense', (e) => <>{e.description}<small>{[label(e.category), e.vendor, h.companyId === 'ALL' && short(e.company)].filter(Boolean).join(', ')}</small></>], ['Paid by', (e) => (e.status === 'PENDING' ? <Tag s="PENDING" /> : e.paidBy)], ['Base', (e) => amount(e.base), true], ['GST credit', (e) => (e.itc ? amount(e.itc) : 'None'), true], ['Receipt', (e) => <Files cid={e.companyId} type="EXPENSE" id={e.expenseId} />], ['', (e) => <span className="fh-acts">{e.status === 'PENDING' && <Btn sm pri onClick={() => settle(e, 'pay', 'Pay this bill')}>Pay</Btn>}<Btn sm onClick={() => dlg.undo('Reverse this expense', (reason) => hubApi.co(e.companyId, `expenses/${e.expenseId}/reverse`, { reason }), `${e.description}, ${money(e.total)}, will be taken out of the accounts.`)}>Reverse</Btn></span>]]} /></Card>
        <div className="s4" style={{ display: 'grid', gap: 20 }}>
          <Card title="By category" sub={money(cat.reduce((a, c: any) => a + c[1], 0))}>{cat.length ? cat.map(([n, x]: any) => <div key={n} style={{ marginBottom: 12 }}><div className="flex justify-between"><span>{label(n)}</span><b>{money(Math.round(x * 100) / 100)}</b></div><div style={{ height: 10, marginTop: 5, borderRadius: '0 4px 4px 0', width: `${x / (cat[0] as any)[1] * 100}%`, background: 'var(--chart-1)' }} /></div>) : <div className="fh-empty">Nothing in this period.</div>}</Card>
          <Card title="Pending reimbursements">{load.data?.reimbursements.length ? <Rows rows={[...load.data.reimbursements.map((m: any) => [m.name, m.amount]), ['Total owed', total(load.data.reimbursements, 'amount'), true]]} /> : <div className="fh-empty">Nobody is owed money.</div>}{!!load.data?.reimbursements.length && <Link className="fh-btn" href="/dashboard/finance-hub/profit">Pay back a member</Link>}</Card>
        </div>
      </div>
      {dlg.node}
    </Page>
  );
}
