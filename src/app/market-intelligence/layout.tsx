import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Market Intelligence',
  description:
    'Explore Punjab district benchmarks, demand signals, and market intelligence for business planning in Pakistan.',
  alternates: { canonical: '/market-intelligence' },
};

export default function MarketIntelligenceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
