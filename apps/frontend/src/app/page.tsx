'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import Reveal from '@/components/ui/Reveal';
import TiltCard from '@/components/ui/TiltCard';
import MagneticButton from '@/components/ui/MagneticButton';
import { APP_IMAGES, CATEGORY_IMAGES } from '@/lib/visual-assets';
import { PREDEFINED_CATEGORIES } from '@/types/project';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

const CATEGORY_PREVIEW = PREDEFINED_CATEGORIES.slice(0, 8);

export default function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(null);

  const toggleFaq = (index: number) => {
    setActiveFaq(activeFaq === index ? null : index);
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans selection:bg-primary/30 selection:text-primary">
      {/* Header */}
      <header className="fixed top-0 left-0 right-0 z-50 px-4 lg:px-8 pt-3">
        <div className="max-w-[1440px] mx-auto">
          <div className="h-16 px-4 md:px-6 rounded-xl bg-card/85 backdrop-blur-xl border border-border/40 flex items-center justify-between shadow-[var(--shadow-sm)]">
            <Link href="/" className="flex items-center gap-3 group focus:outline-none">
              <div className="relative flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-primary shadow-md shadow-primary/50"></div>
                <div className="absolute w-5 h-5 rounded-full bg-primary/20 animate-ping"></div>
              </div>
              <span className="font-display text-[18px] font-bold text-foreground tracking-tight">
                Feasibility<span className="text-primary">Advisor</span>
              </span>
            </Link>

            <nav className="hidden lg:flex items-center gap-6 text-[13px] font-medium text-muted-foreground">
              <Link href="/wizard" className="text-primary hover:text-primary font-semibold transition-colors flex items-center gap-1">
                <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
                <span>Idea Wizard</span>
              </Link>
              <Link href="/projects" className="hover:text-primary transition-colors">My Projects</Link>
              <a href="#features" className="hover:text-primary transition-colors">Features</a>
              <a href="#categories" className="hover:text-primary transition-colors">Categories</a>
              <a href="#how-it-works" className="hover:text-primary transition-colors">How It Works</a>
              <a href="#faqs" className="hover:text-primary transition-colors">FAQs</a>
            </nav>

            <div className="flex items-center gap-2 sm:gap-3">
              <ThemeSelector />
              <Link href="/login" className="hidden sm:inline-flex text-[13px] font-medium text-muted-foreground hover:text-foreground px-3 py-1.5 transition-colors">
                Sign In
              </Link>
              <MagneticButton strength={0.3}>
                <Link href="/wizard" className="inline-flex items-center justify-center px-3 sm:px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-[13px] whitespace-nowrap shadow-[0_0_20px_color-mix(in_srgb,var(--primary)_30%,transparent)] transition-all duration-150 transform hover:-translate-y-0.5">
                  <span className="sm:hidden">Launch</span>
                  <span className="hidden sm:inline">Launch Wizard</span>
                </Link>
              </MagneticButton>
              <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="lg:hidden p-2 text-muted-foreground hover:text-foreground" aria-label="Toggle mobile menu">
                <span className="material-symbols-outlined text-[24px]">{mobileMenuOpen ? 'close' : 'menu'}</span>
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className="lg:hidden mt-2 p-4 rounded-xl bg-card/95 backdrop-blur-xl border border-border/40 shadow-2xl flex flex-col gap-3 text-[14px]">
              <a href="#features" onClick={() => setMobileMenuOpen(false)} className="py-2 px-3 rounded-lg hover:bg-muted text-muted-foreground">Features</a>
              <a href="#categories" onClick={() => setMobileMenuOpen(false)} className="py-2 px-3 rounded-lg hover:bg-muted text-muted-foreground">Categories</a>
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="py-2 px-3 rounded-lg hover:bg-muted text-muted-foreground">How It Works</a>
              <a href="#faqs" onClick={() => setMobileMenuOpen(false)} className="py-2 px-3 rounded-lg hover:bg-muted text-muted-foreground">FAQs</a>
              <Link href="/login" className="py-2 px-3 rounded-lg hover:bg-muted text-primary font-medium">Sign In to Dashboard</Link>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 pt-24">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border/60">
          <div className="absolute inset-0">
            <Image src={APP_IMAGES.hero.src} alt={APP_IMAGES.hero.alt} fill priority sizes="100vw" className="object-cover opacity-30" />
            <div className="absolute inset-0 bg-gradient-to-r from-background via-background/92 to-background/55" />
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_35%),radial-gradient(circle_at_80%_30%,color-mix(in_srgb,var(--secondary)_14%,transparent),transparent_30%)]" />
          </div>

          <div className="relative max-w-[1440px] mx-auto px-4 lg:px-8 py-12 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <Reveal className="lg:col-span-6">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-muted/80 backdrop-blur-md border border-border/50 shadow-sm mb-6">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                  </span>
                  <span className="text-[12px] text-muted-foreground font-medium tracking-wide">Pakistan-focused feasibility, advisory, and store planning</span>
                </div>

                <h1 className="font-display text-[36px] sm:text-[48px] lg:text-[58px] leading-[1.1] font-bold text-foreground tracking-tight mb-5">
                  Turn a business idea into a
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary via-primary to-secondary"> confident launch plan.</span>
                </h1>
                <p className="text-[16px] sm:text-[18px] text-muted-foreground max-w-2xl leading-relaxed mb-8">
                  FeasibilityAdvisor helps entrepreneurs evaluate market potential, understand costs and risks, and prepare an e-commerce storefront using real project inputs and transparent analysis.
                </p>

                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  <MagneticButton strength={0.2}>
                    <Link href="/wizard" className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-[14px] shadow-lg shadow-primary/25 transition-all duration-150 transform hover:-translate-y-0.5">
                      <span className="material-symbols-outlined text-[18px]">auto_graph</span>
                      <span>Analyze Your Business Idea</span>
                    </Link>
                  </MagneticButton>
                  <a href="#how-it-works" className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-muted/90 hover:bg-surface-high text-foreground text-[14px] font-medium border border-border/60 transition-all duration-150">
                    <span className="material-symbols-outlined text-[18px] text-primary">play_circle</span>
                    <span>See How It Works</span>
                  </a>
                </div>

                <div className="mt-8 grid grid-cols-3 gap-4 max-w-xl">
                  {[
                    { value: '10–15 km', label: 'Competitor scan radius' },
                    { value: 'PKR', label: 'Local cost context' },
                    { value: 'COD', label: 'Storefront-ready setup' },
                  ].map((stat) => (
                    <div key={stat.label} className="rounded-xl bg-surface-low/70 border border-border/70 p-3 backdrop-blur-sm">
                      <div className="font-display text-[18px] font-bold text-primary">{stat.value}</div>
                      <div className="text-[11px] text-muted-foreground mt-1 leading-snug">{stat.label}</div>
                    </div>
                  ))}
                </div>
              </Reveal>

              <Reveal delay={120} className="lg:col-span-6">
                <div className="relative rounded-2xl overflow-hidden border border-border/50 shadow-2xl bg-surface-low">
                  <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent z-10 pointer-events-none" />
                  <Image src={APP_IMAGES.dashboardWelcome.src} alt={APP_IMAGES.dashboardWelcome.alt} width={1200} height={800} priority className="w-full h-[320px] sm:h-[420px] object-cover" />
                  <div className="absolute left-4 right-4 bottom-4 z-20 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl bg-background/80 backdrop-blur-md border border-border p-3">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Market scan</div>
                      <div className="text-[14px] font-semibold text-foreground mt-1">Location-aware insights</div>
                    </div>
                    <div className="rounded-xl bg-background/80 backdrop-blur-md border border-border p-3">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Feasibility</div>
                      <div className="text-[14px] font-semibold text-primary mt-1">Transparent scoring</div>
                    </div>
                    <div className="rounded-xl bg-background/80 backdrop-blur-md border border-border p-3">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Store setup</div>
                      <div className="text-[14px] font-semibold text-foreground mt-1">Draft & launch flow</div>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground mt-3">Product visuals use licensed stock imagery and real application interface elements. Analysis results shown in-app come from project data.</p>
              </Reveal>
            </div>
          </div>
        </section>
        {/* Trust / value strip */}
        <Reveal delay={60}>
          <section className="w-full bg-surface-low/90 border-b border-border py-8">
            <div className="max-w-[1440px] mx-auto px-4 lg:px-8">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
                <div className="flex flex-col items-center">
                  <span className="font-display text-[26px] md:text-[30px] font-bold text-primary">Data-aware</span>
                  <span className="text-[13px] font-semibold text-foreground mt-1">Market Inputs</span>
                  <span className="text-[11px] text-muted-foreground">Competitors, rent & demand signals</span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="font-display text-[26px] md:text-[30px] font-bold text-secondary">Transparent</span>
                  <span className="text-[13px] font-semibold text-foreground mt-1">Feasibility Scoring</span>
                  <span className="text-[11px] text-muted-foreground">Clear factors, no fabricated claims</span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="font-display text-[26px] md:text-[30px] font-bold text-primary">Actionable</span>
                  <span className="text-[13px] font-semibold text-foreground mt-1">AI Advisory</span>
                  <span className="text-[11px] text-muted-foreground">Guidance based on your project</span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="font-display text-[26px] md:text-[30px] font-bold text-foreground">Store-ready</span>
                  <span className="text-[13px] font-semibold text-foreground mt-1">E-commerce Setup</span>
                  <span className="text-[11px] text-muted-foreground">Theme, catalog & checkout flow</span>
                </div>
              </div>
            </div>
          </section>
        </Reveal>

        {/* Features */}
        <Reveal delay={120}>
          <section id="features" className="max-w-[1440px] mx-auto px-4 lg:px-8 py-20">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-end mb-12">
              <div>
                <span className="text-[11px] uppercase tracking-widest text-primary font-semibold">Core capabilities</span>
                <h2 className="font-display text-[30px] sm:text-[40px] font-bold text-foreground mt-2 mb-4">Built for real business decisions.</h2>
                <p className="text-[15px] text-muted-foreground leading-relaxed max-w-2xl">From idea validation to storefront planning, every module is designed to help Pakistani entrepreneurs move forward with clarity.</p>
              </div>
              <div className="rounded-2xl overflow-hidden border border-border bg-surface-low min-h-[220px] relative">
                <Image src={APP_IMAGES.finance.src} alt={APP_IMAGES.finance.alt} fill sizes="(max-width: 1024px) 100vw, 50vw" className="object-cover opacity-70" />
                <div className="absolute inset-0 bg-gradient-to-r from-surface-low/85 to-surface-low/30" />
                <div className="relative p-6">
                  <div className="text-[12px] text-primary font-semibold uppercase tracking-wider">Financial clarity</div>
                  <p className="text-[14px] text-foreground mt-2 max-w-sm">Understand budget pressure, rent-to-budget fit, and cost assumptions before committing capital.</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <TiltCard className="ui-card-3d rounded-2xl bg-card/70 border border-border p-6 flex flex-col justify-between hover:border-primary/50 transition-all duration-200">
                <div>
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary mb-4">
                    <span className="material-symbols-outlined text-[26px]">travel_explore</span>
                  </div>
                  <h3 className="font-display text-[18px] font-semibold text-foreground mb-2">Location & market signals</h3>
                  <p className="text-[13px] text-muted-foreground leading-relaxed mb-6">Collect nearby competitor context and market indicators around your selected area to ground decisions in real place-based evidence.</p>
                </div>
                <div className="bg-surface-low p-3 rounded-xl border border-border/60 text-[11px] text-muted-foreground space-y-1.5 font-mono">
                  <div className="flex justify-between"><span>Spatial radius</span><span className="text-primary font-bold">10–15 km</span></div>
                  <div className="flex justify-between"><span>Data source</span><span>OSM / project inputs</span></div>
                </div>
              </TiltCard>

              <TiltCard className="ui-card-3d rounded-2xl bg-card/70 border border-border p-6 flex flex-col justify-between hover:border-secondary/50 transition-all duration-200">
                <div>
                  <div className="w-12 h-12 rounded-xl bg-secondary/10 flex items-center justify-center text-secondary mb-4">
                    <span className="material-symbols-outlined text-[26px]">monitoring</span>
                  </div>
                  <h3 className="font-display text-[18px] font-semibold text-foreground mb-2">Feasibility & risk analysis</h3>
                  <p className="text-[13px] text-muted-foreground leading-relaxed mb-6">Review a provisional MCDA score, risk level, and the factors behind the result so you can see what supports or weakens the idea.</p>
                </div>
                <div className="bg-surface-low p-3 rounded-xl border border-border/60 text-[11px] text-muted-foreground space-y-1.5 font-mono">
                  <div className="flex justify-between"><span>Score range</span><span className="text-secondary font-bold">0.00 – 1.00</span></div>
                  <div className="flex justify-between"><span>Risk bands</span><span>Low to critical</span></div>
                </div>
              </TiltCard>

              <TiltCard className="ui-card-3d rounded-2xl bg-card/70 border border-border p-6 flex flex-col justify-between hover:border-primary/50 transition-all duration-200">
                <div>
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary mb-4">
                    <span className="material-symbols-outlined text-[26px]">storefront</span>
                  </div>
                  <h3 className="font-display text-[18px] font-semibold text-foreground mb-2">Storefront generator</h3>
                  <p className="text-[13px] text-muted-foreground leading-relaxed mb-6">Configure a branded storefront draft with products, theme choices, and COD-friendly flows that match the business you planned.</p>
                </div>
                <div className="bg-surface-low p-3 rounded-xl border border-border/60 text-[11px] text-muted-foreground space-y-1.5 font-mono">
                  <div className="flex justify-between"><span>Commerce model</span><span className="text-primary font-bold">Pakistan COD</span></div>
                  <div className="flex justify-between"><span>Output</span><span>Configurable store draft</span></div>
                </div>
              </TiltCard>
            </div>
          </section>
        </Reveal>
        {/* Categories */}
        <Reveal delay={160}>
          <section id="categories" className="w-full bg-surface-low border-y border-border py-20">
            <div className="max-w-[1440px] mx-auto px-4 lg:px-8">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
                <div>
                  <span className="text-[11px] uppercase tracking-widest text-primary font-semibold">Business categories</span>
                  <h2 className="font-display text-[30px] sm:text-[38px] font-bold text-foreground mt-2 mb-3">Designed for the businesses people actually start.</h2>
                  <p className="text-[15px] text-muted-foreground max-w-2xl">Choose from supported categories and get visuals, workflows, and analysis context that fit your business type.</p>
                </div>
                <Link href="/wizard" className="inline-flex items-center gap-2 text-primary text-[14px] font-semibold hover:text-primary">
                  <span>Start with your category</span>
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                </Link>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {CATEGORY_PREVIEW.map((cat) => {
                  const img = CATEGORY_IMAGES[cat.name];
                  return (
                    <div key={cat.name} className="group rounded-2xl overflow-hidden border border-border bg-card hover:border-primary/40 transition-all">
                      <div className="relative h-36 sm:h-44">
                        <Image src={img?.src || APP_IMAGES.finance.src} alt={img?.alt || cat.name} fill sizes="(max-width: 768px) 50vw, 25vw" className="object-cover transition-transform duration-500 group-hover:scale-105" />
                        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/20 to-transparent" />
                        <div className="absolute top-3 left-3 w-9 h-9 rounded-lg bg-background/70 backdrop-blur-sm border border-border flex items-center justify-center text-primary">
                          <span className="material-symbols-outlined text-[20px]">{cat.icon}</span>
                        </div>
                      </div>
                      <div className="p-4">
                        <h3 className="text-[14px] font-semibold text-foreground leading-snug">{cat.name}</h3>
                        <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">{cat.description}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[12px] text-muted-foreground mt-4">Showing 8 of {PREDEFINED_CATEGORIES.length} supported categories available in the wizard.</p>
            </div>
          </section>
        </Reveal>

        {/* How it works */}
        <Reveal delay={180}>
          <section id="how-it-works" className="max-w-[1440px] mx-auto px-4 lg:px-8 py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5">
                <span className="text-[11px] uppercase tracking-widest text-primary font-semibold">How it works</span>
                <h2 className="font-display text-[30px] sm:text-[38px] font-bold text-foreground mt-2 mb-4">A clear path from idea to launch.</h2>
                <p className="text-[15px] text-muted-foreground leading-relaxed mb-6">The platform guides you through validation, planning, and storefront setup without hiding the assumptions behind the numbers.</p>
                <div className="space-y-4">
                  {[
                    { n: '01', title: 'Describe your business', text: 'Pick a category, location, budget, and operating details in the guided wizard.' },
                    { n: '02', title: 'Collect market context', text: 'We gather available competitor, rent, and demand signals for your selected area.' },
                    { n: '03', title: 'Review feasibility & advice', text: 'See a transparent score, risk view, and practical recommendations based on your inputs.' },
                    { n: '04', title: 'Prepare your store', text: 'Configure a storefront draft with branding, products, and checkout settings.' },
                  ].map((step) => (
                    <div key={step.n} className="flex gap-4 p-4 rounded-xl bg-card/60 border border-border">
                      <div className="w-9 h-9 rounded-lg bg-primary/15 text-primary font-display font-bold text-[13px] flex items-center justify-center shrink-0">{step.n}</div>
                      <div>
                        <h3 className="text-[15px] font-semibold text-foreground">{step.title}</h3>
                        <p className="text-[12px] text-muted-foreground mt-1 leading-relaxed">{step.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="lg:col-span-7">
                <div className="relative rounded-2xl overflow-hidden border border-border shadow-2xl">
                  <Image src={APP_IMAGES.store.src} alt={APP_IMAGES.store.alt} width={1400} height={900} sizes="(max-width: 1024px) 100vw, 58vw" className="w-full h-[320px] sm:h-[480px] object-cover" />
                  <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-transparent to-transparent" />
                  <div className="absolute bottom-5 left-5 right-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-xl bg-background/80 backdrop-blur-md border border-border p-4">
                      <div className="flex items-center gap-2 text-primary text-[12px] font-semibold"><span className="material-symbols-outlined text-[18px]">shopping_bag</span>Storefront preview</div>
                      <p className="text-[12px] text-muted-foreground mt-1">Product cards, branding, and COD checkout flow.</p>
                    </div>
                    <div className="rounded-xl bg-background/80 backdrop-blur-md border border-border p-4">
                      <div className="flex items-center gap-2 text-secondary text-[12px] font-semibold"><span className="material-symbols-outlined text-[18px]">insights</span>Decision support</div>
                      <p className="text-[12px] text-muted-foreground mt-1">Planning insights tied to your own project data.</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </Reveal>

        {/* FAQs */}
        <Reveal delay={200}>
          <section id="faqs" className="max-w-[1000px] mx-auto px-4 lg:px-8 py-20">
            <div className="text-center mb-12">
              <span className="text-[11px] uppercase tracking-widest text-primary font-semibold">Transparent by design</span>
              <h2 className="font-display text-[28px] sm:text-[36px] font-bold text-foreground mt-2 mb-3">Frequently asked questions</h2>
              <p className="text-[14px] text-muted-foreground">Clear answers about data sources, scoring, and what the platform does.</p>
            </div>

            <div className="space-y-4">
              {[
                { q: 'Where does competitor and market data come from?', a: 'Competitor locations can be queried from OpenStreetMap within the selected radius. Some cost and market inputs are benchmark estimates or configured provider data. The app shows provenance and availability rather than pretending every value is live.' },
                { q: 'Is the feasibility score a guarantee?', a: 'No. The score is a transparent, weighted indicator based on available inputs like budget fit, demand, saturation, and trend signals. It helps compare risk and readiness, but it is not a prediction or financial guarantee.' },
                { q: 'Can I use this for different business categories?', a: 'Yes. The wizard supports multiple predefined categories such as grocery, restaurant, pharmacy, clothing, electronics, and more. You can also provide custom business details where needed.' },
                { q: 'What does the store generator provide?', a: 'It helps you configure a storefront draft with branding, theme choices, product/catalog setup, and COD-oriented checkout flows. Publishing and integrations depend on configured services and project state.' },
              ].map((faq, idx) => (
                <div key={idx} className="rounded-xl bg-card border border-border overflow-hidden">
                  <button onClick={() => toggleFaq(idx)} className="w-full text-left px-5 py-4 flex items-center justify-between text-[15px] font-semibold text-foreground hover:text-primary transition-colors">
                    <span>{faq.q}</span>
                    <span className="material-symbols-outlined text-[20px] text-muted-foreground">{activeFaq === idx ? 'expand_less' : 'expand_more'}</span>
                  </button>
                  {activeFaq === idx && <div className="px-5 pb-4 text-[13px] text-muted-foreground leading-relaxed border-t border-border/60 pt-3">{faq.a}</div>}
                </div>
              ))}
            </div>
          </section>
        </Reveal>

        {/* Bottom CTA */}
        <Reveal delay={240}>
          <section className="max-w-[1440px] mx-auto px-4 lg:px-8 pb-20">
            <div className="rounded-2xl overflow-hidden border border-border/50 relative">
              <div className="absolute inset-0">
                <Image src={APP_IMAGES.hero.src} alt="Business planning background" fill sizes="100vw" className="object-cover opacity-25" />
                <div className="absolute inset-0 bg-gradient-to-r from-background via-surface-low/95 to-background/80" />
              </div>
              <div className="relative p-8 sm:p-12 text-center">
                <h3 className="font-display text-[28px] sm:text-[38px] font-bold text-foreground mb-4">Ready to validate your next business move?</h3>
                <p className="text-[15px] text-muted-foreground max-w-xl mx-auto mb-8">Create a project, review the numbers behind it, and move from idea to an actionable store plan.</p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                  <Link href="/login?mode=signup" className="px-6 py-3.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-[14px] shadow-lg shadow-primary/30 transition-all transform hover:-translate-y-0.5">Create Free Account</Link>
                  <Link href="/wizard" className="px-6 py-3.5 rounded-xl bg-muted/90 hover:bg-surface-high text-foreground font-medium text-[14px] border border-border/60 transition-colors">Try the Idea Wizard</Link>
                </div>
              </div>
            </div>
          </section>
        </Reveal>
      </main>

      <footer className="w-full bg-surface-lowest border-t border-border py-10 text-[13px] text-muted-foreground">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-primary"></div>
              <span className="font-display font-bold text-foreground">FeasibilityAdvisor</span>
            </div>
            <span className="hidden sm:inline text-muted-foreground">&bull;</span>
            <span>Business feasibility &amp; storefront planning platform</span>
          </div>
          <div className="flex items-center gap-6">
            <Link href="/privacy" className="hover:text-foreground transition-colors">Privacy</Link>
            <Link href="/terms" className="hover:text-foreground transition-colors">Terms</Link>
            <a href="#how-it-works" className="hover:text-foreground transition-colors">Methodology</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
