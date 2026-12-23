'use client';
import { useEffect, useState, useCallback, Suspense } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Sidebar from '@/components/layout/Sidebar';
import HubSidebar from '@/components/finance-hub/HubSidebar';
import GoogleAnalytics from '@/components/GoogleAnalytics';
import { hubOnlyUser } from '@/components/layout/nav';
import { companyApi } from '@/lib/api';

function HamburgerIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
      <path fillRule="evenodd" d="M3 5a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 10a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM3 15a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
    </svg>
  );
}

function GALoader() {
  const [gaId,   setGaId]   = useState('');
  const [domain, setDomain] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const coData = await companyApi.mine();
        const co = coData.companies?.[0];
        if (!co) return;
        const s = await companyApi.getSettings(co.companyId);
        const gaTrackingId = s?.settings?.gaTrackingId || '';
        const siteDomain   = s?.domain || s?.website?.replace(/^https?:\/\//, '').split('/')[0] || '';
        if (gaTrackingId) {
          setGaId(gaTrackingId);
          setDomain(siteDomain);
        }
      } catch {}
    })();
  }, []);

  if (!gaId) return null;
  return (
    <Suspense fallback={null}>
      <GoogleAnalytics gaId={gaId} domain={domain} />
    </Suspense>
  );
}

const HUB = '/dashboard/finance-hub', FORMS = [`${HUB}/settings`, `${HUB}/invoices/new`];

function CookieGuard() {
  const router = useRouter();
  useEffect(() => {
    // If cookie is missing but localStorage has a token, restore it so middleware doesn't redirect to /login
    const token = localStorage.getItem('accessToken');
    if (!token) { router.replace('/login'); return; }
    const hasCookie = document.cookie.split(';').some(c => c.trim().startsWith('accessToken='));
    if (!hasCookie) {
      document.cookie = `accessToken=${token}; path=/; max-age=604800`;
    }
  }, [router]);
  return null;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // The Finance Hub sits behind the same login but has its own menu
  const path = usePathname(), router = useRouter(), Menu = path.startsWith(HUB) ? HubSidebar : Sidebar;
  // Until the login is known nothing is drawn; a Finance Hub only login is always taken back there
  const [only, setOnly] = useState<boolean | null>(null), away = !!only && (!(path === HUB || path.startsWith(HUB + '/')) || FORMS.includes(path));
  useEffect(() => { setOnly(hubOnlyUser()); }, []);
  useEffect(() => { if (away) router.replace(HUB); }, [away, router]);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  if (only === null || away) return <div className="h-screen" style={{ background: 'var(--bg)' }}><CookieGuard /></div>;
  return (
    <div className="flex h-screen overflow-hidden" style={{ background: 'var(--bg)' }}>
      <CookieGuard />
      {!only && <GALoader />}
      <Menu mobileOpen={sidebarOpen} onMobileClose={closeSidebar} />

      {/* Mobile hamburger button — fixed over topbar area */}
      <button
        className="md:hidden fixed top-3 left-3.5 z-30 w-8 h-8 flex items-center justify-center flex-shrink-0"
        style={{ background: 'var(--grad-brand)', color: '#ffffff', borderRadius: 10, boxShadow: '0 4px 12px -4px rgba(37,99,235,0.5)' }}
        onClick={() => setSidebarOpen(true)}
        aria-label="Open menu"
      >
        <HamburgerIcon />
      </button>

      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {children}
      </main>
    </div>
  );
}
