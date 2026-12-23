'use client';
// The graphs on top of the overview. Every mark shows its figures on hover, tap and keyboard focus.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Card, Table, date, label, money, month, short, total, useHub } from '@/components/finance-hub/kit';
import { useMoney } from '@/components/finance-hub/cash';
import { DIRECT } from '@/components/finance-hub/receive';

const r2 = (n: number) => Math.round(n * 100) / 100;
const compact = (n: number) => { const a = Math.abs(n), f = (x: number, u: string) => `${+x.toFixed(2)}${u}`; return (n < 0 ? '−' : '') + (a >= 1e7 ? f(a / 1e7, 'Cr') : a >= 1e5 ? f(a / 1e5, 'L') : a >= 1e3 ? f(a / 1e3, 'K') : String(Math.round(a))); };
const ceil = (v: number) => { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 2, 4, 6, 8, 10].map((x) => x * p).find((x) => x >= v) || 10 * p; };
const GROW = (i: number) => ({ animationDelay: `${Math.min(i, 14) * 35}ms` });

// ── The popup ────────────────────────────────────────────────
type Line = [text: string, value: number, colour?: string];
type Tip = { title: string; lines: Line[]; note?: string };
const Pop = createContext<(e: any, t: Tip | null) => void>(() => {});
function Tips({ children }: { children: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number; t: Tip } | null>(null);
  const show = (e: any, t: Tip | null) => { if (!t) return setAt(null); const r = e.currentTarget.getBoundingClientRect(); setAt({ x: e.clientX || r.left + r.width / 2, y: e.clientY || r.top, t }); };
  useEffect(() => { const off = (e: any) => { if (e.type !== 'keydown' || e.key === 'Escape') setAt(null); }; window.addEventListener('scroll', off, true); window.addEventListener('keydown', off); return () => { window.removeEventListener('scroll', off, true); window.removeEventListener('keydown', off); }; }, []);
  const up = at && at.y > window.innerHeight * 0.6;
  return <Pop.Provider value={show}>{children}{at && createPortal(
    <div className="fh-tip" role="tooltip" style={{ left: Math.max(8, Math.min(at.x + 14, window.innerWidth - 298)), top: at.y + (up ? -14 : 16), transform: up ? 'translateY(-100%)' : undefined }}>
      <strong>{at.t.title}</strong>{at.t.lines.map(([text, v, c], i) => <p key={i}><span>{c && <i style={{ background: c }} />}{text}</span><b>{money(v)}</b></p>)}{at.t.note && <small>{at.t.note}</small>}
    </div>, document.body)}</Pop.Provider>;
}
// Mouse, touch and keyboard all open the same popup
function useTip(t: Tip) {
  const show = useContext(Pop), on = (e: any) => show(e, t);
  return { tabIndex: 0, role: 'img', 'aria-label': `${t.title}: ${t.lines.map(([k, v]) => `${k} ${money(v)}`).join(', ')}`, onPointerMove: on, onClick: on, onFocus: on, onBlur: (e: any) => show(e, null), onPointerLeave: (e: any) => { if (e.pointerType === 'mouse') show(e, null); } };
}
const Keys = ({ items }: { items: [string, string][] }) => <div className="fh-keys">{items.map(([t, c]) => <span key={t}><i style={{ background: c }} />{t}</span>)}</div>;

