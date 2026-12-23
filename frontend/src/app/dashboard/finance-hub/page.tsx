'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Btn, Card, Note, Page, Rows, Seg, Table, Tag, amount, date, money, month, short, total, useHub, useLoad } from '@/components/finance-hub/kit';

const ROOT = '/dashboard/finance-hub';
const KIND: Record<string, string> = { OPENING: 'Opening balance', RECEIPT: 'Client payment', EXPENSE: 'Expense', EXPENSE_PAYMENT: 'Bill paid', ENTRY: 'Custom entry', ENTRY_PAYMENT: 'Custom entry', GST_PAYMENT: 'GST payment', WITHDRAWAL: 'Paid to member', TRANSFER: 'Transfer' };

function Chart({ months, accrual }: { months: any[]; accrual: boolean }) {
  const [on, setOn] = useState<string | null>(null), [table, setTable] = useState(false);
  const rows = months.map((m) => ({ month: m.month, income: accrual ? m.billed : m.income, expense: accrual ? m.incurred : m.expense }));
  const top = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense])), unit = 10 ** Math.floor(Math.log10(top)), max = [1, 2, 4, 5, 10].map((x) => x * unit).find((x) => x >= top)!;
  const tick = (n: number) => (n >= 1e7 ? `${n / 1e7}Cr` : n >= 1e5 ? `${n / 1e5}L` : n >= 1000 ? `${n / 1000}K` : String(n)), cur = rows.find((r) => r.month === on) || rows[rows.length - 1];
  return (
    <Card className="s8" title="Income and expenses by month" sub={accrual ? 'Billed income and all bills, without GST' : 'Collected income and paid expenses, without GST'} actions={<Btn onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</Btn>}>
      {table ? <Table id={(r) => r.month} rows={rows} cols={[['Month', (r) => month(r.month, true)], ['Income', (r) => amount(r.income), true], ['Expenses', (r) => amount(r.expense), true], ['Profit', (r) => amount(r.income - r.expense), true]]} foot={['Total', money(total(rows, 'income')), money(total(rows, 'expense')), money(total(rows, 'income') - total(rows, 'expense'))]} /> : <>
        <div className="fh-acts" style={{ gap: 18, marginBottom: 14, fontSize: 13 }} aria-live="polite">
          <span className="flex items-center gap-2"><i className="fh-dot" style={{ background: 'var(--chart-1)' }} />Income</span><span className="flex items-center gap-2"><i className="fh-dot" style={{ background: 'var(--chart-3)' }} />Expenses</span>
          {cur && <b>{month(cur.month)}: {money(cur.income)} in, {money(cur.expense)} out</b>}
        </div>
        <div className="fh-plot"><div className="fh-axis" aria-hidden><span>{tick(max)}</span><span>{tick(max / 2)}</span><span>0</span></div>
          <div className="fh-cols" onMouseLeave={() => setOn(null)}>{rows.map((r) => <button type="button" key={r.month} className={`fh-col ${cur?.month === r.month ? 'on' : ''}`} onMouseEnter={() => setOn(r.month)} onFocus={() => setOn(r.month)} aria-label={`${month(r.month, true)}: income ${money(r.income)}, expenses ${money(r.expense)}`}>
            <span><i style={{ height: `${Math.max(0, r.income) / max * 100}%`, background: 'var(--chart-1)' }} /><i style={{ height: `${Math.max(0, r.expense) / max * 100}%`, background: 'var(--chart-3)' }} /></span><em>{month(r.month)}</em></button>)}</div></div></>}
    </Card>
  );
}

