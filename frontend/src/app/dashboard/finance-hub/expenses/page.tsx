'use client';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Fields, NeedSetup, Note, Page, Table, amount, customFields, customValues, date, label, money, moneyIn, short, total, useDialog, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

const EMPTY = { what: '', newType: '', amount: '', comment: '' }, NEW = 'NEW';

// `what` is an expense type (E:SALARY), a member who took their profit (M:<id>), or NEW
export default function Expenses() {
  const h = useHub(), load = useLoad('expenses', h.filter), after = load.reload, dlg = useDialog(after), { co, setCo, options } = useFormCompany();
  const [v, setV] = useState<any>({ ...EMPTY, date: h.setup.today }), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const cats = (co?.categories.EXPENSE || []).filter((c: any) => c.isActive).map((c: any) => c.name).sort((a: string, b: string) => Number(b === 'SALARY') - Number(a === 'SALARY'));
  const active = h.setup.members.filter((m: any) => m.isActive), sharing = active.filter((m: any) => co?.shares.some((s: any) => s.memberId === m.memberId && s.percent > 0)), people = sharing.length ? sharing : active;
  const who = people.find((m: any) => v.what === `M:${m.memberId}`), adding = v.what === NEW, known = who || adding || cats.some((c: string) => v.what === `E:${c}`);
  const set = (p: any) => { setError(''); if (p.companyId) { setCo(p.companyId); setV((o: any) => ({ ...o, what: '' })); } else setV((o: any) => ({ ...o, ...p })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !known) return; setBusy(true); setError('');
    try {
      const comment = v.comment.trim();
      if (who) await hubApi.co(co.companyId, 'drawings', { memberId: who.memberId, bankAccountId: moneyIn(co), amount: v.amount, date: v.date, comment });
      else {
        const category = adding ? v.newType.trim() : v.what.slice(2);
        if (adding) await hubApi.co(co.companyId, 'categories', { kind: 'EXPENSE', name: category, isActive: true }, 'PUT');
        await hubApi.co(co.companyId, 'expenses', { category, description: comment || label(category), amount: v.amount, date: v.date, bankAccountId: moneyIn(co), customValues: customValues(v) });
        if (adding) h.reload();
      }
      h.toast(who ? `Recorded for ${who.name}.` : 'Expense saved.'); setV({ ...EMPTY, date: v.date }); after();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  // Edit opens a popup; saving reads only this page's list and totals again
  const editSpent = (e: any) => {
    const c = h.company(e.companyId), types = [...new Set([e.category, ...(c?.categories.EXPENSE || []).filter((x: any) => x.isActive).map((x: any) => x.name)])], plain = label(e.category);
    dlg.open({ title: `Edit expense, ${short(e.company)}`, done: 'Expense updated.', start: { category: e.category, amount: e.base, date: e.date, comment: e.description === plain ? '' : e.description, ...Object.fromEntries(Object.entries(e.customValues || {}).map(([k, x]) => [`cf:${k}`, x])) },
      fields: [{ k: 'category', label: 'Expense for', type: 'select', options: types.map((t: any) => [t, label(t)]) }, { k: 'amount', label: 'Amount', type: 'number' }, { k: 'date', label: 'Date', type: 'date' }, ...customFields(c, 'EXPENSE'), { k: 'comment', label: 'Comment', type: 'area', optional: true, placeholder: 'Optional' }],
      run: (x: any) => hubApi.co(e.companyId, `expenses/${e.expenseId}`, { category: x.category, amount: x.amount, date: x.date, description: x.comment.trim() || label(x.category), customValues: customValues(x) }, 'PUT') });
  };
  const editTaken = (w: any) => dlg.open({ title: `Edit profit taken, ${short(w.company)}`, done: 'Entry updated.', start: { memberId: w.memberId, amount: w.amount, date: w.paidOn, comment: w.reference || '' },
    fields: [{ k: 'memberId', label: 'Taken by', type: 'select', options: h.setup.members.filter((m: any) => m.isActive || m.memberId === w.memberId).map((m: any) => [m.memberId, m.name]) }, { k: 'amount', label: 'Amount', type: 'number' }, { k: 'date', label: 'Date', type: 'date' }, { k: 'comment', label: 'Comment', type: 'area', optional: true, placeholder: 'Optional' }],
    run: (x: any) => hubApi.co(w.companyId, `drawings/${w.withdrawalId}`, { memberId: x.memberId, amount: x.amount, date: x.date, comment: x.comment.trim() }, 'PUT') });
  const spent = (load.data?.expenses || []).filter((e: any) => e.posted), taken = load.data?.taken || [];
  const rows = [
    ...spent.map((e: any) => ({ id: e.expenseId, date: e.date, type: label(e.category), comment: e.description === label(e.category) ? '' : e.description, company: e.company, amount: e.total, edit: e.status === 'PAID' && (() => editSpent(e)), undo: () => dlg.undo('Reverse this expense', (reason) => hubApi.co(e.companyId, `expenses/${e.expenseId}/reverse`, { reason }), `${label(e.category)}, ${money(e.total)}, will be taken out of the accounts.`) })),
    ...taken.map((w: any) => ({ id: w.withdrawalId, date: w.paidOn, type: `Profit taken by ${w.member}`, comment: w.reference || '', company: w.company, amount: w.amount, edit: h.superAdmin && (() => editTaken(w)), undo: h.superAdmin && (() => dlg.undo('Reverse this amount', (reason) => hubApi.co(w.companyId, `withdrawals/${w.withdrawalId}/reverse`, { reason }), `${money(w.amount)} taken by ${w.member} will be put back in the accounts.`)) })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Page title="Expenses" sub="Choose the company, what the money was for, and the amount" load={load}>
      {h.setup.readOnly ? null : !co ? <NeedSetup /> : <Card title="Add expense"><form className="fh-form" onSubmit={save}>
        <Fields v={{ ...v, companyId: co.companyId }} set={set} fields={[
          { k: 'companyId', label: 'Company', type: 'select', options },
          { k: 'what', label: 'Expense for', type: 'select', options: [['', 'Choose'], { label: 'Expense', group: cats.map((c: string) => [`E:${c}`, label(c)]) }, { label: 'Profit taken by a member', group: people.map((m: any) => [`M:${m.memberId}`, m.name]) }, { label: 'Not in the list', group: [[NEW, 'Add new type']] }] },
          { k: 'newType', label: 'New type name', hide: !adding }, { k: 'amount', label: 'Amount', type: 'number', placeholder: '0' }, { k: 'date', label: 'Date', type: 'date' },
          ...(who ? [] : customFields(co, 'EXPENSE')), { k: 'comment', label: 'Comment', type: 'area', optional: true, placeholder: 'Optional' }]} />
        {who && <Note>This is {who.name}&apos;s own profit, not a company expense. The company&apos;s profit stays the same, and it is taken off what {who.name} is owed.</Note>}
        {error && <Note tone="bad">{error}</Note>}
        <div><Btn pri type="submit" busy={busy} disabled={!known || !(Number(v.amount) > 0) || (adding && !v.newType.trim())}>Save</Btn></div>
      </form></Card>}
      <Card title="Expenses" sub={`Expenses ${money(total(spent, 'total'))}${taken.length ? `, profit taken by members ${money(total(taken, 'amount'))}` : ''}`}>
        <Table id={(r) => r.id} rows={rows} empty="Nothing in this period." cols={[['Date', (r) => date(r.date)], ['For', (r) => <>{r.type}{r.comment && <small>{r.comment}</small>}</>], ['Company', (r) => short(r.company)], ['Amount', (r) => amount(r.amount), true], ['', (r) => <div className="fh-acts" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>{r.edit && <Btn sm onClick={r.edit}>Edit</Btn>}{r.undo && <Btn sm onClick={r.undo}>Reverse</Btn>}</div>]]} />
      </Card>
      {dlg.node}
    </Page>
  );
}
