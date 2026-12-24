'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { PAKISTAN_REGIONS } from '@/lib/geo/pakistan-geography';
import PageHero from '@/components/ui/PageHero';
import { APP_IMAGES } from '@/lib/visual-assets';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

interface DistrictBenchmark {
  district: string;
  division: string;
  population_total: number;
  population_urban: number;
  urbanization_rate: number;
  literacy_rate: number;
  commercial_rent_sqft_min: number;
  commercial_rent_sqft_max: number;
  commercial_rent_sqft_avg: number;
  purchasing_power_index: number;
  retail_density_score: number;
  primary_commercial_hubs: string[];
  economic_drivers: string[];
}

interface TrendAnalytics {
  trend_direction: string;
  average_interest: number;
  peak_month: string;
}

interface TrendQueryItem {
  query: string;
  value: number;
}

interface TrendRelatedQueries {
  top?: TrendQueryItem[];
  rising?: TrendQueryItem[];
}

interface TrendsData {
  analytics?: Record<string, TrendAnalytics>;
  keywords: string[];
  interest_over_time: Record<string, number>[];
  related_queries?: Record<string, TrendRelatedQueries>;
}

interface DemandAnalysis {
  composite_demand_index: number;
  recommendation: string;
  status: string;
  score_breakdown: {
    search_score: number;
    demographic_score: number;
    market_room_score: number;
  };
}

interface CoverageInfo {
  status: string;
  district?: string;
  scope?: string;
  source?: string;
  source_note?: string;
}

