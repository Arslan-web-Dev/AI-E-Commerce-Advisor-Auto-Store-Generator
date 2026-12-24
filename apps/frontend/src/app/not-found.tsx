import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-[70vh] flex-col items-center justify-center px-6 py-20 text-center text-[var(--on-surface)]">
      <p className="text-sm font-bold uppercase tracking-[0.25em] text-[var(--primary)]">404 · Page not found</p>
      <h1 className="mt-5 text-5xl font-bold tracking-tight sm:text-7xl">This page went off the map.</h1>
      <p className="mt-5 max-w-lg text-base leading-7 text-[var(--on-surface-variant)]">The page may have moved, the link may be outdated, or the address may be incorrect.</p>
      <Link href="/" className="mt-8 inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--primary)] px-6 py-3 font-semibold text-primary-foreground transition hover:brightness-110">Return to homepage</Link>
    </main>
  );
}
