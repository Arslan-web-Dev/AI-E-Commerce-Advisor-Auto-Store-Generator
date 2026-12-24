/**
 * Phase B3 / BR-06 — Snapshot-preserving aggregation & versioned reports (D-03).
 *
 * Run: node --test tests/phase-b3-snapshots-versioned-reports.test.mjs
 *
 * Exercises the real TypeScript snapshot, processor and MCDA modules through
 * the shared ts-loader using mocked Supabase clients. Static checks verify
 * route/UI wiring and the forward-only migration. No live database, provider
 * call, production migration or deployment is performed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const {
  AGGREGATION_SNAPSHOT_TTL_MS,
  buildAggregationScope,
  validateAggregationPayload,
  decideSnapshotActivation,
  isSnapshotReusable,
  snapshotFreshnessState,
  loadActiveSnapshot,
  finalizeAggregationSnapshot,
  resolveActiveSnapshotContext,
  snapshotReuseOutcome,
} = await import('../apps/backend/src/lib/data-collection/snapshot.ts');
const { processProjectFeatures } = await import(
  '../apps/backend/src/lib/data-processing/processor.ts'
);
const { processFeasibility } = await import('../apps/backend/src/lib/scoring/mcda.ts');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const stripCr = (value) => value.split(String.fromCharCode(13)).join('');
const assertIncludes = (haystack, needle, message) =>
  assert.ok(stripCr(haystack).includes(stripCr(needle)), message);

const nowIso = new Date().toISOString();
const baseProject = {
  category: 'Restaurants / Cafes',
  custom_category: null,
  city: 'Lahore',
  district: 'Lahore',
  target_location: 'Gulberg',
  area: null,
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
};
const baseScopeKey = buildAggregationScope(baseProject).scope_key;

const validCompetitor = {
  name: 'Cafe A',
  category: 'Restaurants / Cafes',
  provider: 'osm_overpass',
  provenance: 'external_api',
  freshness: 'live',
  lat: 31.5205,
  lng: 74.3588,
  distance_km: 1.2,
  retrieved_at: nowIso,
};
const validObservation = {
  metric_name: 'population',
  metric_value: 1000000,
  unit: 'people',
  geography: 'Lahore',
  period_year: 2025,
  provider: 'pbs_benchmark',
  provenance: 'licensed_dataset',
  freshness: 'verified_benchmark',
  retrieved_at: nowIso,
};
const validTrend = {
  category: 'Restaurants / Cafes',
  region: 'Punjab',
  provider: 'google_trends',
  provenance: 'external_api',
  freshness: 'live',
  retrieved_at: nowIso,
  avg_interest: 55,
  trend_slope: 'growing',
  trend_series: [
    { month: '2026-01', index: 50 },
    { month: '2026-02', index: 60 },
  ],
};
const validCost = {
  cost_type: 'rent_monthly',
  amount_min: 50000,
  amount_max: 80000,
  currency: 'PKR',
  period_or_unit: 'month',
  provider: 'rent_cache',
  provenance: 'manual_estimate',
  freshness: 'manual_estimate',
  retrieved_at: nowIso,
};
const validProviders = {
  competitors: {
    status: 'completed',
    provider: 'osm_overpass',
    provenance: 'external_api',
    freshness: 'live',
    item_count: 1,
  },
  regional_stats: {
    status: 'completed',
    provider: 'pbs_benchmark',
    provenance: 'licensed_dataset',
    freshness: 'verified_benchmark',
    item_count: 1,
  },
  trends: {
    status: 'completed',
    provider: 'google_trends',
    provenance: 'external_api',
    freshness: 'live',
    item_count: 2,
  },
  costs: {
    status: 'completed',
    provider: 'rent_cache',
    provenance: 'manual_estimate',
    freshness: 'manual_estimate',
    item_count: 1,
  },
};
const completePayload = {
  competitors: [validCompetitor],
  marketObservations: [validObservation],
  demandTrend: validTrend,
  costEstimates: [validCost],
  providersStatus: validProviders,
};
const completeValidation = validateAggregationPayload(completePayload);

function activeSnapshot(overrides = {}) {
  const now = Date.now();
  return {
    id: 'snap-prev',
    project_id: 'project-1',
    collection_run_id: 'run-prev',
    status: 'active',
    validation_status: 'valid',
    scope_key: baseScopeKey,
    counts: {
      competitors: 2,
      market_observations: 1,
      demand_trends: 1,
      cost_estimates: 1,
    },
    freshness_summary: { live: 3, manual_estimate: 1 },
    missing_data: [],
    warnings: [],
    has_stale_data: false,
    provenance_summary: validProviders,
    failure_reason: null,
    activated_at: new Date(now - 60 * 60 * 1000).toISOString(),
    expires_at: new Date(now + 23 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

/**
 * Minimal in-memory Supabase double for snapshot helpers. Mutations actually
 * update the stored rows so preservation/supersession can be asserted.
 */
