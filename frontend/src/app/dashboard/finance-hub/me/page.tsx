'use client';
import { Card, Page, Rows, Table, Tag, amount, date, money, short, useLoad } from '@/components/finance-hub/kit';

export default function MyShare() {
  const load = useLoad('me'), d = load.data;
  if (d === null) return <Page title="My profit share" filter={false}><div className="fh-empty">No profit share is linked to this login. An admin can link it in Finance settings.</div></Page>;
  return (
    <Page title="My profit share" sub={d?.name} filter={false} load={load}>
      {d && <>
        <div className="fh-grid">
          <Card className="s6"><p className="fh-sub">Profit left to withdraw</p><div className="fh-hero">{money(d.total.left || 0)}</div></Card>
          <Card className="s6"><Rows rows={[['Earned so far', d.total.earned || 0], ['Withdrawn', d.total.withdrawn || 0], ['Reimbursement due to you', d.total.reimbursementDue || 0], ['Profit made but not distributed yet, your part', d.total.waiting || 0]]} /></Card>
        </div>
        <Card title="By company"><Table id={(r) => r.companyId} rows={d.companies} cols={[['Company', (r) => short(r.company)], ['Share', (r) => `${r.percent}%`, true], ['Earned', (r) => amount(r.earned), true], ['Withdrawn', (r) => amount(r.withdrawn), true], ['Profit left', (r) => amount(r.left), true], ['Reimbursement due', (r) => amount(r.reimbursementDue), true]]} /></Card>
        <Card title="Withdrawals and reimbursements"><Table id={(r) => r.withdrawalId} rows={d.withdrawals} empty="No withdrawals yet." cols={[['Date', (r) => date(r.paidOn || r.requestedOn)], ['Company', (r) => short(r.company)], ['Type', (r) => (r.kind === 'PROFIT' ? 'Profit' : 'Reimbursement')], ['Reference', (r) => r.reference || 'None'], ['Amount', (r) => amount(r.amount), true], ['Status', (r) => <Tag s={r.status} />]]} /></Card>
      </>}
    </Page>
  );
}
