'use client';
// The list of expenses on the overview, with a category filter. The graph above shows the split.
import Link from 'next/link';
import { useState } from 'react';
import { Btn, Card, Table, amount, date, label, money, short, total, useHub } from '@/components/finance-hub/kit';

const FEW = 8;
const why = (e: any) => (e.description && e.description !== e.category && e.description !== label(e.category) ? e.description : '');

export function Spending({ data, period }: { data: any; period: string }) {
  const { setup } = useHub(), [pick, setPick] = useState('ALL'), [all, setAll] = useState(false);
  const spent = data.expenses.filter((e: any) => e.posted), sum = total(spent, 'total'), taken = total(data.taken || [], 'amount');
  const cats = [...new Set<string>(spent.map((e: any) => e.category))].map((key) => { const list = spent.filter((e: any) => e.category === key); return { key, name: label(key), list, amount: total(list, 'total') }; }).sort((a, b) => b.amount - a.amount);
  const now = cats.some((c) => c.key === pick) ? pick : 'ALL', rows = now === 'ALL' ? spent : spent.filter((e: any) => e.category === now), shown = all ? rows : rows.slice(0, FEW);
  const choose = (k: string) => { setPick(k); setAll(false); };
  return (
    <Card title="Overall expenses" sub={period} actions={<label className="fh-field"><select aria-label="Expense category" value={now} onChange={(e) => choose(e.target.value)}><option value="ALL">All categories</option>{cats.map((c) => <option key={c.key} value={c.key}>{c.name}, {money(c.amount)}</option>)}</select></label>}>
      <div className="fh-big">{money(sum)}</div>
      <p className="fh-sub">{spent.length} {spent.length === 1 ? 'expense' : 'expenses'} in {cats.length} {cats.length === 1 ? 'category' : 'categories'}.{taken > 0 && ` Profit taken by members, ${money(taken)}, is separate and not included.`}</p>
      <Table id={(e) => e.expenseId} rows={shown} empty="No expenses in this period." foot={rows.length ? [now === 'ALL' ? 'Total' : `Total, ${label(now)}`, '', '', money(total(rows, 'total'))] : undefined}
        cols={[['Date', (e) => date(e.date, true)], ['Paid to and for what', (e) => <>{why(e) || 'No comment written'}<small>{label(e.category)}</small></>], ['Company', (e) => short(e.company)], ['Amount', (e) => amount(e.total), true]]} />
      <div className="fh-acts" style={{ marginTop: 14 }}>{rows.length > FEW && <Btn view sm onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</Btn>}{!setup.readOnly && <Link className="fh-link" href="/dashboard/finance-hub/expenses">Add or edit expenses</Link>}</div>
    </Card>
  );
}
