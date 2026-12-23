'use client';
import { useEffect, useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Field, Fields, Files, NeedSetup, Note, Page, Rows, Table, Tag, amount, date, money, moneyIn, short, total, useAddMember, useDialog, useFormCompany, useHub, useLoad } from '@/components/finance-hub/kit';

const COLORS = ['var(--chart-4)', 'var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-5)'];

function Split({ d, co, after }: { d: any; co: any; after: () => void }) {
  const h = useHub(), rule = d.rules.find((r: any) => r.companyId === co.companyId), adder = useAddMember(() => { h.reload(); after(); });
  const people = h.setup.members.filter((m: any) => m.isActive), [v, setV] = useState<any>({}), [from, setFrom] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const base = (id: string) => { const l = rule?.lines.find((x: any) => (x.memberId || 'CO') === id); return rule ? l?.percent ?? 0 : id === 'CO' ? 30 : people.length === 2 ? 35 : 0; };
  useEffect(() => { setV({}); setError(''); setFrom(rule ? h.setup.today : co.startDate); }, [co.companyId, rule?.ruleId]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = [{ id: 'CO', name: 'Company' }, ...people.map((m: any) => ({ id: m.memberId, name: m.name }))].map((l) => ({ ...l, pct: Number(v[l.id] ?? base(l.id)) || 0 }));
  const sum = Math.round(lines.reduce((a, l) => a + l.pct, 0) * 1000) / 1000, profit = Math.max(0, d.positions.find((p: any) => p.companyId === co.companyId)?.toShare || 0);
  const save = async () => { setBusy(true); setError(''); try { await hubApi.co(co.companyId, 'shares', { effectiveFrom: from, shares: lines.filter((l) => l.id === 'CO' || l.pct > 0).map((l) => ({ memberId: l.id === 'CO' ? null : l.id, percent: l.pct })) }); h.toast('Split saved.'); after(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const fields: Field[] = [...lines.map((l) => ({ k: l.id, label: `${l.name} %`, type: 'number' as const })), { k: 'from', label: 'Effective from', type: 'date' }];
  return (
    <Card className="s7" title={`Profit split, ${short(co.name)}`} sub={rule ? `Now: ${rule.lines.map((l: any) => `${l.name} ${l.percent}%`).join(', ')}, from ${date(rule.effectiveFrom, true)}` : 'No split saved yet'}><div className="fh-form">
      {!h.setup.readOnly && <Fields fields={fields} v={{ ...Object.fromEntries(lines.map((l) => [l.id, v[l.id] ?? base(l.id)])), from }} set={(p) => (p.from !== undefined ? setFrom(p.from) : setV((o: any) => ({ ...o, ...p })))} />}
      <div className="fh-bar" aria-hidden>{lines.map((l, i) => l.pct > 0 && <i key={l.id} style={{ flexGrow: l.pct, background: COLORS[i % 5] }} />)}</div>
      <div className="fh-key" style={{ marginTop: 0 }}>{lines.map((l, i) => <div key={l.id}><span><i className="fh-dot" style={{ background: COLORS[i % 5] }} />{l.name}</span><b>{money(Math.round(profit * l.pct) / 100)}</b></div>)}</div>
      {error ? <Note tone="bad">{error}</Note> : sum === 100 ? <Note tone="good">Total is 100%. Distributions already made never change.</Note> : <Note tone="bad">Total is {sum}%. It must be exactly 100%.</Note>}
      {h.superAdmin ? <div className="fh-acts"><Btn pri busy={busy} disabled={sum !== 100 || !from} onClick={save}>Save new split</Btn><Btn onClick={() => adder.add(co.companyId)}>Add member</Btn></div> : !h.setup.readOnly && <p className="fh-sub">Only a Super Admin can change the split.</p>}
      {adder.node}
    </div></Card>
  );
}

export default function Profit() {
  const h = useHub(), load = useLoad('profit', { companyId: h.companyId, to: h.range.to }), after = load.reload, dlg = useDialog(after), { co, setCo, options } = useFormCompany(), d = load.data;
  const [w, setW] = useState<any>({ kind: 'PROFIT', amount: '' }), [busy, setBusy] = useState(false), [error, setError] = useState(''), [short_, setShort] = useState<any>(null);
  const people = h.setup.members.filter((m: any) => m.isActive), member = people.find((m: any) => m.memberId === w.memberId)?.memberId || people[0]?.memberId;
  const pos = d?.positions.find((p: any) => p.companyId === co?.companyId), owed = pos ? (w.kind === 'PROFIT' ? pos.memberProfit : pos.memberReimbursement)?.[member] || 0 : 0;
  const request = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { const r = await hubApi.co(co.companyId, 'withdrawals', { kind: w.kind, memberId: member, bankAccountId: moneyIn(co), amount: w.amount }); h.toast('Sent for approval.'); setShort(r.short || null); setW({ ...w, amount: '' }); after(); } catch (x: any) { setError(x.message); } finally { setBusy(false); } };
  const act = (r: any, action: string) => hubApi.co.bind(null, r.companyId, `withdrawals/${r.withdrawalId}/${action}`);
  const approve = (r: any) => { const p = d.positions.find((x: any) => x.companyId === r.companyId), over = r.kind === 'PROFIT' ? r.amount - p.free : -p.free; dlg.open({ title: `Approve ${money(r.amount)} for ${r.member}`, button: 'Approve', done: 'Approved.', fields: over > 0 ? [{ k: 'reason', label: 'Reason', type: 'area' }] : [], text: () => (over > 0 ? <Note tone="bad">This is {money(over)} more than the safe balance of {short(r.company)}.</Note> : <Note tone="good">Within the safe balance of {money(p.free)}.</Note>), run: (v) => act(r, 'approve')(v) }); };
  const pay = (r: any) => dlg.open({ title: `Pay ${money(r.amount)} to ${r.member}`, start: { date: h.setup.today }, button: 'Mark paid', done: 'Payment recorded.', fields: [{ k: 'date', label: 'Payment date', type: 'date' }, { k: 'reference', label: 'Transaction reference', optional: true }], run: (v) => act(r, 'pay')(v) });
  const share = async () => { let p: any; try { p = await hubApi.coGet(co.companyId, 'distributions/preview', { upTo: h.range.to }); } catch (e: any) { return h.toast(e.message, 'err'); }
    if (!(p.available > 0)) return h.toast('There is no profit to distribute after the holding amount.', 'err');
    dlg.open({ title: `Distribute profit, ${short(co.name)}`, start: { amount: String(p.available) }, button: 'Distribute', done: 'Profit distributed.', fields: [{ k: 'amount', label: 'Amount', type: 'number', hint: `Up to ${money(p.available)}, all profit until ${date(h.range.to, true)}, less the holding amount` }], text: (v) => <Rows rows={p.lines.map((l: any) => [`${l.name}, ${l.percent}%`, Math.round((Number(v.amount) || 0) * l.percent) / 100])} />, run: (v) => hubApi.co(co.companyId, 'distributions', { upTo: h.range.to, amount: v.amount }) }); };
  const open = d?.withdrawals.filter((r: any) => ['REQUESTED', 'APPROVED'].includes(r.status)) || [], past = d?.withdrawals.filter((r: any) => !['REQUESTED', 'APPROVED'].includes(r.status)) || [], n = d?.total;
  return (
    <Page title="Profit and members" sub={`All records up to ${date(h.range.to, true)}, cash basis`} load={load} actions={h.superAdmin && co && <Btn pri onClick={share}>Distribute profit</Btn>}>
      {!co && <NeedSetup />}
      {d && n && co && <>
        {!h.company(h.companyId)?.startDate && options.length > 1 && <div className="fh-acts"><label className="fh-field" style={{ flexDirection: 'row', alignItems: 'center' }}><span style={{ whiteSpace: 'nowrap' }}>Split and withdrawals for</span><select value={co.companyId} onChange={(e) => setCo(e.target.value)}>{options.map(([id, t]: any) => <option key={id} value={id}>{t}</option>)}</select></label></div>}
        <div className="fh-grid">
          <Card className="s5" title="How the profit was worked out"><Rows rows={[['Collected income, without GST', n.income], ['Paid expenses', -n.expense], ['Already distributed', -n.distributed], d.company.held > 0 && ['Hold, not shared', -d.company.held]]} /><p className="fh-sub" style={{ marginTop: 14, fontWeight: 600 }}>Distributable profit</p><div className={`fh-big ${d.company.toShare < 0 ? 'fh-neg' : ''}`}>{money(d.company.toShare)}</div><p className="fh-sub">{d.company.toShare < 0 ? 'A loss carries forward to the next distribution' : 'Before income tax'}</p></Card>
          <Split d={d} co={co} after={after} />
        </div>
        <Card title="Member accounts"><Table id={(m) => m.memberId || 'CO'} rows={[...d.members, { name: 'Company', ...d.company, withdrawn: 0, left: d.company.earned, reimbursed: 0, reimbursementDue: 0 }]} foot={['Total', money(total([...d.members, d.company], 'earned')), money(total([...d.members, d.company], 'waiting')), money(total(d.members, 'withdrawn')), money(total([...d.members, { left: d.company.earned }], 'left')), money(total(d.members, 'reimbursed')), money(total(d.members, 'reimbursementDue')), '']} cols={[['Member', (m) => { const x = h.setup.members.find((y: any) => y.memberId === m.memberId), info = [x?.phone, x?.email].filter(Boolean).join(', '); return <>{m.name}{info && <small>{info}</small>}</>; }], ['Earned', (m) => amount(m.earned), true], ['Not distributed yet', (m) => amount(m.waiting), true], ['Withdrawn', (m) => amount(m.withdrawn), true], ['Profit left', (m) => amount(m.left), true], ['Reimbursed', (m) => amount(m.reimbursed), true], ['Reimbursement due', (m) => amount(m.reimbursementDue), true], ['Last withdrawal', (m) => date(m.lastWithdrawal) || 'None']]} /></Card>
        <div className="fh-grid">
          <Card className={h.setup.readOnly ? '' : 's7'} title="Withdrawal requests" sub="Checked against profit left and the safe balance">{!open.length && <div className="fh-empty">No open requests.</div>}{open.map((r: any) => <div key={r.withdrawalId} className="fh-head" style={{ alignItems: 'center', borderTop: '1px solid var(--border)', padding: '14px 0' }}><div><b style={{ fontSize: 16 }}>{r.member}, {money(r.amount)}</b> <Tag s={r.status} /><p className="fh-sub">{r.kind === 'PROFIT' ? 'Profit' : 'Reimbursement'} from {short(r.company)}</p>{r.reason && <p className="fh-sub">Approved because: {r.reason}</p>}</div><div className="fh-acts">{r.status === 'REQUESTED' ? <Btn pri onClick={() => approve(r)}>Approve</Btn> : <Btn pri onClick={() => pay(r)}>Mark paid</Btn>}<Btn onClick={() => dlg.undo('Reject this request', (reason) => act(r, 'reject')({ reason }))}>Reject</Btn></div></div>)}</Card>
          {!h.setup.readOnly && <Card className="s5" title="Request a withdrawal"><form className="fh-form" onSubmit={request}>
            <Fields v={{ ...w, companyId: co.companyId, memberId: member }} set={(p) => (p.companyId ? setCo(p.companyId) : setW((o: any) => ({ ...o, ...p })))} fields={[{ k: 'companyId', label: 'Company', type: 'select', options }, { k: 'memberId', label: 'Member', type: 'select', options: people.map((m: any) => [m.memberId, m.name]) }, { k: 'kind', label: 'Type', type: 'select', options: [['PROFIT', 'Profit'], ['REIMBURSEMENT', 'Reimbursement']] }, { k: 'amount', label: 'Amount', type: 'number' }]} />
            <Rows rows={[[w.kind === 'PROFIT' ? 'Profit left' : 'Reimbursement due', owed], ['Safe to withdraw', Math.max(0, pos?.free || 0)]]} />
            {error && <Note tone="bad">{error}</Note>}{short_ && <Note tone="warn">Sent, but it is {money(short_)} more than the safe balance. The approver must give a reason.</Note>}
            <div><Btn pri type="submit" busy={busy} disabled={!(Number(w.amount) > 0) || !member}>Send for approval</Btn></div></form></Card>}
        </div>
        <Card title="Settlement history"><Table id={(r) => r.withdrawalId} rows={past} empty="No withdrawals yet." cols={[['Date', (r) => date(r.paidOn || r.requestedOn)], ['Member', (r) => r.member], ['Type', (r) => (r.kind === 'PROFIT' ? 'Profit' : 'Reimbursement')], ['Company', (r) => short(r.company)], ['Reference', (r) => r.reference || 'None'], ['Amount', (r) => amount(r.amount), true], ['Status', (r) => <Tag s={r.status} />], ['Proof', (r) => r.status === 'PAID' && <Files cid={r.companyId} type="WITHDRAWAL" id={r.withdrawalId} />], ['', (r) => r.status === 'PAID' && h.superAdmin && <Btn sm onClick={() => dlg.undo('Reverse this payment', (reason) => act(r, 'reverse')({ reason }))}>Reverse</Btn>]]} /></Card>
        <Card title="Distributions"><Table id={(x) => x.distributionId} rows={d.distributions} empty="No profit has been distributed yet." cols={[['Profit up to', (x) => date(x.upTo, true)], ['Company', (x) => short(x.company)], ['Shares', (x) => x.lines.map((l: any) => `${l.name} ${money(l.amount)} (${l.percent}%)`).join(', ')], ['Amount', (x) => amount(x.amount), true], ['Status', (x) => <Tag s={x.status} />], ['', (x) => x.status === 'FINAL' && h.superAdmin && x === d.distributions.find((y: any) => y.companyId === x.companyId && y.status === 'FINAL') && <Btn sm onClick={() => dlg.undo('Reverse this distribution', (reason) => hubApi.co(x.companyId, `distributions/${x.distributionId}/reverse`, { reason }))}>Reverse</Btn>]]} /></Card>
      </>}
      {dlg.node}
    </Page>
  );
}