function createSnapshotClient(options = {}) {
  const {
    active = null,
    snapshots = [],
    missingTable = false,
    loadError = null,
    rpcMode = 'ok',
    rpcError = null,
    runs = [],
    updateError = null,
  } = options;
  const rows = snapshots.map((row) => ({ ...row }));
  if (active) rows.push({ ...active });
  const runsState = runs.map((run) => ({ ...run }));
  const calls = { inserts: [], updates: [], rpc: [], runQueries: 0 };
  let sequence = 0;

  function activate(row, ttlHours) {
    const now = new Date().toISOString();
    for (const prev of rows) {
      if (prev.project_id === row.project_id && prev.status === 'active' && prev.id !== row.id) {
        prev.status = 'superseded';
        prev.superseded_at = now;
      }
    }
    row.status = 'active';
    row.activated_at = now;
    row.expires_at = new Date(Date.parse(now) + ttlHours * 60 * 60 * 1000).toISOString();
    row.failure_reason = null;
    return { ...row };
  }

  function snapshotQuery() {
    const filters = {};
    let orderKey = null;
    let orderAsc = true;
    let limitCount = null;
    const matched = () =>
      rows.filter((row) =>
        Object.entries(filters).every(([key, value]) => row[key] === value)
      );
    const sorted = () => {
      let list = matched();
      if (orderKey) {
        list = [...list].sort((a, b) => {
          const av = a[orderKey] ?? '';
          const bv = b[orderKey] ?? '';
          if (av === bv) return 0;
          return (av < bv ? -1 : 1) * (orderAsc ? 1 : -1);
        });
      }
      return limitCount == null ? list : list.slice(0, limitCount);
    };
    const api = {
      select() {
        return api;
      },
      eq(key, value) {
        filters[key] = value;
        return api;
      },
      in(key, values) {
        filters[key] = values;
        return api;
      },
      order(key, opts) {
        orderKey = key;
        orderAsc = opts?.ascending ?? true;
        return api;
      },
      limit(value) {
        limitCount = value;
        return api;
      },
      async maybeSingle() {
        if (missingTable) {
          return {
            data: null,
            error: { message: 'relation "public.aggregation_snapshots" does not exist' },
          };
        }
        if (loadError) return { data: null, error: loadError };
        return { data: sorted()[0] ?? null, error: null };
      },
      delete() {
        calls.deleted = (calls.deleted ?? 0) + 1;
        return {
          async eq() {
            return { error: { message: 'delete must never be used on snapshots' } };
          },
        };
      },
      insert(input) {
        const payload = Array.isArray(input) ? { ...input[0] } : { ...input };
        calls.inserts.push(payload);
        return {
          select() {
            return {
              async single() {
                const id = payload.id ?? `snap-attempt-${++sequence}`;
                const row = { ...payload, id };
                rows.push(row);
                return { data: { ...row }, error: null };
              },
            };
          },
        };
      },
      update(patch) {
        return {
          async eq(key, value) {
            calls.updates.push({ filter: [key, value], patch: { ...patch } });
            if (updateError) return { data: null, error: updateError };
            const row = rows.find((candidate) => candidate[key] === value);
            if (!row) return { data: null, error: { message: 'snapshot row not found' } };
            Object.assign(row, patch);
            return { data: { ...row }, error: null };
          },
        };
      },
    };
    return api;
  }

  function collectionRunsQuery() {
    const filters = {};
    let limitCount = null;
    let orderKey = null;
    let orderAsc = true;
    calls.runQueries += 1;
    const api = {
      select() {
        return api;
      },
      eq(key, value) {
        filters[key] = value;
        return api;
      },
      in(key, values) {
        filters[key] = values;
        return api;
      },
      order(key, opts) {
        orderKey = key;
        orderAsc = opts?.ascending ?? true;
        return api;
      },
      limit(value) {
        limitCount = value;
        return api;
      },
      async maybeSingle() {
        let matched = runsState.filter((run) =>
          Object.entries(filters).every(([key, value]) =>
            Array.isArray(value) ? value.includes(run[key]) : run[key] === value
          )
        );
        if (orderKey) {
          matched = [...matched].sort((a, b) => {
            const av = a[orderKey] ?? '';
            const bv = b[orderKey] ?? '';
            if (av === bv) return 0;
            return (av < bv ? -1 : 1) * (orderAsc ? 1 : -1);
          });
        }
        return { data: matched.slice(0, limitCount ?? matched.length)[0] ?? null, error: null };
      },
    };
    return api;
  }

  const client = {
    calls,
    rows,
    from(table) {
      if (table === 'aggregation_snapshots') return snapshotQuery();
      if (table === 'project_collection_runs') return collectionRunsQuery();
      throw new Error(`Unexpected table ${table}`);
    },
  };
  if (rpcMode !== 'missing') {
    client.rpc = async (name, args) => {
      calls.rpc.push({ name, args });
      if (rpcMode === 'error') {
        return { data: null, error: rpcError ?? { message: 'activation RPC failed' } };
      }
      const row = rows.find((candidate) => candidate.id === args.p_snapshot_id);
      if (!row) return { data: null, error: { message: 'snapshot not found' } };
      if (row.status !== 'staged') {
        return { data: null, error: { message: 'Only staged snapshots can be activated' } };
      }
      return { data: activate(row, args.p_ttl_hours ?? 24), error: null };
    };
  }
  return client;
}

