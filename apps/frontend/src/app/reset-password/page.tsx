'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import Reveal from '@/components/ui/Reveal';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

export default function ResetPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const supabase = createClient();

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setLoading(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/update-password`,
      });

      if (error) {
        console.error('[Reset Password Error]:', error.message);
      }

      // Avoid account enumeration: always show success message regardless of whether email exists
      setSubmitted(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Reset request failed';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Reveal>
    <div className="min-h-screen bg-background flex flex-col justify-center items-center p-4 selection:bg-primary/30 selection:text-primary">
      <div className="fixed right-4 top-4 z-50">
        <ThemeSelector />
      </div>
      <div className="w-full max-w-md glass-strong ui-card-3d rounded-2xl p-6 sm:p-8 space-y-6">
        {/* Top Back Link */}
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground transition-colors"
        >
          <span className="material-symbols-outlined text-[18px]">arrow_back</span>
          <span>Back to Sign In</span>
        </Link>

        <div>
          <div className="w-12 h-12 rounded-xl bg-primary/15 text-primary flex items-center justify-center mb-4">
            <span className="material-symbols-outlined text-[26px]">lock_reset</span>
          </div>
          <h1 className="font-display text-[24px] font-bold text-foreground">
            Reset Your Password
          </h1>
          <p className="text-[13px] text-muted-foreground mt-1.5 leading-relaxed">
            Enter your registered email address and we&apos;ll send you a cryptographic reset link.
          </p>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-destructive/20 border border-destructive/40 text-destructive text-[13px]">
            {errorMessage}
          </div>
        )}

        {submitted ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-success/20 border border-primary/40 text-foreground text-[13px] space-y-2">
              <div className="flex items-center gap-2 text-primary font-semibold">
                <span className="material-symbols-outlined text-[20px]">mark_email_read</span>
                <span>Reset Instructions Dispatched</span>
              </div>
              <p className="text-muted-foreground leading-relaxed">
                If an account matches <strong className="text-foreground">{email}</strong>, a secure link to update your password has been sent. Please check your inbox and spam folder.
              </p>
            </div>
            <Link
              href="/login"
              className="w-full inline-flex items-center justify-center py-3 rounded-xl bg-muted hover:bg-surface-high text-foreground text-[13px] font-semibold transition-colors"
            >
              Return to Login
            </Link>
          </div>
        ) : (
          <form onSubmit={handleResetRequest} className="space-y-4">
            <div className="space-y-1">
              <label className="block text-[13px] font-medium text-foreground" htmlFor="resetEmail">
                Account Email
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3.5 top-3 text-[18px] text-muted-foreground">
                  mail
                </span>
                <input
                  id="resetEmail"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="founder@venture.pk"
                  className="w-full bg-surface-low text-foreground placeholder:text-muted-foreground py-2.5 px-4 pl-10 rounded-xl border border-border outline-none focus:border-primary transition-colors text-[14px]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-[14px] py-3 rounded-xl shadow-lg shadow-primary/25 transition-all duration-150 flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <span>Send Password Reset Link</span>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
    </Reveal>
  );
}
