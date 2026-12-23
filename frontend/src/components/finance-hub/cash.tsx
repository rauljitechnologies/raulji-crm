'use client';
// The money in the bank and how much of it is free to use. With all companies chosen it is one
// sum: everything received, less all expenses and profit taken. Only the amount to hold is each company's own.
import Link from 'next/link';
import { hubApi } from '@/lib/api';
import { Btn, Card, Note, Rows, Table, amount, date, money, short, useDialog, useHub } from '@/components/finance-hub/kit';

const r2 = (n: number) => Math.round(n * 100) / 100;

export function Cash({ companies, members, invoices, to, after }: { companies: any[]; members: any[]; invoices: any[]; to: string; after: () => void }) {
  const h = useHub(), dlg = useDialog(after), list = companies.filter((c) => c.startDate), both = list.length > 1;
  const add = (f: (c: any) => number) => list.reduce((a, c) => a + Math.round((f(c) || 0) * 100), 0) / 100, moved = (k: string) => add((c) => c.cash?.[k]);
  // One button and one popup for every company; a box left empty changes nothing
  const typed = (v: any) => list.filter((c) => String(v[c.companyId] ?? '').trim() !== '');
  const setBalance = () => dlg.open({ title: 'Enter bank balance', done: 'Bank balance saved.', button: 'Save balance',
    start: Object.fromEntries(list.map((c) => [c.companyId, c.balanceSetOn && c.now.bank >= 0 && to === h.setup.today ? String(c.now.bank) : ''])),
    fields: list.map((c) => ({ k: c.companyId, label: both ? short(c.name) : 'Money in the bank today', type: 'number' as const, optional: true, placeholder: 'Balance today' })),
    text: (v) => <>{both && <Rows rows={[['Total in the bank', r2(typed(v).reduce((a, c) => a + (Number(v[c.companyId]) || 0), 0)), true]]} />}<Note>Copy today&apos;s balance from the bank app. Enter every payment and expense up to today first.</Note></>,
    run: async (v: any) => { const set = typed(v); if (!set.length) throw new Error('Enter the bank balance.'); for (const c of set) await hubApi.co(c.companyId, 'bank-balance', { balance: v[c.companyId] }, 'PUT'); } });
  if (!list.length) return null;

  // The invoices whose payments make up the money received
  const came = (c: any) => invoices.filter((i) => i.posted && i.companyId === c.companyId).map((i) => ({ number: i.number, client: i.client, got: i.receipts.filter((x: any) => x.status === 'POSTED' && x.date <= to).reduce((a: number, x: any) => a + x.bankAmount, 0) })).filter((x) => x.got > 0);
  const small = (k: string, l: string, v: number) => [<small key={k}>{l}</small>, <small key="v">{money(v)}</small>];
  // GST credit of one company cannot pay the GST of another
  const bank = add((c) => c.now.bank), gst = add((c) => Math.max(0, c.now.gstDue)), bills = add((c) => c.now.payable), owed = add((c) => c.now.reimbursements), hold = add((c) => c.now.reserve);
  const free = r2(bank - gst - bills - owed - hold), missing = list.filter((c) => !c.balanceSetOn);

  // Profit is also one sum, so a loss in one company comes off the profit of the other
  const income = add((c) => c.now.income), spent = add((c) => c.now.expense), profit = r2(income - spent), toShare = add((c) => c.now.distributable);
  const pct = (c: any, id: string | null) => h.company(c.companyId)?.shares.find((s: any) => (s.memberId || null) === id)?.percent || 0;
  const people = members.filter((m) => m.isActive || m.withdrawn || m.earned), same = [null, ...people.map((m) => m.memberId)].every((id) => list.every((c) => pct(c, id) === pct(list[0], id)));
  const part = (id: string | null, waiting: number) => (same ? r2(Math.max(0, toShare) * pct(list[0], id) / 100) : waiting);
  const shares = people.map((m) => { const share = r2(m.earned + part(m.memberId, m.waiting)); return { id: m.memberId, name: m.name, pct: same ? `${pct(list[0], m.memberId)}%` : '', share, taken: m.withdrawn, left: r2(share - m.withdrawn) }; }).filter((m) => m.share || m.taken);

  return (
    <Card title="Money in the bank and free to use" sub={`${both ? `${list.map((c) => short(c.name)).join(' and ')} together, as` : 'As'} on ${date(to, true)}`}
      actions={h.superAdmin && <Btn pri onClick={setBalance}>{missing.length ? 'Enter' : 'Update'} bank balance</Btn>}>
      <div className="fh-grid">
        <div className="fh-cash s6">
          <h2>Bank money</h2>
          <Rows rows={[['Payments received', moved('RECEIPT')], ...list.flatMap((c) => [...(both ? [[<b key={c.companyId}>{short(c.name)}</b>, c.cash?.RECEIPT || 0]] : []), ...came(c).map((x: any) => small(x.number, `${x.number}, ${x.client}`, x.got))]),
            moved('OPENING') !== 0 && ['Money not in these entries', moved('OPENING')], ['Expenses', moved('EXPENSE')], ['Profit taken by members', moved('WITHDRAWAL')], moved('GST_PAYMENT') !== 0 && ['GST paid', moved('GST_PAYMENT')], moved('OTHER') !== 0 && ['Other entries', moved('OTHER')],
            [missing.length ? 'Balance from these entries' : 'In the bank', bank, true]]} />
        </div>
        <div className="fh-cash s6">
          <h2>Free to use</h2>
          <Rows rows={[[missing.length ? 'Balance from these entries' : 'In the bank', bank], gst > 0 && ['GST to be paid', -gst], bills > 0 && ['Bills to be paid', -bills], owed > 0 && ['To be paid back to members', -owed],
            ...list.filter((c) => c.now.reserve > 0).map((c) => [`Holding amount${both ? `, ${short(c.name)}` : ''}`, -c.now.reserve])]} />
          <div className="fh-free"><span>Free to use</span><b style={{ color: free > 0 ? 'var(--success-ink)' : 'var(--danger-ink)' }}>{money(Math.max(0, free))}</b></div>
          {free < 0 && <Note tone="warn">{money(-free)} short of the GST and holding amounts to be kept aside.</Note>}
          <p className="fh-sub" style={{ marginTop: 10 }}>{missing.length ? `Worked out from the entries here. The real bank balance of ${missing.map((c) => short(c.name)).join(' and ')} is not entered yet, so the money in the bank can be different.` : `Real bank balance entered on ${date(list.map((c) => c.balanceSetOn).sort()[0], true)}, with every entry since then.`} Change the holding amount in <Link className="fh-link" href="/dashboard/finance-hub/settings">Finance settings</Link>, under Minimum reserve.</p>
        </div>
        <div className="fh-cash">
          <h2>Profit{both && ', both companies together'.replace('both', list.length > 2 ? 'all' : 'both')}</h2>
          <Rows rows={[['Payments received and TDS, without GST', income], ['Expenses', -spent], ['Profit', profit, true]]} />
          {!!shares.length && <Table id={(m) => m.id} rows={shares} cols={[['Member', (m) => <>{m.name}{m.pct && <small>{m.pct} of the profit</small>}</>], ['Share', (m) => amount(m.share), true], ['Already taken', (m) => amount(m.taken), true], ['Left to take', (m) => <>{amount(m.left)}{m.left < 0 && <small>Taken more than the share</small>}</>, true]]} />}
        </div>
      </div>
      {dlg.node}
    </Card>
  );
}
