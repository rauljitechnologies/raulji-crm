'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { leadApi, companyApi } from '@/lib/api';
import { Topbar, Card, Btn, Badge, Avatar, Skeleton, useToast } from '@/components/ui';
import { NavIcon } from '@/components/layout/nav';

// A lead belongs to a company, but the signed-in user may not carry one:
// users.company_id is null for anyone whose membership lives in user_companies
// (which is most accounts, including every SUPER_ADMIN). So resolve the
// companies this user can actually see, and try each until the lead turns up.
async function resolveCompanyIds(): Promise<string[]> {
  const ids: string[] = [];
  try {
    const stored = JSON.parse(localStorage.getItem('user') || '{}')?.companyId;
    if (stored) ids.push(stored);
  } catch {}
  try {
    const d = await companyApi.mine();
    for (const c of d?.companies || []) if (c?.companyId && !ids.includes(c.companyId)) ids.push(c.companyId);
  } catch {}
  return ids;
}

// Local icons, same 24-grid stroke style as UIIcons.
const S = { fill:'none', stroke:'currentColor', strokeWidth:1.8, strokeLinecap:'round' as const, strokeLinejoin:'round' as const };
const ic = (s: number) => ({ width:s, height:s, viewBox:'0 0 24 24', ...S });
const Ico = {
  phone:    (s=14) => <svg {...ic(s)}><path d="M15.5 21A13.5 13.5 0 0 1 3 8.5 3 3 0 0 1 6 5.5h1.6a1 1 0 0 1 1 .8l.7 3a1 1 0 0 1-.3.95l-1.3 1.2a11 11 0 0 0 4.85 4.85l1.2-1.3a1 1 0 0 1 .95-.3l3 .7a1 1 0 0 1 .8 1V18a3 3 0 0 1-3 3Z"/></svg>,
  mail:     (s=14) => <svg {...ic(s)}><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7.5 7.1 5a1.6 1.6 0 0 0 1.8 0l7.1-5"/></svg>,
  whatsapp: (s=14) => <svg {...ic(s)}><path d="M3.5 20.5 4.8 16A8 8 0 1 1 8 19.2l-4.5 1.3Z"/><path d="M9 9.2c0 3 2 5 4.8 5.4.6.1 1.2-.4 1.2-1v-.7l-1.7-.7-.8.8a5.2 5.2 0 0 1-2-2l.8-.8L10.6 8h-.7c-.6 0-1 .5-.9 1.2Z"/></svg>,
  pin:      (s=14) => <svg {...ic(s)}><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>,
  copy:     (s=13) => <svg {...ic(s)}><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 5.5A2.5 2.5 0 0 0 12.5 3H6.5A2.5 2.5 0 0 0 4 5.5v6A2.5 2.5 0 0 0 6.5 14"/></svg>,
  link:     (s=13) => <svg {...ic(s)}><path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.3 1.3"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7l1.3-1.3"/></svg>,
  back:     (s=14) => <svg {...ic(s)}><path d="M19 12H5M11 6l-6 6 6 6"/></svg>,
  megaphone:(s=14) => <svg {...ic(s)}><path d="M4 9v4a2 2 0 0 0 2 2h2l7 4V5L8 9H6a2 2 0 0 0-2 2Z"/><path d="M18.5 8.5a4 4 0 0 1 0 6"/></svg>,
  chart:    (s=14) => <svg {...ic(s)}><path d="M4 20V10M10 20V5M16 20v-7M22 20H2"/></svg>,
  page:     (s=14) => <svg {...ic(s)}><path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9Z"/><path d="M13 3v6h6M9 13h6M9 17h4"/></svg>,
  note:     (s=14) => <svg {...ic(s)}><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H16l4 4v11.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5Z"/><path d="M8 12h8M8 16h5"/></svg>,
  clock:    (s=14) => <svg {...ic(s)}><circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/></svg>,
};

// Activity types get their own accent so a status change reads differently
// from a note at a glance.
const ACTIVITY_TONE: Record<string, string> = {
  STATUS_CHANGE: 'var(--warning)',
  DEAL_CREATED:  'var(--success)',
  NOTE:          'var(--primary)',
  EMAIL:         'var(--accent)',
  CALL:          'var(--chart-4)',
};