// ── Building blocks ──────────────────────────────────────────
type Group = { id: string; name: string; tip: Tip; bars: { v: number; c: string }[] };
function Col({ g, i, top, stacked }: { g: Group; i: number; top: number; stacked?: boolean }) {
  return <div className={`fh-bin ${stacked ? 'stack' : ''}`} {...useTip(g.tip)}>{g.bars.map((b, j) => b.v > 0 && <i key={j} style={{ height: `${(b.v / top) * 100}%`, background: b.c, ...GROW(i + j) }} />)}</div>;
}
function Columns({ groups, stacked }: { groups: Group[]; stacked?: boolean }) {
  const top = ceil(Math.max(1, ...groups.map((g) => (stacked ? g.bars.reduce((a, b) => a + b.v, 0) : Math.max(...g.bars.map((b) => b.v))))));
  return <div className="fh-chart"><div style={{ minWidth: groups.length * 24 + 48 }}>
    <div className="fh-area">{[0.25, 0.5, 0.75, 1].map((f) => <span key={f} className="fh-tick" style={{ bottom: `${f * 100}%` }}><em>{compact(top * f)}</em></span>)}{groups.map((g, i) => <Col key={g.id} g={g} i={i} top={top} stacked={stacked} />)}</div>
    <div className="fh-names">{groups.map((g) => <span key={g.id}>{g.name}</span>)}</div>
  </div></div>;
}
function Bar({ name, value, tone, parts, max, tip, i, children }: { name: string; value: string; tone?: string; parts: { v: number; c: string }[]; max: number; tip: Tip; i: number; children?: React.ReactNode }) {
  return <div className="fh-hbar" {...useTip(tip)}><div><span>{name}</span><b style={{ color: tone }}>{value}</b></div><div className="fh-track">{parts.map((p, j) => p.v > 0 && <i key={j} style={{ width: `${(p.v / max) * 100}%`, background: p.c, ...GROW(i * 2 + j * 3) }} />)}</div>{children}</div>;
}
function useCount(v: number) {
  const [n, setN] = useState(v), from = useRef(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { from.current = v; setN(v); return; }
    const a = from.current, t0 = performance.now(); let id = 0;
    const step = (t: number) => { const p = Math.min(1, Math.max(0, (t - t0) / 600)), x = p === 1 ? v : Math.round(a + (v - a) * (1 - (1 - p) ** 3)); from.current = x; setN(x); if (p < 1) id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step); return () => cancelAnimationFrame(id);
  }, [v]);
  return n;
}
const Kpi = ({ name, value, sub }: { name: string; value: number; sub: string }) => <div className="fh-card fh-kpi fh-lift"><span>{name}</span><b>{money(useCount(value))}</b><small>{sub}</small></div>;
const AsTable = ({ children }: { children: React.ReactNode }) => <details className="fh-more"><summary>Show as a table</summary>{children}</details>;

