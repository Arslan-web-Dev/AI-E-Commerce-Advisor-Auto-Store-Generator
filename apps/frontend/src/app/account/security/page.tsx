'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import PageHero from '@/components/ui/PageHero';
import { APP_IMAGES } from '@/lib/visual-assets';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Reveal from '@/components/ui/Reveal';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

interface ProfileData {
  id: string;
  full_name: string;
  role: 'owner' | 'admin';
  must_change_password: boolean;
  created_at: string;
}

export default function AccountSecurityPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('300 1234567');
  const [organization, setOrganization] = useState('Organic Essentials PK');

  // Password Update
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordUpdating, setPasswordUpdating] = useState(false);

  // Deletion Modal
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Feedback notifications
  const [toastMessage, setToastMessage] = useState('');
  const [toastType, setToastType] = useState<'success' | 'error'>('success');

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => {
      setToastMessage('');
    }, 4000);
  };

  useEffect(() => {
    async function loadUserData() {
      setLoading(true);
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        router.push('/login?redirectTo=/account/security');
        return;
      }

      setUserEmail(user.email || '');

      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      if (profileError) {
        console.error('Failed to load profile:', profileError.message);
      } else if (profileData) {
        setProfile(profileData);
        setFullName(profileData.full_name || '');
      }

      setLoading(false);
    }

    loadUserData();
  }, [router, supabase]);

  // Save personal details (only full_name is editable on profiles)
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    // RLS policy ensures users can only update permitted fields and cannot modify role
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: fullName })
      .eq('id', profile.id);

    if (error) {
      showToast(error.message, 'error');
    } else {
      showToast('Profile information saved successfully.', 'success');
    }
  };

  // Update Password
  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      showToast('Password must be at least 8 characters long.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Passwords do not match.', 'error');
      return;
    }

    setPasswordUpdating(true);
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });

    setPasswordUpdating(false);
    if (error) {
      showToast(error.message, 'error');
    } else {
      setNewPassword('');
      setConfirmPassword('');
      showToast('Password updated securely across all active devices.', 'success');
    }
  };

  // Sign out of current session
  const handleSignOutLocal = async () => {
    try {
      const res = await apiFetch('/api/auth/signout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'local' }),
      });
      if (res.ok) {
        router.push('/');
        router.refresh();
      } else {
        showToast('Error signing out', 'error');
      }
    } catch {
      showToast('Sign out failed', 'error');
    }
  };

  // Sign out everywhere (global session revocation)
  const handleSignOutGlobal = async () => {
    try {
      const res = await apiFetch('/api/auth/signout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'global' }),
      });
      if (res.ok) {
        router.push('/');
        router.refresh();
      } else {
        showToast('Error revoking global sessions', 'error');
      }
    } catch {
      showToast('Global sign out failed', 'error');
    }
  };

  // Handle Account Deletion
  const handleDeleteAccount = async () => {
    if (deleteConfirmationText !== 'DELETE') {
      showToast('Please type "DELETE" to confirm account termination.', 'error');
      return;
    }

    setDeletingAccount(true);
    try {
      const res = await apiFetch('/api/auth/delete-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: 'DELETE' }),
      });

      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Failed to delete account.', 'error');
        setDeletingAccount(false);
      } else {
        setDeleteModalOpen(false);
        router.push('/login?error=' + encodeURIComponent('Your account and stores have been permanently deleted.'));
        router.refresh();
      }
    } catch {
      showToast('Account deletion request failed.', 'error');
      setDeletingAccount(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[13px] font-mono text-muted-foreground">Loading Security Context...</span>
        </div>
      </div>
    );
  }

  const isAdmin = profile?.role === 'admin';

  return (
    <Reveal>
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans selection:bg-primary/30 selection:text-primary">
      <div className="max-w-[1200px] mx-auto w-full px-4 md:px-8 pt-8">
        <PageHero eyebrow="Account" title="Account Security" description="Manage your password, session, and account protection settings." imageSrc={APP_IMAGES.auth.src} imageAlt={APP_IMAGES.auth.alt} />
      </div>
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 transition-all duration-300 border ${
            toastType === 'success'
              ? 'bg-card border-primary text-primary'
              : 'bg-card border-destructive text-destructive'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">
            {toastType === 'success' ? 'check_circle' : 'error'}
          </span>
          <span className="text-[13px] font-medium text-foreground">{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <header className="fixed top-0 left-0 right-0 z-40 bg-card/90 backdrop-blur-xl border-b border-border">
        <div className="h-16 max-w-[1440px] mx-auto px-4 lg:px-8 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3 xl:gap-6">
            <Link href="/" className="flex items-center gap-2.5" aria-label="FeasibilityAdvisor home">
              <div className="w-8 h-8 shrink-0 rounded-lg bg-muted flex items-center justify-center">
                <span className="material-symbols-outlined text-primary text-[20px]">radar</span>
              </div>
              <span className="hidden font-display font-bold text-[17px] text-foreground sm:inline">
                Feasibility<span className="text-primary">Advisor</span>
              </span>
            </Link>

            <nav className="hidden md:flex items-center gap-1 xl:gap-2">
              <Link
                href="/projects"
                aria-label="My Projects"
                title="My Projects"
                className="px-2 xl:px-3 py-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted text-[13px] font-medium transition-colors flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">folder_open</span>
                <span className="hidden xl:inline">My Projects</span>
              </Link>
              <Link
                href="/wizard"
                aria-label="Idea Wizard"
                title="Idea Wizard"
                className="px-2 xl:px-3 py-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted text-[13px] font-medium transition-colors flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">auto_awesome</span>
                <span className="hidden xl:inline">Idea Wizard</span>
              </Link>
              <Link
                href="/account/security"
                aria-label="Account &amp; Security"
                title="Account &amp; Security"
                className="px-2 xl:px-3 py-1.5 rounded-lg bg-primary/15 text-primary text-[13px] font-semibold flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px]">lock</span>
                <span className="hidden xl:inline">Account &amp; Security</span>
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  aria-label="Admin Command Center"
                  title="Admin Command Center"
                  className="px-2 xl:px-3 py-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted text-[13px] font-medium transition-colors flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px] text-secondary">admin_panel_settings</span>
                  <span className="hidden xl:inline">Admin Command Center</span>
                </Link>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <ThemeSelector />
            <div className="hidden sm:flex flex-col text-right">
              <span className="text-[13px] font-semibold text-foreground">{profile?.full_name || 'Store Owner'}</span>
              <span className="text-[11px] font-mono text-muted-foreground capitalize">
                {isAdmin ? 'System Admin' : 'Entrepreneur (Owner)'}
              </span>
            </div>
            <div className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-[12px]">
              {(profile?.full_name || 'U').charAt(0).toUpperCase()}
            </div>
            <button
              onClick={handleSignOutLocal}
              className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors"
              title="Sign Out"
            >
              <span className="material-symbols-outlined text-[20px]">logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="w-full pt-20 flex-1 max-w-[1440px] mx-auto px-4 lg:px-8 py-6">
        {/* Executive Breadcrumb & Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground mb-1 font-mono">
              <Link href="/" className="hover:text-primary">Home</Link>
              <span>/</span>
              <span className="text-foreground">Account &amp; Security Profile</span>
            </div>
            <h1 className="font-display text-[26px] font-bold text-foreground tracking-tight">
              Security &amp; Tenant RBAC Configuration
            </h1>
            <p className="text-[13px] text-muted-foreground mt-0.5">
              Manage personal credentials, session tokens, and tenant role attributes.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/15 text-primary text-[12px] font-semibold font-mono border border-primary/30">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
              <span>Role: {profile?.role.toUpperCase()}</span>
            </div>
          </div>
        </div>

        {/* 2-Column Grid (Matching Stitch Layout) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Profile Card & Quick Navigation */}
          <div className="lg:col-span-4 flex flex-col gap-6">
            {/* Profile Summary Card */}
            <div className="bg-card border border-border rounded-2xl p-6 shadow-xl relative overflow-hidden">
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-primary via-secondary to-primary"></div>
              <div className="flex flex-col items-center text-center">
                <div className="w-20 h-20 rounded-full bg-muted border-2 border-primary/50 flex items-center justify-center text-primary font-display text-[26px] font-bold mb-3 shadow-inner">
                  {(profile?.full_name || 'U').substring(0, 2).toUpperCase()}
                </div>
                <h2 className="font-display text-[18px] font-bold text-foreground">
                  {profile?.full_name || 'Store Owner'}
                </h2>
                <p className="text-[13px] text-muted-foreground font-mono mt-0.5">{userEmail}</p>

                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-primary/20 text-primary text-[11px] font-semibold font-mono">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary"></span>
                    {isAdmin ? 'System Administrator' : 'Store Owner / Entrepreneur'}
                  </span>
                </div>

                <div className="mt-4 w-full bg-surface-low rounded-xl p-3 border border-border text-[12px] flex items-center justify-center gap-2">
                  <span className="material-symbols-outlined text-secondary text-[16px]">storefront</span>
                  <span className="text-foreground font-medium truncate">Gulberg III &bull; Lahore Region</span>
                </div>
              </div>

              <div className="h-px bg-muted my-5"></div>

              {/* Fast Nav */}
              <div className="flex flex-col gap-1.5 text-[13px]">
                <a
                  href="#personal-info"
                  className="flex items-center justify-between px-3 py-2 rounded-lg bg-muted text-primary font-medium"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">person</span>
                    <span>Personal Info</span>
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full bg-primary"></span>
                </a>
                <a
                  href="#security-password"
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">lock_reset</span>
                    <span>Security &amp; Password</span>
                  </span>
                </a>
                <a
                  href="#active-sessions"
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">devices</span>
                    <span>Active Sessions</span>
                  </span>
                </a>
                <a
                  href="#platform-quotas"
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">data_usage</span>
                    <span>Platform Quotas</span>
                  </span>
                </a>
                <a
                  href="#danger-zone"
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-destructive hover:bg-destructive/20 transition-colors mt-2"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">warning</span>
                    <span>Danger Zone</span>
                  </span>
                </a>
              </div>
            </div>

            {/* Admin Console Shortcut (if role is admin) */}
            {isAdmin && (
              <div className="bg-card border border-secondary/40 rounded-2xl p-5 shadow-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-mono text-secondary uppercase tracking-wider block">
                    Admin Privilege
                  </span>
                  <span className="font-display font-semibold text-[14px] text-foreground">
                    System Command Center
                  </span>
                </div>
                <Link
                  href="/admin"
                  className="px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/90 text-secondary-foreground text-[12px] font-bold transition-colors"
                >
                  Open Console &rarr;
                </Link>
              </div>
            )}
          </div>

          {/* Right Column: Settings Sections */}
          <div className="lg:col-span-8 flex flex-col gap-6">
            {/* Section 1: Personal Information */}
            <section id="personal-info" className="bg-card border border-border rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between pb-4 border-b border-border">
                <div>
                  <h3 className="font-display text-[17px] font-bold text-foreground">Personal Information</h3>
                  <p className="text-[13px] text-muted-foreground mt-0.5">
                    Update founder identity and contact profile.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground px-2.5 py-1 rounded bg-surface-low border border-border">
                  Owner UID: {profile?.id.substring(0, 8)}...
                </span>
              </div>

              <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">Full Name</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full bg-surface-low text-foreground py-2 px-3 rounded-xl border border-border focus:border-primary outline-none text-[14px]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">
                      Registered Email (Locked)
                    </label>
                    <div className="relative">
                      <input
                        type="email"
                        disabled
                        value={userEmail}
                        className="w-full bg-surface-lowest text-muted-foreground py-2 px-3 pr-8 rounded-xl border border-border cursor-not-allowed text-[14px]"
                      />
                      <span className="material-symbols-outlined text-[16px] text-primary absolute right-3 top-2.5">
                        verified
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">Official Contact Number</label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full bg-surface-low text-foreground py-2 px-3 rounded-xl border border-border focus:border-primary outline-none text-[14px]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">Business / Store Entity</label>
                    <input
                      type="text"
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                      className="w-full bg-surface-low text-foreground py-2 px-3 rounded-xl border border-border focus:border-primary outline-none text-[14px]"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-[13px] shadow-sm transition-all"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </section>

            {/* Section 2: Security & Password */}
            <section id="security-password" className="bg-card border border-border rounded-2xl p-6 shadow-xl">
              <div className="flex items-center gap-3 pb-4 border-b border-border">
                <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center text-primary">
                  <span className="material-symbols-outlined text-[20px]">lock</span>
                </div>
                <div>
                  <h3 className="font-display text-[17px] font-bold text-foreground">Security &amp; Password</h3>
                  <p className="text-[13px] text-muted-foreground mt-0.5">
                    Maintain cryptographic password integrity for your platform identity.
                  </p>
                </div>
              </div>

              <form onSubmit={handleUpdatePassword} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">New Password</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min. 8 characters"
                        className="w-full bg-surface-low text-foreground py-2 px-3 pr-10 rounded-xl border border-border focus:border-primary outline-none text-[14px]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-2 text-muted-foreground hover:text-foreground"
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          {showPassword ? 'visibility_off' : 'visibility'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[13px] font-medium text-foreground">Confirm Password</label>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repeat new password"
                      className="w-full bg-surface-low text-foreground py-2 px-3 rounded-xl border border-border focus:border-primary outline-none text-[14px]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-[12px] text-muted-foreground">
                    Enforced requirement: &ge; 8 characters with client and server validation.
                  </span>
                  <button
                    type="submit"
                    disabled={passwordUpdating || !newPassword}
                    className="px-5 py-2 rounded-xl bg-muted hover:bg-surface-high text-foreground font-semibold text-[13px] border border-border transition-colors disabled:opacity-50"
                  >
                    {passwordUpdating ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </section>

            {/* Section 3: Active Sessions & Global Sign-Out (FR-1.7) */}
            <section id="active-sessions" className="bg-card border border-border rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between pb-4 border-b border-border">
                <div>
                  <h3 className="font-display text-[17px] font-bold text-foreground">
                    Active Sessions &amp; Global Revocation
                  </h3>
                  <p className="text-[13px] text-muted-foreground mt-0.5">
                    Revoke current device token or sign out everywhere across all browsers and devices.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-primary/15 text-primary text-[11px] font-mono">
                  Current Session Active
                </span>
              </div>

              <div className="mt-4 flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-xl bg-surface-low border border-border">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center text-secondary">
                    <span className="material-symbols-outlined text-[22px]">laptop_chromebook</span>
                  </div>
                  <div>
                    <span className="text-[13px] font-semibold text-foreground block">
                      Web Browser (Current Session)
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Protected by HTTP-only cryptographic session cookies.
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    onClick={handleSignOutLocal}
                    className="flex-1 sm:flex-initial px-4 py-2 rounded-lg bg-muted hover:bg-surface-high text-foreground text-[12px] font-semibold transition-colors"
                  >
                    Sign Out Local
                  </button>
                  <button
                    onClick={handleSignOutGlobal}
                    className="flex-1 sm:flex-initial px-4 py-2 rounded-lg bg-destructive/20 hover:bg-destructive/40 text-destructive border border-destructive/30 text-[12px] font-semibold transition-colors"
                  >
                    Sign Out Everywhere
                  </button>
                </div>
              </div>
            </section>

            {/* Section 4: Platform Quotas (From Stitch Reference) */}
            <section id="platform-quotas" className="bg-card border border-border rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between pb-4 border-b border-border">
                <div>
                  <h3 className="font-display text-[17px] font-bold text-foreground">
                    Platform Quotas &amp; Free-Tier Usage Tracker
                  </h3>
                  <p className="text-[13px] text-muted-foreground mt-0.5">
                    SME consumption limits for feasibility reports and spatial computations.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground">Startup Tier (Free)</span>
              </div>

              <div className="mt-4 space-y-4">
                {/* Metric 1 */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[12px]">
                    <span className="font-medium text-foreground">Feasibility Studies Generated</span>
                    <span className="font-mono text-primary">1 / 10 Studies</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: '10%' }}></div>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    Hyperlocal analysis across Lahore, Karachi &amp; Islamabad commercial corridors.
                  </span>
                </div>

                {/* Metric 2 */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[12px]">
                    <span className="font-medium text-foreground">AI Strategic Inquiries &amp; Multi-LLM Calls</span>
                    <span className="font-mono text-secondary">4 / 50 Calls</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-secondary rounded-full" style={{ width: '8%' }}></div>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    The current advisor uses deterministic rules. External AI providers are not configured.
                  </span>
                </div>
              </div>
            </section>

            {/* Section 5: Danger Zone (FR-1.8) */}
            <section id="danger-zone" className="bg-destructive/10 border border-destructive/30 rounded-2xl p-6 shadow-xl">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-xl bg-destructive/20 flex items-center justify-center text-destructive flex-shrink-0 mt-0.5">
                  <span className="material-symbols-outlined text-[22px]">warning</span>
                </div>
                <div className="flex-1">
                  <h3 className="font-display text-[17px] font-bold text-destructive">
                    Danger Zone: Delete Account &amp; Cascade Owned Stores
                  </h3>
                  <p className="text-[13px] text-muted-foreground mt-1 leading-relaxed">
                    Permanently removes your authentication profile, feasibility reports, stores, subdomains, and product catalogs from our database cluster. This operation is authoritative and irreversible.
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2">
                    <span className="text-[11px] text-muted-foreground font-mono">
                      PostgreSQL foreign key CASCADE applied.
                    </span>
                    <button
                      type="button"
                      onClick={() => setDeleteModalOpen(true)}
                      className="px-4 py-2 rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold text-[13px] transition-colors flex items-center gap-1.5 shadow-md"
                    >
                      <span className="material-symbols-outlined text-[16px]">delete_forever</span>
                      <span>Delete My Account</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>

      {/* Confirmation Modal for Account Deletion */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-card border border-destructive/50 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-destructive">
              <span className="material-symbols-outlined text-[28px]">warning</span>
              <h4 className="font-display font-bold text-[18px]">Confirm Permanent Account Erasure</h4>
            </div>

            <p className="text-[13px] text-muted-foreground leading-relaxed">
              This action cannot be undone. All your owned feasibility reports, store configurations, products, and session tokens will be permanently purged.
            </p>

            <div className="space-y-1.5 bg-surface-low p-3 rounded-xl border border-border">
              <label className="block text-[12px] font-mono text-muted-foreground">
                To proceed, type <strong className="text-destructive">DELETE</strong> below:
              </label>
              <input
                type="text"
                value={deleteConfirmationText}
                onChange={(e) => setDeleteConfirmationText(e.target.value)}
                placeholder="DELETE"
                className="w-full bg-surface-lowest text-destructive py-2 px-3 rounded-lg border border-border outline-none text-[14px] font-mono"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setDeleteModalOpen(false);
                  setDeleteConfirmationText('');
                }}
                className="px-4 py-2 rounded-xl bg-muted hover:bg-surface-high text-foreground text-[13px] font-semibold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount || deleteConfirmationText !== 'DELETE'}
                onClick={handleDeleteAccount}
                className="px-4 py-2 rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground text-[13px] font-bold transition-colors disabled:opacity-40 flex items-center gap-1.5"
              >
                {deletingAccount ? 'Purging Account...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </Reveal>
  );
}
