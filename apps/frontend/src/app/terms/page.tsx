import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms and Conditions',
  description: 'Read the terms for using FeasibilityAdvisor business-feasibility and store-planning features.',
  alternates: { canonical: '/terms' },
};

export default function TermsPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-4xl px-5 py-16 text-[var(--on-surface)] sm:px-8">
      <Link href="/" className="text-sm font-semibold text-[var(--primary)] hover:underline">← Back to home</Link>
      <header className="mt-8 border-b border-border pb-8">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--primary)]">Legal</p>
        <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">Terms and Conditions</h1>
        <p className="mt-4 text-sm text-[var(--on-surface-variant)]">Last updated: December 2, 2026</p>
      </header>
      <div className="mt-10 space-y-7 leading-7 text-[var(--on-surface-variant)]">
        <section><h2 className="text-xl font-semibold text-foreground">1. Acceptance</h2><p>By accessing or using FeasibilityAdvisor, you agree to these terms. If you do not agree, do not use the application.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">2. Nature of the service</h2><p>The application provides business-planning tools, market context, estimates, feasibility indicators, AI-generated suggestions, and optional e-commerce store-drafting capabilities. Features and data coverage may change as this academic project develops.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">3. No professional or investment advice</h2><p>All scores, forecasts, rent or cost estimates, market indicators, and recommendations are informational and indicative. They are not guarantees and are not financial, investment, legal, tax, or professional advice. Verify important information independently and consult qualified professionals before making business or financial decisions.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">4. Your responsibilities</h2><p>You are responsible for the accuracy and legality of information you submit, safeguarding your account credentials, and ensuring you have rights to any content you upload. Do not misuse the service, attempt unauthorized access, interfere with its operation, or submit unlawful, harmful, or deceptive content.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">5. AI-generated content and external data</h2><p>AI outputs and third-party datasets may be incomplete, outdated, or incorrect. You must review outputs before relying on them. External services and data sources may have separate terms, availability limits, and privacy practices.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">6. Availability and intellectual property</h2><p>The service is provided on an evolving, as-available basis. We may modify, suspend, or discontinue features. The application software and branding are protected by applicable intellectual-property laws; you retain rights to content you submit, subject to the permissions needed to operate the service.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">7. Limitation</h2><p>To the extent permitted by applicable law, the project operator is not liable for indirect or consequential loss arising from reliance on estimates, recommendations, service interruptions, or third-party information. Nothing in these terms excludes liability that cannot legally be excluded.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">8. Updates and contact</h2><p>These terms may be revised as the project evolves. Continued use after an update means you accept the revised terms. Contact the project operator through the contact channel published with the deployed application for questions.</p></section>
        <p className="border-t border-border pt-6 text-sm">This template is not legal advice. Obtain a legal review before commercial use and replace project-operator details with verified business information.</p>
      </div>
    </main>
  );
}