// ── The dashboard ────────────────────────────────────────────
const IN = 'var(--v-in)', OUT = 'var(--v-out)', TDS = 'var(--v-tds)', GREY = 'var(--v-grey)', CO = ['var(--v-co1)', 'var(--v-co2)', 'var(--v-co3)'];
export function Charts({ d, bills, direct, costs }: { d: any; bills: any[]; direct: any[]; costs: any }) {
  const h = useHub(), m = useMoney(d.companies, d.members, d.company), { from, to } = d.range, inside = (x: string) => x >= from && x <= to;
  const list = d.companies.filter((c: any) => c.startDate), colour = (id: string) => CO[h.active.findIndex((c) => c.companyId === id)] || GREY;
  const posted = bills.filter((i) => i.posted), extra = direct.filter((e) => e.type === DIRECT && e.status === 'PAID' && inside(e.date));
  const paid = [...posted.flatMap((i) => i.receipts.filter((r: any) => r.status === 'POSTED' && inside(r.date)).map((r: any) => ({ co: i.companyId, date: r.date, got: r.bankAmount, tds: r.tds }))), ...extra.map((e) => ({ co: e.companyId, date: e.date, got: e.received, tds: e.tds }))];
  const spent = costs.expenses.filter((e: any) => e.posted), sum = total(spent, 'total'), got = total(paid, 'got'), pending = total(posted, 'outstanding'), open = posted.filter((i) => i.outstanding > 0).length;
  const p = d.total.period, profit = r2(p.income - p.expense);

  // Months, or financial years when the period is long
  const months: string[] = []; for (let x = from.slice(0, 7); x <= to.slice(0, 7) && months.length < 600;) { months.push(x); const [y, n] = x.split('-').map(Number); x = n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`; }
  const yearly = months.length > 18, fy = (x: string) => { const y = +x.slice(0, 4) - (x.slice(5, 7) < '04' ? 1 : 0); return `${y}-${String(y + 1).slice(2)}`; }, slot = (x: string) => (yearly ? fy(x) : x.slice(0, 7));
  const slots = [...new Set(months.map(slot))], name = (s: string) => (yearly ? s : month(s)), full = (s: string) => (yearly ? `Financial year ${s}` : month(s, true)), per = yearly ? 'year' : 'month';
  const byCo = slots.map((s) => ({ s, each: list.map((c: any) => total(paid.filter((x) => x.co === c.companyId && slot(x.date) === s), 'got')) as number[] })), all = (a: number[]) => r2(a.reduce((x, y) => x + y, 0));
  const flow = slots.map((s) => ({ s, got: total(paid.filter((x) => slot(x.date) === s), 'got'), out: total(spent.filter((e: any) => slot(e.date) === s), 'total') }));

  const cos = list.map((c: any) => { const mine = posted.filter((i) => i.companyId === c.companyId), now = paid.filter((x) => x.co === c.companyId); return { id: c.companyId, name: short(c.name), got: total(now, 'got'), tds: total(now, 'tds'), billed: r2(total(mine.filter((i) => inside(i.date)), 'total') + total(extra.filter((e) => e.companyId === c.companyId), 'total')), pending: total(mine, 'outstanding') }; });
  const cats = [...new Set<string>(spent.map((e: any) => e.category))].map((key) => { const l = spent.filter((e: any) => e.category === key); return { key, list: l, v: total(l, 'total') }; }).sort((a, b) => b.v - a.v);
  const key = (i: any) => i.client.trim().replace(/\s+/g, ' ').toUpperCase(), parties = [...new Set(posted.map(key))].map((k) => { const l = posted.filter((i) => key(i) === k), t = total(l, 'total'), g = total(l, 'received'), o = total(l, 'outstanding'); return { key: k, name: l[0].client || 'Name not entered', total: t, got: g, cut: r2(t - g - o), pending: o, late: l.some((i) => i.status === 'OVERDUE') }; }).sort((a, b) => b.pending - a.pending || b.total - a.total);
  const big = (a: number[]) => Math.max(1, ...a), MORE = 8;

  // From the money received to what is left; every step starts where the last one ended
  const steps: [string, number][] = ([['Received', m.moved('RECEIPT')], ['Other money', r2(m.moved('OTHER') + m.moved('OPENING'))], ['GST', r2(m.moved('GST_PAYMENT') - m.gst)], ['Expenses', r2(m.moved('EXPENSE') - m.bills)], ['Profit taken', r2(m.moved('WITHDRAWAL') - m.owed)]] as [string, number][]).filter(([n, v]) => v !== 0 || n === 'Received');
  let run = 0; const fall = [...steps.map(([n, v]) => { const a = run; run = r2(run + v); return { n, v, a, b: run }; }), { n: 'Left now', v: m.inHand, a: 0, b: m.inHand }];
  const lo = Math.min(0, ...fall.map((f) => Math.min(f.a, f.b))), hi = Math.max(1, ...fall.map((f) => Math.max(f.a, f.b))), y = (v: number) => ((v - lo) / (hi - lo)) * 100;

  return <Tips>
    <div className="fh-kpis fh-four"><Kpi name="Payment received" value={got} sub={`GST in it ${money(d.billing.gstCollected)}`} /><Kpi name="Profit" value={profit} sub="After GST and expenses" /><Kpi name="Expenses" value={sum} sub={`${spent.length} ${spent.length === 1 ? 'payment' : 'payments'}`} /><Kpi name="Pending from parties" value={pending} sub={`${open} ${open === 1 ? 'invoice' : 'invoices'}, all dates`} /></div>
    <div className="fh-grid">
      <Card className="s8" title="Payments received, company wise" sub={`Every ${per}, by the date the money came in`} actions={<Keys items={cos.map((c: any) => [c.name, colour(c.id)])} />}>
        <Columns stacked groups={byCo.map(({ s, each }) => ({ id: s, name: name(s), bars: each.map((v, j) => ({ v, c: colour(list[j].companyId) })), tip: { title: full(s), lines: [...each.map((v, j) => [cos[j].name, v, colour(list[j].companyId)] as Line), ...(each.length > 1 ? [['Together', all(each)] as Line] : [])] } }))} />
        <AsTable><Table id={(x) => x.s} rows={byCo} foot={['Total', ...cos.map((c: any) => money(c.got)), money(got)]} cols={[[yearly ? 'Year' : 'Month', (x) => full(x.s)], ...cos.map((c: any, j: number) => [c.name, (x: any) => money(x.each[j]), true]), ['Together', (x: any) => money(all(x.each)), true]] as any} /></AsTable>
      </Card>
      <Card className="s4" title="Each company's total" sub={`${money(got)} received in this period`}>
        {cos.map((c: any, i: number) => <Bar key={c.id} i={i} name={c.name} value={money(c.got)} parts={[{ v: c.got, c: colour(c.id) }]} max={big(cos.map((x: any) => x.got))} tip={{ title: c.name, lines: [['Payment received', c.got, colour(c.id)], ['Billed in this period', c.billed], ['TDS by client', c.tds], ['Pending now', c.pending]] }}>
          {[['Billed in this period', c.billed], ['TDS by client', c.tds], ['Pending now', c.pending]].map(([t, v]) => <p key={t} className="fh-mini"><span>{t}</span><b>{money(v)}</b></p>)}</Bar>)}
      </Card>
      <Card className="s8" title="Income and expenses" sub={`Every ${per}`} actions={<Keys items={[['Received', IN], ['Expenses', OUT]]} />}>
        <Columns groups={flow.map((f) => ({ id: f.s, name: name(f.s), bars: [{ v: f.got, c: IN }, { v: f.out, c: OUT }], tip: { title: full(f.s), lines: [['Received', f.got, IN], ['Expenses', f.out, OUT], ['Difference', r2(f.got - f.out)]] } }))} />
        <AsTable><Table id={(f) => f.s} rows={flow} foot={['Total', money(got), money(sum), money(r2(got - sum))]} cols={[[yearly ? 'Year' : 'Month', (f) => full(f.s)], ['Received', (f) => money(f.got), true], ['Expenses', (f) => money(f.out), true], ['Difference', (f) => money(r2(f.got - f.out)), true]]} /></AsTable>
      </Card>
      <Card className="s4" title="Profit share" sub={`${money(m.all)} to share${m.held > 0 ? `, after ${money(m.held)} on hold` : ''}, up to ${date(to, true)}`} actions={<Keys items={[['Share', IN], ['Already taken', GREY]]} />}>
        {m.everyone.map((x: any, i: number) => <Bar key={x.id} i={i} name={`${x.name}${x.pct && `, ${x.pct}`}`} value={money(x.share)} parts={[{ v: x.share, c: IN }]} max={big(m.everyone.flatMap((z: any) => [z.share, z.taken]))} tip={{ title: x.name, lines: [['Share', x.share, IN], ['Already taken', x.taken, GREY], x.left < 0 ? [x.id === 'company' ? 'In loss' : 'Taken extra', -x.left] : ['Still to be given', x.left]] }}>
          {x.taken > 0 && <div className="fh-track thin"><i style={{ width: `${(x.taken / big(m.everyone.flatMap((z: any) => [z.share, z.taken]))) * 100}%`, background: GREY, ...GROW(i * 2 + 3) }} /></div>}
          <small style={{ fontWeight: 600, color: x.left < 0 ? 'var(--danger-ink)' : 'var(--success-ink)' }}>{x.left < 0 ? `${x.id === 'company' ? 'In loss' : 'Taken extra'} ${money(-x.left)}` : `Still to be given ${money(x.left)}`}</small></Bar>)}
      </Card>
      <Card title="Where the money went" sub={`From everything received to what is there now, up to ${date(to, true)}. GST includes what is still to be paid.`}>
        <div className="fh-area flow">{lo < 0 && <span className="fh-tick zero" style={{ bottom: `${y(0)}%` }}><em>0</em></span>}{fall.map((f, i) => <Fall key={f.n} f={f} i={i} y={y} last={i === fall.length - 1} />)}</div>
        <div className="fh-names flow">{fall.map((f) => <span key={f.n}>{f.n}</span>)}</div>
      </Card>
      <Card className="s6" title="Expenses by category" sub={`${money(sum)} in ${cats.length} ${cats.length === 1 ? 'category' : 'categories'}`}>
        {cats.slice(0, MORE).map((c, i) => <Bar key={c.key} i={i} name={label(c.key)} value={money(c.v)} parts={[{ v: c.v, c: OUT }]} max={big(cats.map((x) => x.v))} tip={{ title: `${label(c.key)}, ${Math.round((c.v / (sum || 1)) * 100)}% of expenses`, lines: c.list.slice(0, 5).map((e: any) => [`${date(e.date)} ${e.description || 'No comment written'}`, e.total]), note: c.list.length > 5 ? `and ${c.list.length - 5} more in the list below` : undefined }} />)}
        {cats.length > MORE && <p className="fh-sub">{cats.length - MORE} smaller categories are in the list below.</p>}{!cats.length && <p className="fh-sub">No expenses in this period.</p>}
      </Card>
      <Card className="s6" title="Party wise bill" sub={pending > 0 ? `${money(pending)} is still to come, for invoices of all dates` : 'Nothing is pending'} actions={<Keys items={[['Received', IN], ['TDS and cuts', TDS], ['Pending', OUT]]} />}>
        {parties.slice(0, MORE).map((x, i) => <Bar key={x.key} i={i} name={x.name} value={x.pending > 0 ? `${money(x.pending)} pending` : 'All paid'} tone={x.pending > 0 ? 'var(--danger-ink)' : 'var(--success-ink)'} parts={[{ v: x.got, c: IN }, { v: x.cut, c: TDS }, { v: x.pending, c: OUT }]} max={big(parties.map((z) => z.total))} tip={{ title: x.name, lines: [['Total bill', x.total], ['Received', x.got, IN], ['TDS and cuts', x.cut, TDS], ['Pending', x.pending, OUT]], note: x.late ? 'The due date has passed' : undefined }} />)}
        {parties.length > MORE && <p className="fh-sub">{parties.length - MORE} more parties are in the table below.</p>}{!parties.length && <p className="fh-sub">No invoices in the accounts yet.</p>}
      </Card>
    </div>
  </Tips>;
}
function Fall({ f, i, y, last }: { f: { n: string; v: number; a: number; b: number }; i: number; y: (v: number) => number; last: boolean }) {
  const low = y(Math.min(f.a, f.b)), high = y(Math.max(f.a, f.b)), tip = useTip({ title: f.n, lines: i === 0 || last ? [['Amount', f.v]] : [[f.v < 0 ? 'Goes out' : 'Comes in', Math.abs(f.v)], ['Left after this', f.b]] });
  return <div className="fh-bin" {...tip}><i style={{ bottom: `${low}%`, height: `${high - low}%`, background: f.n === 'GST' ? GREY : f.v < 0 && !last ? OUT : IN, animationDelay: `${i * 90}ms` }} /><b style={{ bottom: `calc(${high}% + 4px)` }}><span className="wide">{money(f.v)}</span><span className="slim">{f.v < 0 ? '−' : ''}₹{compact(Math.abs(f.v))}</span></b></div>;
}
