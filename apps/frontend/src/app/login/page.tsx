'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient, getBrowserSupabaseConfigError } from '@/lib/supabase/client';
import { resolveAuthErrorMessage } from '@/lib/auth/error-messages';
import { APP_IMAGES } from '@/lib/visual-assets';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMode = searchParams.get('mode') === 'signup' ? 'signup' : 'signin';
  const initialError = resolveAuthErrorMessage(searchParams.get('error'));
  const rawRedirect = searchParams.get('redirectTo') || '/account/security';
  const redirectTo =
    rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') && !rawRedirect.startsWith('/\\') && !rawRedirect.includes('://')
      ? rawRedirect
      : '/account/security';

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(initialError);
  const [successMessage, setSuccessMessage] = useState('');

  const supabase = createClient();

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchParams.get('mode') === 'signup') setAuthMode('signup');
    }, 0);
    return () => clearTimeout(timer);
  }, [searchParams]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    setLoading(true);
    try {
      const configError = getBrowserSupabaseConfigError();
      if (configError) throw new Error(configError);

      if (authMode === 'signup') {
        if (password.length < 8) {
          setErrorMessage('Password must be at least 8 characters long.');
          setLoading(false);
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTo)}`,
          },
        });
        if (error) {
          if (error.message.toLowerCase().includes('already registered')) {
            setSuccessMessage('If this email is eligible, a confirmation link has been dispatched to your inbox.');
          } else {
            setErrorMessage(error.message);
          }
        } else if (data.session) {
          router.push(redirectTo);
          router.refresh();
        } else {
          setSuccessMessage('Account registration initiated! Please check your email inbox to verify your account.');
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          setErrorMessage(error.message);
        } else if (data.user) {
          const { data: profile } = await supabase.from('profiles').select('role, must_change_password').eq('id', data.user.id).maybeSingle();
          if (profile?.must_change_password) router.push('/update-password?forced=true');
          else if (profile?.role === 'admin' && redirectTo === '/account/security') router.push('/admin');
          else router.push(redirectTo);
          router.refresh();
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error && /failed to fetch|networkerror/i.test(err.message)
        ? 'Could not reach Supabase Auth. Check the deployment Supabase URL and public anon key, then try again.'
        : err instanceof Error ? err.message : 'Authentication failed';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage('');
    setOauthLoading(true);
    try {
      const configError = getBrowserSupabaseConfigError();
      if (configError) throw new Error(configError);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTo)}`,
          queryParams: { access_type: 'offline', prompt: 'consent' },
        },
      });
      if (error) { setErrorMessage(error.message); setOauthLoading(false); }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google OAuth initialization failed';
      setErrorMessage(msg);
      setOauthLoading(false);
    }
  };

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-12 min-h-screen">
      <div className="fixed right-4 top-4 z-50">
        <ThemeSelector />
      </div>
      {/* Left visual panel */}
      <div className="hidden lg:flex lg:col-span-5 relative flex-col justify-between p-8 xl:p-12 overflow-hidden border-r border-border">
        <div className="absolute inset-0">
          <Image src={APP_IMAGES.auth.src} alt={APP_IMAGES.auth.alt} fill priority sizes="42vw" className="object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-background/70 via-background/75 to-background/90" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_35%)]" />
        </div>

        <div className="relative z-10 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-background/70 backdrop-blur-sm border border-border flex items-center justify-center p-1.5 shadow-md">
              <span className="material-symbols-outlined text-primary text-[22px]">radar</span>
            </div>
            <span className="font-display text-[18px] font-bold text-foreground">Feasibility<span className="text-primary">Advisor</span></span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-background/60 backdrop-blur-sm border border-border text-muted-foreground text-[11px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
            Secure access
          </span>
        </div>

        <div className="relative z-10 my-8 space-y-5">
          <div>
            <p className="text-primary text-[12px] font-semibold uppercase tracking-widest mb-3">Plan smarter. Launch confidently.</p>
            <h2 className="font-display text-[34px] xl:text-[42px] font-bold text-foreground leading-tight max-w-md">Your business decisions, backed by clear evidence.</h2>
            <p className="text-[14px] text-foreground mt-4 max-w-md leading-relaxed">Evaluate feasibility, understand local market signals, and prepare a storefront plan from one professional workspace.</p>
          </div>

          <div className="bg-background/55 backdrop-blur-md border border-border rounded-2xl p-5 shadow-xl max-w-md">
            <div className="grid grid-cols-2 gap-3 text-[12px]">
              <div className="bg-muted/50 p-3 rounded-lg border border-border/70">
                <span className="text-[10px] text-muted-foreground uppercase font-mono block">Market context</span>
                <span className="font-semibold text-foreground mt-1 block">Location-aware analysis</span>
              </div>
              <div className="bg-muted/50 p-3 rounded-lg border border-border/70">
                <span className="text-[10px] text-muted-foreground uppercase font-mono block">Planning</span>
                <span className="font-semibold text-primary mt-1 block">Budget & risk clarity</span>
              </div>
              <div className="bg-muted/50 p-3 rounded-lg border border-border/70">
                <span className="text-[10px] text-muted-foreground uppercase font-mono block">Store setup</span>
                <span className="font-semibold text-foreground mt-1 block">COD-ready storefront</span>
              </div>
              <div className="bg-muted/50 p-3 rounded-lg border border-border/70">
                <span className="text-[10px] text-muted-foreground uppercase font-mono block">Security</span>
                <span className="font-semibold text-foreground mt-1 block">Role-based access</span>
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 bg-background/55 backdrop-blur-sm border border-border rounded-xl p-4 text-[13px] text-foreground max-w-md">
          <p className="italic mb-2">&ldquo;A practical platform for testing an idea before investing real money.&rdquo;</p>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-[10px] font-bold font-mono">PK</div>
            <span className="text-[11px] font-medium text-foreground">Built for Pakistan&apos;s business landscape</span>
          </div>
        </div>
      </div>

      {/* Right form panel */}
      <div className="lg:col-span-7 flex flex-col justify-center items-center p-6 sm:p-10 lg:p-16 bg-background relative">
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_80%_10%,color-mix(in_srgb,var(--primary)_8%,transparent),transparent_30%)]" />
        <div className="w-full max-w-md mx-auto space-y-6 relative">
          <div className="flex items-center justify-between">
            <Link href="/" className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground transition-colors">
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span>Back to Overview</span>
            </Link>
            <span className="text-[11px] text-primary flex items-center gap-1 font-mono">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
              Secure sign-in
            </span>
          </div>

          <div className="bg-surface-low p-1 rounded-xl flex items-center border border-border">
            <button type="button" onClick={() => { setAuthMode('signin'); setErrorMessage(''); setSuccessMessage(''); }} className={`flex-1 py-2 px-4 rounded-lg text-[13px] font-semibold transition-all ${authMode === 'signin' ? 'bg-primary/20 text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>Sign In</button>
            <button type="button" onClick={() => { setAuthMode('signup'); setErrorMessage(''); setSuccessMessage(''); }} className={`flex-1 py-2 px-4 rounded-lg text-[13px] font-semibold transition-all ${authMode === 'signup' ? 'bg-primary/20 text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>Create Account</button>
          </div>

          <div>
            <h1 className="font-display text-[28px] font-bold text-foreground">{authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
            <p className="text-[13px] text-muted-foreground mt-1">{authMode === 'signup' ? 'Start evaluating ideas, tracking projects, and building your store plan.' : 'Sign in to access your projects, feasibility reports, and store tools.'}</p>
          </div>

          {errorMessage && <div className="p-3.5 rounded-xl bg-destructive/20 border border-destructive/40 text-destructive text-[13px] flex items-start gap-2.5"><span className="material-symbols-outlined text-[18px] flex-shrink-0 mt-0.5">error</span><span>{errorMessage}</span></div>}
          {successMessage && <div className="p-3.5 rounded-xl bg-success/20 border border-primary/40 text-primary text-[13px] flex items-start gap-2.5"><span className="material-symbols-outlined text-[18px] flex-shrink-0 mt-0.5">check_circle</span><span>{successMessage}</span></div>}

          <button type="button" onClick={handleGoogleSignIn} disabled={oauthLoading || loading} className="w-full bg-muted hover:bg-surface-high text-foreground text-[13px] font-semibold py-3 px-4 rounded-xl flex items-center justify-center gap-3 border border-border/50 transition-all duration-150 disabled:opacity-50">
            {oauthLoading ? <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin"></div> : (
              <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24"><path d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.65v3.03h3.88c2.27-2.09 3.66-5.17 3.66-9.12z" fill="#4285F4"/><path d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.03c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.13C3.26 21.36 7.33 24 12 24z" fill="#34A853"/><path d="M5.28 14.29c-.25-.72-.38-1.49-.38-2.29s.13-1.57.38-2.29V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.13z" fill="#FBBC05"/><path d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.13c.95-2.83 3.6-4.96 6.72-4.96z" fill="#EA4335"/></svg>
            )}
            <span>Continue with Google</span>
          </button>

          <div className="relative flex items-center justify-center">
            <div className="w-full h-px bg-muted"></div>
            <span className="absolute bg-background px-3 text-[11px] uppercase tracking-widest text-muted-foreground font-mono">Or continue with email</span>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authMode === 'signup' && (
              <div className="space-y-1">
                <label className="block text-[13px] font-medium text-foreground" htmlFor="fullNameInput">Full Name</label>
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3.5 top-3 text-[18px] text-muted-foreground">person</span>
                  <input id="fullNameInput" type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" className="w-full bg-surface-low text-foreground placeholder:text-muted-foreground py-2.5 px-4 pl-10 rounded-xl border border-border outline-none focus:border-primary transition-colors text-[14px]" />
                </div>
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-[13px] font-medium text-foreground" htmlFor="emailInput">Email Address</label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3.5 top-3 text-[18px] text-muted-foreground">mail</span>
                <input id="emailInput" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full bg-surface-low text-foreground placeholder:text-muted-foreground py-2.5 px-4 pl-10 rounded-xl border border-border outline-none focus:border-primary transition-colors text-[14px]" />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block text-[13px] font-medium text-foreground" htmlFor="passwordInput">Password</label>
                {authMode === 'signin' && <Link href="/reset-password" className="text-[12px] text-primary hover:underline transition-colors">Forgot Password?</Link>}
              </div>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3.5 top-3 text-[18px] text-muted-foreground">lock</span>
                <input id="passwordInput" type={showPassword ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min. 8 characters" className="w-full bg-surface-low text-foreground placeholder:text-muted-foreground py-2.5 px-4 pl-10 pr-10 rounded-xl border border-border outline-none focus:border-primary transition-colors text-[14px]" />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3.5 top-3 text-muted-foreground hover:text-foreground transition-colors" aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  <span className="material-symbols-outlined text-[18px]">{showPassword ? 'visibility_off' : 'visibility'}</span>
                </button>
              </div>
            </div>
            <button type="submit" disabled={loading || oauthLoading} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-[14px] py-3 px-6 rounded-xl shadow-lg shadow-primary/25 transition-all duration-150 flex items-center justify-center gap-2 group disabled:opacity-50">
              {loading ? <div className="w-5 h-5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin"></div> : (<><span>{authMode === 'signup' ? 'Create Account' : 'Sign In to Dashboard'}</span><span className="material-symbols-outlined text-[18px] group-hover:translate-x-1 transition-transform">arrow_forward</span></>)}
            </button>
          </form>

          <div className="text-center text-[13px] text-muted-foreground">
            {authMode === 'signup' ? (
              <p>Already have an account? <button type="button" onClick={() => setAuthMode('signin')} className="text-primary font-semibold hover:underline ml-1">Sign in here &rarr;</button></p>
            ) : (
              <p>Don&apos;t have an account yet? <button type="button" onClick={() => setAuthMode('signup')} className="text-primary font-semibold hover:underline ml-1">Register here &rarr;</button></p>
            )}
          </div>

          <div className="flex items-center justify-center gap-2 text-muted-foreground text-[11px] pt-2">
            <span className="material-symbols-outlined text-[16px] text-primary">encrypted</span>
            <span>Protected by Supabase authentication and role-based access controls</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background flex items-center justify-center"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin"></div></div>}>
      <LoginFormContent />
    </Suspense>
  );
}
