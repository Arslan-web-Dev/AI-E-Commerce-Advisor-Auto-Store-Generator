/**
 * Batch 2 — data collection / processing / ML pipeline regression suite.
 *
 * Run with: node --test tests/batch2-pipeline-regression.test.mjs
 *
 * Behavioural checks import the real TypeScript modules through the project's
 * ts-loader and use mocked Supabase clients. Static checks verify wiring and
 * fail-closed invariants without making live network or database calls.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers/ts-loader.mjs';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const assertIncludes = (haystack, needle, message) =>
  assert.ok(
    haystack.replace(/\r\n/g, '\n').includes(needle.replace(/\r\n/g, '\n')),
    message
  );

console.log('\n================ BATCH 2 PIPELINE REGRESSION ================');

const {
  CollectionInputError,
  acquireCollectionRun,
  assertCollectionEligible,
  freshnessFromProvenance,
} = await import('../apps/backend/src/lib/data-collection/collection-helpers.ts');
const { getCompetitorsWithCache } = await import('../apps/backend/src/lib/data-collection/competitor-cache.ts');
const { lookupRentFromRows } = await import('../apps/backend/src/lib/data-collection/rent-lookup.ts');
const { cleanAndValidateData } = await import('../apps/backend/src/lib/data-processing/cleaner.ts');
const { selectUsableDemandTrend } = await import('../apps/backend/src/lib/data-processing/processor.ts');
const { processFeasibility } = await import('../apps/backend/src/lib/scoring/mcda.ts');

const orchestratorSrc = read('apps/backend/src/lib/data-collection/orchestrator.ts');
const helperSrc = read('apps/backend/src/lib/data-collection/collection-helpers.ts');
const collectRouteSrc = read('apps/backend/src/app/api/projects/[id]/collect/route.ts');
const panelSrc = read('apps/frontend/src/components/data-collection/MarketDataPanel.tsx');
const rentLookupSrc = read('apps/backend/src/lib/data-collection/rent-lookup.ts');
const benchmarkSrc = read('apps/backend/src/lib/providers/costs/benchmark.ts');
const pbsSrc = read('apps/backend/src/lib/providers/regional/pbs.ts');
const processorSrc = read('apps/backend/src/lib/data-processing/processor.ts');
const mcdaSrc = read('apps/backend/src/lib/scoring/mcda.ts');
const feasibilityRouteSrc = read('apps/backend/src/app/api/projects/[id]/feasibility/route.ts');
const featuresRouteSrc = read('apps/backend/src/app/api/projects/[id]/features/route.ts');
const feasibilityPageSrc = read('apps/frontend/src/app/projects/[id]/feasibility/page.tsx');
const featurePanelSrc = read('apps/frontend/src/components/data-processing/FeatureQualityPanel.tsx');
const migrationSrc = read(
  'supabase/migrations/20261127050000_batch2_pipeline_invariants.sql'
);
const manualSqlSrc = read('supabase/manual/batch2_pipeline_invariants.sql');

// ---------------------------------------------------------------------------
console.log('\n[1] Collection eligibility and provenance truthfulness...');

const validProject = {
  status: 'submitted',
  city: 'Lahore',
  country: 'PK',
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
};
assert.doesNotThrow(() => assertCollectionEligible(validProject));

for (const [label, patch] of [
  ['draft', { status: 'draft' }],
  ['missing city', { city: '' }],
  ['outside Pakistan', { country: 'IN' }],
  ['bad coordinates', { lat: -1, lng: -1 }],
  ['bad radius', { radius_km: 50 }],
]) {
  assert.throws(
    () => assertCollectionEligible({ ...validProject, ...patch }),
    CollectionInputError,
    `${label} must be rejected as a collection input error`
  );
}

assert.equal(freshnessFromProvenance('synthetic_demo', 'live'), 'synthetic_demo');
assert.equal(freshnessFromProvenance('manual_estimate', 'live'), 'manual_estimate');
assert.equal(freshnessFromProvenance('external_api', 'live'), 'live');
assert.equal(freshnessFromProvenance('licensed_dataset', 'cached'), 'cached');

assertIncludes(orchestratorSrc, 'withTimeout(', 'Provider calls must be timeout-bounded');
assertIncludes(
  orchestratorSrc,
  "providers.competitorProvider.provenance === 'synthetic_demo'",
  'Env-forced demo providers must be labelled synthetic'
);
assertIncludes(helperSrc, '.select(\'id\')\n        .maybeSingle()', 'Run claim updates must verify a row changed');
assertIncludes(orchestratorSrc, 'run_id.is.null', 'Cleanup must also retire legacy rows without run_id');
assertIncludes(
  collectRouteSrc,
  'err instanceof CollectionInputError\n        ? 400',
  'Invalid collection requests must return HTTP 400'
);
assertIncludes(
  collectRouteSrc,
  "result.status === 'running' ? 409 : result.status === 'failed' ? 502",
  'Conflicts and failures must not return HTTP 200'
);
assertIncludes(panelSrc, "key !== '_system'", 'Orchestrator telemetry must not count as a provider');
assert.ok(!panelSrc.includes("demandTrend?.trend_slope || 'Stable'"), 'Trend slope must not be fabricated');
assertIncludes(pbsSrc, "geography = nationalFallback\n      ? 'Pakistan (national urban estimate)'", 'National fallback must not be presented as local coverage');

// ---------------------------------------------------------------------------
console.log('\n[2] Atomic collection run claim...');

function createClaimClient({ rpcResult, runs = [], insert = { data: null, error: null } }) {
  const calls = [];

  const selectBuilder = () => {
    const equal = [];
    const included = [];
    return {
      eq(column, value) {
        equal.push([column, value]);
        return this;
      },
      in(column, values) {
        included.push([column, values]);
        return this;
      },
      order() {
        return this;
      },
      limit() {
        return this;
      },
      then(resolve, reject) {
        const matched = runs.filter(
          (row) =>
            equal.every(([column, value]) => row[column] === value) &&
            included.every(([column, values]) => values.includes(row[column]))
        );
        return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
      },
      async maybeSingle() {
        const matched = runs.filter(
          (row) =>
            equal.every(([column, value]) => row[column] === value) &&
            included.every(([column, values]) => values.includes(row[column]))
        );
        return { data: matched[0] || null, error: null };
      },
    };
  };

  const mutationBuilder = (updates) => {
    const equal = [];
    return {
      eq(column, value) {
        equal.push([column, value]);
        return this;
      },
      select() {
        return this;
      },
      async maybeSingle() {
        const index = runs.findIndex((row) =>
          equal.every(([column, value]) => row[column] === value)
        );
        if (index < 0) return { data: null, error: null };
        runs[index] = { ...runs[index], ...updates };
        calls.push({ kind: 'update', updates, filters: equal });
        return { data: runs[index], error: null };
      },
    };
  };

  return {
    calls,
    runs,
    async rpc(name, args) {
      calls.push({ kind: 'rpc', name, args });
      return rpcResult;
    },
    from(table) {
      calls.push({ kind: 'from', table });
      return {
        select: selectBuilder,
        update: mutationBuilder,
        insert(values) {
          calls.push({ kind: 'insert', values });
          return {
            select() {
              return this;
            },
            async maybeSingle() {
              if (insert.data) runs.push({ ...insert.data, ...values });
              return insert;
            },
          };
        },
      };
    },
  };
}

const missingRpc = { data: null, error: { message: 'function claim_collection_run does not exist' } };

const rpcClaim = await acquireCollectionRun(
  createClaimClient({ rpcResult: { data: { id: 'rpc-run' }, error: null } }),
  'project-1',
  'worker-1'
);
assert.equal(rpcClaim.runId, 'rpc-run', 'The database claim RPC must be preferred when available');

const liveRuns = [
  {
    id: 'live-run',
    project_id: 'project-1',
    status: 'running',
    started_at: new Date().toISOString(),
    providers_status: {},
  },
];
const liveClient = createClaimClient({ rpcResult: missingRpc, runs: liveRuns });
const liveClaim = await acquireCollectionRun(liveClient, 'project-1', 'worker-2');
assert.equal(liveClaim.conflict, true, 'A live running run must never be stolen');
assert.equal(liveRuns[0].status, 'running');
assert.equal(
  liveClient.calls.some((call) => call.kind === 'update'),
  false,
  'No update may be issued against a live run'
);

const pendingRuns = [
  {
    id: 'pending-run',
    project_id: 'project-1',
    status: 'pending',
    started_at: new Date().toISOString(),
    providers_status: {},
  },
];
const pendingClaim = await acquireCollectionRun(
  createClaimClient({ rpcResult: missingRpc, runs: pendingRuns }),
  'project-1',
  'worker-3'
);
assert.equal(pendingClaim.runId, 'pending-run');
assert.equal(pendingRuns[0].status, 'running');

const stuckRuns = [
  {
    id: 'stuck-run',
    project_id: 'project-1',
    status: 'running',
    started_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    providers_status: {},
  },
];
const stuckClaim = await acquireCollectionRun(
  createClaimClient({ rpcResult: missingRpc, runs: stuckRuns, insert: { data: { id: 'new-run' }, error: null } }),
  'project-1',
  'worker-4'
);
assert.equal(stuckClaim.runId, 'new-run');
assert.equal(stuckRuns[0].status, 'failed', 'Stuck runs must be finalized before replacement');

// ---------------------------------------------------------------------------
console.log('\n[3] Cache outage telemetry and scoped rent truthfulness...');

const cacheWarnings = [];
const brokenCacheBackend = {
  from() {
    return {
      select() {
        return {
          eq() {
            return this;
          },
          gt() {
            return this;
          },
          async maybeSingle() {
            throw new Error('relation competitor_query_cache does not exist');
          },
        };
      },
      async upsert() {
        return { error: null };
      },
    };
  },
};
const warningHit = await getCompetitorsWithCache(
  brokenCacheBackend,
  { category: 'Restaurants / Cafes', lat: 31.5204, lng: 74.3587, radiusKm: 10 },
  async () => [
    {
      project_id: '',
      name: 'Live Cafe',
      category: 'cafe',
      provider: 'overpass_osm',
      provenance: 'external_api',
      lat: 31.5204,
      lng: 74.3587,
      distance_km: 1,
      retrieved_at: new Date().toISOString(),
    },
  ],
  (message) => cacheWarnings.push(message)
);
assert.equal(warningHit.freshness, 'live');
assert.ok(
  cacheWarnings.some((message) => /cache read unavailable/i.test(message)),
  'A missing cache table must be reported as telemetry, not hidden'
);

const freshRentRow = {
  city: 'Lahore',
  area: 'Gulberg',
  province: 'Punjab',
  rent_avg_pkr: 320,
  rent_per_sqft_pkr: 320,
  sample_size: 5,
  provenance: 'external_api',
  scraped_at: new Date().toISOString(),
};
const scopedRent = lookupRentFromRows([freshRentRow], {
  city: 'Lahore',
  area: 'Gulberg',
  province: 'Punjab',
});
assert.equal(scopedRent.status, 'found');
assert.equal(scopedRent.freshness, 'cached');

const missingProvinceRent = lookupRentFromRows(
  [{ ...freshRentRow, province: null }],
  { city: 'Lahore', province: 'Punjab' }
);
assert.equal(
  missingProvinceRent.status,
  'unavailable',
  'Rows without province metadata must not satisfy a province-scoped request'
);

const staleRent = lookupRentFromRows(
  [{ ...freshRentRow, scraped_at: '2020-01-01T00:00:00.000Z' }],
  { city: 'Lahore', area: 'Gulberg', province: 'Punjab' }
);
assert.equal(staleRent.freshness, 'stale_cache');

const manualRent = lookupRentFromRows(
  [{ ...freshRentRow, provenance: 'manual_estimate' }],
  { city: 'Lahore', area: 'Gulberg', province: 'Punjab' }
);
assert.equal(manualRent.freshness, 'manual_estimate');

assertIncludes(
  rentLookupSrc,
  'if (province && rowProvince !== province) return false',
  'Unknown province metadata must fail geographic scoping'
);
assertIncludes(
  benchmarkSrc,
  'fetchScopedRentRows(',
  'Cost analysis must reuse the scoped rent query contract'
);
assert.ok(
  !benchmarkSrc.includes('const rateUsd = 278'),
  'Hardcoded FX rate must be replaced by sourced exchange-rate info'
);

// ---------------------------------------------------------------------------
console.log('\n[4] Forward-only SQL invariants...');

for (const [label, src] of [
  ['migration', migrationSrc],
  ['manual SQL editor script', manualSqlSrc],
]) {
  assertIncludes(src, 'claim_collection_run', `${label} must provide the atomic claim RPC`);
  assertIncludes(src, 'p_worker_id', `${label} must record the claim worker`);
  assertIncludes(src, 'for update skip locked', `${label} must lock candidate runs`);
  assertIncludes(src, 'can_access_project', `${label} must preserve project access checks`);
  assertIncludes(src, 'uq_collection_runs_active_project', `${label} must guard active runs`);
  assertIncludes(src, 'uq_feasibility_runs_processing_completed', `${label} must guard duplicate scoring`);
  assertIncludes(src, 'competitor_query_cache', `${label} must restore the cache table`);
  assertIncludes(src, 'rent_min_pkr', `${label} must restore missing rent columns`);
  assertIncludes(src, 'notify pgrst', `${label} must reload PostgREST schema cache`);
}
assert.ok(
  !migrationSrc.match(/delete\s+from\s+public\./i),
  'Migrations must not delete project records'
);

// ---------------------------------------------------------------------------
console.log('\n[5] Processing snapshot binding and evidence filtering...');

const trendProject = {
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  lat: 31.5204,
  lng: 74.3587,
  target_location: 'Gulberg',
};
const trendSeries = [
  { month: '2026-01', index: 40 },
  { month: '2026-02', index: 45 },
  { month: '2026-03', index: 50 },
];
const freshTrend = {
  actual_geo_scope: 'Lahore',
  freshness: 'live',
  is_stale: false,
  retrieved_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  trend_series: trendSeries,
  avg_interest: 45,
  provenance: 'external_api',
  provider: 'google_trends',
};
const newerUnusableTrend = {
  ...freshTrend,
  actual_geo_scope: 'Pakistan',
  freshness: 'stale_cache',
  is_stale: true,
  retrieved_at: new Date().toISOString(),
};
const newerMislabelledDemo = {
  ...freshTrend,
  provider: 'demo_trends',
  retrieved_at: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
};
assert.equal(
  selectUsableDemandTrend([newerUnusableTrend, newerMislabelledDemo, freshTrend], trendProject)?.avg_interest,
  45,
  'A newer stale or demo-sourced row must not hide the newest usable local trend'
);

const now = new Date().toISOString();
const cleaned = cleanAndValidateData(
  [],
  [
    {
      metric_name: 'population',
      metric_value: 9_000_000,
      provenance: 'external_api',
      freshness: 'stale_cache',
      retrieved_at: '2020-01-01T00:00:00.000Z',
      geography: 'Lahore',
    },
    {
      metric_name: 'population',
      metric_value: 1_300_000,
      provenance: 'external_api',
      freshness: 'live',
      retrieved_at: now,
      geography: 'Lahore',
    },
  ],
  null,
  [
    {
      cost_type: 'setup',
      amount_min: 100000,
      amount_max: 200000,
      currency: 'PKR',
      provenance: 'external_api',
      freshness: 'stale_cache',
      retrieved_at: '2020-01-01T00:00:00.000Z',
      assumptions: 'Source geography: Gulberg, Lahore. Rs. 300/sq.ft.',
    },
    {
      cost_type: 'setup',
      amount_min: 150000,
      amount_max: 250000,
      currency: 'PKR',
      provenance: 'manual_estimate',
      freshness: 'manual_estimate',
      retrieved_at: now,
      assumptions: 'Source geography: Gulberg, Lahore. Rs. 350/sq.ft.',
    },
    {
      cost_type: 'rent_monthly',
      amount_min: 30000,
      amount_max: 70000,
      currency: 'PKR',
      provenance: 'external_api',
      freshness: 'stale_cache',
      retrieved_at: '2020-01-01T00:00:00.000Z',
      assumptions: 'Source geography: Gulberg, Lahore. Rs. 300/sq.ft.',
    },
    {
      cost_type: 'rent_monthly',
      amount_min: 35000,
      amount_max: 75000,
      currency: 'PKR',
      provenance: 'manual_estimate',
      freshness: 'manual_estimate',
      retrieved_at: now,
      assumptions: 'Source geography: Gulberg, Lahore. Rs. 350/sq.ft.',
    },
  ],
  'PKR',
  trendProject
);
assert.equal(cleaned.population, 1_300_000, 'Stale observations must not supply features');
assert.equal(cleaned.costs.setup, 200000, 'Stale costs must not supply features');
assert.equal(cleaned.rent_per_sqft, 350, 'Rent must come from the accepted cost evidence');
assert.equal(
  cleaned.domain_completeness.regional_stats.item_count,
  1,
  'Only accepted observations count as available evidence'
);

assertIncludes(
  processorSrc,
  ".in('status', ELIGIBLE_COLLECTION_STATUSES)",
  'Processing must bind to completed or partial collection snapshots'
);
assertIncludes(processorSrc, ".eq('run_id', collectionRunId)", 'Processing rows must be snapshot-scoped');
assertIncludes(processorSrc, 'collection_run_id: collectionRunId', 'Processing runs must record their snapshot');
assertIncludes(
  featuresRouteSrc,
  'processingRun.collection_run_id',
  'Feature reads must resolve provenance through the linked processing run'
);
assertIncludes(
  featuresRouteSrc,
  "ELIGIBLE_COLLECTION_STATUSES.includes(collectionRun.status)",
  'Feature reads must reject ineligible collection snapshots'
);
assertIncludes(
  feasibilityRouteSrc,
  ".in('scoring_mode', ['provisional_mcda', 'unavailable'])",
  'Supervised rows must never be served while OI-6 is open'
);
assertIncludes(feasibilityRouteSrc, 'requireProjectAccess(', 'Feasibility reads need explicit ownership checks');
assertIncludes(mcdaSrc, 'persistFeasibilityReport', 'Scoring must reuse a report for the same run');
assertIncludes(
  mcdaSrc,
  ".order('created_at', { ascending: false })\n    .limit(1)\n    .maybeSingle()",
  'Duplicate-report lookup must tolerate legacy duplicate rows'
);
assertIncludes(mcdaSrc, 'OI-6 blocks supervised ML serving', 'Reports must carry the OI-6 disclosure');
assert.ok(!featurePanelSrc.includes("features.avg_demand_index ?? 50"), 'Missing demand must not become 50');
assert.ok(!featurePanelSrc.includes("features.trend_slope || 'Stable'"), 'Missing trend must not become Stable');
assertIncludes(feasibilityPageSrc, 'OI-6 blocks supervised ML serving', 'UI must state the serving block');

// ---------------------------------------------------------------------------
console.log('\n[6] Feasibility ownership and duplicate prevention...');

function createFeasibilityClient({ run, features, existingReport = null }) {
  const insertCalls = [];
  const builder = (resultData) => ({
    select() {
      return this;
    },
    eq() {
      return this;
    },
    in() {
      return this;
    },
    order() {
      return this;
    },
    limit() {
      return this;
    },
    async maybeSingle() {
      return { data: resultData ?? null, error: null };
    },
    async single() {
      return { data: resultData ?? null, error: null };
    },
    insert(values) {
      insertCalls.push(values);
      return {
        select() {
          return {
            async single() {
              return { data: { id: 'inserted-report', ...values }, error: null };
            },
          };
        },
      };
    },
  });

  return {
    insertCalls,
    from(table) {
      if (table === 'project_processing_runs') return builder(run);
      if (table === 'project_features') return builder(features);
      if (table === 'system_config') return builder(null);
      if (table === 'project_feasibility_runs') return builder(existingReport);
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

const scoringRun = {
  id: 'run-1',
  project_id: 'project-1',
  status: 'completed',
  quality_score: 80,
  data_completeness: 'complete',
};
const scoringFeatures = {
  feature_version: 'v1',
  engineered_vector: {
    norm_budget_ratio: 0.8,
    norm_avg_demand: 0.6,
    norm_category_saturation: 0.2,
    trend_slope_score: 0.1,
    norm_ecommerce_growth: 0.7,
  },
};
const duplicateClient = createFeasibilityClient({
  run: scoringRun,
  features: scoringFeatures,
  existingReport: { id: 'existing-report', status: 'completed' },
});
const duplicateResult = await processFeasibility(duplicateClient, 'project-1', 'run-1');
assert.equal(duplicateResult.data.id, 'existing-report', 'Existing report must be reused');
assert.equal(duplicateClient.insertCalls.length, 0, 'Duplicate scoring must not insert another report');

const crossProjectClient = createFeasibilityClient({
  run: { ...scoringRun, project_id: 'project-2' },
  features: scoringFeatures,
});
const crossProjectResult = await processFeasibility(crossProjectClient, 'project-1', 'run-1');
assert.equal(crossProjectResult.status, 403, 'Cross-project runs must be rejected');
assert.equal(crossProjectClient.insertCalls.length, 0, 'Rejected runs must never be scored');

const freshClient = createFeasibilityClient({ run: scoringRun, features: scoringFeatures });
const freshResult = await processFeasibility(freshClient, 'project-1', 'run-1');
assert.equal(freshResult.data.scoring_mode, 'provisional_mcda');
assert.equal(freshClient.insertCalls.length, 1);
assert.equal(
  freshClient.insertCalls[0].disclaimer.includes('OI-6 blocks supervised ML serving'),
  true
);

console.log('\nPASS: Batch 2 collection, processing, scoring and SQL invariants verified.');
