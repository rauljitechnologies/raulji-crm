'use client';
// Shared pieces of the Finance Hub: company/period filter, data loading, forms and formats
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, UIIcons, useToast } from '@/components/ui';
import { hubApi } from '@/lib/api';

// ── Formats ──────────────────────────────────────────────────
export const money = (v: any) => { const n = Number(v) || 0; return (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }); };
const at = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00Z');
export const date = (d?: string | null, year = false) => (d ? at(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC', ...(year || d.slice(0, 4) !== new Date().toISOString().slice(0, 4) ? { year: 'numeric' } : {}) }).replace('Sept', 'Sep').replace(/ /g, '\u00a0') : '');
export const month = (m: string, long = false) => at(m + '-01').toLocaleDateString('en-GB', { month: long ? 'long' : 'short', timeZone: 'UTC', ...(long ? { year: 'numeric' } : {}) }).replace(/Sept$/, 'Sep');
export const short = (name: string) => name.replace(/\s+(private limited|pvt\.? ltd\.?|limited|llp)$/i, '');
export const label = (s?: string | null) => (s && /^[A-Z_]+$/.test(s) && !['GST', 'TDS', 'UPI', 'NEFT', 'RTGS', 'IMPS'].includes(s) ? s[0] + s.slice(1).toLowerCase().replace(/_/g, ' ') : s || '');
const add = (rows: any[], k: string) => rows.reduce((a, r) => a + Math.round((Number(r[k]) || 0) * 100), 0) / 100;
export const total = add;

// ── Hub state ────────────────────────────────────────────────
type Hub = { setup: any; reload: () => Promise<void>; companyId: string; setCompanyId: (v: string) => void; range: { from: string; to: string }; setRange: (r: any) => void; filter: any; company: (id?: string) => any; active: any[]; toast: (m: string, t?: 'ok' | 'err') => void; superAdmin: boolean };
const Ctx = createContext<Hub>(null as any);
export const useHub = () => useContext(Ctx);
// The hub opens on everything since the first company's accounts began
const firstDay = (setup: any): string => setup.companies.map((c: any) => c.startDate).filter(Boolean).sort()[0] || fyStart(setup.today);
const fyStart = (d: string) => `${+d.slice(0, 4) - (d.slice(5, 7) < '04' ? 1 : 0)}-04-01`;

export function HubProvider({ children, fallback }: { children: React.ReactNode; fallback: (error: string) => React.ReactNode }) {
  const [setup, setSetup] = useState<any>(null), [error, setError] = useState(''), [companyId, setCo] = useState('ALL'), [range, setRange] = useState<any>(null);
  const { toast, ToastContainer } = useToast();
  const loaded = useRef('');
  // An unchanged answer keeps the same object, so half-filled forms are left alone
  const reload = useCallback(async () => { try { const d = await hubApi.get('setup'), text = JSON.stringify(d); if (text !== loaded.current) { loaded.current = text; setSetup(d); } } catch (e: any) { if (loaded.current) toast(e.message, 'err'); else setError(e.message); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); setCo(sessionStorage.getItem('fh-company') || 'ALL'); }, [reload]);
  const setCompanyId = (v: string) => { setCo(v); sessionStorage.setItem('fh-company', v); };
  if (error) return <>{fallback(error)}</>;
  if (!setup) return <div className="fh"><div className="fh-in"><div className="fh-empty" role="status">Loading…</div></div></div>;
  const known = companyId === 'ALL' || setup.companies.some((c: any) => c.companyId === companyId) ? companyId : 'ALL', r = range || { from: firstDay(setup), to: setup.today };
  const company = (id?: string) => setup.companies.find((c: any) => c.companyId === id);
  return (
    <Ctx.Provider value={{ setup, reload, companyId: known, setCompanyId, range: r, setRange, filter: { companyId: known, ...r }, company, active: setup.companies.filter((c: any) => c.startDate), toast, superAdmin: setup.role === 'SUPER_ADMIN' }}>
      {children}<ToastContainer />
    </Ctx.Provider>
  );
}

// Everything on screen is read again every few seconds, without a loading message
const EVERY = 5000, onScreen = new Set<() => Promise<boolean>>();
const refreshAll = async () => (await Promise.all([...onScreen].map((f) => f()))).every(Boolean);

function Sync() {
  const h = useHub(), [at, setAt] = useState<Date | null>(null), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), running = useRef(false);
  const run = useCallback(async () => {
    if (running.current) return; running.current = true;
    try { const ok = await refreshAll(); setFailed(!ok); if (ok) setAt(new Date()); } finally { running.current = false; }
  }, []);
  useEffect(() => {
    const tick = () => { if (!document.hidden) run(); }, timer = setInterval(tick, EVERY);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [run]);
  const now = async () => { setBusy(true); try { await Promise.all([run(), h?.reload()]); } finally { setBusy(false); } };
  return <><span className="fh-sub" style={{ whiteSpace: 'nowrap', color: failed ? 'var(--danger-ink)' : undefined }}>{failed ? 'Not updated, trying again' : at ? `Updated ${at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : ''}</span><Btn view onClick={now} busy={busy}>Sync</Btn></>;
}

// Reads one Finance Hub address again whenever its filter changes; late answers are dropped
export function useLoad(path: string | null, q?: any) {
  const [state, setState] = useState<{ data: any; error: string }>({ data: undefined, error: '' }), run = useRef(0), key = JSON.stringify(q || {});
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++run.current;
    try { const data = await hubApi.get(path, JSON.parse(key)); if (n === run.current) setState({ data, error: '' }); }
    catch (e: any) { if (n === run.current) setState({ data: undefined, error: e.message }); }
  }, [path, key]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    if (!path) return;
    const quiet = async () => {
      const n = run.current;
      try { const data = await hubApi.get(path, JSON.parse(key)); if (n === run.current) setState((s) => (!s.error && JSON.stringify(s.data) === JSON.stringify(data) ? s : { data, error: '' })); return true; } catch { return false; }
    };
    onScreen.add(quiet); return () => { onScreen.delete(quiet); };
  }, [path, key]);
  return { ...state, reload };
}

// ── Layout pieces ────────────────────────────────────────────
export function Page({ title, sub, actions, filter = true, load, extra, children }: { title: string; sub?: string; actions?: React.ReactNode; filter?: boolean; extra?: React.ReactNode; load?: { data: any; error: string; reload: () => void }; children?: React.ReactNode }) {
  return (
    <div className="fh"><div className="fh-in">
      <header className="fh-head"><div><h1>{title}</h1>{sub && <p className="fh-sub">{sub}</p>}</div><div className="fh-acts">{load && <Sync />}{actions}</div></header>
      {filter && <Filter>{extra}</Filter>}
      {load?.error ? <Note tone="bad">{load.error} <button className="fh-link" onClick={load.reload}>Try again</button></Note> : load && !load.data ? <div className="fh-empty" role="status">Loading…</div> : children}
    </div></div>
  );
}
export function Filter({ children }: { children?: React.ReactNode }) {
  const h = useHub(), t = h.setup.today, y = fyStart(t), last = `${+y.slice(0, 4) - 1}-04-01`;
  const presets: any = { start: { from: firstDay(h.setup), to: t }, fy: { from: y, to: t }, month: { from: t.slice(0, 8) + '01', to: t }, last: { from: last, to: `${y.slice(0, 4)}-03-31` } };
  const match = Object.keys(presets).find((k) => presets[k].from === h.range.from && presets[k].to === h.range.to), [custom, setCustom] = useState(!match);
  return (
    <div className="fh-head" style={{ alignItems: 'center' }}>
      {h.setup.companies.length > 1 ? <Seg label="Company" value={h.companyId} onChange={h.setCompanyId} options={[['ALL', 'All companies'], ...h.setup.companies.map((c: any) => [c.companyId, short(c.name)])]} /> : <span />}
      <div className="fh-acts">
        {children}
        {custom && (['from', 'to'] as const).map((k) => <label key={k} className="fh-field"><input type="date" aria-label={k === 'from' ? 'From date' : 'To date'} value={h.range[k]} onChange={(e) => e.target.value && h.setRange({ ...h.range, [k]: e.target.value })} /></label>)}
        <label className="fh-field"><select aria-label="Period" value={custom ? 'custom' : match} onChange={(e) => { const v = e.target.value; setCustom(v === 'custom'); if (presets[v]) h.setRange(presets[v]); }}>
          <option value="start">From {date(presets.start.from, true)}</option><option value="fy">This financial year</option><option value="month">This month</option><option value="last">Last financial year</option><option value="custom">Choose dates</option>
        </select></label>
      </div>
    </div>
  );
}
export function Card({ title, sub, actions, className = '', children }: any) {
  return <section className={`fh-card ${className}`}>{(title || actions) && <div className="fh-head"><div><h2>{title}</h2>{sub && <p className="fh-sub">{sub}</p>}</div>{actions && <div className="fh-acts">{actions}</div>}</div>}{children}</section>;
}
// A login that may only look gets no buttons, except those marked `view`, which change nothing
export function Btn({ pri, sm, busy, view, children, ...p }: any) {
  if (useHub()?.setup.readOnly && !view) return null;
  return <button type="button" {...p} disabled={busy || p.disabled} className={`fh-btn ${pri ? 'pri' : ''} ${sm ? 'sm' : ''}`}>{busy ? 'Saving…' : children}</button>;
}
export function Seg({ label: l, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: any[] }) {
  return <div className="fh-seg" role="group" aria-label={l}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
export function Note({ tone = '', children }: any) {
  return <div className={`fh-note ${tone}`} role={tone === 'bad' ? 'alert' : undefined}>{tone === 'good' ? UIIcons.check(15) : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5v.1" /></svg>}<div>{children}</div></div>;
}
const TONES: Record<string, string> = { PAID: 'good', FILED: 'good', VERIFIED: 'good', MATCHED: 'good', FINAL: 'good', PENDING: 'warn', UNMATCHED: 'warn', REQUESTED: 'warn', OVERDUE: 'bad', REVERSED: 'bad', REJECTED: 'bad', PARTIAL: 'info', OPEN: 'info', APPROVED: 'info', CERTIFICATE: 'info' };
export const Tag = ({ s, children }: { s: string; children?: React.ReactNode }) => <span className={`fh-tag ${TONES[s] || ''}`}>{children || label(s)}</span>;
export const Rows = ({ rows }: { rows: any[] }) => <div className="fh-rows">{rows.filter(Boolean).map(([l, v, t], i) => <div key={i} className={t ? 't' : ''}><span>{l}</span><b className={typeof v === 'number' && v < 0 ? 'fh-neg' : ''}>{typeof v === 'number' ? money(v) : v}</b></div>)}</div>;

// cols: [heading, cell(row), numeric?]
export function Table({ cols, rows, foot, empty = 'Nothing here yet.', id }: { cols: [string, (r: any) => React.ReactNode, boolean?][]; rows: any[]; foot?: React.ReactNode[]; empty?: string; id: (r: any) => string }) {
  if (!rows.length) return <div className="fh-empty">{empty}</div>;
  return <div className="fh-table"><table><thead><tr>{cols.map(([h, , n], i) => <th key={i} scope="col" className={n ? 'n' : ''}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={id(r)}>{cols.map(([, f, n], i) => <td key={i} className={n ? 'n' : ''}>{f(r)}</td>)}</tr>)}</tbody>
    {foot && <tfoot><tr>{foot.map((f, i) => <td key={i} className={cols[i][2] ? 'n' : ''}>{f}</td>)}</tr></tfoot>}</table></div>;
}
export const amount = (v: number) => <span className={v < 0 ? 'fh-neg' : ''}>{money(v)}</span>;

// ── Forms ────────────────────────────────────────────────────
export type Field = { k: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'file' | 'area' | 'tel' | 'email'; options?: any[]; hint?: string; wide?: boolean; optional?: boolean; placeholder?: string; list?: string[]; hide?: boolean; readOnly?: boolean };
export function Fields({ fields, v, set }: { fields: Field[]; v: any; set: (patch: any) => void }) {
  return <div className="fh-fields">{fields.filter((f) => !f.hide).map((f) => {
    const p: any = { value: v[f.k] ?? '', required: !f.optional, readOnly: f.readOnly, placeholder: f.placeholder, onChange: (e: any) => set({ [f.k]: e.target.value }) };
    return <label key={f.k} className={`fh-field ${f.wide || f.type === 'area' ? 'wide' : ''}`}><span>{f.label}</span>
      {f.type === 'select' ? <select {...p}>{f.options!.map((o) => (Array.isArray(o?.group) ? !!o.group.length && <optgroup key={o.label} label={o.label}>{o.group.map(([k, t]: string[]) => <option key={k} value={k}>{t}</option>)}</optgroup> : Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{label(o)}</option>))}</select>
        : f.type === 'area' ? <textarea rows={2} {...p} /> : f.type === 'file' ? <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => set({ [f.k]: e.target.files?.[0] || null })} />
          : <input {...p} type={f.type || 'text'} {...(f.type === 'number' ? { min: 0, step: 'any', inputMode: 'decimal' } : {})} list={f.list ? `dl-${f.k}` : undefined} />}
      {f.list && <datalist id={`dl-${f.k}`}>{f.list.map((x) => <option key={x} value={x} />)}</datalist>}{f.hint && <small>{f.hint}</small>}</label>;
  })}</div>;
}
export type Dialog = { title: string; fields: Field[] | ((v: any) => Field[]); start?: any; text?: (v: any) => React.ReactNode; button?: string; done?: string; run: (v: any) => Promise<any> };
// One dialog for every small form: open(...) shows it, a failed save keeps what was typed
export function useDialog(after: () => void) {
  const { toast } = useHub(), [d, setD] = useState<Dialog | null>(null), [v, setV] = useState<any>({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const open = (x: Dialog) => { setV(x.start || {}); setError(''); setD(x); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await d!.run(v); toast(d!.done || 'Saved.'); setD(null); after(); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const node = <Modal open={!!d} onClose={() => !busy && setD(null)} title={d?.title || ''}>{d && <form className="fh-form" onSubmit={submit}>
    <Fields fields={typeof d.fields === 'function' ? d.fields(v) : d.fields} v={v} set={(p) => setV((o: any) => ({ ...o, ...p }))} />
    {d.text?.(v)}{error && <Note tone="bad">{error}</Note>}
    <div className="fh-acts" style={{ justifyContent: 'flex-end' }}><Btn onClick={() => setD(null)} disabled={busy}>Close</Btn><Btn type="submit" pri busy={busy}>{d.button || 'Save'}</Btn></div>
  </form>}</Modal>;
  const undo = (title: string, run: (reason: string) => Promise<any>, text?: string) => open({ title, button: 'Confirm', done: 'Done.', fields: [{ k: 'reason', label: 'Reason', type: 'area' }], text: text ? () => <Note tone="warn">{text}</Note> : undefined, run: (x) => run(x.reason) });
  return { open, undo, node };
}
// Adds a person to a company's profit split; the share is taken from the company's own
export function useAddMember(after: () => void) {
  const h = useHub(), dlg = useDialog(after);
  const co = (v: any) => h.company(v.companyId), own = (c: any) => (c?.shares.length ? c.shares.find((s: any) => !s.memberId)?.percent || 0 : 100), left = (v: any) => Math.round((own(co(v)) - (Number(v.percent) || 0)) * 1000) / 1000;
  const others = (v: any) => h.setup.members.filter((m: any) => m.isActive && !co(v)?.shares.some((s: any) => s.memberId === m.memberId));
  const add = (companyId?: string) => dlg.open({
    title: 'Add member', button: 'Add member', done: 'Member added.', start: { companyId: companyId || h.active[0]?.companyId, memberId: '', ...Object.fromEntries(h.active.map((c: any) => [`from:${c.companyId}`, c.shareFrom])) },
    fields: (v) => { const known = others(v).some((m: any) => m.memberId === v.memberId); return [
      { k: 'companyId', label: 'Company', type: 'select', options: h.active.map((c: any) => [c.companyId, short(c.name)]) },
      { k: 'memberId', label: 'Person', type: 'select', optional: true, hide: !others(v).length, options: [['', 'New person'], ...others(v).map((m: any) => [m.memberId, m.name] as [string, string])] },
      { k: 'name', label: 'Name', hide: known }, { k: 'phone', label: 'Mobile number', type: 'tel', optional: true, hide: known }, { k: 'email', label: 'Email', type: 'email', optional: true, hide: known },
      { k: 'percent', label: 'Sharing %', type: 'number', hint: `Up to ${own(co(v))}%, taken from the company's share` }, { k: `from:${v.companyId}`, label: 'Share counts from', type: 'date' }]; },
    text: (v) => (left(v) < 0 ? <Note tone="bad">Only {own(co(v))}% is left with the company. Lower another share first.</Note> : <Rows rows={[['Company', `${left(v)}%`], ...(co(v)?.shares || []).filter((s: any) => s.memberId).map((s: any) => [h.setup.members.find((m: any) => m.memberId === s.memberId)?.name, `${s.percent}%`]), [others(v).find((m: any) => m.memberId === v.memberId)?.name || v.name || 'This member', `${Number(v.percent) || 0}%`, true]]} />),
    run: (v) => hubApi.co(v.companyId, 'members', { memberId: others(v).some((m: any) => m.memberId === v.memberId) ? v.memberId : null, name: v.name, phone: v.phone, email: v.email, percent: v.percent, effectiveFrom: v[`from:${v.companyId}`] }),
  });
  return { add, node: dlg.node };
}
export const customFields = (co: any, on: string): Field[] => (co?.customFields || []).filter((f: any) => f.appliesTo === on && f.isActive).map((f: any) => ({ k: `cf:${f.label}`, label: f.label, type: f.type.toLowerCase(), options: [['', 'Choose'], ...(f.options || []).map((o: string) => [o, o])], optional: true }));
export const customValues = (v: any) => Object.fromEntries(Object.entries(v).filter(([k, x]) => k.startsWith('cf:') && x).map(([k, x]) => [k.slice(3), x]));
// Each company's money sits in one account made with its start date; it is never asked for
export const moneyIn = (co: any): string | undefined => (co?.bankAccounts || []).find((a: any) => a.isActive)?.bankAccountId;

// The record is saved by now, so a failed upload is reported on its own and not as a failed save
export async function attach(cid: string, entityType: string, entityId: string, file: File | null | undefined, toast: Hub['toast']) {
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('Files can be up to 5 MB.');
    const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('The file could not be read.')); r.readAsDataURL(file); });
    await hubApi.co(cid, 'attachments', { entityType, entityId, fileName: file.name, mimeType: file.type, data });
  } catch (e: any) { toast(`Saved, but the file was not attached: ${e.message}`, 'err'); }
}
export function saveBlob(blob: Blob, name?: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; if (name) a.download = name; else a.target = '_blank';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function Files({ cid, type, id, add: canAdd = true }: { cid: string; type: string; id: string; add?: boolean }) {
  const { toast, setup } = useHub(), [list, setList] = useState<any[] | null>(null);
  const load = useCallback(() => hubApi.coGet(cid, 'attachments', { entityType: type, entityId: id }).then(setList).catch(() => setList([])), [cid, type, id]);
  useEffect(() => { load(); }, [load]);
  return <span className="fh-acts" style={{ gap: 8 }}>{list?.map((f) => <button key={f.attachmentId} type="button" className="fh-link" onClick={async () => { try { saveBlob(await hubApi.proofFile(cid, f.attachmentId)); } catch (e: any) { toast(e.message, 'err'); } }}>{f.fileName}</button>)}
    {canAdd && !setup.readOnly && <label className="fh-btn sm">Add file<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; await attach(cid, type, id, f, toast); load(); }} /></label>}</span>;
}
// Company picker for forms: only companies whose accounts are set up
export function useFormCompany() {
  const h = useHub(), [id, setId] = useState(''), first = h.active.find((c) => c.companyId === h.companyId) || h.active[0];
  const co = h.active.find((c) => c.companyId === id) || first;
  return { co, setCo: setId, options: h.active.map((c) => [c.companyId, short(c.name)]) };
}
// What can be picked: sent invoices, except those settled before the accounts start
export const canPick = (i: any, co: any) => !i.posted && !['DRAFT', 'CANCELLED'].includes(i.status) && !(co?.startDate && i.crmPaid && i.date < co.startDate);
export const NeedSetup = () => <Note tone="warn">Set the accounts start date first. <a href="/dashboard/finance-hub/settings">Open finance settings</a></Note>;
