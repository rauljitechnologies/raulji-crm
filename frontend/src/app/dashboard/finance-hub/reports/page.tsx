'use client';
import { useState } from 'react';
import { hubApi } from '@/lib/api';
import { Btn, Card, Page, Table, amount, date, label, money, month, saveBlob, short, useHub, useLoad } from '@/components/finance-hub/kit';

export default function Reports() {
  const h = useHub(), list = useLoad('reports'), [key, setKey] = useState('profit-loss'), [category, setCategory] = useState(''), [memberId, setMember] = useState(''), [busy, setBusy] = useState('');
  const uses = list.data?.find((r: any) => r.key === key)?.filters || [], q = { ...h.filter, category: uses.includes('category') ? category : '', memberId: uses.includes('member') ? memberId : '' }, load = useLoad(`reports/${key}`, q), r = load.data?.key === key ? load.data : null;
  const save = async (format: string) => { setBusy(format); try { saveBlob(await hubApi.reportFile(key, { ...q, format }), `${key}_${h.range.from}_${h.range.to}.${format}`); } catch (e: any) { h.toast(e.message, 'err'); } finally { setBusy(''); } };
  const cats = [...new Set(h.setup.companies.flatMap((c: any) => c.categories.EXPENSE.map((x: any) => x.name)))] as string[];
  const cell = (c: any) => (row: any) => { const v = row[c.key]; return v === null || v === undefined || v === '' ? '' : c.type === 'money' ? amount(v) : c.type === 'date' ? date(v, true) : c.key === 'month' ? month(v, true) : c.key === 'company' ? short(v) : c.type === 'number' ? v : ['status', 'tdsStatus', 'category'].includes(c.key) ? label(v) : String(v); };
  return (
    <Page title="Reports" sub="Fourteen reports, each with the same filters" load={list}>
      <div className="fh-grid">
        <Card className="s3" title="Choose a report"><div className="fh-list">{list.data?.map((x: any) => <button type="button" key={x.key} aria-pressed={x.key === key} onClick={() => setKey(x.key)}>{x.title}</button>)}</div></Card>
        <Card className="s9" title={r?.title || 'Report'} sub={r && `${date(r.range.from, true)} to ${date(r.range.to, true)}, ${r.company}${r.note ? `. ${r.note}` : ''}`} actions={r && [['pdf', 'PDF'], ['xlsx', 'Excel'], ['csv', 'CSV']].map(([f, t]) => <Btn view key={f} pri={f === 'pdf'} disabled={!!busy} onClick={() => save(f)}>{busy === f ? 'Preparing…' : t}</Btn>)}>
          {uses.length > 0 && <div className="fh-acts" style={{ marginBottom: 14 }}>
            {uses.includes('category') && <label className="fh-field"><select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{cats.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></label>}
            {uses.includes('member') && <label className="fh-field"><select aria-label="Member" value={memberId} onChange={(e) => setMember(e.target.value)}><option value="">All members</option>{h.setup.members.map((m: any) => <option key={m.memberId} value={m.memberId}>{m.name}</option>)}</select></label>}</div>}
          {load.error ? <p role="alert" className="fh-neg">{load.error}</p> : !r ? <div className="fh-empty" role="status">Loading…</div> : <Table id={(x) => String(r.rows.indexOf(x))} rows={r.rows} empty="Nothing in this period." cols={r.columns.map((c: any) => [c.label, cell(c), c.type === 'money' || c.type === 'number'])} foot={Object.keys(r.totals).length ? r.columns.map((c: any, i: number) => (i === 0 ? 'Total' : r.totals[c.key] === undefined ? '' : money(r.totals[c.key]))) : undefined} />}
        </Card>
      </div>
    </Page>
  );
}
