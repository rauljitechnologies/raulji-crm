'use client';
// Expenses on the overview: the total, then each category. Pointing at one shows who was paid and why, pressing it filters the list.
import Link from 'next/link';
import { useState } from 'react';
import { Btn, Card, Table, amount, date, label, money, short, total, useHub } from '@/components/finance-hub/kit';

const FEW = 8;
const why = (e: any) => (e.description && e.description !== e.category && e.description !== label(e.category) ? e.description : '');

export function Spending({ data, period }: { data: any; period: string }) {
  const { setup } = useHub(), [pick, setPick] = useState('ALL'), [tip, setTip] = useState<{ key: string; right: boolean } | null>(null), [all, setAll] = useState(false);
  const spent = data.expenses.filter((e: any) => e.posted), sum = total(spent, 'total'), taken = total(data.taken || [], 'amount');
  const cats = [...new Set<string>(spent.map((e: any) => e.category))].map((key) => { const list = spent.filter((e: any) => e.category === key); return { key, name: label(key), list, amount: total(list, 'total') }; }).sort((a, b) => b.amount - a.amount);
  const now = cats.some((c) => c.key === pick) ? pick : 'ALL', rows = now === 'ALL' ? spent : spent.filter((e: any) => e.category === now), shown = all ? rows : rows.slice(0, FEW);
  const choose = (k: string) => { setPick(k); setAll(false); };
  // Near the right edge the popup opens towards the left
  const show = (key: string) => (e: any) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ key, right: r.left + 340 > window.innerWidth }); };
  return (
    <Card title="Overall expenses" sub={period} actions={<label className="fh-field"><select aria-label="Expense category" value={now} onChange={(e) => choose(e.target.value)}><option value="ALL">All categories</option>{cats.map((c) => <option key={c.key} value={c.key}>{c.name}, {money(c.amount)}</option>)}</select></label>}>
      <div className="fh-big">{money(sum)}</div>
      <p className="fh-sub">{spent.length} {spent.length === 1 ? 'expense' : 'expenses'} in {cats.length} {cats.length === 1 ? 'category' : 'categories'}.{taken > 0 && ` Profit taken by members, ${money(taken)}, is separate and not included.`}</p>
      {!!cats.length && <div className="fh-tiles">{cats.map((c) => (
        <div key={c.key} className="fh-tile" onMouseEnter={show(c.key)} onMouseLeave={() => setTip(null)} onFocus={show(c.key)} onBlur={() => setTip(null)} onKeyDown={(e) => e.key === 'Escape' && setTip(null)}>
          <button type="button" aria-pressed={now === c.key} aria-describedby={tip?.key === c.key ? 'fh-spent-tip' : undefined} onClick={() => choose(now === c.key ? 'ALL' : c.key)}>
            <span>{c.name}</span><b>{money(c.amount)}</b><small>{c.list.length} {c.list.length === 1 ? 'payment' : 'payments'}, {sum > 0 ? Math.round((c.amount / sum) * 100) : 0}%</small>
          </button>
          {tip?.key === c.key && <div id="fh-spent-tip" role="tooltip" className={`fh-pop ${tip.right ? 'right' : ''}`}><div>
            <strong>{c.name}, {money(c.amount)}</strong>
            {c.list.slice(0, FEW).map((e: any) => <p key={e.expenseId}><span>{why(e) || 'No comment written'}<small>{date(e.date, true)}, {short(e.company)}</small></span><b>{money(e.total)}</b></p>)}
            {c.list.length > FEW && <small>and {c.list.length - FEW} more. Press to see all.</small>}
          </div></div>}
        </div>))}</div>}
      <Table id={(e) => e.expenseId} rows={shown} empty="No expenses in this period." foot={rows.length ? [now === 'ALL' ? 'Total' : `Total, ${label(now)}`, '', '', money(total(rows, 'total'))] : undefined}
        cols={[['Date', (e) => date(e.date, true)], ['Paid to and for what', (e) => <>{why(e) || 'No comment written'}<small>{label(e.category)}</small></>], ['Company', (e) => short(e.company)], ['Amount', (e) => amount(e.total), true]]} />
      <div className="fh-acts" style={{ marginTop: 14 }}>{rows.length > FEW && <Btn view sm onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</Btn>}{!setup.readOnly && <Link className="fh-link" href="/dashboard/finance-hub/expenses">Add or edit expenses</Link>}</div>
    </Card>
  );
}
