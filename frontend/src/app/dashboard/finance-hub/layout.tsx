'use client';
import '@/components/finance-hub/hub.css';
import { usePathname } from 'next/navigation';
import { HubProvider, Note } from '@/components/finance-hub/kit';
import MyShare from './me/page';

export default function FinanceHubLayout({ children }: { children: React.ReactNode }) {
  // A member's own page needs no admin data. Everyone else is let in by the server's answer.
  if (usePathname().endsWith('/finance-hub/me')) return <>{children}</>;
  return <HubProvider fallback={(error) => (/permission/i.test(error) ? <MyShare /> : <div className="fh"><div className="fh-in"><Note tone="bad">{error}</Note></div></div>)}>{children}</HubProvider>;
}
