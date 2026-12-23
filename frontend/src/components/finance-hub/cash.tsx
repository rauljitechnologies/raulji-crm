'use client';
// What each company has in the bank, and how much of it is free to use
import Link from 'next/link';
import { hubApi } from '@/lib/api';
import { Btn, Card, Note, Rows, date, money, short, useDialog, useHub } from '@/components/finance-hub/kit';

export function Cash({ companies, invoices, to, after }: { companies: any[]; invoices: any[]; to: string; after: () => void }) {
  const h = useHub(), dlg = useDialog(after), list = companies.filter((c) => c.startDate), sound = list.every((c) => c.now.bank >= 0);
  const add = (f: (c: any) => number) => list.reduce((a, c) => a + Math.round(f(c) * 100), 0) / 100, free = (c: any) => Math.max(0, c.now.free);
  const setBalance = (c: any) => dlg.open({ title: `Bank balance, ${short(c.name)}`, done: 'Bank balance saved.', button: 'Save balance', start: { balance: c.now.bank > 0 && to === h.setup.today ? c.now.bank : '' },
    fields: [{ k: 'balance', label: 'Money in the bank today', type: 'number', hint: 'Copy it from the bank app or passbook. Add cash in hand if you keep any.' }],
    text: () => <Note>Enter every payment and expense up to today first. From here on, each new payment adds to this balance, and each expense or profit taken reduces it.</Note>,
    run: (x: any) => hubApi.co(c.companyId, 'bank-balance', { balance: x.balance }, 'PUT') });
  // The invoices whose payments make up the money received
  const came = (c: any) => invoices.filter((i) => i.posted && i.companyId === c.companyId).map((i) => ({ number: i.number, client: i.client, got: i.receipts.filter((x: any) => x.status === 'POSTED' && x.date <= to).reduce((a: number, x: any) => a + x.bankAmount, 0) })).filter((x) => x.got > 0);
  if (!list.length) return null;
  return (
    <Card title="Money in the bank and free to use" sub={`As on ${date(to, true)}`}>
      {list.length > 1 && sound && <div className="fh-kpis" style={{ marginBottom: 18 }}><div className="fh-kpi"><span>In the bank, all companies</span><b>{money(add((c) => c.now.bank))}</b></div><div className="fh-kpi"><span>Free to use, all companies</span><b style={{ color: 'var(--success-ink)' }}>{money(add(free))}</b></div></div>}
      <div className="fh-grid">{list.map((c) => { const n = c.now, m = c.cash || {}, bad = n.bank < 0; return (
        <div key={c.companyId} className={`fh-cash ${list.length > 1 ? 's6' : ''}`}>
          <div className="fh-head"><h2>{short(c.name)}</h2>{h.superAdmin && <Btn sm onClick={() => setBalance(c)}>{c.balanceSetOn ? 'Update bank balance' : 'Enter bank balance'}</Btn>}</div>
          <Rows rows={[['Payments received', m.RECEIPT || 0], ...came(c).map((x: any) => [<small key={x.number}>{x.number}, {x.client}</small>, <small key="v">{money(x.got)}</small>]), m.OPENING && ['Money not in these entries', m.OPENING], ['Expenses', m.EXPENSE || 0], ['Profit taken by members', m.WITHDRAWAL || 0], m.GST_PAYMENT && ['GST paid', m.GST_PAYMENT], m.OTHER && ['Other entries', m.OTHER],
            [bad ? 'Balance from these entries' : 'In the bank', n.bank, true], n.gstDue > 0 && ['GST to be paid', -n.gstDue], n.payable > 0 && ['Bills to be paid', -n.payable], n.reimbursements > 0 && ['To be paid back to members', -n.reimbursements], n.reserve > 0 && ['Minimum reserve to keep', -n.reserve]]} />
          <div className="fh-free"><span>Free to use</span><b style={{ color: n.free > 0 ? 'var(--success-ink)' : 'var(--danger-ink)' }}>{bad ? 'Not known yet' : money(free(c))}</b></div>
          {bad ? <Note tone="warn">{money(-n.bank)} more has gone out than the payments entered here. A bank balance cannot be below zero like this, so some money received is missing. {h.superAdmin ? 'Enter the real bank balance, or assign the missing invoices to Finance.' : 'Ask a Super Admin to enter the real bank balance.'}</Note>
            : n.free < 0 && <Note tone="warn">{money(-n.free)} short of what has to be kept aside.</Note>}
          <p className="fh-sub" style={{ marginTop: 10 }}>{c.balanceSetOn ? `Real bank balance entered on ${date(c.balanceSetOn, true)}, with every entry since then.` : 'Worked out only from the entries here: payments received, less expenses, GST paid and profit taken. The real bank balance is not entered yet.'}</p>
        </div>); })}</div>
      <p className="fh-sub" style={{ marginTop: 14 }}>The minimum reserve is set in <Link className="fh-link" href="/dashboard/finance-hub/settings">Finance settings</Link>.</p>
      {dlg.node}
    </Card>
  );
}