export default function MarketIntelligencePage() {
  const [activeTab, setActiveTab] = useState<'trends' | 'regional' | 'calculator'>('trends');

  // Trends state
  const [keywordsInput, setKeywordsInput] = useState('lawn suits, pret wear, mens fashion');
  const [geo, setGeo] = useState('PK');
  const [timeframe, setTimeframe] = useState('today 12-m');
  const [fetchingTrends, setFetchingTrends] = useState(false);
  const [trendsData, setTrendsData] = useState<TrendsData | null>(null);

  // Regional benchmarks state
  const [districts, setDistricts] = useState<DistrictBenchmark[]>([]);
  const [selectedDistrict, setSelectedDistrict] = useState<DistrictBenchmark | null>(null);

  // Demand calculator state
  const [calcKeyword, setCalcKeyword] = useState('lawn suits');
  const [calcDistrict, setCalcDistrict] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [calcResult, setCalcResult] = useState<DemandAnalysis | null>(null);
  const [calcCoverage, setCalcCoverage] = useState<CoverageInfo | null>(null);

  // Fetch regional benchmarks
  useEffect(() => {
    async function loadDistricts() {
      try {
        const res = await apiFetch('/api/market/regional');
        if (res.ok) {
          const data = await res.json();
          const list: DistrictBenchmark[] = data.districts || [];
          setDistricts(list);
          if (list.length > 0) {
            setSelectedDistrict(list[0]);
            // Default the calculator to an actually-available district instead of
            // hard-coding a Punjab district name.
            setCalcDistrict((current) => current || list[0].district);
          }
        }
      } catch {
        // ignore
      }
    }
    loadDistricts();
  }, []);

  // Fetch trends
  const handleFetchTrends = useCallback(async () => {
    setFetchingTrends(true);
    try {
      const kwEncoded = encodeURIComponent(keywordsInput);
      const res = await apiFetch(`/api/market/trends?keywords=${kwEncoded}&geo=${geo}&timeframe=${timeframe}`);
      if (res.ok) {
        const data = await res.json();
        setTrendsData(data.trends);
      } else {
        const err = await res.json();
        alert(`Failed to fetch trends: ${err.error}`);
      }
    } catch (err: unknown) {
      alert(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setFetchingTrends(false);
    }
  }, [keywordsInput, geo, timeframe]);

  // Initial fetch for trends
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await handleFetchTrends();
    })();
    return () => {
      cancelled = true;
    };
  }, [handleFetchTrends]);

  // Handle demand calculation
  const handleCalculateDemand = async () => {
    setCalculating(true);
    try {
      const res = await apiFetch('/api/market/demand-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primary_keyword: calcKeyword,
          district: calcDistrict
        })
      });
      if (res.ok) {
        const data = await res.json();
        setCalcResult(data.analysis ?? null);
        setCalcCoverage(data.coverage ?? null);
      } else {
        const err = await res.json();
        alert(`Calculation failed: ${err.error}`);
      }
    } catch (err: unknown) {
      alert(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCalculating(false);
    }
  };

  // Helper for color palettes in multi-line SVG chart
  const lineColors = ['var(--primary)', 'var(--secondary)', 'var(--warning)', 'var(--chart-4)', 'var(--accent)'];

  return (
    <div className="min-h-screen bg-background text-foreground font-sans pb-16">

      <div className="max-w-[1440px] mx-auto px-4 lg:px-8 pt-8 mb-6">
        <PageHero eyebrow="Market intelligence" title="Market Intelligence" description="Explore location-based market signals, trends, and demand context to support smarter business decisions." imageSrc={APP_IMAGES.finance.src} imageAlt={APP_IMAGES.finance.alt} />
      </div>
      {/* Top Header */}
      <header className="border-b border-border bg-background/80 backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Link
              href="/admin/ml"
              aria-label="Back to ML Pipeline Studio"
              className="w-9 h-9 shrink-0 rounded-xl bg-card border border-border flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-secondary/10 text-secondary font-bold">
                  MODULE B
                </span>
                <span className="truncate text-[12px] font-mono text-muted-foreground">Market Intelligence</span>
              </div>
              <h1 className="truncate text-[16px] font-bold text-foreground leading-tight">
                Google Trends &amp; Pakistan Regional Market Analysis
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeSelector />
            <Link
              href="/admin/ml"
              aria-label="ML Pipeline Studio"
              className="px-3 py-1.5 rounded-xl bg-card hover:bg-muted border border-border text-[12px] font-semibold text-primary flex items-center gap-1.5 transition-all whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[16px]">model_training</span>
              <span className="hidden xl:inline">ML Pipeline Studio</span>
            </Link>
            <div className="hidden lg:flex px-3 py-1 rounded-full bg-secondary/15 text-secondary text-[11px] font-semibold font-mono border border-secondary/30 items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-secondary animate-pulse"></span>
              <span>PBS 2023 Census Synced</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-[1440px] mx-auto px-4 lg:px-8 py-6">
        {/* Navigation Tabs */}
        <div className="flex border-b border-border mb-6 overflow-x-auto gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('trends')}
            className={`px-4 py-2.5 text-[13px] font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'trends'
                ? 'border-secondary text-secondary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">insights</span>
            <span>Google Trends Explorer</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('regional')}
            className={`px-4 py-2.5 text-[13px] font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'regional'
                ? 'border-secondary text-secondary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">location_city</span>
            <span>District Demographics &amp; Rent</span>
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-card text-muted-foreground">
              {districts.length} Districts
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('calculator')}
            className={`px-4 py-2.5 text-[13px] font-semibold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'calculator'
                ? 'border-secondary text-secondary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">calculate</span>
            <span>Composite Demand Feasibility Index</span>
          </button>
        </div>

        {/* ================= TAB 1: GOOGLE TRENDS EXPLORER ================= */}
        {activeTab === 'trends' && (
          <div className="space-y-6">
            {/* Search Controls */}
            <div className="bg-card border border-border rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                <div className="md:col-span-6">
                  <label className="block text-[11px] font-mono uppercase text-muted-foreground font-semibold mb-1">
                    Search Keywords (up to 5, comma-separated)
                  </label>
                  <input
                    type="text"
                    value={keywordsInput}
                    onChange={(e) => setKeywordsInput(e.target.value)}
                    placeholder="e.g. lawn suits, pret wear, mens fashion"
                    className="w-full bg-surface-low border border-border rounded-xl px-3.5 py-2 text-[13px] text-foreground focus:border-secondary outline-none"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-mono uppercase text-muted-foreground font-semibold mb-1">
                    Geography
                  </label>
                  <select
                    value={geo}
                    onChange={(e) => setGeo(e.target.value)}
                    className="w-full bg-surface-low border border-border rounded-xl px-3 py-2 text-[13px] text-foreground focus:border-secondary outline-none"
                  >
                    <option value="PK">Pakistan (Entire)</option>
                    {PAKISTAN_REGIONS.map((region) => (
                      <option key={region.code} value={region.code}>
                        {region.name}
                        {region.coverage === 'verified' ? ' — verified coverage' : ' — coverage pending'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] font-mono uppercase text-muted-foreground font-semibold mb-1">
                    Timeframe
                  </label>
                  <select
                    value={timeframe}
                    onChange={(e) => setTimeframe(e.target.value)}
                    className="w-full bg-surface-low border border-border rounded-xl px-3 py-2 text-[13px] text-foreground focus:border-secondary outline-none"
                  >
                    <option value="today 12-m">Past 12 Months</option>
                    <option value="today 3-m">Past 3 Months</option>
                    <option value="today 5-y">Past 5 Years</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleFetchTrends}
                    disabled={fetchingTrends}
                    className="w-full py-2 rounded-xl bg-secondary hover:bg-info/90 text-secondary-foreground font-bold text-[13px] flex items-center justify-center gap-1.5 transition-all shadow-md"
                  >
                    {fetchingTrends ? (
                      <div className="w-4 h-4 border-2 border-secondary-foreground border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span className="material-symbols-outlined text-[18px]">search</span>
                    )}
                    <span>{fetchingTrends ? 'Analyzing...' : 'Explore'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Trajectory Analytics Cards */}
            {trendsData?.analytics && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {Object.entries(trendsData.analytics).map(([kw, meta], idx) => (
                  <div
                    key={kw}
                    className="bg-card border border-border rounded-2xl p-5 shadow-lg relative overflow-hidden"
                  >
                    <div
                      className="absolute top-0 left-0 right-0 h-1"
                      style={{ backgroundColor: lineColors[idx % lineColors.length] }}
                    ></div>
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-[11px] font-mono uppercase text-muted-foreground">Keyword Momentum</span>
                        <h4 className="text-[17px] font-bold text-foreground mt-0.5">{kw}</h4>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold ${
                          meta.trend_direction.includes('rising')
                            ? 'bg-primary/20 text-primary'
                            : meta.trend_direction.includes('falling')
                            ? 'bg-destructive/20 text-destructive'
                            : 'bg-muted-foreground/20 text-muted-foreground'
                        }`}
                      >
                        {meta.trend_direction.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-border text-[12px] font-mono">
                      <div>
                        <span className="text-muted-foreground">Avg Interest:</span>
                        <div className="text-[16px] font-bold text-foreground">{meta.average_interest}/100</div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Peak Month:</span>
                        <div className="text-[16px] font-bold text-secondary">{meta.peak_month}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Interest Over Time Interactive Curve (SVG) */}
            {trendsData && trendsData.interest_over_time.length > 0 && (
              <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[16px] font-bold text-foreground">Search Interest Over Time</h3>
                    <p className="text-[12px] text-muted-foreground">
                      Relative search volume scaled 0-100 across target Pakistan geography.
                    </p>
                  </div>

                  <div className="flex items-center gap-4 text-[12px] font-mono">
                    {trendsData.keywords.map((kw: string, i: number) => (
                      <div key={kw} className="flex items-center gap-1.5">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: lineColors[i % lineColors.length] }}
                        ></span>
                        <span>{kw}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* SVG Visualizer */}
                <div className="w-full bg-surface-low border border-border rounded-xl p-4 overflow-x-auto">
                  <svg viewBox="0 0 800 240" className="w-full h-56">
                    {/* Grid lines */}
                    {[0, 25, 50, 75, 100].map((level) => {
                      const y = 200 - (level / 100) * 180;
                      return (
                        <g key={level}>
                          <line x1="40" y1={y} x2="780" y2={y} stroke="var(--border)" strokeDasharray="3 3" />
                          <text x="10" y={y + 4} fill="var(--muted-foreground)" fontSize="10" fontFamily="monospace">
                            {level}
                          </text>
                        </g>
                      );
                    })}

                    {/* Data Lines */}
                    {trendsData.keywords.map((kw: string, kwIdx: number) => {
                      const points = trendsData.interest_over_time
                        .map((entry, ptIdx) => {
                          const x = 50 + (ptIdx / (trendsData.interest_over_time.length - 1)) * 720;
                          const val = Number(entry[kw] || 0);
                          const y = 200 - (val / 100) * 180;
                          return `${x},${y}`;
                        })
                        .join(' ');

                      return (
                        <polyline
                          key={kw}
                          fill="none"
                          stroke={lineColors[kwIdx % lineColors.length]}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={points}
                        />
                      );
                    })}
                  </svg>
                </div>
              </div>
            )}

            {/* Related Queries Matrix */}
            {trendsData?.related_queries && (
              <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
                <h3 className="text-[16px] font-bold text-foreground">Consumer Search Queries &amp; Rising Breakouts</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {Object.entries(trendsData.related_queries).map(([kw, val]) => (
                    <div key={kw} className="bg-surface-low border border-border rounded-xl p-4 space-y-3">
                      <h4 className="font-bold text-[14px] text-secondary">{kw}</h4>
                      <div>
                        <span className="text-[11px] font-mono uppercase text-muted-foreground font-semibold">
                          Top Search Queries
                        </span>
                        <div className="mt-1 space-y-1">
                          {val.top?.slice(0, 3).map((q, i) => (
                            <div key={i} className="flex justify-between text-[12px] font-mono text-foreground">
                              <span className="truncate pr-2">{q.query}</span>
                              <span className="text-primary">{q.value}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {val.rising && val.rising.length > 0 && (
                        <div className="pt-2 border-t border-border">
                          <span className="text-[11px] font-mono uppercase text-muted-foreground font-semibold">
                            Rising Demand Breakouts
                          </span>
                          <div className="mt-1 space-y-1">
                            {val.rising?.slice(0, 2).map((q, i) => (
                              <div key={i} className="flex justify-between text-[12px] font-mono text-foreground">
                                <span className="truncate pr-2">{q.query}</span>
                                <span className="text-warning">+{q.value}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 2: REGIONAL BENCHMARKS ================= */}
        {activeTab === 'regional' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: District List */}
            <div className="lg:col-span-4 space-y-3">
              <h4 className="text-[12px] font-mono uppercase text-muted-foreground font-semibold">
                Major Commercial Districts (verified coverage)
              </h4>
              <div className="space-y-2">
                {districts.map((d) => (
                  <div
                    key={d.district}
                    onClick={() => setSelectedDistrict(d)}
                    className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                      selectedDistrict?.district === d.district
                        ? 'bg-surface-low border-secondary shadow-md'
                        : 'bg-card border-border hover:border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <h5 className="font-bold text-[14px] text-foreground">{d.district}</h5>
                        <p className="text-[11px] text-muted-foreground font-mono">
                          Division: {d.division} &bull; Pop: {(d.population_total / 1000000).toFixed(2)}M
                        </p>
                      </div>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-secondary/15 text-secondary font-mono font-semibold">
                        Avg Rent: {d.commercial_rent_sqft_avg} PKR
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Column: District Deep Dive */}
            <div className="lg:col-span-8">
              {selectedDistrict && (
                <div className="bg-card border border-border rounded-2xl p-6 space-y-6">
                  <div className="flex flex-wrap items-center justify-between pb-4 border-b border-border gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-secondary/15 text-secondary font-bold">
                          {selectedDistrict.division} Division
                        </span>
                        <span className="text-[12px] font-mono text-muted-foreground">PBS 2023 Census</span>
                      </div>
                      <h3 className="font-bold text-[22px] text-foreground mt-0.5">
                        {selectedDistrict.district} Commercial Profile
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setCalcDistrict(selectedDistrict.district);
                        setActiveTab('calculator');
                      }}
                      className="px-4 py-2 rounded-xl bg-secondary hover:bg-info/90 text-secondary-foreground font-bold text-[13px] flex items-center gap-1.5 shadow-md"
                    >
                      <span className="material-symbols-outlined text-[18px]">calculate</span>
                      <span>Calculate Demand for {selectedDistrict.district}</span>
                    </button>
                  </div>

                  {/* Key Indicator Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Total Population</span>
                      <div className="text-[17px] font-bold text-foreground mt-1">
                        {selectedDistrict.population_total.toLocaleString()}
                      </div>
                    </div>

                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Urbanization Rate</span>
                      <div className="text-[17px] font-bold text-secondary mt-1">
                        {selectedDistrict.urbanization_rate}%
                      </div>
                    </div>

                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Purchasing Power (PPI)</span>
                      <div className="text-[17px] font-bold text-primary mt-1">
                        {selectedDistrict.purchasing_power_index}/100
                      </div>
                    </div>

                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Commercial Rent (Avg)</span>
                      <div className="text-[17px] font-bold text-foreground mt-1">
                        PKR {selectedDistrict.commercial_rent_sqft_avg}/sqft
                      </div>
                    </div>
                  </div>

                  {/* Commercial Rent Spectrum */}
                  <div className="bg-surface-low border border-border rounded-xl p-4 space-y-2">
                    <div className="flex justify-between text-[12px] font-mono">
                      <span className="text-muted-foreground">Rent Spectrum (PKR/sqft/month):</span>
                      <span className="text-foreground">
                        Min: PKR {selectedDistrict.commercial_rent_sqft_min} &bull; Max: PKR {selectedDistrict.commercial_rent_sqft_max}
                      </span>
                    </div>
                    <div className="w-full bg-surface-low h-2 rounded-full overflow-hidden relative">
                      <div
                        className="bg-secondary h-full"
                        style={{
                          width: `${(selectedDistrict.commercial_rent_sqft_avg / 500) * 100}%`
                        }}
                      ></div>
                    </div>
                  </div>

                  {/* Commercial Hubs & Economic Drivers */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <h5 className="text-[13px] font-bold text-foreground">Primary Retail &amp; Commercial Hubs</h5>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDistrict.primary_commercial_hubs.map((hub, i) => (
                          <span
                            key={i}
                            className="px-2.5 py-1 rounded-lg bg-surface-low border border-border text-[11px] text-foreground"
                          >
                            {hub}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h5 className="text-[13px] font-bold text-foreground">Major Economic Drivers</h5>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDistrict.economic_drivers.map((drv, i) => (
                          <span
                            key={i}
                            className="px-2.5 py-1 rounded-lg bg-surface-low border border-primary/20 text-[11px] text-primary"
                          >
                            {drv}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 3: DEMAND CALCULATOR ================= */}
        {activeTab === 'calculator' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-card border border-border rounded-2xl p-6 space-y-4">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Composite Demand Calculator</h3>
                <p className="text-[12px] text-muted-foreground">
                  Synthesizes Google Trends consumer intent, PBS purchasing power, and commercial rent overhead.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-muted-foreground font-semibold mb-1">
                    Primary Retail Keyword
                  </label>
                  <input
                    type="text"
                    value={calcKeyword}
                    onChange={(e) => setCalcKeyword(e.target.value)}
                    placeholder="e.g. lawn suits"
                    className="w-full bg-surface-low border border-border rounded-xl px-3.5 py-2 text-[13px] text-foreground"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-mono uppercase text-muted-foreground font-semibold mb-1">
                    Target District
                  </label>
                  <select
                    value={calcDistrict}
                    onChange={(e) => setCalcDistrict(e.target.value)}
                    className="w-full bg-surface-low border border-border rounded-xl px-3 py-2 text-[13px] text-foreground"
                  >
                    {districts.map((d) => (
                      <option key={d.district} value={d.district}>
                        {d.district}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleCalculateDemand}
                    disabled={calculating}
                    className="w-full py-2.5 rounded-xl bg-secondary hover:bg-info/90 text-secondary-foreground font-bold text-[13px] flex items-center justify-center gap-2 transition-all shadow-md"
                  >
                    {calculating ? (
                      <div className="w-4 h-4 border-2 border-secondary-foreground border-t-transparent rounded-full animate-spin"></div>
                    ) : (
                      <span className="material-symbols-outlined text-[18px]">calculate</span>
                    )}
                    <span>{calculating ? 'Analyzing Market Room...' : 'Calculate Demand Index'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Results Output */}
            <div className="lg:col-span-7 bg-card border border-border rounded-2xl p-6 space-y-6">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Market Feasibility Index</h3>
                <p className="text-[12px] text-muted-foreground">
                  Evaluates whether consumer demand velocity balances against local retail occupancy costs.
                </p>
              </div>

              {calcResult ? (
                <div className="space-y-6">
                  {/* Score Hero */}
                  <div className="p-5 rounded-xl bg-surface-low border border-secondary/40 flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-mono uppercase text-muted-foreground">Composite Demand Index</span>
                      <div className="text-[32px] font-bold text-secondary">
                        {calcResult.composite_demand_index} / 100
                      </div>
                      <p className="text-[12px] text-muted-foreground mt-0.5">{calcResult.recommendation}</p>
                    </div>

                    <span
                      className={`px-3 py-1 rounded-full text-[12px] font-bold uppercase font-mono border ${
                        calcResult.status === 'favorable'
                          ? 'bg-primary/15 text-primary border-primary/30'
                          : calcResult.status === 'moderate'
                          ? 'bg-warning/15 text-warning border-warning/30'
                          : 'bg-destructive/15 text-destructive border-destructive/30'
                      }`}
                    >
                      {calcResult.status}
                    </span>
                  </div>

                  {/* Component Breakdown */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Search Intent</span>
                      <div className="text-[18px] font-bold text-foreground mt-1">
                        {calcResult.score_breakdown.search_score} / 35
                      </div>
                    </div>

                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Demographics &amp; PPI</span>
                      <div className="text-[18px] font-bold text-foreground mt-1">
                        {calcResult.score_breakdown.demographic_score} / 35
                      </div>
                    </div>

                    <div className="bg-surface-low border border-border rounded-xl p-3.5">
                      <span className="text-[11px] text-muted-foreground uppercase font-mono">Market Room</span>
                      <div className="text-[18px] font-bold text-foreground mt-1">
                        {calcResult.score_breakdown.market_room_score} / 30
                      </div>
                    </div>
                  </div>

                  {calcCoverage?.source_note && (
                    <p className="text-[11px] text-muted-foreground leading-relaxed">{calcCoverage.source_note}</p>
                  )}
                </div>
              ) : calcCoverage?.status === 'unavailable' ? (
                <div className="bg-[color-mix(in srgb, var(--warning) 8%, transparent)] border border-warning/40 rounded-xl p-6 text-[13px] text-warning leading-relaxed">
                  <strong>Coverage unavailable:</strong>{' '}
                  {calcCoverage.source_note ||
                    'Verified demand-analysis coverage is currently Punjab-only, and another district\u2019s benchmarks are not substituted.'}
                </div>
              ) : (
                <div className="bg-surface-low border border-border rounded-xl p-12 text-center text-muted-foreground text-[13px]">
                  Select a keyword and district on the left and click &quot;Calculate Demand Index&quot; to review the composite score.
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
