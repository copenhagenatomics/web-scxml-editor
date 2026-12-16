import type { Metadata } from 'next';
import { DM_Sans, Geist_Mono } from 'next/font/google';
import { Analytics } from '@vercel/analytics/react';
import { PRE_READY_STUB_SCRIPT } from '@/lib/host-api/pre-ready-stub';
import { isReadOnlyBuild } from '@/lib/read-only';
import { themeInitScript } from '@/lib/theme/theme-init-script';
import './globals.css';

const dmSans = DM_Sans({
  variable: '--font-dm-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'SCXML Parser & Editor',
  description: 'SCXML Parser & Editor',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang='en' suppressHydrationWarning>
      <body
        className={`${dmSans.variable} ${geistMono.variable} antialiased`}
      >
        {/* Pre-init stub so host apps can call window.ScxmlEditorAPI before React mounts.
            Queued calls are drained by useHostAPIBridge() (src/app/_hooks/use-host-api-bridge.ts,
            called from page.tsx) once the real API is ready. Script source lives in
            src/lib/host-api/pre-ready-stub.ts so tests can execute the same code. */}
        <script dangerouslySetInnerHTML={{ __html: PRE_READY_STUB_SCRIPT }} />
        {/* Apply the theme before paint to avoid a flash (host-chosen in the read-only build). */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript(isReadOnlyBuild()) }} />
        {children}
        {/* The read-only build runs inside Plots (incl. offline on-prem sites): no analytics. */}
        {!isReadOnlyBuild() && <Analytics />}
      </body>
    </html>
  );
}