export default function LeadDetailPage() {
  const { leadId } = useParams<{ leadId: string }>();

  const [lead,    setLead]    = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');
  const { toast, ToastContainer } = useToast();

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const ids = await resolveCompanyIds();
      if (!ids.length) { setError('No company is linked to your account, so this lead cannot be loaded.'); return; }
      let lastError = '';
      for (const cid of ids) {
        try {
          const ld = await leadApi.get(cid, leadId);
          if (ld) { setLead(ld); return; }
        } catch (e: any) { lastError = e?.message || ''; }
      }
      setError(lastError && !/not found/i.test(lastError) ? lastError : 'This lead was not found in any of your companies.');
    } catch (e: any) {
      setError(e?.message || 'Could not load this lead.');
    } finally {
      // Always clear the spinner — a page stuck on "Loading…" tells nobody anything.
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [leadId]);

  const copy = (value: string, what: string) => {
    navigator.clipboard?.writeText(value).then(() => toast(`${what} copied`), () => toast('Could not copy','err'));
  };

  const isUrl = (v: string) => /^https?:\/\//i.test(v);
  const prettyKey = (k: string) => k.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  const fmtDate = (d?: string) => {
    if (!d) return '';
    try { return new Date(d).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' }); }
    catch { return d; }
  };
  const fmtWhen = (d: string) => {
    try { return new Date(d).toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' }); }
    catch { return d; }
  };

  // ── Attribution, grouped the way marketing reads it ────────────────────────
  type Field = { label: string; value: any; copyable?: boolean };
  const campaign: Field[] = [
    { label:'Lead Source',  value: lead?.leadSource },
    { label:'UTM Source',   value: lead?.utmSource },
    { label:'UTM Medium',   value: lead?.utmMedium },
    { label:'UTM Campaign', value: lead?.utmCampaign },
    { label:'UTM Term',     value: lead?.utmTerm },
    { label:'UTM Content',  value: lead?.utmContent },
  ];
  const analytics: Field[] = [
    { label:'GCLID',         value: lead?.gclid,           copyable:true },
    { label:'GA Client ID',  value: lead?.gaClientId,      copyable:true },
    { label:'GA Session ID', value: lead?.gaSessionId,     copyable:true },
    { label:'GA Session',    value: lead?.gaSessionNumber },
  ];
  const landing: Field[] = [
    { label:'Page Name',     value: lead?.pageName },
    { label:'Lead Page URL', value: lead?.pageUrl },
  ];
  const filled = (fs: Field[]) => fs.filter(f => f.value !== null && f.value !== undefined && f.value !== '');
  const hasAttribution = [campaign, analytics, landing].some(g => filled(g).length > 0);

  // Anything the form posted that is not already promoted to a column above.
  const PROMOTED_CF_KEYS = new Set([
    'lead_source','utm_source','utm_medium','utm_campaign','utm_term','utm_content',
    'gclid','ga_client_id','ga_session_id','ga_session_number','page_url','page_name','page_title',
  ]);
  const customEntries: [string, any][] =
    lead?.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
      ? Object.entries(lead.customFields).filter(([k, v]) =>
          v !== null && v !== undefined && v !== '' && !PROMOTED_CF_KEYS.has(k.toLowerCase()))
      : [];

  // ── Small building blocks ─────────────────────────────────────────────────
  const SectionHead = ({ icon, title, hint }: { icon: React.ReactNode; title: string; hint?: string }) => (
    <div className="flex items-center gap-2 mb-3">
      <span className="flex items-center justify-center flex-shrink-0"
        style={{ width:26, height:26, borderRadius:9, background:'var(--surface-2)', color:'var(--text-2)' }}>{icon}</span>
      <div style={{ fontSize:12.5, fontWeight:700, color:'var(--text)' }}>{title}</div>
      {hint && <div className="truncate" style={{ fontSize:11, color:'var(--text-3)' }}>{hint}</div>}
    </div>
  );

  const FieldGrid = ({ fields }: { fields: Field[] }) => {
    const rows = filled(fields);
    if (!rows.length) return null;
    return (
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {rows.map(f => {
          const val = String(f.value);
          return (
            <div key={f.label} className="min-w-0">
              <div style={{ fontSize:10, fontWeight:600, letterSpacing:'0.05em', textTransform:'uppercase', color:'var(--text-3)' }}>{f.label}</div>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                {isUrl(val) ? (
                  <a href={val} target="_blank" rel="noopener noreferrer" className="truncate hover:underline"
                    style={{ fontSize:12.5, fontWeight:600, color:'var(--primary)' }} title={val}>
                    {val.replace(/^https?:\/\/(www\.)?/, '')}
                  </a>
                ) : (
                  <span className="truncate" style={{ fontSize:12.5, fontWeight:600, color:'var(--text)' }} title={val}>{val}</span>
                )}
                {(f.copyable || isUrl(val)) && (
                  <button onClick={() => copy(val, f.label)} title={`Copy ${f.label}`} className="act-btn flex-shrink-0"
                    style={{ background:'transparent', color:'var(--text-3)', padding:2 }}>
                    {Ico.copy(12)}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const Stat = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="lux-card p-3.5" style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:16 }}>
      <div style={{ fontSize:10.5, fontWeight:600, letterSpacing:'0.05em', textTransform:'uppercase', color:'var(--text-3)' }}>{label}</div>
      <div style={{ marginTop:6 }}>{children}</div>
    </div>
  );

  // ── Loading / not found ───────────────────────────────────────────────────
  if (loading) return (
    <>
      <Topbar title="Lead" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto p-4 md:p-6 flex flex-col gap-4" style={{ maxWidth:1200 }}>
          <Card className="p-5">
            <div className="flex items-center gap-3.5">
              <Skeleton w={54} h={54} r={18} />
              <div className="flex flex-col gap-2"><Skeleton w={180} h={16} /><Skeleton w={230} h={12} /></div>
            </div>
          </Card>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0,1,2,3].map(i => <Skeleton key={i} h={74} r={16} />)}
          </div>
          <div className="grid lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 flex flex-col gap-4"><Skeleton h={150} r={18} /><Skeleton h={210} r={18} /></div>
            <div className="flex flex-col gap-4"><Skeleton h={230} r={18} /><Skeleton h={170} r={18} /></div>
          </div>
        </div>
      </div>
    </>
  );

  if (!lead) return (
    <>
      <Topbar title="Lead" />
      <div className="flex-1 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex items-center justify-center" style={{ width:52, height:52, borderRadius:17, background:'var(--surface-2)', color:'var(--text-3)' }}>
            <NavIcon name="leads" size={22} />
          </div>
          <div style={{ maxWidth:380 }}>
            <div style={{ fontSize:13.5, fontWeight:700, color:'var(--text)' }}>Lead not available</div>
            <div style={{ fontSize:12, color:'var(--text-2)', marginTop:3, lineHeight:1.6 }}>
              {error || 'It may have been deleted, or belong to another company.'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Btn variant="secondary" size="sm" onClick={load}>Try again</Btn>
            <Link href="/dashboard/leads"><Btn variant="primary" size="sm">{Ico.back(13)} Back to Leads</Btn></Link>
          </div>
        </div>
      </div>
      <ToastContainer />
    </>
  );

  // ── Contact shortcuts ─────────────────────────────────────────────────────
  const digits   = String(lead.phone || '').replace(/\D/g, '');
  const waNumber = digits.length === 10 ? `91${digits}` : digits;   // bare 10-digit numbers are Indian
  const location = [lead.city, lead.state, lead.country].filter(Boolean).join(', ');
  const owner    = lead.assignedTo;
  const score    = lead.aiScore;
  const scoreTone = score == null ? 'var(--text-3)' : score >= 75 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--danger)';

  return (
    <>
      <Topbar
        title={lead.name}
        subtitle={`Lead · added ${fmtDate(lead.createdAt)}${lead.source ? ` · ${String(lead.source).toLowerCase().replace(/_/g,' ')}` : ''}`}
        actions={<Link href="/dashboard/leads"><Btn variant="secondary" size="sm">{Ico.back(13)} All Leads</Btn></Link>}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto p-4 md:p-6 flex flex-col gap-4" style={{ maxWidth:1200 }}>

          {/* ── Identity ───────────────────────────────────────────────── */}
          <Card className="p-0 overflow-hidden">
            <div style={{ height:3, background:'var(--grad-brand)' }} />
            <div className="p-5 flex flex-col md:flex-row md:items-center gap-4">
              <Avatar name={lead.name} size={54} gradient />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="truncate" style={{ fontSize:19, fontWeight:800, color:'var(--text)', letterSpacing:'-0.02em' }}>{lead.name}</h2>
                  <Badge status={lead.status?.toLowerCase()} label={lead.status} />
                  {lead.priority && lead.priority !== 'MEDIUM' && (
                    <span style={{ fontSize:10.5, fontWeight:700, letterSpacing:'0.04em', textTransform:'uppercase',
                      padding:'2.5px 8px', borderRadius:9999,
                      background: lead.priority === 'LOW' ? 'var(--surface-2)' : 'var(--danger-soft)',
                      color:      lead.priority === 'LOW' ? 'var(--text-2)'   : 'var(--danger-ink)' }}>
                      {lead.priority}
                    </span>
                  )}
                </div>
                {lead.service && (
                  <span className="inline-block mt-2" style={{ fontSize:10.5, fontWeight:700, padding:'3px 9px', borderRadius:9999,
                    background:'var(--surface-2)', color:'var(--text-2)', border:'1px solid var(--border-strong)' }}>
                    {lead.service}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {lead.phone && <a href={`tel:${lead.phone}`}><Btn variant="secondary" size="sm">{Ico.phone(13)} Call</Btn></a>}
                {waNumber && <a href={`https://wa.me/${waNumber}`} target="_blank" rel="noopener noreferrer"><Btn variant="secondary" size="sm">{Ico.whatsapp(13)} WhatsApp</Btn></a>}
                {lead.email && <a href={`mailto:${lead.email}`}><Btn variant="primary" size="sm">{Ico.mail(13)} Email</Btn></a>}
              </div>
            </div>

            {/* Contact strip — the three things you reach for first */}
            <div className="grid sm:grid-cols-3" style={{ borderTop:'1px solid var(--border)' }}>
              {[
                { icon: Ico.phone(14), label:'Phone',    value: lead.phone,  href: lead.phone ? `tel:${lead.phone}` : '' },
                { icon: Ico.mail(14),  label:'Email',    value: lead.email,  href: lead.email ? `mailto:${lead.email}` : '' },
                { icon: Ico.pin(14),   label:'Location', value: location,    href: '' },
              ].map((c, i) => (
                <div key={c.label} className="flex items-center gap-2.5 px-4 py-3 min-w-0"
                  style={{ borderLeft: i === 0 ? 'none' : '1px solid var(--border)' }}>
                  <span className="flex items-center justify-center flex-shrink-0"
                    style={{ width:30, height:30, borderRadius:10, background:'var(--primary-soft)', color:'var(--primary)' }}>{c.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div style={{ fontSize:10, fontWeight:600, letterSpacing:'0.05em', textTransform:'uppercase', color:'var(--text-3)' }}>{c.label}</div>
                    {c.value ? (
                      c.href
                        ? <a href={c.href} className="truncate block hover:underline" style={{ fontSize:12.5, fontWeight:600, color:'var(--text)' }} title={c.value}>{c.value}</a>
                        : <div className="truncate" style={{ fontSize:12.5, fontWeight:600, color:'var(--text)' }} title={c.value}>{c.value}</div>
                    ) : <div style={{ fontSize:12.5, color:'var(--text-3)' }}>—</div>}
                  </div>
                  {c.value && (
                    <button onClick={() => copy(c.value, c.label)} title={`Copy ${c.label}`} className="act-btn flex-shrink-0"
                      style={{ background:'transparent', color:'var(--text-3)', padding:3 }}>{Ico.copy(12)}</button>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {/* ── Stats ──────────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Deal Value">
              <div style={{ fontSize:20, fontWeight:800, color:'var(--text)', letterSpacing:'-0.02em', lineHeight:1.1 }}>
                {lead.dealValue ? `₹${Number(lead.dealValue).toLocaleString('en-IN')}` : <span style={{ color:'var(--text-3)', fontWeight:700 }}>—</span>}
              </div>
            </Stat>
            <Stat label="Lead Score">
              <div className="flex items-center gap-2">
                <div style={{ fontSize:20, fontWeight:800, color: score == null ? 'var(--text-3)' : 'var(--text)', letterSpacing:'-0.02em', lineHeight:1.1 }}>
                  {score ?? '—'}
                </div>
                {score != null && (
                  <div style={{ flex:1, height:5, background:'var(--surface-3)', borderRadius:9999, overflow:'hidden' }}>
                    <div style={{ height:'100%', width:`${score}%`, background:scoreTone, borderRadius:9999 }} />
                  </div>
                )}
              </div>
            </Stat>
            <Stat label="Owner">
              {owner ? (
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar name={owner.name} size={24} />
                  <span className="truncate" style={{ fontSize:13, fontWeight:700, color:'var(--text)' }} title={owner.name}>{owner.name}</span>
                </div>
              ) : <div style={{ fontSize:13, fontWeight:700, color:'var(--text-3)' }}>Unassigned</div>}
            </Stat>
            <Stat label={lead.nextFollowUpAt ? 'Next Follow-up' : 'Last Activity'}>
              <div style={{ fontSize:13, fontWeight:700, color:'var(--text)' }}>
                {fmtDate(lead.nextFollowUpAt || lead.lastActivityAt) || <span style={{ color:'var(--text-3)' }}>—</span>}
              </div>
            </Stat>
          </div>

          {/* ── Detail columns ─────────────────────────────────────────── */}
          <div className="grid lg:grid-cols-3 gap-4 items-start">

            {/* Left column */}
            <div className="lg:col-span-2 flex flex-col gap-4">

              {(lead.message || lead.notes) && (
                <Card>
                  <SectionHead icon={Ico.note(14)} title="Enquiry" />
                  {lead.message && (
                    <div style={{ background:'var(--surface-2)', borderRadius:12, padding:'12px 14px',
                      borderLeft:'3px solid var(--primary)', fontSize:13, lineHeight:1.6, color:'var(--text)', whiteSpace:'pre-wrap' }}>
                      {lead.message}
                    </div>
                  )}
                  {lead.notes && (
                    <div style={{ marginTop: lead.message ? 12 : 0 }}>
                      <div style={{ fontSize:10, fontWeight:600, letterSpacing:'0.05em', textTransform:'uppercase', color:'var(--text-3)', marginBottom:5 }}>Internal Notes</div>
                      <div style={{ fontSize:12.5, lineHeight:1.6, color:'var(--text-2)', whiteSpace:'pre-wrap' }}>{lead.notes}</div>
                    </div>
                  )}
                </Card>
              )}

              {/* Where the lead came from */}
              <Card>
                <SectionHead icon={Ico.megaphone(14)} title="Marketing Attribution"
                  hint={hasAttribution ? undefined : 'nothing captured'} />
                {hasAttribution ? (
                  <div className="flex flex-col gap-4">
                    {([
                      { key:'campaign',  label:'Campaign',         icon:Ico.megaphone(12), fields:campaign },
                      { key:'analytics', label:'Google Analytics', icon:Ico.chart(12),     fields:analytics },
                      { key:'landing',   label:'Landing Page',     icon:Ico.page(12),      fields:landing },
                    ] as const).filter(g => filled(g.fields).length > 0).map((g, i) => (
                      <div key={g.key} style={{ paddingTop: i === 0 ? 0 : 14, borderTop: i === 0 ? 'none' : '1px dashed var(--border)' }}>
                        <div className="flex items-center gap-1.5 mb-2.5" style={{ fontSize:11, fontWeight:700, color:'var(--text-2)' }}>
                          {g.icon}{g.label}
                        </div>
                        <FieldGrid fields={g.fields as unknown as Field[]} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize:12, color:'var(--text-3)', lineHeight:1.6 }}>
                    No campaign or analytics data arrived with this lead. Website forms send it automatically —
                    manual leads have none unless it is keyed in.
                  </div>
                )}
              </Card>

              {/* Data captured by the website form that submitted this lead */}
              {customEntries.length > 0 && (
                <Card>
                  <SectionHead icon={Ico.page(14)} title="Form Submission Data" hint={`${customEntries.length} fields`} />
                  <FieldGrid fields={customEntries.map(([k, v]) => ({
                    label: prettyKey(k),
                    value: typeof v === 'object' ? JSON.stringify(v) : v,
                  }))} />
                </Card>
              )}
            </div>

            {/* Right column */}
            <div className="flex flex-col gap-4">
              <Card>
                <SectionHead icon={<NavIcon name="leads" size={13} />} title="Lead Details" />
                <div className="flex flex-col">
                  {[
                    ['Source',         String(lead.source||'').toLowerCase().replace(/_/g,' ')],
                    ['Created',        fmtDate(lead.createdAt)],
                    ['Updated',        fmtDate(lead.updatedAt)],
                    ['Last Activity',  fmtDate(lead.lastActivityAt)],
                    ['Next Follow-up', fmtDate(lead.nextFollowUpAt)],
                  ].filter(([,v]) => v).map(([k,v], i) => (
                    <div key={k} className="flex items-center justify-between gap-3 py-2"
                      style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                      <span style={{ fontSize:11.5, color:'var(--text-2)' }}>{k}</span>
                      <span className="truncate capitalize" style={{ fontSize:12, fontWeight:600, color:'var(--text)', maxWidth:'62%', textAlign:'right' }} title={String(v)}>{v}</span>
                    </div>
                  ))}
                  {Array.isArray(lead.tags) && lead.tags.length > 0 && (
                    <div className="py-2" style={{ borderTop:'1px solid var(--border)' }}>
                      <div style={{ fontSize:11.5, color:'var(--text-2)', marginBottom:6 }}>Tags</div>
                      <div className="flex flex-wrap gap-1.5">
                        {lead.tags.map((t: string) => (
                          <span key={t} style={{ fontSize:10.5, fontWeight:600, padding:'2px 8px', borderRadius:9999, background:'var(--primary-soft)', color:'var(--primary)' }}>{t}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 py-2" style={{ borderTop:'1px solid var(--border)' }}>
                    <span style={{ fontSize:11.5, color:'var(--text-2)' }}>Lead ID</span>
                    <button onClick={() => copy(lead.leadId, 'Lead ID')} title="Copy lead ID"
                      className="flex items-center gap-1.5 min-w-0" style={{ background:'none', border:'none', cursor:'pointer', color:'var(--text-2)' }}>
                      <span className="truncate" style={{ fontSize:11, fontFamily:'ui-monospace, monospace', maxWidth:130 }}>{lead.leadId}</span>
                      {Ico.copy(12)}
                    </button>
                  </div>
                </div>
              </Card>

              {Array.isArray(lead.activities) && lead.activities.length > 0 && (
                <Card>
                  <SectionHead icon={Ico.clock(14)} title="Activity" hint={`${lead.activities.length}`} />
                  <div className="flex flex-col">
                    {lead.activities.map((a: any, i: number) => {
                      const tone = ACTIVITY_TONE[a.type] || 'var(--text-3)';
                      const last = i === lead.activities.length - 1;
                      return (
                        <div key={a.activityId || i} className="flex gap-2.5">
                          <div className="flex flex-col items-center flex-shrink-0" style={{ width:10 }}>
                            <span style={{ width:7, height:7, borderRadius:'50%', background:tone, marginTop:5, boxShadow:`0 0 0 3px color-mix(in srgb, ${tone} 18%, transparent)` }} />
                            {!last && <span style={{ width:1, flex:1, background:'var(--border)', margin:'4px 0' }} />}
                          </div>
                          <div className="min-w-0" style={{ paddingBottom: last ? 0 : 14 }}>
                            <div style={{ fontSize:12, lineHeight:1.55, color:'var(--text)', wordBreak:'break-word' }}>{a.description}</div>
                            <div style={{ fontSize:10.5, color:'var(--text-3)', marginTop:3 }}>
                              <span style={{ color:tone, fontWeight:700 }}>{String(a.type||'').toLowerCase().replace(/_/g,' ')}</span>
                              {a.createdAt ? ` · ${fmtWhen(a.createdAt)}` : ''}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}

              {lead.pageUrl && (
                <a href={lead.pageUrl} target="_blank" rel="noopener noreferrer" className="lux-card flex items-center gap-2.5 p-3.5"
                  style={{ background:'var(--surface)', border:'1px solid var(--border)', borderRadius:16, color:'var(--primary)' }}>
                  <span className="flex items-center justify-center flex-shrink-0"
                    style={{ width:30, height:30, borderRadius:10, background:'var(--primary-soft)' }}>{Ico.link(14)}</span>
                  <div className="min-w-0">
                    <div style={{ fontSize:12, fontWeight:700 }}>Open the page they filled in</div>
                    <div className="truncate" style={{ fontSize:10.5, color:'var(--text-3)' }}>{lead.pageUrl.replace(/^https?:\/\/(www\.)?/, '')}</div>
                  </div>
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
      <ToastContainer />
    </>
  );
}
