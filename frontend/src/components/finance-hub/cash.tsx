'use client';
// The money in the bank and how much of it is free to use. With all companies chosen it is one
// sum: everything received, less all expenses and profit taken. Only the amount to hold is each company's own.
import Link from 'next/link';
import { Card, Note, Rows, Table, amount, date, money, short, useHub } from '@/components/finance-hub/kit';

const r2 = (n: number) => Math.round(n * 100) / 100;
const add0 = (rows: any[], f: (x: any) => number) => r2(rows.reduce((a, x) => a + (f(x) || 0), 0));

// All of it worked out in one place, for the card below and for the graphs
export function useMoney(companies: any[], members: any[], company: any) {
  const h = useHub(), list = companies.filter((c) => c.startDate), both = list.length > 1;
  const add = (f: (c: any) => number) => list.reduce((a, c) => a + Math.round((f(c) || 0) * 100), 0) / 100, moved = (k: string) => add((c) => c.cash?.[k]);

  // GST credit of one company cannot pay the GST of another
  const bank = add((c) => c.now.bank), gst = add((c) => Math.max(0, c.now.gstDue)), bills = add((c) => c.now.payable), owed = add((c) => c.now.reimbursements), hold = add((c) => c.now.reserve);
  const free = r2(bank - gst - bills - owed - hold);

  // Profit is also one sum, so a loss in one company comes off the profit of the other
  const income = add((c) => c.now.income), spent = add((c) => c.now.expense), profit = r2(income - spent), toShare = add((c) => c.now.distributable);
  const pct = (c: any, id: string | null) => h.company(c?.companyId)?.shares.find((s: any) => (s.memberId || null) === id)?.percent || 0;
  const people = members.filter((m) => m.isActive || m.withdrawn || m.earned), same = [null, ...people.map((m) => m.memberId)].every((id) => list.every((c) => pct(c, id) === pct(list[0], id)));
  const part = (id: string | null, waiting: number) => (same ? r2(Math.max(0, toShare) * pct(list[0], id) / 100) : waiting);
  const shares = people.map((m) => { const share = r2(m.earned + part(m.memberId, m.waiting)); return { id: m.memberId, name: m.name, pct: same ? `${pct(list[0], m.memberId)}%` : '', share, taken: m.withdrawn, left: r2(share - m.withdrawn) }; }).filter((m) => m.share || m.taken);

  // Whatever the members do not get is the company's, and so is a loss
  const all = r2(toShare + (company?.earned || 0) + add0(people, (m) => m.earned)), out = add0(people, (m) => m.withdrawn), own = r2(all - add0(shares, (m) => m.share));
  const everyone = [...shares, { id: 'company', name: 'Company', pct: same ? `${r2(100 - add0(people, (m) => pct(list[0], m.memberId)))}%` : '', share: own, taken: 0, left: own }];
  const give = everyone.filter((m) => m.left > 0), back = everyone.filter((m) => m.left < 0);
  const inHand = r2(bank - gst - bills - owed);
  return { h, list, both, moved, bank, gst, bills, owed, hold, free, income, spent, profit, all, out, everyone, give, back, inHand };
}

export function Cash({ companies, members, company, to }: { companies: any[]; members: any[]; company: any; to: string }) {
  const { h, list, both, moved, bank, gst, bills, owed, free, income, spent, profit, all, out, everyone, give, back, inHand } = useMoney(companies, members, company);
  if (!list.length) return null;
  return (
    <Card title="Money in the bank and free to use" sub={`${both ? `${list.map((c) => short(c.name)).join(' and ')} together, as` : 'As'} on ${date(to, true)}`}>
      <div className="fh-grid">
        <div className="fh-cash s6">
          <h2>Bank money</h2>
          <Rows rows={[['Payments received', moved('RECEIPT')], ...(both ? list.map((c) => [<small key={c.companyId}>{short(c.name)}</small>, <small key="v">{money(c.cash?.RECEIPT || 0)}</small>]) : []),
            moved('OPENING') !== 0 && ['Money not in these entries', moved('OPENING')], ['Expenses', moved('EXPENSE')], ['Profit taken by members', moved('WITHDRAWAL')], moved('GST_PAYMENT') !== 0 && ['GST paid', moved('GST_PAYMENT')], moved('OTHER') !== 0 && ['Other entries', moved('OTHER')],
            ['Balance from these entries', bank, true]]} />
        </div>
        <div className="fh-cash s6">
          <h2>Free to use</h2>
          <Rows rows={[['Balance from these entries', bank], gst > 0 && ['GST to be paid', -gst], bills > 0 && ['Bills to be paid', -bills], owed > 0 && ['To be paid back to members', -owed],
            ...list.filter((c) => c.now.reserve > 0).map((c) => [`Holding amount${both ? `, ${short(c.name)}` : ''}`, -c.now.reserve])]} />
          <div className="fh-free"><span>Free to use</span><b style={{ color: free > 0 ? 'var(--success-ink)' : 'var(--danger-ink)' }}>{money(Math.max(0, free))}</b></div>
          {free < 0 && <Note tone="warn">{money(-free)} short of the GST and holding amounts to be kept aside.</Note>}
          <p className="fh-sub" style={{ marginTop: 10 }}>Worked out from the entries here, so the money in the bank can be different.{!h.setup.readOnly && <> Change the holding amount in <Link className="fh-link" href="/dashboard/finance-hub/settings">Finance settings</Link>, under Minimum reserve.</>}</p>
        </div>
        <div className="fh-cash">
          <h2>Profit{both && ', both companies together'.replace('both', list.length > 2 ? 'all' : 'both')}</h2>
          <Rows rows={[['Payments received and TDS, without GST', income], ['Expenses', -spent], ['Profit', profit, true]]} />
          <Table id={(m) => m.id} rows={everyone} foot={['Total', money(all), money(out)]} cols={[['Whose', (m) => <>{m.name}{m.pct && <small>{m.pct} of the profit</small>}</>], ['Share', (m) => amount(m.share), true], ['Already taken', (m) => amount(m.taken), true]]} />
          <h2 style={{ marginTop: 20 }}>Still to be given</h2>
          <Rows rows={[...give.map((m) => [`To give to ${m.id === 'company' ? 'the company' : m.name}`, m.left]), give.length > 1 && ['Total to give', add0(give, (m) => m.left), true], ...back.map((m) => [m.id === 'company' ? 'The company is in loss' : `${m.name} has taken extra, to give back`, m.left]), ['Money there is now, after GST and bills', inHand, true]]} />
        </div>
      </div>
    </Card>
  );
}