export default function Overview() {
  const h = useHub(), load = useLoad('overview', h.filter), [basis, setBasis] = useState<string>(h.company(h.companyId)?.basis || 'CASH');
  const d = load.data, n = d?.total?.now, p = d?.total?.period, accrual = basis === 'ACCRUAL';
  const actions = <><Link className="fh-btn" href={`${ROOT}/expenses`}>Add expense</Link><Link className="fh-btn pri" href={`${ROOT}/invoices/new`}>Create invoice</Link></>;
  if (!h.active.length) return <Page title="Finance overview" filter={false}><Card title="Set up the accounts first"><p style={{ maxWidth: 560, lineHeight: 1.6 }}>Choose the date the accounts start from and enter each bank balance on that date. Everything on this page is worked out from there.</p><p style={{ marginTop: 16 }}><Link className="fh-btn pri" href={`${ROOT}/settings`}>Open finance settings</Link></p></Card></Page>;
  // One company's spare money cannot cover another company's shortage, so each is counted on its own
  const cos = d?.companies.filter((c: any) => c.startDate) || [], safe = cos.reduce((a: number, c: any) => a + Math.max(0, Math.round(c.now.free * 100)), 0) / 100, low = cos.filter((c: any) => c.now.free < 0);
  const parts = n ? [['Safe to withdraw', safe, 'var(--chart-1)'], ['Minimum reserve', cos.reduce((a: number, c: any) => a + c.now.reserve, 0), 'var(--chart-4)'], ['GST to pay', cos.reduce((a: number, c: any) => a + Math.max(0, c.now.gstDue), 0), 'var(--chart-3)'], ['Pending bills', n.payable, 'var(--chart-2)'], ['Owed to members', n.reimbursements, '#8A94A6']] as [string, number, string][] : [];
  const income = p ? (accrual ? p.income + p.incomePending : p.income) : 0, expense = p ? (accrual ? p.expense + p.expensePending : p.expense) : 0;
  const share = d && [{ name: 'Company', ...d.company, withdrawn: 0 }, ...d.members.filter((m: any) => m.isActive || m.earned)];
  return (
    <Page title="Finance overview" sub={`${date(h.range.from, true)} to ${date(h.range.to, true)}`} actions={actions} load={load} extra={<Seg label="Basis" value={basis} onChange={setBasis} options={[['CASH', 'Cash basis'], ['ACCRUAL', 'Accrual basis']]} />}>
      {n && <>
        <Card>
          <div className="fh-head" style={{ alignItems: 'flex-end' }}><div><span className="fh-sub" style={{ fontWeight: 600 }}>Safe to withdraw{h.range.to === h.setup.today ? ' now' : `, ${date(h.range.to, true)}`}</span><div className="fh-hero">{money(safe)}</div></div><p style={{ maxWidth: 420, color: 'var(--text-2)', lineHeight: 1.5 }}>Bank balance is <b style={{ color: 'var(--text)' }}>{money(n.bank)}</b>. The rest is held for the reserve, tax and money already owed.</p></div>
          <div className="fh-bar" aria-hidden style={{ marginTop: 18 }}>{parts.filter((x) => x[1] > 0).map(([l, v, c]) => <i key={l} style={{ flexGrow: v, background: c }} />)}</div>
          <div className="fh-key">{parts.map(([l, v, c]) => <div key={l}><span><i className="fh-dot" style={{ background: c }} />{l}</span><b>{money(v)}</b></div>)}</div>
        </Card>
        {low.map((c: any) => <Note key={c.companyId} tone="warn"><b>{short(c.name)} is {money(-c.now.free)} below its safe limit.</b> Money leaving this company needs care. <Link href={`${ROOT}/bank`}>See bank accounts</Link></Note>)}
        {d.waiting.invoices + d.waiting.expenses > 0 && <Note tone="warn"><b>{d.waiting.invoices} invoices and {d.waiting.expenses} expenses from the CRM are not in these figures yet.</b> Add them from <Link href={`${ROOT}/invoices`}>Income &amp; invoices</Link> and <Link href={`${ROOT}/expenses`}>Expenses</Link>.</Note>}
        <div className="fh-kpis">{[['Income, without GST', income, accrual ? 'Billed' : 'Collected'], ['Expenses', expense, accrual ? 'Paid and pending' : 'Paid'], ['Net profit', accrual ? p.accrualProfit : p.cashProfit, 'Income less expenses'], ['Outstanding from clients', n.receivable, 'Including GST']].map(([l, v, s]) => <div key={l as string} className="fh-card fh-kpi"><span>{l}</span><b className={(v as number) < 0 ? 'fh-neg' : ''}>{money(v)}</b><small>{s}</small></div>)}</div>
        <div className="fh-grid">
          <Chart months={d.months} accrual={accrual} />
          <Card className="s4" title="Profit share" sub="Distributed profit, and how much is withdrawn">
            {share.map((m: any) => <div key={m.memberId || 'co'} style={{ marginBottom: 14 }}><div className="flex justify-between"><b style={{ fontWeight: 600 }}>{m.name}</b><b>{money(m.earned)}</b></div><div className="fh-meter"><i style={{ width: `${m.earned > 0 ? Math.min(100, m.withdrawn / m.earned * 100) : 0}%` }} /></div><small style={{ color: 'var(--text-2)' }}>{m.memberId ? `${money(m.withdrawn)} withdrawn, ${money(m.left)} left` : 'Kept in the company'}{m.waiting > 0 ? `. ${money(m.waiting)} more once distributed` : ''}</small></div>)}
            <Rows rows={[['Pending withdrawals', d.pendingWithdrawals], ['Not distributed yet', n.distributable]]} />
            <p style={{ marginTop: 12 }}><Link className="fh-btn" href={`${ROOT}/profit`}>Open profit &amp; members</Link></p>
          </Card>
          <Card className="s4" title="Billing"><Rows rows={[['Total billed, with GST', d.billing.billed], ['Received in bank', d.billing.received], ['Outstanding', n.receivable], ['Charges, discounts, deductions', d.billing.deductions]]} /></Card>
          <Card className="s4" title="GST" sub="Never counted as income"><Rows rows={[['GST collected', d.billing.gstCollected], ['Input credit', p.gstInput], ['GST paid', p.gstPaid], [n.gstDue < 0 ? 'Credit carried forward' : 'GST payable now', Math.abs(n.gstDue), true]]} /></Card>
          <Card className="s4" title="TDS" sub="A tax credit, not an expense"><Rows rows={[['Deducted by clients', d.tds.deducted], ['Verified', d.tds.verified], ['Certificate pending', d.tds.pending], ['TDS receivable', n.tdsReceivable, true]]} /></Card>
          <Card className="s6" title="Company performance"><Table id={(c) => c.companyId} rows={cos} cols={[['Company', (c) => short(c.name)], ['Income', (c) => amount(accrual ? c.period.income + c.period.incomePending : c.period.income), true], ['Expenses', (c) => amount(accrual ? c.period.expense + c.period.expensePending : c.period.expense), true], ['Profit', (c) => amount(accrual ? c.period.accrualProfit : c.period.cashProfit), true]]} foot={['Total', money(income), money(expense), money(accrual ? p.accrualProfit : p.cashProfit)]} /></Card>
          <Card className="s6" title="Needs attention"><Table id={(a) => a.kind + a.label} rows={d.attention} empty="Nothing is waiting." cols={[['Item', (a) => a.label], ['Due', (a) => (a.kind === 'OVERDUE' ? <Tag s="OVERDUE" /> : date(a.due) || 'Now')], ['Amount', (a) => amount(a.amount), true]]} /></Card>
          <Card title="Recent transactions"><Table id={(j) => j.journalId} rows={d.recent} cols={[['Date', (j) => date(j.date)], ['Type', (j) => `${KIND[j.kind] || j.kind}${j.reversal ? ', reversed' : ''}`], ['Details', (j) => j.memo || ''], ['Company', (j) => short(j.company)], ['Account', (j) => j.account], ['Amount', (j) => amount(j.amount), true]]} /></Card>
        </div>
      </>}
    </Page>
  );
}
