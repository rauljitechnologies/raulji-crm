'use client';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, Files, NeedSetup, Note, Page, Rows, Seg, Table, Tag, accountsOf, amount, attach, customFields, customValues, date, label, money, short, useDialog, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

const HOW: Record<string, [string, string, string, string]> = {
  INCOME: ['Extra income', 'Adds to profit', 'Received', ''], EXPENSE: ['Extra expense', 'Reduces profit', 'Paid', ''],
  GST: ['GST adjustment', 'Changes GST to pay. Profit stays the same.', 'More GST to pay', 'Less GST to pay'], TDS: ['TDS adjustment', 'Changes TDS credit. Profit stays the same.', 'More credit', 'Less credit'],
  OWED: ['Member balance', 'Changes what the company owes a member. Profit stays the same.', 'Company owes more', 'Company owes less'], CAPITAL: ['Owner money', 'Money put in or taken out by an owner. Profit stays the same.', 'Money put in', 'Money taken out'],
};
const EMPTY = { name: '', type: '', category: '', treatment: 'INCOME', direction: 'INCREASE', amount: '', baseAmount: '', percent: '', bankAccountId: '', memberId: '', description: '', file: null };

export default function Entries() {
  const h = useHub(), load = useLoad('entries', h.filter), dlg = useDialog(load.reload), { co, setCo, options } = useFormCompany();
  const [v, setV] = useState<any>({ ...EMPTY, date: h.setup.today }), [mode, setMode] = useState('AMOUNT'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const t = v.treatment, how = HOW[t], people = h.setup.members.filter((m: any) => m.isActive).map((m: any) => [m.memberId, m.name]), flow = t === 'INCOME' || t === 'EXPENSE';
  const value = mode === 'PERCENT' ? Math.round((Number(v.baseAmount) || 0) * (Number(v.percent) || 0)) / 100 : Number(v.amount) || 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const { file, amount: a, baseAmount, percent, ...b } = v;
      const r = await hubApi.co(co.companyId, 'entries', { ...b, ...(mode === 'PERCENT' ? { baseAmount, percent } : { amount: a }), direction: flow ? 'INCREASE' : v.direction, bankAccountId: flow || t === 'CAPITAL' ? v.bankAccountId || undefined : undefined, memberId: t === 'OWED' || t === 'EXPENSE' && !v.bankAccountId ? v.memberId || undefined : undefined, customValues: customValues(v) });
      await attach(co.companyId, 'ENTRY', r.entryId, file, h.toast); h.toast('Entry saved.'); setV({ ...EMPTY, date: v.date, treatment: t }); load.reload();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Page title="Custom entries" sub="For anything that is not an invoice or an expense" load={load}>
      {!co ? <NeedSetup /> : <form className="fh-grid" onSubmit={save}>
        <Card className="s8" title="Add entry"><div className="fh-form">
          <Seg label="Amount is" value={mode} onChange={setMode} options={[['AMOUNT', 'Fixed amount'], ['PERCENT', 'Percentage']]} />
          <Fields v={{ ...v, companyId: co.companyId }} set={(p) => (p.companyId ? (setCo(p.companyId), setV((o: any) => ({ ...o, bankAccountId: '' }))) : setV((o: any) => ({ ...o, ...p })))} fields={[
            { k: 'companyId', label: 'Company', type: 'select', options }, { k: 'name', label: 'Entry name' }, { k: 'treatment', label: 'Treat this as', type: 'select', options: Object.entries(HOW).map(([k, x]) => [k, x[0]]) }, { k: 'direction', label: 'Effect', type: 'select', options: [['INCREASE', how[2]], ['DECREASE', how[3]]], hide: flow }, { k: 'type', label: 'Type', optional: true, list: ['Reward', 'Penalty', 'Interest', 'Refund', 'Consultancy', 'Commission', 'Adjustment'] },
            { k: 'category', label: 'Category', optional: true, list: (co.categories[t === 'INCOME' ? 'INCOME' : 'EXPENSE'] || []).filter((c: any) => c.isActive).map((c: any) => c.name) }, { k: 'date', label: 'Date', type: 'date' }, { k: 'amount', label: 'Amount', type: 'number', hide: mode === 'PERCENT' }, { k: 'baseAmount', label: 'Percentage of', type: 'number', hide: mode !== 'PERCENT' }, { k: 'percent', label: 'Percentage', type: 'number', hide: mode !== 'PERCENT' },
            { k: 'bankAccountId', label: 'Bank account', type: 'select', options: [...(t === 'CAPITAL' ? [['', 'Choose']] : [['', t === 'EXPENSE' ? 'Not from the bank' : 'Not received yet']]), ...accountsOf(co)], optional: t !== 'CAPITAL', hide: !flow && t !== 'CAPITAL' }, { k: 'memberId', label: t === 'OWED' ? 'Member' : 'Paid by member', type: 'select', options: [['', t === 'OWED' ? 'Choose' : 'Nobody, still pending'], ...people], optional: t !== 'OWED', hide: t !== 'OWED' && !(t === 'EXPENSE' && !v.bankAccountId) },
            { k: 'file', label: 'Attachment', type: 'file', optional: true }, ...customFields(co, 'ENTRY'), { k: 'description', label: 'Description', type: 'area', optional: true }]} />
        </div></Card>
        <Card className="s4" title="What this will record"><div className="fh-form"><Rows rows={[[how[0], value, true], ['Effect', flow ? (v.bankAccountId || (t === 'EXPENSE' && v.memberId) ? how[2] : 'Pending') : v.direction === 'INCREASE' ? how[2] : how[3]]]} /><Note>{how[1]}</Note>{error && <Note tone="bad">{error}</Note>}<div><Btn pri type="submit" busy={busy} disabled={!(value > 0)}>Save entry</Btn></div></div></Card>
      </form>}
      <Card title="Entries"><Table id={(e) => e.entryId} rows={load.data || []} empty="No custom entries in this period." cols={[['Date', (e) => date(e.date)], ['Entry', (e) => <>{e.name}<small>{[e.type, e.category && label(e.category), ...Object.entries(e.customValues).map(([k, x]) => `${k}: ${x}`)].filter(Boolean).join(', ')}</small></>], ['Treated as', (e) => <>{HOW[e.treatment][0]}<small>{e.direction === 'INCREASE' ? HOW[e.treatment][2] : HOW[e.treatment][3]}</small></>], ['Company', (e) => <>{short(e.company)}{(e.account || e.member) && <small>{e.account || e.member}</small>}</>], ['Amount', (e) => <>{money(e.amount)}{e.percent !== null && <small>{e.percent}%</small>}</>, true], ['Status', (e) => <Tag s={e.status}>{e.status === 'PAID' ? 'Done' : undefined}</Tag>], ['File', (e) => <Files cid={e.companyId} type="ENTRY" id={e.entryId} add={e.status !== 'REVERSED'} />], ['', (e) => <span className="fh-acts">
        {e.status === 'PENDING' && <Btn sm pri onClick={() => dlg.open({ title: e.treatment === 'INCOME' ? 'Money received' : 'Mark as paid', start: { date: h.setup.today, bankAccountId: accountsOf(h.company(e.companyId))[0]?.[0] }, fields: [{ k: 'bankAccountId', label: 'Bank account', type: 'select', options: accountsOf(h.company(e.companyId)) }, { k: 'date', label: 'Date', type: 'date' }], run: (x) => hubApi.co(e.companyId, `entries/${e.entryId}/settle`, x) })}>{e.treatment === 'INCOME' ? 'Received' : 'Pay'}</Btn>}
        {e.status !== 'REVERSED' && <Btn sm onClick={() => dlg.undo('Reverse this entry', (reason) => hubApi.co(e.companyId, `entries/${e.entryId}/reverse`, { reason }))}>Reverse</Btn>}</span>]]} /></Card>
      {dlg.node}
    </Page>
  );
}
