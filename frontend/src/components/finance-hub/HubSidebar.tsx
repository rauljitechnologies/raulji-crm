'use client';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NavIcon, getEffectivePerms, hubOnlyUser } from '@/components/layout/nav';
import { UIIcons, useTheme } from '@/components/ui';

const ROOT = '/dashboard/finance-hub';
const S = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const ITEMS: [string, string, React.ReactNode][] = [
  ['', 'Overview', <NavIcon key="i" name="dashboard" />],
  ['/invoices', 'Income & invoices', <NavIcon key="i" name="quotations" />],
  ['/expenses', 'Expenses', <NavIcon key="i" name="expenses" />],
  ['/entries', 'Custom entries', <svg key="i" {...S}><path d="M12 5v14M5 12h14" /></svg>],
  ['/tax', 'GST & TDS', <svg key="i" {...S}><path d="M19 5 5 19" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></svg>],
  ['/profit', 'Profit & members', <svg key="i" {...S}><circle cx="12" cy="12" r="9" /><path d="M12 3v9l6 6.5" /></svg>],
  ['/reports', 'Reports', <NavIcon key="i" name="analytics" />],
  ['/settings', 'Finance settings', <svg key="i" {...S}><path d="M4 8h9M17 8h3M4 16h3M11 16h9" /><circle cx="15" cy="8" r="2" /><circle cx="9" cy="16" r="2" /></svg>],
];

export default function HubSidebar({ mobileOpen, onMobileClose }: { mobileOpen: boolean; onMobileClose: () => void }) {
  const path = usePathname(), [admin, setAdmin] = useState(false), [only, setOnly] = useState(false), { theme, toggle } = useTheme();
  useEffect(() => { try { const u = JSON.parse(localStorage.getItem('user') || '{}'); setAdmin(['SUPER_ADMIN', 'ADMIN'].includes(u.role) && !!getEffectivePerms(u).finance); } catch {} }, []);
  useEffect(() => { setOnly(hubOnlyUser()); }, []);
  useEffect(() => { onMobileClose(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = only ? ITEMS.filter(([href]) => href !== '/settings') : admin ? ITEMS : [['/me', 'My profit share', ITEMS[5][2]] as [string, string, React.ReactNode]];
  return (
    <>
      {mobileOpen && <div className="fixed inset-0 z-40 md:hidden" style={{ background: 'rgba(11,17,32,0.55)' }} onClick={onMobileClose} />}
      <aside className={`fh-side flex-col flex-shrink-0 ${mobileOpen ? 'fixed inset-y-0 left-0 z-50 flex' : 'hidden md:flex'}`} style={{ width: 228, background: 'var(--surface)', borderRight: '1px solid var(--border)' }}>
        <div className="flex items-center gap-2.5" style={{ padding: '16px 18px 14px' }}>
          <span className="flex-shrink-0" style={{ width: 36, height: 36, borderRadius: 11, background: 'var(--grad-brand)', padding: 3 }}><Image src="/logo.png" alt="" width={30} height={30} style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: 8, background: '#fff' }} /></span>
          <span><b style={{ display: 'block', fontSize: 14.5, fontWeight: 800, color: 'var(--text)' }}>Raulji CRM</b><span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>Finance Hub</span></span>
        </div>
        <nav aria-label="Finance Hub" className="flex-1 overflow-y-auto" style={{ padding: '4px 12px' }}>
          {items.map(([href, text, icon]) => <Link key={href} href={ROOT + href} aria-current={(href ? path.startsWith(ROOT + href) : path === ROOT) ? 'page' : undefined}>{icon}{text}</Link>)}
        </nav>
        <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
          {only ? <a href="/login" onClick={() => { localStorage.clear(); document.cookie = 'accessToken=; path=/; max-age=0'; }}><span style={{ transform: 'rotate(180deg)', display: 'flex' }}>{UIIcons.arrowRight(16)}</span>Log out</a> : <Link href="/dashboard"><span style={{ transform: 'rotate(180deg)', display: 'flex' }}>{UIIcons.arrowRight(16)}</span>Back to CRM</Link>}
          <button type="button" onClick={toggle} className="flex items-center gap-2" style={{ padding: '8px 13px', fontSize: 13, fontWeight: 600, color: 'var(--text-2)', background: 'none', border: 0, cursor: 'pointer' }}>{theme === 'dark' ? UIIcons.sun(15) : UIIcons.moon(15)}{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        </div>
      </aside>
    </>
  );
}
