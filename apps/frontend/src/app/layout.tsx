import type { Metadata } from 'next';
import Link from 'next/link';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import Scene3DBackground from '@/components/ui/Scene3DBackground';
import MouseGlow from '@/components/ui/MouseGlow';
import PageTransition from '@/components/ui/PageTransition';
import CookieConsent from '@/components/CookieConsent';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'FeasibilityAdvisor | Business Feasibility & E-Commerce Planning', template: '%s | FeasibilityAdvisor' },
  description:
    'Evaluate business ideas in Pakistan with market insights, indicative feasibility scores, cost planning, and e-commerce store tools.',
  applicationName: 'FeasibilityAdvisor',
  robots: { index: true, follow: true },
  icons: { icon: '/favicon.svg', shortcut: '/favicon.svg' },
  keywords: [
    'Pakistan E-Commerce',
    'Business Feasibility Advisor',
    'Provisional MCDA',
    'COD Storefront Generator',
    'Lahore Karachi Islamabad Retail',
    'OpenStreetMap Overpass',
  ],
  authors: [{ name: 'Muhammad Arslan' }],
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://feasibilityadvisor.pk'),
  openGraph: {
    title: 'FeasibilityAdvisor | Business Feasibility & E-Commerce Planning',
    description:
      'Evaluate Pakistan-focused business ideas with available competitor data, disclosed cost estimates, and a provisional MCDA index.',
    type: 'website',
    locale: 'en_PK',
    url: '/',
    siteName: 'FeasibilityAdvisor',
  },
  twitter: { card: 'summary_large_image', title: 'FeasibilityAdvisor | Business Feasibility & E-Commerce Planning', description: 'Evaluate business ideas in Pakistan with market insights and indicative feasibility tools.' },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${plusJakartaSans.variable}`}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- App Router root layout loads the icon font once for the whole app */}
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#0b1326] text-[#dae2fd] font-sans antialiased selection:bg-[#10b981]/30 selection:text-[#4edea3]">
        <Scene3DBackground />
        <MouseGlow />
        <PageTransition />
        {children}
        <footer className="border-t border-white/10 px-5 py-8 text-center text-sm text-[var(--on-surface-variant)]">
          <nav aria-label="Legal links" className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
            <Link href="/privacy" className="underline-offset-4 hover:text-[var(--primary)] hover:underline">Privacy Policy</Link>
            <Link href="/terms" className="underline-offset-4 hover:text-[var(--primary)] hover:underline">Terms &amp; Conditions</Link>
          </nav>
          <p className="mt-4">© {new Date().getFullYear()} FeasibilityAdvisor. Estimates are informational, not professional advice.</p>
        </footer>
        <CookieConsent />
      </body>
    </html>
  );
}
