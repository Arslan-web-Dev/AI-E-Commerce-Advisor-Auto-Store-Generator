'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  AnalyticsKpiSummary,
  AnalyticsTimeSeriesPoint,
  ProductPerformanceItem,
  FunnelStageItem,
  TrafficSourceItem,
  CartAbandonmentAnalysis,
  AnalyticsDateRangePreset,
} from '@/types/analytics';

interface AnalyticsPanelProps {
  storeId: string;
  storeName: string;
  currency?: string;
  isSandbox?: boolean;
}

export default function AnalyticsPanel({
  storeId,
  storeName,
  currency = 'PKR',
  isSandbox = false,
}: AnalyticsPanelProps) {
  const [dateRange, setDateRange] = useState<AnalyticsDateRangePreset>('7d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Analytics states
  const [kpis, setKpis] = useState<AnalyticsKpiSummary | null>(null);
  const [trends, setTrends] = useState<AnalyticsTimeSeriesPoint[]>([]);
  const [products, setProducts] = useState<ProductPerformanceItem[]>([]);
  const [funnel, setFunnel] = useState<FunnelStageItem[]>([]);
  const [trafficSources, setTrafficSources] = useState<TrafficSourceItem[]>([]);
  const [abandonment, setAbandonment] = useState<CartAbandonmentAnalysis | null>(null);

  // Report modal state
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [simulatingEvent, setSimulatingEvent] = useState(false);
  const [simulationSuccess, setSimulationSuccess] = useState<string | null>(null);

  const fetchAnalytics = useCallback(async () => {
    if (!storeId) return;
    try {
      setLoading(true);
      setError(null);

      const [overviewRes, trendsRes, productsRes, behaviorRes] = await Promise.all([
        apiFetch(`/api/stores/${storeId}/analytics/overview?range=${dateRange}`),
        apiFetch(`/api/stores/${storeId}/analytics/trends?range=${dateRange}`),
        apiFetch(`/api/stores/${storeId}/analytics/products?range=${dateRange}`),
        apiFetch(`/api/stores/${storeId}/analytics/behavior?range=${dateRange}`),
      ]);

      if (!overviewRes.ok) {
        const err = await overviewRes.json();
        throw new Error(err.error || 'Failed to fetch analytics overview');
      }

      const overviewData = await overviewRes.json();
      setKpis(overviewData.kpis);

      if (trendsRes.ok) {
        const trendsData = await trendsRes.json();
        setTrends(trendsData.trends || []);
      }

      if (productsRes.ok) {
        const productsData = await productsRes.json();
        setProducts(productsData.products || []);
      }

      if (behaviorRes.ok) {
        const behaviorData = await behaviorRes.json();
        setFunnel(behaviorData.funnel || []);
        setTrafficSources(behaviorData.trafficSources || []);
        setAbandonment(behaviorData.cartAbandonment || null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error loading store analytics.');
    } finally {
      setLoading(false);
    }
  }, [storeId, dateRange]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchAnalytics();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchAnalytics]);

  // Handler for simulating a sandbox event to test telemetry pipeline
  const handleSimulateEvent = async (eventType: string) => {
    try {
      setSimulatingEvent(true);
      setSimulationSuccess(null);

      const pseudoSessionId = 'sandbox_sess_' + Math.random().toString(36).substring(2, 9);
      const res = await apiFetch(`/api/stores/${storeId}/analytics/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId,
          event_type: eventType,
          session_id: pseudoSessionId,
          referrer: 'https://instagram.com/p/sample-campaign',
          utm_source: 'instagram',
          utm_medium: 'story',
          utm_campaign: 'summer_launch',
        }),
      });

      if (!res.ok) throw new Error('Failed to record simulation event');

      setSimulationSuccess(`Simulated '${eventType}' event recorded successfully.`);
      fetchAnalytics();
      setTimeout(() => setSimulationSuccess(null), 4000);
    } catch (err: unknown) {
      alert(`Simulation failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSimulatingEvent(false);
    }
  };

  const currencySymbol = currency === 'PKR' ? 'Rs. ' : '$';

  return (
    <div className="flex flex-col gap-6 w-full animate-fade-in">
      {/* Analytics Header & Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-surface-low p-5 rounded-2xl border border-border">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[18px] font-bold text-foreground">Store Analytics &amp; Customer Insights</h2>
            {isSandbox && (
              <span className="bg-warning/15 text-warning border border-warning/30 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                Sandbox Telemetry
              </span>
            )}
          </div>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            Real performance calculated from persisted orders and verified session telemetry.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Date Range Selector */}
          <div className="bg-card p-1 rounded-xl border border-border flex items-center">
            {(['7d', '30d', '90d'] as const).map((rng) => (
              <button
                key={rng}
                onClick={() => setDateRange(rng)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-all ${
                  dateRange === rng
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {rng === '7d' ? '7 Days' : rng === '30d' ? '30 Days' : '90 Days'}
              </button>
            ))}
          </div>

          {/* Download / Print PDF Report Button */}
          <button
            onClick={() => setReportModalOpen(true)}
            className="bg-muted hover:bg-muted text-secondary border border-secondary/40 px-3.5 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 shadow-sm transition-all"
          >
            <span className="material-symbols-outlined text-[16px]">picture_as_pdf</span>
            <span>Executive Report</span>
          </button>
        </div>
      </div>

      {simulationSuccess && (
        <div className="bg-primary/20 border border-primary/50 text-primary px-4 py-2.5 rounded-xl text-[12px] flex items-center gap-2">
          <span className="material-symbols-outlined text-[16px]">check_circle</span>
          <span>{simulationSuccess}</span>
        </div>
      )}

      {error && (
        <div className="bg-destructive/20 border border-destructive/40 text-destructive p-4 rounded-xl text-[13px]">
          {error}
        </div>
      )}

      {loading && !kpis ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[13px]">Compiling Store Analytics...</span>
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Gross Sales */}
            <div className="bg-surface-low border border-border rounded-2xl p-5 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[12px] uppercase font-semibold text-muted-foreground">Gross Sales</span>
                <span className="material-symbols-outlined text-primary text-[20px]">payments</span>
              </div>
              <div className="mt-3">
                <div className="text-[24px] font-bold text-foreground">
                  {currencySymbol}{kpis?.grossSalesPkr.toLocaleString() || 0}
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[11px]">
                  {kpis?.delta && kpis.delta.grossSalesDeltaPercent >= 0 ? (
                    <span className="text-primary font-semibold">+{kpis.delta.grossSalesDeltaPercent}%</span>
                  ) : (
                    <span className="text-destructive font-semibold">{kpis?.delta?.grossSalesDeltaPercent}%</span>
                  )}
                  <span className="text-muted-foreground">vs previous period</span>
                </div>
              </div>
            </div>

            {/* Net Revenue */}
            <div className="bg-surface-low border border-border rounded-2xl p-5 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[12px] uppercase font-semibold text-muted-foreground">Net Revenue</span>
                <span className="material-symbols-outlined text-secondary text-[20px]">account_balance</span>
              </div>
              <div className="mt-3">
                <div className="text-[24px] font-bold text-secondary">
                  {currencySymbol}{kpis?.netRevenuePkr.toLocaleString() || 0}
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[11px]">
                  <span className="text-muted-foreground">Deducts returns &amp; cancels</span>
                </div>
              </div>
            </div>

            {/* Total Orders & AOV */}
            <div className="bg-surface-low border border-border rounded-2xl p-5 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[12px] uppercase font-semibold text-muted-foreground">Orders / AOV</span>
                <span className="material-symbols-outlined text-warning text-[20px]">shopping_bag</span>
              </div>
              <div className="mt-3">
                <div className="text-[24px] font-bold text-foreground">
                  {kpis?.totalOrders.toLocaleString() || 0}
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[11px] text-muted-foreground">
                  <span>AOV:</span>
                  <span className="text-foreground font-semibold">
                    {currencySymbol}{kpis?.averageOrderValuePkr.toLocaleString() || 0}
                  </span>
                </div>
              </div>
            </div>

            {/* Visitors & Conversion */}
            <div className="bg-surface-low border border-border rounded-2xl p-5 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[12px] uppercase font-semibold text-muted-foreground">Visitors &amp; Conv.</span>
                <span className="material-symbols-outlined text-accent text-[20px]">group</span>
              </div>
              <div className="mt-3">
                <div className="text-[24px] font-bold text-foreground">
                  {kpis?.visitorsCount.toLocaleString() || 0}
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[11px]">
                  <span className="text-muted-foreground">Conv. Rate:</span>
                  <span className="text-primary font-semibold">{kpis?.conversionRatePercent || 0}%</span>
                </div>
              </div>
            </div>
          </div>

          {/* Time Series Trends Visualization */}
          <div className="bg-surface-low border border-border rounded-2xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Sales &amp; Revenue Trends</h3>
                <p className="text-[12px] text-muted-foreground">Daily transaction cadence across the selected period</p>
              </div>
              <div className="flex items-center gap-4 text-[12px]">
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-primary"></span>
                  <span className="text-muted-foreground">Gross Sales</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-secondary"></span>
                  <span className="text-muted-foreground">Net Revenue</span>
                </div>
              </div>
            </div>

            {/* Trend Chart Bars */}
            <div className="mt-4 flex items-end gap-2 h-44 border-b border-border pb-2 pt-6">
              {trends.map((pt, idx) => {
                const maxVal = Math.max(1, ...trends.map((t) => t.grossSalesPkr));
                const grossHeightPercent = Math.max(4, Math.round((pt.grossSalesPkr / maxVal) * 100));
                const netHeightPercent = Math.max(2, Math.round((pt.netRevenuePkr / maxVal) * 100));

                return (
                  <div key={idx} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group relative">
                    {/* Tooltip */}
                    <div className="absolute -top-12 bg-background border border-border text-[11px] text-foreground px-2 py-1 rounded shadow-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                      <div>{pt.label}</div>
                      <div className="text-primary font-bold">Gross: {currencySymbol}{pt.grossSalesPkr.toLocaleString()}</div>
                      <div className="text-secondary">Net: {currencySymbol}{pt.netRevenuePkr.toLocaleString()}</div>
                      <div className="text-muted-foreground">Orders: {pt.orders} | Visits: {pt.visitors}</div>
                    </div>

                    <div className="w-full flex items-end justify-center gap-1 h-full">
                      <div
                        style={{ height: `${grossHeightPercent}%` }}
                        className="w-full max-w-[14px] bg-primary rounded-t-sm transition-all group-hover:brightness-110"
                      ></div>
                      <div
                        style={{ height: `${netHeightPercent}%` }}
                        className="w-full max-w-[14px] bg-secondary rounded-t-sm transition-all group-hover:brightness-110"
                      ></div>
                    </div>
                    <span className="text-[10px] text-muted-foreground truncate max-w-full">{pt.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Two-Column Grid: Funnel & Cart Abandonment */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Customer Conversion Funnel */}
            <div className="bg-surface-low border border-border rounded-2xl p-6 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[16px] font-bold text-foreground">Customer Conversion Funnel</h3>
                  <span className="material-symbols-outlined text-primary text-[20px]">filter_alt</span>
                </div>
                <p className="text-[12px] text-muted-foreground mb-4">
                  Step-by-step conversion dropoff from store visits to completed orders.
                </p>

                <div className="flex flex-col gap-3">
                  {funnel.map((f, idx) => (
                    <div key={idx} className="flex flex-col gap-1">
                      <div className="flex justify-between text-[12px]">
                        <span className="font-semibold text-foreground">{f.stage}</span>
                        <div className="flex gap-2">
                          <span className="text-primary font-mono">{f.count.toLocaleString()}</span>
                          <span className="text-muted-foreground">({f.conversionFromFirstPercent}%)</span>
                        </div>
                      </div>
                      <div className="w-full h-2 bg-card rounded-full overflow-hidden">
                        <div
                          style={{ width: `${Math.max(2, f.conversionFromFirstPercent)}%` }}
                          className="h-full bg-gradient-to-r from-primary to-secondary rounded-full"
                        ></div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sandbox Simulation Trigger */}
              {isSandbox && (
                <div className="mt-6 pt-4 border-t border-border flex items-center justify-between gap-3 text-[12px]">
                  <span className="text-muted-foreground">Test funnel in sandbox:</span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={simulatingEvent}
                      onClick={() => handleSimulateEvent('page_view')}
                      className="bg-card hover:bg-muted text-foreground px-2.5 py-1 rounded-lg border border-border text-[11px]"
                    >
                      + Visit
                    </button>
                    <button
                      disabled={simulatingEvent}
                      onClick={() => handleSimulateEvent('add_to_cart')}
                      className="bg-card hover:bg-muted text-warning px-2.5 py-1 rounded-lg border border-border text-[11px]"
                    >
                      + Cart
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Cart Abandonment & Traffic Sources */}
            <div className="flex flex-col gap-6">
              {/* Cart Abandonment Card */}
              <div className="bg-surface-low border border-border rounded-2xl p-6 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[16px] font-bold text-foreground">Cart Abandonment Rate</h3>
                  <span className="material-symbols-outlined text-warning text-[20px]">remove_shopping_cart</span>
                </div>
                {abandonment?.isAvailable ? (
                  <div className="flex items-center justify-between mt-3">
                    <div>
                      <div className="text-[28px] font-bold text-warning">
                        {abandonment.abandonmentRatePercent}%
                      </div>
                      <p className="text-[12px] text-muted-foreground mt-1">
                        {abandonment.cartsAbandoned} of {abandonment.cartsStarted} cart sessions abandoned
                      </p>
                    </div>
                    <div className="text-[12px] text-right text-muted-foreground">
                      <div>Purchased: {abandonment.cartsPurchased}</div>
                      <div>Abandoned: {abandonment.cartsAbandoned}</div>
                    </div>
                  </div>
                ) : (
                  <div className="py-4 text-center text-muted-foreground text-[13px] bg-card rounded-xl border border-border/60 mt-2">
                    {abandonment?.notes || 'No cart additions recorded in this period.'}
                  </div>
                )}
              </div>

              {/* Traffic Sources Breakdown */}
              <div className="bg-surface-low border border-border rounded-2xl p-6 shadow-sm flex-1">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-[16px] font-bold text-foreground">Traffic &amp; Referrer Sources</h3>
                  <span className="material-symbols-outlined text-secondary text-[20px]">travel_explore</span>
                </div>
                {trafficSources.length > 0 ? (
                  <div className="flex flex-col gap-2.5 mt-2">
                    {trafficSources.map((t, idx) => (
                      <div key={idx} className="flex items-center justify-between text-[12px]">
                        <span className="text-foreground">{t.source}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-muted-foreground font-mono">{t.count} visits</span>
                          <span className="text-secondary font-semibold">({t.percentage}%)</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-4 text-center text-muted-foreground text-[13px] bg-card rounded-xl border border-border/60">
                    No external traffic telemetry detected.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Top Performing Products Table */}
          <div className="bg-surface-low border border-border rounded-2xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-[16px] font-bold text-foreground">Top Performing Products</h3>
                <p className="text-[12px] text-muted-foreground">Catalog engagement, units sold, and revenue</p>
              </div>
              <span className="text-[12px] text-muted-foreground">Sorted by Revenue</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-border text-muted-foreground text-[11px] uppercase tracking-wider">
                    <th className="py-3 px-3">Product Name</th>
                    <th className="py-3 px-3 text-right">Views</th>
                    <th className="py-3 px-3 text-right">Units Sold</th>
                    <th className="py-3 px-3 text-right">Revenue</th>
                    <th className="py-3 px-3 text-right">Conversion Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {products.length > 0 ? (
                    products.map((p, idx) => (
                      <tr key={idx} className="hover:bg-card/60 transition-colors">
                        <td className="py-3 px-3 font-semibold text-foreground">{p.productName}</td>
                        <td className="py-3 px-3 text-right text-muted-foreground font-mono">{p.views.toLocaleString()}</td>
                        <td className="py-3 px-3 text-right font-semibold text-foreground font-mono">
                          {p.unitsSold.toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-primary font-mono">
                          {currencySymbol}{p.revenuePkr.toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right text-muted-foreground font-mono">{p.conversionRatePercent}%</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-muted-foreground">
                        No product transaction data recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Executive Report Modal */}
      {reportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-low border border-border rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-scale-up">
            <div className="flex items-center justify-between p-5 border-b border-border bg-background">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-secondary text-[22px]">description</span>
                <h3 className="text-[16px] font-bold text-foreground">
                  Executive Analytics Report — {storeName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/stores/${storeId}/analytics/reports?range=${dateRange}&format=html`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-success hover:brightness-110 text-success-foreground px-3 py-1.5 rounded-xl text-[12px] font-bold flex items-center gap-1 shadow-sm transition-all"
                >
                  <span className="material-symbols-outlined text-[16px]">print</span>
                  <span>Print / Save PDF</span>
                </a>
                <button
                  onClick={() => setReportModalOpen(false)}
                  className="text-muted-foreground hover:text-foreground p-1.5 rounded-lg hover:bg-card"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>
            </div>

            <div className="flex-1 p-0 overflow-y-auto bg-card">
              <iframe
                src={`/api/stores/${storeId}/analytics/reports?range=${dateRange}&format=html`}
                className="w-full h-[650px] border-none"
                title="Executive Report Preview"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
