import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'Learn how FeasibilityAdvisor handles account, business-input, and website usage information.',
  alternates: { canonical: '/privacy' },
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-4xl px-5 py-16 text-[var(--on-surface)] sm:px-8">
      <Link href="/" className="text-sm font-semibold text-[var(--primary)] hover:underline">← Back to home</Link>
      <header className="mt-8 border-b border-border pb-8">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--primary)]">Legal</p>
        <h1 className="mt-3 text-4xl font-bold tracking-tight sm:text-5xl">Privacy Policy</h1>
        <p className="mt-4 text-sm text-[var(--on-surface-variant)]">Last updated: December 2, 2026</p>
      </header>
      <div className="prose prose-invert mt-10 max-w-none space-y-7 leading-7 text-[var(--on-surface-variant)]">
        <section><h2 className="text-xl font-semibold text-foreground">1. About this policy</h2><p>FeasibilityAdvisor is an academic business-feasibility and e-commerce advisory project focused on Pakistan. This policy explains the categories of information the application may process when you browse the site or use its features.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">2. Information you provide</h2><p>Depending on the features you use, information may include account and authentication details, business idea descriptions, selected business categories and locations, budget assumptions, and information submitted through forms. Please do not submit passwords, payment-card details, or sensitive personal information in business descriptions.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">3. How information is used</h2><p>Information is used to provide authentication, save and retrieve your projects where supported, calculate indicative feasibility results, generate recommendations and reports, protect the service, and troubleshoot reliability issues.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">4. AI and third-party services</h2><p>Some advisory features may send the relevant prompt or business inputs to an AI provider configured by the application operator. The application may also use Supabase for authentication and database services, and hosting or analytics providers when configured. Those providers process information under their own terms and privacy policies. Do not enter information you are not authorized to share.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">5. Cookies and local storage</h2><p>Essential storage may be used for login sessions, security, and remembering your cookie choice. Optional analytics technologies are enabled only after you consent through the cookie banner, where analytics has been configured. You can change your choice by clearing this site&apos;s local storage and revisiting the site.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">6. Security and retention</h2><p>Reasonable technical and organizational safeguards are used, but no internet service can guarantee absolute security. Information is retained only as needed for the application&apos;s operation, legal obligations, and legitimate academic or operational purposes, subject to the capabilities and settings of connected providers.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">7. Your choices</h2><p>Use the account controls available in the application to manage your profile and projects. You may decline optional analytics cookies. For a privacy request, contact the project operator through the contact channel published with the deployed application.</p></section>
        <section><h2 className="text-xl font-semibold text-foreground">8. Changes</h2><p>This policy may be updated as the project evolves. The date at the top indicates the latest revision.</p></section>
        <p className="border-t border-border pt-6 text-sm">This page is a project privacy notice, not legal advice. Before commercial launch, have the policy reviewed for the laws and jurisdictions that apply to the operator and its users.</p>
      </div>
    </main>
  );
}
