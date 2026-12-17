import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/anuphan';
import './globals.css';

// Every page is rendered per request: pages need the user's session, and the CSP nonce
// (src/proxy.ts) can only reach scripts that are rendered per request.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Agency OS', template: '%s · Agency OS' },
  description: 'Ops Console ของ Agency OS',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <html lang="th">
      <body className="min-h-screen bg-white text-slate-900 antialiased">{children}</body>
    </html>
  );
}
