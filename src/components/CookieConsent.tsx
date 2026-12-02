'use client';

import { useEffect, useState } from 'react';
import Script from 'next/script';

type Consent = { essential: true; analytics: boolean; savedAt: string };
const STORAGE_KEY = 'feasibilityadvisor-cookie-consent';

export default function CookieConsent() {
  const [choice, setChoice] = useState<Consent | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) setChoice(JSON.parse(saved) as Consent);
      else setShowBanner(true);
    } catch {
      setShowBanner(true);
    }
  }, []);

  function save(analytics: boolean) {
    const next: Consent = { essential: true, analytics, savedAt: new Date().toISOString() };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* Consent remains active for this session. */ }
    setChoice(next);
    setShowBanner(false);
  }

  return (
    <>
      {choice?.analytics && measurementId && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`} strategy="afterInteractive" />
          <Script id="google-analytics-consent" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || []; function gtag(){window.dataLayer.push(arguments);} window.gtag = gtag; gtag('js', new Date()); gtag('config', '${measurementId}', { anonymize_ip: true });`}
          </Script>
        </>
      )}
      {showBanner && (
        <section role="dialog" aria-modal="false" aria-labelledby="cookie-title" className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-3xl rounded-2xl border border-white/15 bg-[#101a2d] p-5 text-[#dae2fd] shadow-2xl sm:inset-x-6 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <h2 id="cookie-title" className="text-base font-semibold">Your privacy choices</h2>
              <p className="mt-2 text-sm leading-6 text-[#c2cde2]">We use essential storage for sign-in and security. Optional analytics helps us understand site usage and stays off unless you agree. Read our <a className="text-[#6ffbbe] underline underline-offset-2" href="/privacy">Privacy Policy</a>.</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" onClick={() => save(false)} className="min-h-10 rounded-lg border border-white/25 px-4 text-sm font-medium hover:bg-white/10">Essential only</button>
              <button type="button" onClick={() => save(true)} className="min-h-10 rounded-lg bg-[#4edea3] px-4 text-sm font-semibold text-[#003824] hover:brightness-110">Accept analytics</button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