// ---------------------------------------------------------------------------
// 1. Validation of records and provenance (valid / partial / empty / invalid)
// ---------------------------------------------------------------------------
test('validation distinguishes valid, partial, empty and invalid payloads', () => {
  assert.equal(completeValidation.validation_status, 'valid');
  assert.equal(completeValidation.usable, true);
  assert.deepEqual(completeValidation.counts, {
    competitors: 1,
    market_observations: 1,
    demand_trends: 1,
    cost_estimates: 1,
  });
  assert.deepEqual(completeValidation.missing_data, []);
  assert.equal(completeValidation.has_stale_data, false);
  assert.equal(completeValidation.failure_reason, null);

  const partial = validateAggregationPayload({
    competitors: [validCompetitor],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
    providersStatus: { competitors: validProviders.competitors },
  });
  assert.equal(partial.validation_status, 'partial');
  assert.equal(partial.usable, true);
  assert.ok(partial.missing_data.some((line) => line.includes('Regional statistics')));
  assert.ok(partial.missing_data.some((line) => line.includes('Demand trends')));
  assert.ok(partial.missing_data.some((line) => line.includes('Cost estimates')));

  const empty = validateAggregationPayload({
    competitors: [],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  assert.equal(empty.validation_status, 'empty');
  assert.equal(empty.usable, false);
  assert.ok(empty.failure_reason.includes('Empty provider response'));

  const invalid = validateAggregationPayload({
    competitors: [{ ...validCompetitor, provenance: 'unverified_blog' }],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  assert.equal(invalid.validation_status, 'invalid');
  assert.equal(invalid.usable, false);
  assert.ok(invalid.provenance_errors.some((line) => line.includes('invalid provenance')));
  assert.ok(invalid.failure_reason.startsWith('Snapshot validation failed'));

  const providerInvalid = validateAggregationPayload({
    ...completePayload,
    providersStatus: {
      ...validProviders,
      competitors: { ...validProviders.competitors, provenance: 'bogus_source' },
    },
  });
  assert.ok(
    providerInvalid.provenance_errors.some((line) =>
      line.includes('providers_status.competitors')
    )
  );
  assert.equal(providerInvalid.validation_status, 'partial');
});

test('unavailable cost rows, rejected records and stale data are disclosed explicitly', () => {
  const unavailableCost = validateAggregationPayload({
    competitors: [validCompetitor],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [{ ...validCost, freshness: 'unavailable' }],
  });
  assert.equal(unavailableCost.unavailable_records.length, 1);
  assert.equal(unavailableCost.counts.cost_estimates, 0);
  assert.ok(unavailableCost.warnings.some((line) => line.includes('marked unavailable')));

  const mixed = validateAggregationPayload({
    competitors: [
      validCompetitor,
      { ...validCompetitor, name: '', lat: 999 },
    ],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  assert.equal(mixed.validation_status, 'partial');
  assert.equal(mixed.counts.competitors, 1);
  assert.equal(mixed.invalid_records.length, 1);
  assert.ok(mixed.warnings.some((line) => line.includes('failed validation')));

  const stale = validateAggregationPayload({
    ...completePayload,
    competitors: [{ ...validCompetitor, freshness: 'stale_cache' }],
  });
  assert.equal(stale.has_stale_data, true);
  assert.ok(stale.stale_warnings.some((line) => line.includes('stale_cache')));
  assert.equal(stale.validation_status, 'valid');
  assert.equal(stale.freshness_summary.stale_cache, 1);
});

// ---------------------------------------------------------------------------
// 2. Category + locality scope keys
// ---------------------------------------------------------------------------
test('scope key normalizes whitespace/case and changes with category or locality', () => {
  assert.equal(
    buildAggregationScope({ ...baseProject, category: ' restaurants /   cafes ', city: ' LAHORE ' }).scope_key,
    baseScopeKey
  );
  for (const patch of [
    { category: 'Pharmacies / Medical Stores' },
    { city: 'Karachi' },
    { target_location: 'Model Town' },
    { lat: 31.6 },
    { lng: 74.4 },
    { radius_km: 12 },
  ]) {
    assert.notEqual(
      buildAggregationScope({ ...baseProject, ...patch }).scope_key,
      baseScopeKey,
      `scope change must produce a new key: ${JSON.stringify(patch)}`
    );
  }
  const custom = buildAggregationScope({
    ...baseProject,
    category: 'Other',
    custom_category: 'Specialty Tea House',
  });
  assert.ok(custom.scope_key.includes('other::specialty tea house'));
});

// ---------------------------------------------------------------------------
// 3. Activation decisions, reuse and freshness
// ---------------------------------------------------------------------------
test('activation decision activates valid data and preserves previous on failure', () => {
  const previous = activeSnapshot();
  const empty = validateAggregationPayload({
    competitors: [],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  const partial = validateAggregationPayload({
    competitors: [validCompetitor],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });

  const unusableWithPrev = decideSnapshotActivation({
    validation: empty,
    previousActive: previous,
    scopeKey: baseScopeKey,
  });
  assert.equal(unusableWithPrev.action, 'preserve_previous');
  assert.equal(unusableWithPrev.preserved_previous_snapshot_id, 'snap-prev');

  const unusableNoPrev = decideSnapshotActivation({
    validation: empty,
    previousActive: null,
    scopeKey: baseScopeKey,
  });
  assert.equal(unusableNoPrev.action, 'fail');

  const partialSameScope = decideSnapshotActivation({
    validation: partial,
    previousActive: previous,
    scopeKey: baseScopeKey,
  });
  assert.equal(partialSameScope.action, 'preserve_previous');
  assert.equal(partialSameScope.same_scope_previous, true);

  const partialNewScope = decideSnapshotActivation({
    validation: partial,
    previousActive: previous,
    scopeKey: 'category=other|city=lahore',
  });
  assert.equal(partialNewScope.action, 'activate');

  const validSameScope = decideSnapshotActivation({
    validation: completeValidation,
    previousActive: previous,
    scopeKey: baseScopeKey,
  });
  assert.equal(validSameScope.action, 'activate');
  assert.equal(validSameScope.preserved_previous_snapshot_id, 'snap-prev');

  const validNoPrev = decideSnapshotActivation({
    validation: completeValidation,
    previousActive: null,
    scopeKey: baseScopeKey,
  });
  assert.equal(validNoPrev.action, 'activate');
  assert.equal(validNoPrev.preserved_previous_snapshot_id, null);
});

test('snapshot reuse requires active, matching scope, usable validation and freshness', () => {
  const base = Date.parse('2026-12-22T12:00:00.000Z');
  const fresh = {
    status: 'active',
    scope_key: baseScopeKey,
    validation_status: 'valid',
    activated_at: new Date(base - 2 * 3600 * 1000).toISOString(),
    expires_at: new Date(base + 2 * 3600 * 1000).toISOString(),
  };
  assert.equal(isSnapshotReusable(fresh, baseScopeKey, base), true);
  assert.equal(
    isSnapshotReusable({ ...fresh, expires_at: new Date(base - 1000).toISOString() }, baseScopeKey, base),
    false,
    'expired snapshots must refresh'
  );
  assert.equal(
    isSnapshotReusable(fresh, 'category=changed|city=lahore', base),
    false,
    'different scope must recollect'
  );
  assert.equal(isSnapshotReusable({ ...fresh, status: 'superseded' }, baseScopeKey, base), false);
  assert.equal(isSnapshotReusable({ ...fresh, validation_status: 'empty' }, baseScopeKey, base), false);
  assert.equal(isSnapshotReusable(null, baseScopeKey, base), false);
  assert.equal(
    isSnapshotReusable({ ...fresh, expires_at: null }, baseScopeKey, base),
    true,
    'activated_at + TTL is the fallback expiry'
  );
  assert.equal(
    isSnapshotReusable({ ...fresh, expires_at: null }, baseScopeKey, base + AGGREGATION_SNAPSHOT_TTL_MS),
    false
  );

  const state = snapshotFreshnessState(fresh, base);
  assert.equal(state.expired, false);
  assert.equal(state.warns_stale, false);
  assert.equal(state.age_hours, 2);

  const expiredState = snapshotFreshnessState(
    { ...fresh, expires_at: new Date(base - 1000).toISOString() },
    base
  );
  assert.equal(expiredState.expired, true);
  assert.equal(expiredState.warns_stale, true);

  const partialState = snapshotFreshnessState({ ...fresh, validation_status: 'partial' }, base);
  assert.equal(partialState.warns_stale, true);
  assert.equal(snapshotFreshnessState(null, base).expired, true);
});

// ---------------------------------------------------------------------------
// 4. Staging, failure preservation and successful replacement
// ---------------------------------------------------------------------------
test('empty provider response preserves the previous active snapshot and records failure', async () => {
  const previous = activeSnapshot();
  const client = createSnapshotClient({ active: previous });
  const empty = validateAggregationPayload({
    competitors: [],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  const result = await finalizeAggregationSnapshot(client, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-empty',
    project: baseProject,
    validation: empty,
  });

  assert.equal(result.snapshot_status, 'previous_preserved');
  assert.equal(result.snapshot_id, 'snap-prev');
  assert.equal(result.attempted_snapshot_id, 'snap-attempt-1');
  assert.notEqual(result.attempted_snapshot_id, result.snapshot_id);
  assert.equal(result.preserved_previous_snapshot_id, 'snap-prev');
  assert.ok(result.failure_reason.includes('Empty provider response'));
  assert.equal(client.calls.rpc.length, 0, 'Empty refresh must never call activation');

  const previousRow = client.rows.find((row) => row.id === 'snap-prev');
  assert.equal(previousRow.status, 'active', 'Previous active snapshot stays active');
  const attemptRow = client.rows.find((row) => row.id === 'snap-attempt-1');
  assert.equal(attemptRow.status, 'failed');
  assert.ok(attemptRow.failed_at, 'failure timestamp must be recorded');
  assert.ok(attemptRow.failure_reason.includes('Empty provider response'));
  assert.equal(client.calls.deleted ?? 0, 0, 'No snapshot row may be deleted');
});

test('empty response with no previous snapshot fails explicitly with no active snapshot', async () => {
  const client = createSnapshotClient();
  const empty = validateAggregationPayload({
    competitors: [],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });
  const result = await finalizeAggregationSnapshot(client, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-empty',
    project: baseProject,
    validation: empty,
  });
  assert.equal(result.snapshot_status, 'failed');
  assert.equal(result.snapshot_id, null);
  assert.equal(result.attempted_snapshot_id, 'snap-attempt-1');
  assert.ok(result.failure_reason.includes('Empty provider response'));
  assert.equal(client.calls.rpc.length, 0);
  assert.equal(client.rows[0].status, 'failed');
  assert.ok(client.rows[0].failed_at);
});

test('partial same-scope refresh preserves previous; partial new-scope activates', async () => {
  const partial = validateAggregationPayload({
    competitors: [validCompetitor],
    marketObservations: [],
    demandTrend: null,
    costEstimates: [],
  });

  const sameScopeClient = createSnapshotClient({ active: activeSnapshot() });
  const preserved = await finalizeAggregationSnapshot(sameScopeClient, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-partial-same',
    project: baseProject,
    validation: partial,
  });
  assert.equal(preserved.snapshot_status, 'previous_preserved');
  assert.equal(preserved.snapshot_id, 'snap-prev');
  assert.ok(preserved.failure_reason.includes('Incomplete refresh'));
  assert.equal(sameScopeClient.calls.rpc.length, 0);
  assert.equal(sameScopeClient.rows.find((row) => row.id === 'snap-prev').status, 'active');
  assert.equal(sameScopeClient.rows.find((row) => row.id === 'snap-attempt-1').status, 'failed');

  const newScopeClient = createSnapshotClient({ active: activeSnapshot() });
  const activated = await finalizeAggregationSnapshot(newScopeClient, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-partial-new',
    project: { ...baseProject, category: 'Pharmacies / Medical Stores' },
    validation: partial,
  });
  assert.equal(activated.snapshot_status, 'activated');
  assert.equal(activated.snapshot_id, 'snap-attempt-1');
  assert.equal(activated.preserved_previous_snapshot_id, 'snap-prev');
  assert.equal(activated.failure_reason, null);
  assert.equal(newScopeClient.calls.rpc.length, 1);
  assert.equal(newScopeClient.calls.rpc[0].name, 'activate_aggregation_snapshot');
  assert.equal(newScopeClient.rows.find((row) => row.id === 'snap-prev').status, 'superseded');
  const newActive = newScopeClient.rows.find((row) => row.id === 'snap-attempt-1');
  assert.equal(newActive.status, 'active');
  assert.ok(newActive.activated_at);
  assert.ok(newActive.expires_at);
});

test('successful validated replacement activates and supersedes previous without deletion', async () => {
  const client = createSnapshotClient({ active: activeSnapshot() });
  const result = await finalizeAggregationSnapshot(client, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-new',
    project: baseProject,
    validation: completeValidation,
    now: new Date('2026-12-22T12:00:00.000Z'),
    ttlHours: 24,
  });

  assert.equal(result.snapshot_status, 'activated');
  assert.equal(result.snapshot_id, 'snap-attempt-1');
  assert.equal(result.attempted_snapshot_id, 'snap-attempt-1');
  assert.equal(result.preserved_previous_snapshot_id, 'snap-prev');
  assert.equal(result.validation_status, 'valid');
  assert.equal(result.failure_reason, null);
  assert.ok(Number.isFinite(Date.parse(result.activated_at)));
  assert.equal(
    Date.parse(result.expires_at) - Date.parse(result.activated_at),
    24 * 3600 * 1000,
    'Activated snapshot must expire after the requested TTL'
  );
  assert.equal(client.calls.rpc.length, 1);
  assert.deepEqual(client.calls.rpc[0].args, { p_snapshot_id: 'snap-attempt-1', p_ttl_hours: 24 });

  const previous = client.rows.find((row) => row.id === 'snap-prev');
  const current = client.rows.find((row) => row.id === 'snap-attempt-1');
  assert.equal(previous.status, 'superseded');
  assert.ok(previous.superseded_at);
  assert.equal(current.status, 'active');
  assert.equal(current.collection_run_id, 'run-new');
  assert.equal(current.scope_key, baseScopeKey);
  assert.equal(JSON.parse(JSON.stringify(current.counts)).competitors, 1);
  assert.equal(current.failure_reason, null);
  assert.equal(client.calls.deleted ?? 0, 0);
});

test('failed activation RPC or unavailable RPC preserves the previous active snapshot', async () => {
  const rpcErrorClient = createSnapshotClient({
    active: activeSnapshot(),
    rpcMode: 'error',
    rpcError: { message: 'simulated activation failure' },
  });
  const rpcFailure = await finalizeAggregationSnapshot(rpcErrorClient, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-new',
    project: baseProject,
    validation: completeValidation,
  });
  assert.equal(rpcFailure.snapshot_status, 'previous_preserved');
  assert.equal(rpcFailure.snapshot_id, 'snap-prev');
  assert.equal(rpcFailure.preserved_previous_snapshot_id, 'snap-prev');
  assert.ok(rpcFailure.failure_reason.includes('Snapshot activation failed'));
  assert.equal(rpcFailure.error.includes('Snapshot activation failed'), true);
  assert.equal(rpcErrorClient.rows.find((row) => row.id === 'snap-prev').status, 'active');
  const failedAttempt = rpcErrorClient.rows.find((row) => row.id === 'snap-attempt-1');
  assert.equal(failedAttempt.status, 'failed');
  assert.ok(failedAttempt.failed_at);
  assert.ok(failedAttempt.failure_reason.includes('Snapshot activation failed'));

  const missingRpcClient = createSnapshotClient({
    active: activeSnapshot(),
    rpcMode: 'missing',
  });
  const missingRpc = await finalizeAggregationSnapshot(missingRpcClient, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-new',
    project: baseProject,
    validation: completeValidation,
  });
  assert.equal(missingRpc.snapshot_status, 'previous_preserved');
  assert.equal(missingRpc.preserved_previous_snapshot_id, 'snap-prev');
  assert.ok(missingRpc.failure_reason.includes('Snapshot activation RPC is unavailable'));
  assert.equal(missingRpcClient.rows.find((row) => row.id === 'snap-prev').status, 'active');
  assert.equal(missingRpcClient.rows.find((row) => row.id === 'snap-attempt-1').status, 'failed');
});

test('missing snapshot ledger degrades cleanly without writing', async () => {
  const client = createSnapshotClient({ missingTable: true });
  const loaded = await loadActiveSnapshot(client, 'project-1');
  assert.equal(loaded.data, null);
  assert.equal(loaded.error, null);
  assert.equal(loaded.unavailable, true);

  const result = await finalizeAggregationSnapshot(client, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-new',
    project: baseProject,
    validation: completeValidation,
  });
  assert.equal(result.snapshot_available, false);
  assert.equal(result.snapshot_status, 'unavailable');
  assert.equal(result.snapshot_id, null);
  assert.equal(client.calls.inserts.length, 0);
  assert.equal(client.calls.rpc.length, 0);
});

test('real ledger read errors surface explicitly and never activate', async () => {
  const client = createSnapshotClient({
    active: activeSnapshot(),
    loadError: { message: 'connection reset' },
  });
  const result = await finalizeAggregationSnapshot(client, {
    projectId: 'project-1',
    ownerId: 'owner-1',
    collectionRunId: 'run-new',
    project: baseProject,
    validation: completeValidation,
  });
  assert.equal(result.snapshot_available, true);
  assert.equal(result.snapshot_status, 'failed');
  assert.ok(result.error.includes('connection reset'));
  assert.ok(result.failure_reason.includes('connection reset'));
  assert.equal(client.calls.inserts.length, 0);
  assert.equal(client.calls.rpc.length, 0);
  assert.equal(client.rows.find((row) => row.id === 'snap-prev').status, 'active');
});

// ---------------------------------------------------------------------------
// 5. Active snapshot resolution and reuse payload
// ---------------------------------------------------------------------------
test('read routes resolve the active snapshot run and fall back to legacy latest run only without a ledger', async () => {
  const withActive = createSnapshotClient({
    active: activeSnapshot(),
    runs: [
      { id: 'run-legacy-newest', project_id: 'project-1', status: 'completed', started_at: nowIso },
    ],
  });
  const resolvedActive = await resolveActiveSnapshotContext(withActive, 'project-1');
  assert.equal(resolvedActive.source, 'active_snapshot');
  assert.equal(resolvedActive.collection_run_id, 'run-prev');
  assert.equal(resolvedActive.snapshot.id, 'snap-prev');
  assert.equal(resolvedActive.snapshot_available, true);
  assert.equal(withActive.calls.runQueries, 0, 'Active snapshot must not fall back to run scan');

  const legacy = createSnapshotClient({
    runs: [
      { id: 'run-legacy-older', project_id: 'project-1', status: 'completed', started_at: '2026-01-01T00:00:00.000Z' },
      { id: 'run-legacy-newest', project_id: 'project-1', status: 'partial', started_at: nowIso },
    ],
  });
  const resolvedLegacy = await resolveActiveSnapshotContext(legacy, 'project-1');
  assert.equal(resolvedLegacy.source, 'legacy_latest_run');
  assert.equal(resolvedLegacy.collection_run_id, 'run-legacy-newest');
  assert.equal(resolvedLegacy.snapshot, null);

  const missing = createSnapshotClient({ missingTable: true });
  const resolvedMissing = await resolveActiveSnapshotContext(missing, 'project-1');
  assert.equal(resolvedMissing.source, 'none');
  assert.equal(resolvedMissing.collection_run_id, null);
  assert.equal(resolvedMissing.snapshot_available, false);
  assert.equal(missing.calls.runQueries, 0);

  const empty = createSnapshotClient();
  const resolvedEmpty = await resolveActiveSnapshotContext(empty, 'project-1');
  assert.equal(resolvedEmpty.source, 'none');
  assert.equal(resolvedEmpty.collection_run_id, null);
});

test('snapshot reuse payload reports counts, freshness, warnings and preserves stale disclosure', () => {
  const snapshot = activeSnapshot({
    id: 'snap-reuse',
    collection_run_id: 'run-reuse',
    validation_status: 'partial',
    has_stale_data: true,
    freshness_summary: { live: 2, stale_cache: 1 },
    missing_data: ['Cost estimates: no records returned.'],
    warnings: ['Competitors: 1 record(s) came from stale_cache and are flagged stale.'],
  });
  const reuse = snapshotReuseOutcome(snapshot);
  assert.equal(reuse.snapshot_id, 'snap-reuse');
  assert.equal(reuse.collection_run_id, 'run-reuse');
  assert.equal(reuse.status, 'partial');
  assert.deepEqual(reuse.summary, {
    competitor_count: 2,
    market_metric_count: 1,
    has_trend_data: true,
    cost_estimate_count: 1,
  });
  assert.equal(reuse.has_stale_data, true);
  assert.deepEqual(reuse.freshness_summary, { live: 2, stale_cache: 1 });
  assert.deepEqual(reuse.missing_data, ['Cost estimates: no records returned.']);
  assert.ok(reuse.warnings[0].includes('providers were not called again'));
  assert.equal(reuse.activated_at, snapshot.activated_at);
  assert.equal(reuse.expires_at, snapshot.expires_at);
});

// ---------------------------------------------------------------------------
// 6. Processor binding to the active snapshot
// ---------------------------------------------------------------------------
const processorProject = {
  id: 'project-1',
  owner_id: 'owner-1',
  title: 'Cafe',
  category: 'Restaurants / Cafes',
  custom_category: null,
  target_location: 'Gulberg',
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  country: 'Pakistan',
  postal_code: null,
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
  budget_amount: 1500000,
  budget_currency: 'PKR',
  budget_pkr: 1500000,
  exchange_rate: 278,
  exchange_rate_source: 'sbp',
  exchange_rate_timestamp: null,
  target_audience: {},
  business_scale: 'small',
  business_model: 'physical',
  storefront_footprint: 'boutique',
  product_description: 'Cafe',
  product_types: [],
  product_file_url: null,
  product_file_name: null,
  product_file_size: null,
  current_step: 3,
  form_version: 1,
  metadata: {},
  status: 'submitted',
  report_id: null,
  created_at: nowIso,
  updated_at: nowIso,
  submitted_at: nowIso,
};

function createProcessorClient(options = {}) {
  const {
    activeSnapshotRow = null,
    missingSnapshotTable = false,
    snapshotRun = null,
    legacyRun = null,
  } = options;
  const insertedProcessingRuns = [];
  const insertedFeatures = [];
  const queried = [];
  let processingRunRow = null;

  const emptyThenable = (data) => {
    const api = {
      eq() {
        return api;
      },
      in() {
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      then(resolve, reject) {
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
      async maybeSingle() {
        return { data: Array.isArray(data) ? data[0] ?? null : data, error: null };
      },
    };
    return api;
  };

  return {
    insertedProcessingRuns,
    insertedFeatures,
    queried,
    from(table) {
      queried.push(table);
      if (table === 'aggregation_snapshots') {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          order() {
            return this;
          },
          limit() {
            return this;
          },
          async maybeSingle() {
            if (missingSnapshotTable) {
              return {
                data: null,
                error: { message: 'relation "public.aggregation_snapshots" does not exist' },
              };
            }
            return { data: activeSnapshotRow, error: null };
          },
        };
      }
      if (table === 'project_collection_runs') {
        const filters = {};
        let includesStatus = null;
        const api = {
          select() {
            return api;
          },
          eq(key, value) {
            filters[key] = value;
            return api;
          },
          in(key, values) {
            if (key === 'status') includesStatus = values;
            return api;
          },
          order() {
            return api;
          },
          limit() {
            return api;
          },
          async maybeSingle() {
            if (filters.id) {
              if (snapshotRun && snapshotRun.id === filters.id) {
                return { data: snapshotRun, error: null };
              }
              return { data: null, error: null };
            }
            if (includesStatus) return { data: legacyRun, error: null };
            return { data: null, error: null };
          },
        };
        return api;
      }
      if (
        table === 'project_competitors' ||
        table === 'project_market_observations' ||
        table === 'project_demand_trends' ||
        table === 'project_cost_estimates'
      ) {
        return {
          select() {
            return emptyThenable([]);
          },
          insert() {
            return emptyThenable(null);
          },
        };
      }
      if (table === 'project_processing_runs') {
        return {
          insert(payload) {
            insertedProcessingRuns.push({ ...payload });
            return {
              select() {
                return {
                  async single() {
                    processingRunRow = { id: 'processing-run-1', ...payload };
                    return { data: { ...processingRunRow }, error: null };
                  },
                };
              },
            };
          },
          update(patch) {
            return {
              eq() {
                const updated = { ...processingRunRow, ...patch };
                processingRunRow = updated;
                return {
                  select() {
                    return {
                      async single() {
                        return { data: { ...updated }, error: null };
                      },
                    };
                  },
                  then(resolve, reject) {
                    return Promise.resolve({ data: updated, error: null }).then(resolve, reject);
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'project_features') {
        return {
          insert(payload) {
            insertedFeatures.push({ ...payload });
            return {
              select() {
                return {
                  async single() {
                    return { data: { id: 'feature-1', ...payload }, error: null };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

test('processor binds to the active snapshot run, records the snapshot id and rejects scope mismatch', async () => {
  const client = createProcessorClient({
    activeSnapshotRow: {
      id: 'snap-active',
      project_id: 'project-1',
      collection_run_id: 'run-active',
      status: 'active',
      validation_status: 'valid',
      scope_key: baseScopeKey,
    },
    snapshotRun: { id: 'run-active', project_id: 'project-1', status: 'completed' },
  });
  const result = await processProjectFeatures(client, processorProject);
  assert.equal(result.run.collection_run_id, 'run-active');
  assert.equal(result.run.aggregation_snapshot_id, 'snap-active');
  assert.equal(client.insertedProcessingRuns.length, 1);
  assert.equal(client.insertedProcessingRuns[0].collection_run_id, 'run-active');
  assert.equal(client.insertedProcessingRuns[0].aggregation_snapshot_id, 'snap-active');

  const mismatchClient = createProcessorClient({
    activeSnapshotRow: {
      id: 'snap-other-scope',
      project_id: 'project-1',
      collection_run_id: 'run-active',
      status: 'active',
      validation_status: 'valid',
      scope_key: 'category=other|city=karachi|district=|area=|lat=|lng=|radius=',
    },
  });
  await assert.rejects(
    () => processProjectFeatures(mismatchClient, processorProject),
    /different category or locality/
  );
  assert.equal(mismatchClient.insertedProcessingRuns.length, 0);
});

test('processor falls back to the latest eligible run when no snapshot ledger exists', async () => {
  const legacyClient = createProcessorClient({
    activeSnapshotRow: null,
    legacyRun: { id: 'run-legacy', project_id: 'project-1', status: 'partial' },
  });
  const result = await processProjectFeatures(legacyClient, processorProject);
  assert.equal(result.run.collection_run_id, 'run-legacy');
  assert.equal('aggregation_snapshot_id' in legacyClient.insertedProcessingRuns[0], false);

  const missingLedgerClient = createProcessorClient({
    missingSnapshotTable: true,
    legacyRun: { id: 'run-legacy-2', project_id: 'project-1', status: 'completed' },
  });
  const resultMissing = await processProjectFeatures(missingLedgerClient, processorProject);
  assert.equal(resultMissing.run.collection_run_id, 'run-legacy-2');
  assert.equal('aggregation_snapshot_id' in missingLedgerClient.insertedProcessingRuns[0], false);

  const ineligibleClient = createProcessorClient({
    activeSnapshotRow: {
      id: 'snap-active',
      project_id: 'project-1',
      collection_run_id: 'run-failed',
      status: 'active',
      validation_status: 'valid',
      scope_key: baseScopeKey,
    },
    snapshotRun: { id: 'run-failed', project_id: 'project-1', status: 'failed' },
  });
  await assert.rejects(
    () => processProjectFeatures(ineligibleClient, processorProject),
    /eligible completed or partial collection run/
  );
});

// ---------------------------------------------------------------------------
// 7. Versioned MCDA reports with exact aggregation references
// ---------------------------------------------------------------------------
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

function createMcdaClient(options = {}) {
  const {
    run,
    features = scoringFeatures,
    existingReport = null,
    latestVersionRow = null,
    versionError = null,
    snapshotRow = null,
    insertOutcomes = [],
  } = options;
  const inserts = [];
  const queried = [];
  let outcomeIndex = 0;

  const builder = (table) => {
    const state = { equals: {}, sawProcessingRunEq: false, orderedByVersion: false };
    const api = {
      select() {
        return api;
      },
      eq(column, value) {
        state.equals[column] = value;
        if (column === 'processing_run_id') state.sawProcessingRunEq = true;
        return api;
      },
      in() {
        return api;
      },
      order(column) {
        if (column === 'report_version') state.orderedByVersion = true;
        return api;
      },
      limit() {
        return api;
      },
      async maybeSingle() {
        if (table === 'project_processing_runs') return { data: run, error: null };
        if (table === 'project_features') return { data: features, error: null };
        if (table === 'system_config') return { data: null, error: null };
        if (table === 'aggregation_snapshots') return { data: snapshotRow, error: null };
        if (table === 'project_feasibility_runs') {
          if (state.sawProcessingRunEq) return { data: existingReport, error: null };
          if (state.orderedByVersion) {
            if (versionError) return { data: null, error: versionError };
            return { data: latestVersionRow, error: null };
          }
          return { data: null, error: null };
        }
        throw new Error(`Unexpected table ${table}`);
      },
      async single() {
        return api.maybeSingle();
      },
      insert(values) {
        inserts.push({ ...values });
        const outcome = insertOutcomes[outcomeIndex];
        outcomeIndex += 1;
        return {
          select() {
            return {
              async single() {
                if (outcome?.error) return { data: null, error: outcome.error };
                const id = outcome?.id ?? `report-${inserts.length}`;
                return { data: { id, ...values }, error: null };
              },
            };
          },
        };
      },
    };
    return api;
  };

  return {
    inserts,
    queried,
    from(table) {
      queried.push(table);
      return builder(table);
    },
  };
}

test('reports are versioned append-only and carry exact aggregation run/snapshot provenance', async () => {
  const run = {
    id: 'proc-1',
    project_id: 'project-1',
    status: 'completed',
    quality_score: 80,
    data_completeness: 'complete',
    collection_run_id: 'collection-run-7',
    aggregation_snapshot_id: 'snapshot-7',
  };
  const snapshotRow = {
    id: 'snapshot-7',
    project_id: 'project-1',
    collection_run_id: 'collection-run-7',
    scope_key: baseScopeKey,
    validation_status: 'partial',
    freshness_summary: { live: 3, manual_estimate: 1 },
    missing_data: ['Demand trends: no records returned.'],
    warnings: ['1 record(s) needed review'],
    has_stale_data: true,
    activated_at: '2026-12-22T10:00:00.000Z',
    expires_at: '2026-12-23T10:00:00.000Z',
  };
  const client = createMcdaClient({
    run,
    latestVersionRow: { report_version: 2 },
    snapshotRow,
  });
  const result = await processFeasibility(client, 'project-1', 'proc-1');
  assert.equal(result.error, null);
  assert.equal(result.data.report_version, 3, 'New report must increment the project report version');
  assert.equal(result.data.aggregation_run_id, 'collection-run-7');
  assert.equal(result.data.aggregation_snapshot_id, 'snapshot-7');
  assert.equal(result.data.report_metadata.aggregation_run_id, 'collection-run-7');
  assert.equal(result.data.report_metadata.aggregation_snapshot_id, 'snapshot-7');
  assert.equal(result.data.report_metadata.snapshot_scope_key, baseScopeKey);
  assert.equal(result.data.report_metadata.snapshot_validation_status, 'partial');
  assert.equal(result.data.report_metadata.snapshot_activated_at, '2026-12-22T10:00:00.000Z');
  assert.equal(result.data.report_metadata.snapshot_expires_at, '2026-12-23T10:00:00.000Z');
  assert.equal(result.data.report_metadata.has_stale_data, true);
  assert.deepEqual(result.data.report_metadata.snapshot_freshness_summary, {
    live: 3,
    manual_estimate: 1,
  });
  assert.deepEqual(result.data.report_metadata.snapshot_missing_data, [
    'Demand trends: no records returned.',
  ]);
  assert.deepEqual(result.data.report_metadata.snapshot_warnings, ['1 record(s) needed review']);
  assert.equal(typeof result.data.report_metadata.generated_at, 'string');
  assert.equal(result.data.explanations.aggregation_run_id, 'collection-run-7');
  assert.equal(result.data.explanations.aggregation_snapshot_id, 'snapshot-7');
  assert.equal(result.data.explanations.snapshot_disclosures.validation_status, 'partial');
  assert.equal(result.data.explanations.snapshot_disclosures.has_stale_data, true);
  assert.deepEqual(result.data.explanations.snapshot_disclosures.missing_data, [
    'Demand trends: no records returned.',
  ]);
  assert.equal(client.inserts.length, 1);
  assert.equal(client.inserts[0].report_version, 3);
  assert.equal(client.queried.includes('aggregation_snapshots'), true);
});

test('an existing completed report for the same processing run is reused, never overwritten', async () => {
  const client = createMcdaClient({
    run: {
      id: 'proc-1',
      project_id: 'project-1',
      status: 'completed',
      quality_score: 80,
      data_completeness: 'complete',
      collection_run_id: 'collection-run-7',
      aggregation_snapshot_id: 'snapshot-7',
    },
    existingReport: { id: 'existing-report', status: 'completed', report_version: 1 },
  });
  const result = await processFeasibility(client, 'project-1', 'proc-1');
  assert.equal(result.data.id, 'existing-report');
  assert.equal(client.inserts.length, 0, 'Historical report must not be overwritten or duplicated');
});

test('unavailable reports still reference the exact aggregation run without fabricating a score', async () => {
  const client = createMcdaClient({
    run: {
      id: 'proc-poor',
      project_id: 'project-1',
      status: 'partial',
      quality_score: 10,
      data_completeness: 'unavailable',
      collection_run_id: 'collection-run-poor',
      aggregation_snapshot_id: null,
    },
  });
  const result = await processFeasibility(client, 'project-1', 'proc-poor');
  assert.equal(result.data.scoring_mode, 'unavailable');
  assert.equal(result.data.score_value, null);
  assert.equal(result.data.aggregation_run_id, 'collection-run-poor');
  assert.equal(result.data.aggregation_snapshot_id, null);
  assert.equal(result.data.report_version, 1);
  assert.equal(result.data.report_metadata.aggregation_run_id, 'collection-run-poor');
  assert.equal(result.data.report_metadata.snapshot_validation_status, null);
  assert.equal(result.data.explanations.aggregation_run_id, 'collection-run-poor');
  assert.equal(result.data.explanations.snapshot_disclosures.aggregation_run_id, 'collection-run-poor');
  assert.equal(
    client.queried.includes('aggregation_snapshots'),
    false,
    'Snapshot ledger must not be queried when the run has no snapshot id'
  );
});

test('pre-B3 deployed schema degrades gracefully to a legacy report insert', async () => {
  const versionError = { code: '42703', message: 'column "report_version" does not exist' };
  const client = createMcdaClient({
    run: {
      id: 'proc-1',
      project_id: 'project-1',
      status: 'completed',
      quality_score: 80,
      data_completeness: 'complete',
      collection_run_id: 'collection-run-7',
      aggregation_snapshot_id: 'snapshot-7',
    },
    versionError,
    insertOutcomes: [
      { error: { code: '42703', message: 'column "aggregation_snapshot_id" does not exist' } },
      {},
    ],
  });
  const result = await processFeasibility(client, 'project-1', 'proc-1');
  assert.equal(result.error, null);
  assert.equal(client.inserts.length, 2);
  assert.equal('report_version' in client.inserts[0], false);
  assert.equal(client.inserts[0].aggregation_run_id, 'collection-run-7');
  for (const key of [
    'report_version',
    'aggregation_run_id',
    'aggregation_snapshot_id',
    'report_metadata',
  ]) {
    assert.equal(key in client.inserts[1], false, `legacy retry must strip ${key}`);
  }
  assert.equal(result.data.scoring_mode, 'provisional_mcda');
  assert.equal(result.data.id, 'report-2');
});

// ---------------------------------------------------------------------------
// 8. Route/UI/orchestrator wiring and migration invariants
// ---------------------------------------------------------------------------
test('orchestrator stages, validates, reuses and never deletes historical snapshots', () => {
  const orchestratorSrc = read('apps/backend/src/lib/data-collection/orchestrator.ts');
  const processorSrc = read('apps/backend/src/lib/data-processing/processor.ts');
  const mcdaSrc = read('apps/backend/src/lib/scoring/mcda.ts');

  for (const needle of [
    'loadActiveSnapshot(',
    'isSnapshotReusable(',
    'snapshotReuseOutcome(',
    'validateAggregationPayload(',
    'finalizeAggregationSnapshot(',
    'reused_snapshot: true',
    'previous_preserved',
    'failure_reason',
    'replaceRunRows',
    "replaceRunRows('project_competitors', competitors)",
  ]) {
    assertIncludes(orchestratorSrc, needle, `orchestrator must wire ${needle}`);
  }
  assertIncludes(
    orchestratorSrc,
    ".delete().eq('run_id', runId)",
    'Aggregation may only replace rows within the new run id'
  );
  assert.equal(
    orchestratorSrc.includes('.or(`run_id.is.null'),
    false,
    'Cross-run deletion of historical rows is forbidden'
  );
  assert.equal(
    orchestratorSrc.includes('feasibility_reports'),
    false,
    'Orchestrator must not overwrite reports in place'
  );

  for (const needle of [
    'loadActiveSnapshot(',
    'buildAggregationScope(project).scope_key',
    'different category or locality',
    'processingRunInsert.aggregation_snapshot_id = aggregationSnapshotId',
  ]) {
    assertIncludes(processorSrc, needle, `processor must bind to active snapshot: ${needle}`);
  }
  for (const needle of [
    'loadAggregationSnapshotMeta(',
    'buildReportReferences(',
    'nextReportVersion(',
    'isMissingVersioningColumnError(',
    'report_version',
    'aggregation_run_id',
    'aggregation_snapshot_id',
    'report_metadata',
    'snapshot_disclosures',
  ]) {
    assertIncludes(mcdaSrc, needle, `mcda must version reports: ${needle}`);
  }
});

test('read routes scope every data query to the active snapshot collection run', () => {
  const routeFiles = {
    collection: 'apps/backend/src/app/api/projects/[id]/collection/route.ts',
    competitors: 'apps/backend/src/app/api/projects/[id]/competitors/route.ts',
    costs: 'apps/backend/src/app/api/projects/[id]/costs/route.ts',
    marketData: 'apps/backend/src/app/api/projects/[id]/market-data/route.ts',
    simulation: 'apps/backend/src/app/api/projects/[id]/advisory/simulation/route.ts',
    features: 'apps/backend/src/app/api/projects/[id]/features/route.ts',
  };
  const sources = Object.fromEntries(
    Object.entries(routeFiles).map(([key, rel]) => [key, read(rel)])
  );

  for (const key of ['collection', 'competitors', 'costs', 'marketData', 'simulation']) {
    assertIncludes(
      sources[key],
      'resolveActiveSnapshotContext(',
      `${key} route must resolve the active snapshot`
    );
  }
  assertIncludes(sources.collection, 'active_snapshot:', 'collection route must return snapshot metadata');
  assertIncludes(sources.collection, 'latest_attempt:', 'collection route must expose the latest attempt');
  assertIncludes(sources.collection, 'snapshot_source', 'collection route must report snapshot source');
  assertIncludes(sources.collection, "query = query.eq('run_id', scopedRunId)", 'collection counts must be run-scoped');
  assertIncludes(
    sources.competitors,
    ".eq('run_id', snapshotContext.collection_run_id)",
    'competitor reads must be scoped to the active snapshot run'
  );
  assertIncludes(
    sources.costs,
    ".eq('run_id', snapshotContext.collection_run_id)",
    'cost reads must be scoped to the active snapshot run'
  );
  assertIncludes(
    sources.marketData,
    ".eq('run_id', snapshotContext.collection_run_id)",
    'market observations must be scoped to the active snapshot run'
  );
  assertIncludes(
    sources.simulation,
    ".eq('run_id', scopedRunId)",
    'budget simulation must use the report aggregation run'
  );
  assertIncludes(
    sources.features,
    'processingRun.aggregation_snapshot_id',
    'features route must expose the linked aggregation snapshot'
  );
  assertIncludes(sources.features, 'aggregation_snapshot: aggregationSnapshot', 'features response metadata');
});

test('UI discloses report version, aggregation provenance, freshness, stale and missing data', () => {
  const feasibilityPage = read('apps/frontend/src/app/projects/[id]/feasibility/page.tsx');
  const panel = read('apps/frontend/src/components/data-collection/MarketDataPanel.tsx');

  for (const needle of [
    'Report Provenance &amp; Aggregation Snapshot',
    'Report version:',
    'Aggregation run:',
    'Aggregation snapshot:',
    'Snapshot validation:',
    'Snapshot fresh until:',
    'Stale data warning:',
    'Missing data in this snapshot',
  ]) {
    assertIncludes(feasibilityPage, needle, `feasibility page must show: ${needle}`);
  }
  assertIncludes(feasibilityPage, 'report_version', 'feasibility page must read report_version');

  for (const needle of [
    'Aggregation snapshot',
    'Reused snapshot',
    'previous_preserved',
    'reused_snapshot',
    'Missing data',
    'Stale data',
    'Freshness',
    "key !== '_snapshot'",
  ]) {
    assertIncludes(panel, needle, `MarketDataPanel must show/handle: ${needle}`);
  }
});

test('B3 migration enforces staged activation, one active snapshot and versioned reports', () => {
  const sql = read('supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql');

  assertIncludes(sql, 'create table if not exists public.aggregation_snapshots');
  assertIncludes(sql, "check (status in ('staged', 'active', 'superseded', 'failed'))");
  assertIncludes(sql, "check (validation_status in ('pending', 'valid', 'partial', 'empty', 'invalid'))");
  assertIncludes(sql, 'enable row level security');
  assertIncludes(sql, 'force row level security');
  assertIncludes(sql, 'create unique index if not exists uq_aggregation_snapshots_active_project');
  assertIncludes(sql, "where status = 'active'");
  assertIncludes(sql, 'failure_reason text');
  assertIncludes(sql, 'add column if not exists failure_reason text');
  assertIncludes(sql, 'add column if not exists aggregation_snapshot_id uuid');
  assertIncludes(sql, 'add column if not exists report_version integer not null default 1 check (report_version >= 1)');
  assertIncludes(sql, 'add column if not exists aggregation_run_id uuid');
  assertIncludes(sql, 'add column if not exists report_metadata jsonb');
  assertIncludes(sql, 'security definer');
  assertIncludes(sql, "if v_snap.status <> 'staged' then");
  assertIncludes(sql, "if v_snap.validation_status not in ('valid', 'partial') then");
  assertIncludes(sql, "set status = 'superseded'");
  assertIncludes(sql, "and status = 'active'");
  assertIncludes(sql, 'make_interval(hours => v_ttl)');
  assertIncludes(sql, 'expires_at = v_now + make_interval(hours => v_ttl)');
  assert.equal(
    /create policy[^;]*for delete/i.test(sql),
    false,
    'Snapshots must not expose a DELETE policy'
  );
  assert.equal(
    /delete\s+from\s+public\./i.test(sql),
    false,
    'B3 migration must not delete historical data'
  );
  assertIncludes(sql, 'grant execute on function public.activate_aggregation_snapshot(uuid, integer) to authenticated, service_role');
});
