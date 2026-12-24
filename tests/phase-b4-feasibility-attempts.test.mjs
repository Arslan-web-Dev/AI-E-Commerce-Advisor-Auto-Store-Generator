/**
 * Phase B4 / BR-02 — Separate feasibility attempts with immutable inputs.
 *
 * Run: node --test tests/phase-b4-feasibility-attempts.test.mjs
 *
 * Exercises the real TypeScript attempt service through the shared ts-loader
 * with an in-memory AttemptSupabase fake. Static checks verify route wiring,
 * pipeline linkage and the prepare-only forward migration. No live database,
 * production migration, provider call or deployment is performed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const {
  ATTEMPT_ANALYSIS_VERSION,
  ATTEMPT_STATUSES,
  ATTEMPT_COMPARISON_FIELDS,
  asAttemptSupabase,
  isMissingAttemptTableError,
  isMissingAttemptColumnError,
  isMissingAttemptRpcError,
  sanitizeAttemptOverrides,
  buildAttemptInputs,
  toAttemptRpcPayload,
  attemptInputsFromAttempt,
  mapAttemptToProject,
  nextAttemptNumber,
  isAttemptTerminal,
  canAppendAdvisoryToAttempt,
  canTransitionAttemptStatus,
  buildAttemptComparison,
  listAttempts,
  getAttempt,
  createAttempt,
  transitionAttempt,
  linkAttemptPreliminary,
  confirmAttempt,
  syncAttemptAfterCollection,
  syncAttemptAfterProcessing,
  syncAttemptAfterFeasibility,
  syncAttemptAfterAdvisory,
  markAttemptFailed,
  ensureAttemptForProject,
  resolveLatestAttemptForPipeline,
  compareAttempts,
} = await import('../apps/backend/src/lib/attempts/feasibility-attempt.ts');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const stripCr = (value) => value.split(String.fromCharCode(13)).join('');
const assertIncludes = (haystack, needle, message) =>
  assert.ok(stripCr(haystack).includes(stripCr(needle)), message);

// ---------------------------------------------------------------------------
// Fixtures + in-memory AttemptSupabase fake.
// ---------------------------------------------------------------------------

const baseProject = {
  id: 'project-1',
  owner_id: 'owner-1',
  title: 'Gulberg Cafe',
  category: 'Restaurants / Cafes',
  custom_category: null,
  product_description: 'Specialty coffee and bakery',
  product_types: ['coffee', 'bakery'],
  target_location: 'Gulberg',
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  country: 'Pakistan',
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
  budget_amount: 1500000,
  budget_currency: 'PKR',
  budget_pkr: 1500000,
  business_model: 'physical',
  business_scale: 'small',
  storefront_footprint: 'boutique',
  target_audience: { age_group: '25-34' },
  metadata: {
    financial_inputs: { monthly_rent_pkr: 120000, monthly_sales_pkr: 500000 },
  },
  exchange_rate: 278,
  exchange_rate_source: 'SBP_benchmark',
  exchange_rate_timestamp: '2026-01-01T00:00:00.000Z',
  status: 'submitted',
};

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function normalizeAttemptRow(row = {}) {
  const now = new Date().toISOString();
  return {
    id: 'attempt-1',
    project_id: 'project-1',
    owner_id: 'owner-1',
    attempt_number: 1,
    status: 'draft',
    analysis_version: 'attempt-v1',
    title: baseProject.title,
    category: baseProject.category,
    custom_category: null,
    idea_description: baseProject.product_description,
    target_location: baseProject.target_location,
    city: baseProject.city,
    district: baseProject.district,
    region: baseProject.region,
    country: baseProject.country,
    lat: baseProject.lat,
    lng: baseProject.lng,
    radius_km: baseProject.radius_km,
    budget_amount: baseProject.budget_amount,
    budget_currency: baseProject.budget_currency,
    budget_pkr: baseProject.budget_pkr,
    business_model: baseProject.business_model,
    business_scale: baseProject.business_scale,
    storefront_footprint: baseProject.storefront_footprint,
    target_audience: baseProject.target_audience,
    product_types: baseProject.product_types,
    inputs: {
      financial_inputs: baseProject.metadata.financial_inputs,
      exchange_rate: 278,
      source_project_id: baseProject.id,
    },
    preliminary_assessment_id: null,
    aggregation_run_id: null,
    aggregation_snapshot_id: null,
    processing_run_id: null,
    feasibility_report_id: null,
    advisory_report_id: null,
    legacy_report_id: null,
    report_version: null,
    preliminary_result: null,
    detailed_result: null,
    risks_and_recommendations: {},
    report_version_refs: {},
    provenance: {},
    freshness: {},
    missing_data: [],
    failure_reason: null,
    confirmed_category: null,
    confirmed_at: null,
    submitted_at: null,
    completed_at: null,
    failed_at: null,
    created_at: now,
    updated_at: now,
    ...row,
  };
}

function baseAttempt(overrides = {}) {
  return normalizeAttemptRow(overrides);
}

function matchesFilters(row, filters) {
  return filters.every((filter) => {
    if (filter.kind === 'eq') return row[filter.col] === filter.val;
    if (filter.kind === 'in') return filter.vals.includes(row[filter.col]);
    return true;
  });
}

function defaultCreateRpc(db, args, options) {
  const inputs = args.p_inputs ?? {};
  const existingNumbers = db.attempts
    .filter((row) => row.project_id === args.p_project_id)
    .map((row) => Number(row.attempt_number) || 0);
  const nextNumber = Math.max(0, ...existingNumbers) + 1;
  const row = normalizeAttemptRow({
    id: options.rpcRowId ?? `attempt-${++db.seq}`,
    project_id: args.p_project_id,
    owner_id: options.ownerId ?? 'owner-1',
    attempt_number: nextNumber,
    status: 'draft',
    analysis_version: 'attempt-v1',
    title: inputs.title,
    category: inputs.category,
    custom_category: inputs.custom_category,
    idea_description: inputs.idea_description,
    target_location: inputs.target_location,
    city: inputs.city,
    district: inputs.district,
    region: inputs.region,
    country: inputs.country,
    lat: inputs.lat,
    lng: inputs.lng,
    radius_km: inputs.radius_km,
    budget_amount: inputs.budget_amount,
    budget_currency: inputs.budget_currency,
    budget_pkr: inputs.budget_pkr,
    business_model: inputs.business_model,
    business_scale: inputs.business_scale,
    storefront_footprint: inputs.storefront_footprint,
    target_audience: inputs.target_audience,
    product_types: inputs.product_types,
    inputs: clone(inputs),
    provenance: { source: 'create_feasibility_attempt', analysis_version: 'attempt-v1' },
  });
  db.attempts.push(row);
  return { data: clone(row), error: null };
}

function defaultConfirmRpc(db, args) {
  const row = db.attempts.find((entry) => entry.id === args.p_attempt_id);
  if (!row) {
    return {
      data: null,
      error: {
        code: 'P0002',
        message: 'Feasibility attempt not found or you do not have permission to confirm it',
      },
    };
  }
  if (['submitted', 'analyzing', 'completed'].includes(row.status)) {
    return { data: clone(row), error: null };
  }
  const now = new Date().toISOString();
  Object.assign(row, {
    status: 'submitted',
    confirmed_category: row.category,
    confirmed_at: now,
    submitted_at: row.submitted_at ?? now,
  });
  return { data: clone(row), error: null };
}

class FakeBuilder {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.op = 'select';
    this.filters = [];
    this.payload = null;
    this.ordering = null;
    this.maxRows = null;
    this.mode = 'many';
  }
  select() {
    return this;
  }
  insert(values) {
    this.op = 'insert';
    this.payload = values;
    return this;
  }
  update(values) {
    this.op = 'update';
    this.payload = values;
    return this;
  }
  eq(col, val) {
    this.filters.push({ kind: 'eq', col, val });
    return this;
  }
  in(col, vals) {
    this.filters.push({ kind: 'in', col, vals });
    return this;
  }
  order(col, options) {
    this.ordering = { col, ascending: options?.ascending !== false };
    return this;
  }
  limit(count) {
    this.maxRows = count;
    return this;
  }
  single() {
    this.mode = 'single';
    return this.run();
  }
  maybeSingle() {
    this.mode = 'maybeSingle';
    return this.run();
  }
  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
  async run() {
    return this.db.execute(this);
  }
}

function createFakeAttemptDb(options = {}) {
  const db = {
    attempts: (options.attempts ?? []).map((row) => normalizeAttemptRow(row)),
    events: [],
    rpcCalls: [],
    inserts: [],
    updates: [],
    seq: options.seq ?? 100,
    rpcMissing: options.rpcMissing ?? false,
    queryOverride: options.queryOverride ?? null,
    rpcHandler: options.rpcHandler ?? null,
  };
  db.from = (table) => new FakeBuilder(db, table);
  if (!options.noRpc) {
    db.rpc = async (functionName, args) => {
      db.rpcCalls.push({ fn: functionName, args: clone(args) });
      if (db.rpcHandler) {
        const handled = await db.rpcHandler(functionName, args, db);
        if (handled) return handled;
      }
      if (db.rpcMissing) {
        return {
          data: null,
          error: {
            code: 'PGRST202',
            message: `Could not find the function public.${functionName} in the schema cache`,
          },
        };
      }
      if (functionName === 'create_feasibility_attempt') {
        return defaultCreateRpc(db, args, options);
      }
      if (functionName === 'confirm_feasibility_attempt') {
        return defaultConfirmRpc(db, args);
      }
      return {
        data: null,
        error: {
          code: 'PGRST202',
          message: `Could not find the function public.${functionName} in the schema cache`,
        },
      };
    };
  }
  db.execute = async (query) => {
    db.events.push({
      table: query.table,
      op: query.op,
      filters: clone(query.filters),
      mode: query.mode,
    });
    if (db.queryOverride) {
      const override = await db.queryOverride(query);
      if (override) return override;
    }
    if (query.table !== 'feasibility_attempts') {
      return { data: query.mode === 'many' ? [] : null, error: null };
    }
    if (query.op === 'insert') {
      const values = Array.isArray(query.payload) ? query.payload : [query.payload];
      const inserted = values.map((value) => {
        const row = normalizeAttemptRow({
          id: `attempt-${++db.seq}`,
          ...value,
        });
        db.inserts.push(clone(row));
        db.attempts.push(row);
        return clone(row);
      });
      if (query.mode === 'single') {
        return { data: inserted[0] ?? null, error: null };
      }
      return { data: inserted, error: null };
    }
    if (query.op === 'update') {
      const matched = db.attempts.filter((row) => matchesFilters(row, query.filters));
      if (matched.length === 0) {
        return { data: query.mode === 'many' ? [] : null, error: null };
      }
      db.updates.push(clone(query.payload));
      for (const row of matched) {
        Object.assign(row, clone(query.payload));
      }
      const updated = matched.map((row) => clone(row));
      if (query.mode === 'single') {
        return { data: updated[0] ?? null, error: null };
      }
      return { data: updated, error: null };
    }
    let rows = db.attempts.filter((row) => matchesFilters(row, query.filters));
    if (query.ordering) {
      const { col, ascending } = query.ordering;
      rows = [...rows].sort((a, b) => {
        const left = a[col];
        const right = b[col];
        if (left === right) return 0;
        return (left > right ? 1 : -1) * (ascending ? 1 : -1);
      });
    }
    if (query.maxRows != null) rows = rows.slice(0, query.maxRows);
    rows = rows.map((row) => clone(row));
    if (query.mode === 'single') {
      return { data: rows[0] ?? null, error: null };
    }
    if (query.mode === 'maybeSingle') {
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  };
  return db;
}

function buildValidInputs(overrides) {
  const built = buildAttemptInputs(baseProject, overrides);
  assert.equal(built.ok, true, 'fixture inputs must be valid');
  return built.inputs;
}

// ---------------------------------------------------------------------------
// 1. Pure attempt-input helpers.
// ---------------------------------------------------------------------------

test('attempt constants and status set match the BR-04 lifecycle', () => {
  assert.equal(ATTEMPT_ANALYSIS_VERSION, 'attempt-v1');
  assert.deepEqual([...ATTEMPT_STATUSES], [
    'draft',
    'preliminary_ready',
    'submitted',
    'analyzing',
    'completed',
    'failed',
  ]);
});

test('sanitizeAttemptOverrides allowlists inputs and blocks identity forgery', () => {
  const sanitized = sanitizeAttemptOverrides({
    title: '  New Title  ',
    category: 'Clothing / Footwear',
    product_description: 'Legacy idea key',
    financial_inputs: { monthly_rent_pkr: 50000 },
    owner_id: 'attacker',
    project_id: 'other-project',
    status: 'completed',
    preliminary_assessment_id: 'forged',
    attempt_number: 99,
    id: 'forged-id',
    unknown_key: 'ignored',
    budget_amount: 900000,
  });
  assert.deepEqual(Object.keys(sanitized).sort(), [
    'budget_amount',
    'category',
    'financial_inputs',
    'idea_description',
    'title',
  ]);
  assert.equal(sanitized.idea_description, 'Legacy idea key');
  assert.equal('product_description' in sanitized, false);
  assert.equal('owner_id' in sanitized, false);
  assert.equal('status' in sanitized, false);

  assert.deepEqual(sanitizeAttemptOverrides(null), {});
  assert.deepEqual(sanitizeAttemptOverrides('bad'), {});
  const both = sanitizeAttemptOverrides({
    idea_description: 'Preferred',
    product_description: 'Legacy',
  });
  assert.equal(both.idea_description, 'Preferred');
});

test('buildAttemptInputs snapshots validated immutable inputs without fabrication', () => {
  const inputs = buildValidInputs();
  assert.equal(inputs.title, 'Gulberg Cafe');
  assert.equal(inputs.category, 'Restaurants / Cafes');
  assert.equal(inputs.idea_description, 'Specialty coffee and bakery');
  assert.equal(inputs.lat, 31.5204);
  assert.equal(inputs.lng, 74.3587);
  assert.equal(inputs.radius_km, 10);
  assert.equal(inputs.budget_pkr, 1500000);
  assert.deepEqual(inputs.target_audience, { age_group: '25-34' });
  assert.deepEqual(inputs.product_types, ['coffee', 'bakery']);
  assert.equal(inputs.inputs.exchange_rate, 278);
  assert.equal(inputs.inputs.exchange_rate_source, 'SBP_benchmark');
  assert.equal(inputs.inputs.source_project_id, 'project-1');
  assert.equal(inputs.inputs.financial_inputs.monthly_rent_pkr, 120000);
  assert.deepEqual(inputs.inputs.captured_overrides, []);

  const overridden = buildValidInputs({
    title: '  DHA Cafe  ',
    category: 'Clothing / Footwear',
    budget_amount: 2000,
    budget_currency: 'USD',
    financial_inputs: { monthly_rent_pkr: 1 },
    target_audience: { gender: 'all' },
    product_types: ['coffee'],
  });
  assert.equal(overridden.title, 'DHA Cafe');
  assert.equal(overridden.category, 'Clothing / Footwear');
  assert.equal(overridden.budget_currency, 'USD');
  assert.equal(overridden.budget_pkr, 556000, 'USD budget converted at benchmark rate 278');
  assert.deepEqual(overridden.inputs.financial_inputs, { monthly_rent_pkr: 1 });
  assert.deepEqual(overridden.inputs.captured_overrides.sort(), [
    'budget_amount',
    'budget_currency',
    'category',
    'financial_inputs',
    'product_types',
    'target_audience',
    'title',
  ]);
});

test('buildAttemptInputs rejects invalid overrides with explicit field errors', () => {
  const cases = [
    [{ budget_amount: 5000 }, 'budget_amount'],
    [{ radius_km: 30 }, 'radius_km'],
    [{ budget_currency: 'EUR' }, 'budget_currency'],
    [{ lat: 0, lng: 0 }, 'coordinates'],
    [{ target_audience: 'bad' }, 'target_audience'],
    [{ product_types: 'bad' }, 'product_types'],
    [{ financial_inputs: 'bad' }, 'financial_inputs'],
  ];
  for (const [overrides, field] of cases) {
    const result = buildAttemptInputs(baseProject, overrides);
    assert.equal(result.ok, false, `override ${JSON.stringify(overrides)} must be rejected`);
    assert.ok(result.errors[field], `missing error for ${field}`);
  }
});

test('toAttemptRpcPayload and attemptInputsFromAttempt preserve the snapshot contract', () => {
  const inputs = buildValidInputs();
  const payload = toAttemptRpcPayload(inputs);
  assert.equal(payload.title, inputs.title);
  assert.equal(payload.category, inputs.category);
  assert.equal(payload.idea_description, inputs.idea_description);
  assert.equal(payload.lat, inputs.lat);
  assert.equal(payload.budget_pkr, inputs.budget_pkr);
  assert.equal(payload.source_project_id, 'project-1');
  assert.equal(payload.financial_inputs.monthly_rent_pkr, 120000);

  const attempt = baseAttempt({
    title: 'Custom title',
    category: 'Clothing / Footwear',
    lat: 24.8607,
    lng: 67.0011,
    city: 'Karachi',
    budget_currency: 'USD',
    budget_amount: 5000,
    budget_pkr: 1390000,
    inputs: { financial_inputs: { monthly_rent_pkr: 77777 } },
  });
  const derived = attemptInputsFromAttempt(attempt);
  assert.equal(derived.title, 'Custom title');
  assert.equal(derived.category, 'Clothing / Footwear');
  assert.equal(derived.city, 'Karachi');
  assert.equal(derived.budget_amount, 5000);
  assert.equal(derived.budget_currency, 'USD');
  assert.deepEqual(derived.financial_inputs, { monthly_rent_pkr: 77777 });
});

test('mapAttemptToProject uses the immutable attempt snapshot and preserves identity', () => {
  const attempt = baseAttempt({
    title: 'Attempt Title',
    category: 'Clothing / Footwear',
    target_location: 'Clifton',
    city: 'Karachi',
    district: 'Karachi',
    region: 'Sindh',
    lat: 24.8607,
    lng: 67.0011,
    radius_km: 7,
    budget_amount: 5000,
    budget_currency: 'USD',
    budget_pkr: 1390000,
    idea_description: 'Attempt idea',
    product_types: ['shoes'],
    inputs: { financial_inputs: { monthly_rent_pkr: 88888 } },
  });
  const mapped = mapAttemptToProject(attempt, baseProject);
  assert.equal(mapped.id, 'project-1');
  assert.equal(mapped.owner_id, 'owner-1');
  assert.equal(mapped.status, 'submitted');
  assert.equal(mapped.title, 'Attempt Title');
  assert.equal(mapped.category, 'Clothing / Footwear');
  assert.equal(mapped.city, 'Karachi');
  assert.equal(mapped.lat, 24.8607);
  assert.equal(mapped.lng, 67.0011);
  assert.equal(mapped.radius_km, 7);
  assert.equal(mapped.budget_pkr, 1390000);
  assert.equal(mapped.product_description, 'Attempt idea');
  assert.deepEqual(mapped.product_types, ['shoes']);
  assert.deepEqual(mapped.metadata.financial_inputs, { monthly_rent_pkr: 88888 });
});

test('lifecycle transition matrix, terminal helpers and advisory append rules', () => {
  const allowed = [
    ['draft', 'draft'],
    ['draft', 'preliminary_ready'],
    ['draft', 'failed'],
    ['preliminary_ready', 'preliminary_ready'],
    ['preliminary_ready', 'submitted'],
    ['preliminary_ready', 'failed'],
    ['submitted', 'submitted'],
    ['submitted', 'analyzing'],
    ['submitted', 'failed'],
    ['analyzing', 'analyzing'],
    ['analyzing', 'completed'],
    ['analyzing', 'failed'],
    ['completed', 'completed'],
    ['failed', 'failed'],
  ];
  for (const [from, to] of allowed) {
    assert.equal(canTransitionAttemptStatus(from, to), true, `${from} -> ${to} should be allowed`);
  }
  const forbidden = [
    ['draft', 'submitted'],
    ['draft', 'completed'],
    ['preliminary_ready', 'analyzing'],
    ['submitted', 'completed'],
    ['analyzing', 'draft'],
    ['completed', 'analyzing'],
    ['completed', 'failed'],
    ['failed', 'draft'],
    ['failed', 'preliminary_ready'],
    ['unknown', 'draft'],
  ];
  for (const [from, to] of forbidden) {
    assert.equal(canTransitionAttemptStatus(from, to), false, `${from} -> ${to} must be rejected`);
  }
  assert.equal(isAttemptTerminal('completed'), true);
  assert.equal(isAttemptTerminal('failed'), true);
  assert.equal(isAttemptTerminal('analyzing'), false);

  assert.equal(canAppendAdvisoryToAttempt({ status: 'completed' }), true);
  assert.equal(
    canAppendAdvisoryToAttempt({ status: 'completed', advisory_report_id: 'adv-1' }),
    false
  );
  assert.equal(canAppendAdvisoryToAttempt({ status: 'failed' }), false);
  assert.equal(canAppendAdvisoryToAttempt({ status: 'draft' }), false);
  assert.equal(canAppendAdvisoryToAttempt({ status: 'analyzing' }), true);
});

test('nextAttemptNumber and buildAttemptComparison preserve attempt history', () => {
  assert.equal(nextAttemptNumber([]), 1);
  assert.equal(nextAttemptNumber([{ attempt_number: 1 }, { attempt_number: 3 }, { attempt_number: 2 }]), 4);

  const first = baseAttempt({
    id: 'att-1',
    attempt_number: 1,
    status: 'completed',
    budget_pkr: 1000000,
    preliminary_result: { score: 60 },
    detailed_result: { score_value: 55, classification: 'low', scoring_mode: 'provisional_mcda', risk_level: 'high' },
    report_version: 1,
  });
  const second = baseAttempt({
    id: 'att-2',
    attempt_number: 2,
    status: 'failed',
    category: 'Clothing / Footwear',
    budget_pkr: 2000000,
    failure_reason: 'provider outage',
  });
  const third = baseAttempt({
    id: 'att-3',
    attempt_number: 3,
    status: 'preliminary_ready',
    budget_pkr: 1000000,
    preliminary_result: { score: 75 },
  });
  const comparison = buildAttemptComparison([third, first, second]);
  assert.equal(comparison.attempt_count, 3);
  assert.deepEqual(comparison.attempts.map((row) => row.attempt_number), [1, 2, 3]);
  assert.ok(comparison.differing_fields.includes('category'));
  assert.ok(comparison.differing_fields.includes('status'));
  assert.ok(comparison.differing_fields.includes('budget_pkr'));
  assert.ok(comparison.differing_fields.includes('detailed_score'));
  assert.equal(comparison.attempts[0].values.detailed_score, 55);
  assert.equal(comparison.attempts[1].values.preliminary_score, null);
  assert.equal(comparison.attempts[0].links.feasibility_report_id, null);
  assert.equal(comparison.fields.length, ATTEMPT_COMPARISON_FIELDS.length);
  assert.ok(!Number.isNaN(Date.parse(comparison.generated_at)));
});

// ---------------------------------------------------------------------------
// 2. Error classification + service operations against the fake.
// ---------------------------------------------------------------------------

test('error classifiers detect pre-B4 schema degradation only', () => {
  assert.equal(isMissingAttemptTableError({ code: '42P01' }), true);
  assert.equal(isMissingAttemptTableError({ code: 'PGRST205' }), true);
  assert.equal(
    isMissingAttemptTableError({ message: 'relation "public.feasibility_attempts" does not exist' }),
    true
  );
  assert.equal(isMissingAttemptTableError({ code: '42501', message: 'permission denied' }), false);
  assert.equal(isMissingAttemptTableError(null), false);

  assert.equal(isMissingAttemptColumnError({ code: '42703' }), true);
  assert.equal(isMissingAttemptColumnError({ code: 'PGRST204' }), true);
  assert.equal(
    isMissingAttemptColumnError({ message: 'column "attempt_id" does not exist' }),
    true
  );
  assert.equal(isMissingAttemptColumnError({ code: '23505', message: 'duplicate key' }), false);

  assert.equal(isMissingAttemptRpcError({ code: 'PGRST202' }), true);
  assert.equal(isMissingAttemptRpcError({ code: '42883' }), true);
  assert.equal(
    isMissingAttemptRpcError({ message: 'function public.create_feasibility_attempt does not exist' }),
    true
  );
  assert.equal(isMissingAttemptRpcError({ code: 'P0001', message: 'rule violation' }), false);
});

test('listAttempts and getAttempt report rows, 404/500 errors and unavailable schema', async () => {
  const db = createFakeAttemptDb({
    attempts: [
      baseAttempt({ id: 'att-1', attempt_number: 1 }),
      baseAttempt({ id: 'att-2', attempt_number: 2, status: 'preliminary_ready' }),
    ],
  });
  const listed = await listAttempts(asAttemptSupabase(db), 'project-1');
  assert.equal(listed.error, null);
  assert.equal(listed.unavailable, false);
  assert.deepEqual(listed.attempts.map((row) => row.id), ['att-2', 'att-1']);

  const loaded = await getAttempt(asAttemptSupabase(db), 'project-1', 'att-2');
  assert.equal(loaded.error, null);
  assert.equal(loaded.attempt.id, 'att-2');

  const missing = await getAttempt(asAttemptSupabase(db), 'project-1', 'att-404');
  assert.equal(missing.status, 404);
  assert.match(missing.error, /not found/i);

  const unavailableDb = createFakeAttemptDb({
    queryOverride: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "public.feasibility_attempts" does not exist' },
    }),
  });
  const unavailableList = await listAttempts(asAttemptSupabase(unavailableDb), 'project-1');
  assert.equal(unavailableList.unavailable, true);
  assert.equal(unavailableList.error, null);
  const unavailableGet = await getAttempt(asAttemptSupabase(unavailableDb), 'project-1', 'att-1');
  assert.equal(unavailableGet.unavailable, true);

  const failingDb = createFakeAttemptDb({
    queryOverride: () => ({ data: null, error: { code: 'XX000', message: 'boom' } }),
  });
  const failedList = await listAttempts(asAttemptSupabase(failingDb), 'project-1');
  assert.equal(failedList.error, 'boom');
  const failedGet = await getAttempt(asAttemptSupabase(failingDb), 'project-1', 'att-1');
  assert.equal(failedGet.error, 'boom');
  assert.equal(failedGet.status, 500);
});

test('createAttempt validates inputs, calls the RPC and preserves project ownership', async () => {
  const db = createFakeAttemptDb();
  const invalid = await createAttempt(asAttemptSupabase(db), 'project-1', baseProject, {
    budget_amount: 5000,
    budget_currency: 'PKR',
  });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.details.budget_amount);
  assert.equal(db.rpcCalls.length, 0, 'invalid attempts must not reach the creation RPC');

  const created = await createAttempt(asAttemptSupabase(db), 'project-1', baseProject, {
    title: 'Branch Two',
  });
  assert.equal(created.error, null);
  assert.equal(db.rpcCalls.length, 1);
  assert.equal(db.rpcCalls[0].fn, 'create_feasibility_attempt');
  assert.equal(db.rpcCalls[0].args.p_project_id, 'project-1');
  assert.equal(db.rpcCalls[0].args.p_inputs.title, 'Branch Two');
  assert.equal(created.attempt.owner_id, 'owner-1');
  assert.equal(created.attempt.status, 'draft');
  assert.equal(created.attempt.attempt_number, 1);

  const second = await createAttempt(asAttemptSupabase(db), 'project-1', baseProject, {});
  assert.equal(second.attempt.attempt_number, 2, 'attempt numbers increase monotonically');
  assert.equal(db.attempts.length, 2, 'history is never overwritten');
});

test('createAttempt falls back to direct insert when the RPC is not deployed', async () => {
  const db = createFakeAttemptDb({ rpcMissing: true });
  const created = await createAttempt(asAttemptSupabase(db), 'project-1', baseProject, {});
  assert.equal(created.error, null);
  assert.equal(db.rpcCalls.length, 1);
  assert.equal(db.inserts.length, 1);
  assert.equal(db.inserts[0].owner_id, 'owner-1');
  assert.equal(db.inserts[0].attempt_number, 1);
  assert.equal(db.inserts[0].status, 'draft');
  assert.equal(db.inserts[0].provenance.source, 'direct_insert_fallback');

  const conflictDb = createFakeAttemptDb({
    rpcMissing: true,
    queryOverride: (query) =>
      query.op === 'insert'
        ? { data: null, error: { code: '23505', message: 'duplicate key value' } }
        : undefined,
  });
  const conflict = await createAttempt(asAttemptSupabase(conflictDb), 'project-1', baseProject, {});
  assert.equal(conflict.status, 409);
  assert.match(conflict.error, /Concurrent attempt creation conflict/i);

  const unavailableDb = createFakeAttemptDb({
    rpcMissing: true,
    queryOverride: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "public.feasibility_attempts" does not exist' },
    }),
  });
  const unavailable = await createAttempt(
    asAttemptSupabase(unavailableDb),
    'project-1',
    baseProject,
    {}
  );
  assert.equal(unavailable.unavailable, true);
});

test('retryOfAttemptId creates a new attempt from the failed one without mutating history', async () => {
  const source = baseAttempt({
    id: 'att-1',
    attempt_number: 1,
    status: 'failed',
    category: 'Clothing / Footwear',
    title: 'Original Attempt',
    failure_reason: 'provider timeout',
    inputs: {
      financial_inputs: { monthly_rent_pkr: 33333 },
      exchange_rate: 278,
    },
  });
  const db = createFakeAttemptDb({ attempts: [source] });
  const retried = await createAttempt(
    asAttemptSupabase(db),
    'project-1',
    baseProject,
    { title: 'Retry Title' },
    { retryOfAttemptId: 'att-1' }
  );
  assert.equal(retried.error, null);
  assert.equal(retried.attempt.attempt_number, 2);
  assert.equal(retried.attempt.status, 'draft');
  assert.equal(retried.attempt.title, 'Retry Title');
  assert.equal(retried.attempt.category, 'Clothing / Footwear');
  assert.deepEqual(retried.attempt.inputs.financial_inputs, { monthly_rent_pkr: 33333 });

  const original = db.attempts.find((row) => row.id === 'att-1');
  assert.equal(original.status, 'failed');
  assert.equal(original.title, 'Original Attempt');
  assert.equal(db.attempts.length, 2, 'failed attempt remains in history');

  const missingSource = await createAttempt(
    asAttemptSupabase(db),
    'project-1',
    baseProject,
    {},
    { retryOfAttemptId: 'att-404' }
  );
  assert.equal(missingSource.status, 404);
});

test('transitionAttempt guards immutable fields, write-once links, terminal states and conflicts', async () => {
  const draft = baseAttempt({ id: 'att-1', status: 'draft' });
  const db = createFakeAttemptDb({ attempts: [draft] });
  const moved = await transitionAttempt(asAttemptSupabase(db), draft, 'preliminary_ready', {
    title: 'Hacked title',
    owner_id: 'attacker',
    category: 'Clothing / Footwear',
    status: 'completed',
  });
  assert.equal(moved.error, null);
  assert.equal(moved.attempt.status, 'preliminary_ready');
  assert.equal(moved.attempt.title, baseProject.title, 'immutable fields are stripped');
  assert.equal(moved.attempt.owner_id, 'owner-1');
  assert.equal(moved.attempt.category, baseProject.category);

  const invalidTransition = await transitionAttempt(
    asAttemptSupabase(db),
    baseAttempt({ id: 'att-2', status: 'draft' }),
    'completed'
  );
  assert.equal(invalidTransition.status, 409);
  assert.match(invalidTransition.error, /Invalid feasibility attempt status transition/);

  const failedAttempt = baseAttempt({ id: 'att-3', status: 'submitted' });
  const failDb = createFakeAttemptDb({ attempts: [failedAttempt] });
  const failed = await markAttemptFailed(asAttemptSupabase(failDb), 'att-3', 'providers failed');
  assert.equal(failed.error, null);
  assert.equal(failed.attempt.status, 'failed');
  assert.equal(failed.attempt.failure_reason, 'providers failed');
  assert.ok(failed.attempt.failed_at);

  const failedImmutable = await transitionAttempt(
    asAttemptSupabase(failDb),
    failed.attempt,
    'failed',
    { failure_reason: 'changed' }
  );
  assert.equal(failedImmutable.status, 409);
  assert.match(failedImmutable.error, /immutable/i);

  const completed = baseAttempt({
    id: 'att-4',
    status: 'completed',
    completed_at: '2026-01-01T00:00:00.000Z',
    feasibility_report_id: 'feas-1',
    preliminary_assessment_id: 'pre-1',
  });
  const completedDb = createFakeAttemptDb({ attempts: [completed] });
  const appended = await transitionAttempt(asAttemptSupabase(completedDb), completed, 'completed', {
    advisory_report_id: 'adv-1',
    provenance: { advisory: { advisory_version: 'advisory-v1' } },
  });
  assert.equal(appended.error, null);
  assert.equal(appended.attempt.advisory_report_id, 'adv-1');
  assert.equal(
    appended.attempt.completed_at,
    '2026-01-01T00:00:00.000Z',
    'completed_at is never rewritten'
  );

  const rejectedAppend = await transitionAttempt(
    asAttemptSupabase(completedDb),
    completed,
    'completed',
    { report_version: 9 }
  );
  assert.equal(rejectedAppend.status, 409);
  assert.match(rejectedAppend.error, /immutable/i);

  const writeOnce = await transitionAttempt(
    asAttemptSupabase(completedDb),
    { ...completed, advisory_report_id: 'adv-1' },
    'completed',
    { advisory_report_id: 'adv-2' }
  );
  assert.equal(writeOnce.status, 409);
  assert.match(writeOnce.error, /write-once/i);

  const analyzing = baseAttempt({
    id: 'att-5',
    status: 'analyzing',
    preliminary_assessment_id: 'pre-1',
  });
  const onceDb = createFakeAttemptDb({ attempts: [analyzing] });
  const overwrite = await transitionAttempt(asAttemptSupabase(onceDb), analyzing, 'analyzing', {
    preliminary_assessment_id: 'pre-2',
  });
  assert.equal(overwrite.status, 409);
  assert.match(overwrite.error, /write-once/i);

  const raceDb = createFakeAttemptDb({
    attempts: [draft],
    queryOverride: (query) =>
      query.op === 'update' ? { data: null, error: null } : undefined,
  });
  const raced = await transitionAttempt(asAttemptSupabase(raceDb), draft, 'preliminary_ready');
  assert.equal(raced.status, 409);
  assert.match(raced.error, /status changed concurrently/i);

  const deniedDb = createFakeAttemptDb({
    attempts: [draft],
    queryOverride: (query) =>
      query.op === 'update'
        ? { data: null, error: { code: '42501', message: 'permission denied' } }
        : undefined,
  });
  const denied = await transitionAttempt(asAttemptSupabase(deniedDb), draft, 'preliminary_ready');
  assert.equal(denied.status, 403);
});

test('linkAttemptPreliminary writes once and moves the attempt to preliminary_ready', async () => {
  const draft = baseAttempt({ id: 'att-1', status: 'draft' });
  const db = createFakeAttemptDb({ attempts: [draft] });
  const linked = await linkAttemptPreliminary(asAttemptSupabase(db), draft, {
    preliminaryAssessmentId: 'pre-1',
    preliminaryResult: { stage: 'preliminary', label: 'PRELIMINARY', score: 60 },
    provenance: { source: 'preliminary_assessment', assessment_id: 'pre-1' },
  });
  assert.equal(linked.error, null);
  assert.equal(linked.attempt.status, 'preliminary_ready');
  assert.equal(linked.attempt.preliminary_assessment_id, 'pre-1');
  assert.equal(linked.attempt.preliminary_result.label, 'PRELIMINARY');
  assert.equal(linked.attempt.provenance.preliminary.assessment_id, 'pre-1');

  const again = await linkAttemptPreliminary(asAttemptSupabase(db), linked.attempt, {
    preliminaryAssessmentId: 'pre-1',
    preliminaryResult: { score: 99 },
  });
  assert.equal(again.error, null);
  assert.equal(again.attempt.preliminary_result.score, 60, 'existing preliminary is not overwritten');

  const conflict = await linkAttemptPreliminary(asAttemptSupabase(db), linked.attempt, {
    preliminaryAssessmentId: 'pre-2',
  });
  assert.equal(conflict.status, 409);
  assert.match(conflict.error, /cannot be overwritten/i);
});

test('confirmAttempt enforces the BR-04 confirmation gate before submission', async () => {
  const draft = baseAttempt({ id: 'att-draft', status: 'draft' });
  const draftDb = createFakeAttemptDb({ attempts: [draft] });
  const noPreliminary = await confirmAttempt(
    asAttemptSupabase(draftDb),
    draft,
    draft.category
  );
  assert.equal(noPreliminary.status, 409);
  assert.match(noPreliminary.error, /preliminary feasibility assessment/i);
  assert.equal(draftDb.rpcCalls.length, 0);

  const ready = baseAttempt({
    id: 'att-ready',
    status: 'preliminary_ready',
    preliminary_assessment_id: 'pre-1',
  });
  const emptyCategory = await confirmAttempt(asAttemptSupabase(draftDb), ready, '   ');
  assert.equal(emptyCategory.status, 400);

  const mismatch = await confirmAttempt(
    asAttemptSupabase(draftDb),
    ready,
    'Clothing / Footwear'
  );
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.error, /does not match/i);
  assert.equal(draftDb.rpcCalls.length, 0);

  const db = createFakeAttemptDb({ attempts: [ready] });
  const confirmed = await confirmAttempt(asAttemptSupabase(db), ready, 'Restaurants / Cafes');
  assert.equal(confirmed.error, null);
  assert.equal(confirmed.alreadySubmitted, false);
  assert.equal(confirmed.attempt.status, 'submitted');
  assert.equal(confirmed.attempt.confirmed_category, 'Restaurants / Cafes');
  assert.ok(confirmed.attempt.confirmed_at);
  assert.ok(confirmed.attempt.submitted_at);
  assert.equal(db.rpcCalls[0].fn, 'confirm_feasibility_attempt');
  assert.equal(db.rpcCalls[0].args.p_attempt_id, 'att-ready');
  assert.equal(db.rpcCalls[0].args.p_confirmed_category, 'Restaurants / Cafes');
  assert.equal('p_user_id' in db.rpcCalls[0].args, false);

  const already = await confirmAttempt(asAttemptSupabase(db), confirmed.attempt, 'Restaurants / Cafes');
  assert.equal(already.error, null);
  assert.equal(already.alreadySubmitted, true);
  assert.equal(db.rpcCalls.length, 1, 'already submitted attempts never re-run the RPC');

  const failed = baseAttempt({
    id: 'att-failed',
    status: 'failed',
    preliminary_assessment_id: 'pre-1',
  });
  const failedResult = await confirmAttempt(
    asAttemptSupabase(draftDb),
    failed,
    'Restaurants / Cafes'
  );
  assert.equal(failedResult.status, 409);

  const fallbackDb = createFakeAttemptDb({
    attempts: [baseAttempt({ ...ready })],
    rpcMissing: true,
  });
  const fallback = await confirmAttempt(
    asAttemptSupabase(fallbackDb),
    ready,
    'Restaurants / Cafes'
  );
  assert.equal(fallback.error, null);
  assert.equal(fallback.alreadySubmitted, false);
  assert.equal(fallback.attempt.status, 'submitted');
  assert.equal(fallback.attempt.confirmed_category, 'Restaurants / Cafes');
});

test('syncAttemptAfterCollection transitions submitted -> analyzing or failed with provenance', async () => {
  const submitted = baseAttempt({ id: 'att-1', status: 'submitted', submitted_at: new Date().toISOString() });
  const db = createFakeAttemptDb({ attempts: [submitted] });
  const analyzing = await syncAttemptAfterCollection(asAttemptSupabase(db), 'att-1', {
    status: 'analyzing',
    aggregation_run_id: 'run-1',
    aggregation_snapshot_id: 'snap-1',
    freshness: { snapshot_scope_key: 'scope-key', snapshot_validation_status: 'valid', has_stale_data: false },
    missing_data: ['competitor density'],
    provenance: { collection: { source: 'snapshot_reuse', reused: true } },
  });
  assert.equal(analyzing.error, null);
  assert.equal(analyzing.attempt.status, 'analyzing');
  assert.equal(analyzing.attempt.aggregation_run_id, 'run-1');
  assert.equal(analyzing.attempt.aggregation_snapshot_id, 'snap-1');
  assert.equal(analyzing.attempt.freshness.snapshot_scope_key, 'scope-key');
  assert.deepEqual(analyzing.attempt.missing_data, ['competitor density']);
  assert.equal(analyzing.attempt.provenance.collection.reused, true);

  const conflictingRun = await syncAttemptAfterCollection(asAttemptSupabase(db), 'att-1', {
    status: 'analyzing',
    aggregation_run_id: 'run-2',
  });
  assert.equal(conflictingRun.status, 409);
  assert.match(conflictingRun.error, /different aggregation run/i);

  const failDb = createFakeAttemptDb({
    attempts: [baseAttempt({ id: 'att-2', status: 'submitted' })],
  });
  const failed = await syncAttemptAfterCollection(asAttemptSupabase(failDb), 'att-2', {
    status: 'failed',
    failure_reason: 'All providers returned empty data.',
    provenance: { collection: { source: 'live', failed: true } },
  });
  assert.equal(failed.error, null);
  assert.equal(failed.attempt.status, 'failed');
  assert.equal(failed.attempt.failure_reason, 'All providers returned empty data.');
  assert.ok(failed.attempt.failed_at);

  const completedDb = createFakeAttemptDb({
    attempts: [baseAttempt({ id: 'att-3', status: 'completed' })],
  });
  const immutable = await syncAttemptAfterCollection(asAttemptSupabase(completedDb), 'att-3', {
    status: 'analyzing',
  });
  assert.equal(immutable.status, 409);

  const alreadyFailed = await syncAttemptAfterCollection(asAttemptSupabase(failDb), 'att-2', {
    status: 'failed',
  });
  assert.equal(alreadyFailed.error, null, 'failed attempts are terminal no-ops');
});

test('syncAttemptAfterProcessing requires a confirmed attempt and links once', async () => {
  const submitted = baseAttempt({ id: 'att-1', status: 'submitted' });
  const db = createFakeAttemptDb({ attempts: [submitted] });
  const linked = await syncAttemptAfterProcessing(asAttemptSupabase(db), 'att-1', {
    processingRunId: 'proc-1',
  });
  assert.equal(linked.error, null);
  assert.equal(linked.attempt.status, 'analyzing');
  assert.equal(linked.attempt.processing_run_id, 'proc-1');
  assert.equal(linked.attempt.provenance.processing.processing_run_id, 'proc-1');

  const conflict = await syncAttemptAfterProcessing(asAttemptSupabase(db), 'att-1', {
    processingRunId: 'proc-2',
  });
  assert.equal(conflict.status, 409);
  assert.match(conflict.error, /different processing run/i);

  const draft = baseAttempt({ id: 'att-2', status: 'draft' });
  const draftDb = createFakeAttemptDb({ attempts: [draft] });
  const gated = await syncAttemptAfterProcessing(asAttemptSupabase(draftDb), 'att-2', {
    processingRunId: 'proc-1',
  });
  assert.equal(gated.status, 409);
  assert.match(gated.error, /must be confirmed and submitted/i);

  const failed = baseAttempt({ id: 'att-3', status: 'failed' });
  const failedDb = createFakeAttemptDb({ attempts: [failed] });
  const failedSync = await syncAttemptAfterProcessing(asAttemptSupabase(failedDb), 'att-3', {
    processingRunId: 'proc-1',
  });
  assert.equal(failedSync.status, 409);
});

test('syncAttemptAfterFeasibility completes the attempt with exact report provenance', async () => {
  const analyzing = baseAttempt({
    id: 'att-1',
    status: 'analyzing',
    preliminary_assessment_id: 'pre-1',
    aggregation_run_id: 'run-1',
    aggregation_snapshot_id: 'snap-1',
    processing_run_id: 'proc-1',
  });
  const db = createFakeAttemptDb({ attempts: [analyzing] });
  const report = {
    id: 'feas-1',
    project_id: 'project-1',
    processing_run_id: 'proc-1',
    aggregation_run_id: 'run-1',
    aggregation_snapshot_id: 'snap-1',
    score_value: 72.5,
    classification: 'moderate',
    scoring_mode: 'provisional_mcda',
    risk_level: 'medium',
    model_version: 'provisional-mcda-v1',
    threshold_version: 'thresholds-v1',
    report_version: 3,
    status: 'completed',
    disclaimer: 'Provisional advisory score.',
    explanations: {
      missing_drivers: ['demand trend'],
      label_approval_status: 'BLOCKED',
      oi_id: 'OI-6',
    },
    training_provenance: { label_approval_status: 'BLOCKED', oi_id: 'OI-6' },
    report_metadata: {
      generated_at: '2026-01-02T00:00:00.000Z',
      snapshot_scope_key: 'scope-1',
      snapshot_validation_status: 'valid',
      snapshot_activated_at: '2026-01-01T00:00:00.000Z',
      snapshot_expires_at: '2026-01-02T00:00:00.000Z',
      snapshot_freshness_summary: { live: 3, manual_estimate: 1 },
      has_stale_data: false,
      snapshot_missing_data: ['competitor density'],
    },
  };
  const completed = await syncAttemptAfterFeasibility(
    asAttemptSupabase(db),
    'att-1',
    report
  );
  assert.equal(completed.error, null);
  assert.equal(completed.attempt.status, 'completed');
  assert.ok(completed.attempt.completed_at);
  assert.equal(completed.attempt.feasibility_report_id, 'feas-1');
  assert.equal(completed.attempt.report_version, 3);
  assert.equal(completed.attempt.processing_run_id, 'proc-1');
  assert.equal(completed.attempt.detailed_result.score_value, 72.5);
  assert.equal(completed.attempt.detailed_result.classification, 'moderate');
  assert.equal(completed.attempt.detailed_result.scoring_mode, 'provisional_mcda');
  assert.equal(completed.attempt.detailed_result.risk_level, 'medium');
  assert.deepEqual(completed.attempt.detailed_result.missing_drivers, ['demand trend']);
  assert.equal(completed.attempt.risks_and_recommendations.risk_level, 'medium');
  assert.equal(completed.attempt.provenance.feasibility.scoring_mode, 'provisional_mcda');
  assert.equal(completed.attempt.provenance.feasibility.label_approval_status, 'BLOCKED');
  assert.equal(completed.attempt.provenance.feasibility.oi_id, 'OI-6');
  assert.equal(completed.attempt.freshness.snapshot_scope_key, 'scope-1');
  assert.equal(completed.attempt.freshness.has_stale_data, false);
  assert.equal(completed.attempt.report_version_refs.feasibility_report_id, 'feas-1');
  assert.equal(completed.attempt.report_version_refs.aggregation_snapshot_id, 'snap-1');
  assert.equal(completed.attempt.report_version_refs.preliminary_assessment_id, 'pre-1');
  assert.deepEqual(completed.attempt.missing_data, ['competitor density']);

  const replay = await syncAttemptAfterFeasibility(asAttemptSupabase(db), 'att-1', report);
  assert.equal(replay.error, null, 'same report replay is idempotent');
  assert.equal(db.updates.length, 1, 'idempotent replay must not rewrite the completed attempt');

  const conflictDb = createFakeAttemptDb({
    attempts: [
      baseAttempt({
        id: 'att-2',
        status: 'analyzing',
        processing_run_id: 'proc-1',
        feasibility_report_id: 'feas-old',
      }),
    ],
  });
  const conflict = await syncAttemptAfterFeasibility(
    asAttemptSupabase(conflictDb),
    'att-2',
    report
  );
  assert.equal(conflict.status, 409);
  assert.match(conflict.error, /different detailed feasibility report/i);

  const runMismatchDb = createFakeAttemptDb({
    attempts: [
      baseAttempt({ id: 'att-3', status: 'analyzing', processing_run_id: 'proc-1' }),
    ],
  });
  const runMismatch = await syncAttemptAfterFeasibility(
    asAttemptSupabase(runMismatchDb),
    'att-3',
    { ...report, processing_run_id: 'proc-other' }
  );
  assert.equal(runMismatch.status, 409);
  assert.match(runMismatch.error, /different processing run/i);

  const noId = await syncAttemptAfterFeasibility(
    asAttemptSupabase(conflictDb),
    'att-2',
    { ...report, id: null }
  );
  assert.equal(noId.status, 500);
});

test('syncAttemptAfterAdvisory appends advisory metadata to a completed attempt only', async () => {
  const completed = baseAttempt({
    id: 'att-1',
    status: 'completed',
    completed_at: '2026-01-02T00:00:00.000Z',
    feasibility_report_id: 'feas-1',
    report_version: 1,
  });
  const db = createFakeAttemptDb({ attempts: [completed] });
  const advisory = {
    id: 'adv-1',
    advisory_version: 'advisory-v1',
    metadata: {
      ai_provider: 'groq',
      ai_fallback: false,
      source_feasibility_run_id: 'feas-1',
      risk_engine: { approved_thresholds_only: true },
      action_matrix: [{ id: 'action-1' }],
    },
    insights: {
      risks: [{ id: 'risk-1' }],
      immediate_actions: [{ id: 'action-1' }],
      strengths: ['strong location'],
    },
    location_recommendations: [{ area: 'Gulberg' }],
  };
  const synced = await syncAttemptAfterAdvisory(asAttemptSupabase(db), 'att-1', advisory);
  assert.equal(synced.error, null);
  assert.equal(synced.attempt.status, 'completed');
  assert.equal(synced.attempt.advisory_report_id, 'adv-1');
  assert.equal(synced.attempt.completed_at, '2026-01-02T00:00:00.000Z');
  assert.deepEqual(synced.attempt.risks_and_recommendations.advisory.risks, [{ id: 'risk-1' }]);
  assert.deepEqual(
    synced.attempt.risks_and_recommendations.advisory.recommendations,
    [{ id: 'action-1' }]
  );
  assert.equal(synced.attempt.risks_and_recommendations.advisory.advisory_version, 'advisory-v1');
  assert.equal(synced.attempt.report_version_refs.advisory_report_id, 'adv-1');
  assert.equal(synced.attempt.report_version_refs.advisory_version, 'advisory-v1');
  assert.equal(synced.attempt.provenance.advisory.ai_provider, 'groq');
  assert.equal(synced.attempt.provenance.advisory.source_feasibility_run_id, 'feas-1');

  const replay = await syncAttemptAfterAdvisory(asAttemptSupabase(db), 'att-1', advisory);
  assert.equal(replay.error, null);
  assert.equal(db.updates.length, 1);

  const different = await syncAttemptAfterAdvisory(asAttemptSupabase(db), 'att-1', {
    ...advisory,
    id: 'adv-2',
  });
  assert.equal(different.status, 409);
  assert.match(different.error, /different advisory report/i);

  const analyzing = baseAttempt({ id: 'att-2', status: 'analyzing', feasibility_report_id: 'feas-1' });
  const analyzingDb = createFakeAttemptDb({ attempts: [analyzing] });
  const early = await syncAttemptAfterAdvisory(asAttemptSupabase(analyzingDb), 'att-2', advisory);
  assert.equal(early.error, null, 'advisory on an analyzing attempt completes it');
  assert.equal(early.attempt.status, 'completed');

  const draft = baseAttempt({ id: 'att-3', status: 'preliminary_ready' });
  const draftDb = createFakeAttemptDb({ attempts: [draft] });
  const tooEarly = await syncAttemptAfterAdvisory(asAttemptSupabase(draftDb), 'att-3', advisory);
  assert.equal(tooEarly.status, 409);
  assert.match(tooEarly.error, /after detailed feasibility analysis/i);

  const failed = baseAttempt({ id: 'att-4', status: 'failed' });
  const failedDb = createFakeAttemptDb({ attempts: [failed] });
  const failedSync = await syncAttemptAfterAdvisory(asAttemptSupabase(failedDb), 'att-4', advisory);
  assert.equal(failedSync.status, 409);
});

test('markAttemptFailed defaults the reason and never mutates completed attempts', async () => {
  const draft = baseAttempt({ id: 'att-1', status: 'draft' });
  const db = createFakeAttemptDb({ attempts: [draft] });
  const failed = await markAttemptFailed(asAttemptSupabase(db), 'att-1', '   ');
  assert.equal(failed.error, null);
  assert.equal(failed.attempt.status, 'failed');
  assert.equal(failed.attempt.failure_reason, 'Feasibility attempt failed.');
  assert.ok(failed.attempt.failed_at);

  const again = await markAttemptFailed(asAttemptSupabase(db), 'att-1', 'other');
  assert.equal(again.error, null, 'already failed is a terminal no-op');
  assert.equal(again.attempt.failure_reason, 'Feasibility attempt failed.');
  assert.equal(db.updates.length, 1);

  const completed = baseAttempt({ id: 'att-2', status: 'completed' });
  const completedDb = createFakeAttemptDb({ attempts: [completed] });
  const immutable = await markAttemptFailed(asAttemptSupabase(completedDb), 'att-2', 'late failure');
  assert.equal(immutable.status, 409);
});

test('ensureAttemptForProject reuses the latest attempt or creates and links one', async () => {
  const existing = baseAttempt({ id: 'att-1', attempt_number: 1, status: 'failed' });
  const existingDb = createFakeAttemptDb({
    attempts: [existing, baseAttempt({ id: 'att-2', attempt_number: 2, status: 'draft' })],
  });
  const reused = await ensureAttemptForProject(asAttemptSupabase(existingDb), 'project-1', baseProject);
  assert.equal(reused.created, false);
  assert.equal(reused.attempt.id, 'att-2');
  assert.equal(existingDb.rpcCalls.length, 0);

  const freshDb = createFakeAttemptDb();
  const ensured = await ensureAttemptForProject(
    asAttemptSupabase(freshDb),
    'project-1',
    baseProject,
    { assessmentId: 'pre-1', result: { stage: 'preliminary', label: 'PRELIMINARY' } }
  );
  assert.equal(ensured.created, true);
  assert.equal(ensured.error, null);
  assert.equal(ensured.attempt.status, 'preliminary_ready');
  assert.equal(ensured.attempt.preliminary_assessment_id, 'pre-1');
  assert.equal(ensured.attempt.preliminary_result.label, 'PRELIMINARY');

  const unavailableDb = createFakeAttemptDb({
    queryOverride: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "public.feasibility_attempts" does not exist' },
    }),
  });
  const unavailable = await ensureAttemptForProject(
    asAttemptSupabase(unavailableDb),
    'project-1',
    baseProject
  );
  assert.equal(unavailable.unavailable, true);
  assert.equal(unavailable.created, false);
});

test('resolveLatestAttemptForPipeline picks the newest matching active attempt', async () => {
  const db = createFakeAttemptDb({
    attempts: [
      baseAttempt({ id: 'att-1', attempt_number: 1, status: 'submitted' }),
      baseAttempt({ id: 'att-2', attempt_number: 2, status: 'completed' }),
      baseAttempt({ id: 'att-3', attempt_number: 3, status: 'analyzing' }),
    ],
  });
  const active = await resolveLatestAttemptForPipeline(asAttemptSupabase(db), 'project-1');
  assert.equal(active.id, 'att-3');
  const completedOnly = await resolveLatestAttemptForPipeline(
    asAttemptSupabase(db),
    'project-1',
    ['completed']
  );
  assert.equal(completedOnly.id, 'att-2');
  const none = await resolveLatestAttemptForPipeline(asAttemptSupabase(db), 'project-1', ['failed']);
  assert.equal(none, null);

  const unavailableDb = createFakeAttemptDb({
    queryOverride: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "public.feasibility_attempts" does not exist' },
    }),
  });
  assert.equal(
    await resolveLatestAttemptForPipeline(asAttemptSupabase(unavailableDb), 'project-1'),
    null
  );
});

test('compareAttempts enforces 2-5 known attempts of the same project', async () => {
  const db = createFakeAttemptDb({
    attempts: [
      baseAttempt({ id: 'att-1', attempt_number: 1, budget_pkr: 1000000 }),
      baseAttempt({ id: 'att-2', attempt_number: 2, budget_pkr: 2000000 }),
      baseAttempt({ id: 'att-3', attempt_number: 3, budget_pkr: 3000000 }),
    ],
  });
  const tooFew = await compareAttempts(asAttemptSupabase(db), 'project-1', ['att-1']);
  assert.equal(tooFew.status, 400);
  const duplicate = await compareAttempts(asAttemptSupabase(db), 'project-1', ['att-1', 'att-1']);
  assert.equal(duplicate.status, 400);
  const tooMany = await compareAttempts(asAttemptSupabase(db), 'project-1', [
    'a',
    'b',
    'c',
    'd',
    'e',
    'f',
  ]);
  assert.equal(tooMany.status, 400);
  const missing = await compareAttempts(asAttemptSupabase(db), 'project-1', ['att-1', 'att-404']);
  assert.equal(missing.status, 404);

  const compared = await compareAttempts(asAttemptSupabase(db), 'project-1', [
    'att-3',
    'att-1',
    'att-2',
  ]);
  assert.equal(compared.error, null);
  assert.equal(compared.comparison.attempt_count, 3);
  assert.deepEqual(compared.comparison.attempts.map((row) => row.id), ['att-1', 'att-2', 'att-3']);
  assert.ok(compared.comparison.differing_fields.includes('budget_pkr'));

  const unavailableDb = createFakeAttemptDb({
    queryOverride: () => ({
      data: null,
      error: { code: '42P01', message: 'relation "public.feasibility_attempts" does not exist' },
    }),
  });
  const unavailable = await compareAttempts(asAttemptSupabase(unavailableDb), 'project-1', [
    'att-1',
    'att-2',
  ]);
  assert.equal(unavailable.unavailable, true);
});

// ---------------------------------------------------------------------------
// 3. Migration invariants (prepare-only, additive, non-destructive).
// ---------------------------------------------------------------------------

test('B4 migration creates the attempt entity, RLS, immutability guard and atomic RPCs', () => {
  const sql = read('supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql');
  const stripped = sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');

  assert.match(sql, /Prepare-only: applying this file to production requires separate approval\./);
  assertIncludes(stripped, 'create table if not exists public.feasibility_attempts');
  assertIncludes(stripped, 'constraint uq_feasibility_attempts_project_number unique (project_id, attempt_number)');
  assertIncludes(stripped, "'draft', 'preliminary_ready', 'submitted',");
  assertIncludes(stripped, "'analyzing', 'completed', 'failed'");
  assertIncludes(stripped, "analysis_version           text not null default 'attempt-v1'");
  for (const column of [
    'preliminary_assessment_id',
    'aggregation_run_id',
    'aggregation_snapshot_id',
    'processing_run_id',
    'feasibility_report_id',
    'advisory_report_id',
    'legacy_report_id',
    'report_version',
    'preliminary_result',
    'detailed_result',
    'risks_and_recommendations',
    'report_version_refs',
    'provenance',
    'freshness',
    'missing_data',
    'failure_reason',
    'confirmed_category',
    'confirmed_at',
    'submitted_at',
    'completed_at',
    'failed_at',
    'created_at',
    'updated_at',
  ]) {
    assertIncludes(stripped, column, `feasibility_attempts must define ${column}`);
  }

  assertIncludes(stripped, 'alter table public.feasibility_attempts enable row level security;');
  assertIncludes(stripped, 'alter table public.feasibility_attempts force row level security;');
  assertIncludes(stripped, 'create policy feasibility_attempts_select on public.feasibility_attempts');
  assertIncludes(stripped, 'using (public.can_access_project(project_id));');
  assertIncludes(stripped, 'create policy feasibility_attempts_insert on public.feasibility_attempts');
  assertIncludes(stripped, 'create policy feasibility_attempts_update on public.feasibility_attempts');
  assertIncludes(stripped, 'owner_id = (select auth.uid())');
  assert.equal(
    /for\s+delete\s+on\s+public\.feasibility_attempts/i.test(stripped),
    false,
    'attempt history must not expose a DELETE policy'
  );
  assert.equal(stripped.includes('feasibility_attempts_delete'), false);

  assertIncludes(stripped, 'create or replace function public.enforce_feasibility_attempt_immutability()');
  assertIncludes(stripped, "raise exception 'Feasibility attempt identity and input snapshot are immutable'");
  assertIncludes(stripped, "if old.status = 'failed' then");
  assertIncludes(stripped, "'preliminary_assessment_id is write-once'");
  assertIncludes(stripped, "'detailed_result is write-once'");
  assertIncludes(stripped, "raise exception 'Completed feasibility attempts cannot change status'");
  assertIncludes(stripped, 'create trigger trg_feasibility_attempts_immutable');
  assertIncludes(stripped, 'before update on public.feasibility_attempts');

  for (const table of [
    'preliminary_assessments',
    'aggregation_snapshots',
    'project_collection_runs',
    'project_processing_runs',
    'project_feasibility_runs',
    'project_advisory_reports',
    'feasibility_reports',
  ]) {
    assertIncludes(stripped, `alter table public.${table}`);
  }
  assert.equal(
    (stripped.match(/add column if not exists attempt_id uuid/g) ?? []).length,
    7,
    'all seven pipeline artefact tables receive a nullable attempt_id link'
  );
  assertIncludes(stripped, 'idx_preliminary_assessments_attempt');
  assertIncludes(stripped, 'idx_aggregation_snapshots_attempt');
  assertIncludes(stripped, 'idx_collection_runs_attempt');
  assertIncludes(stripped, 'idx_processing_runs_attempt');
  assertIncludes(stripped, 'idx_feasibility_runs_attempt');
  assertIncludes(stripped, 'idx_advisory_reports_attempt');
  assertIncludes(stripped, 'idx_feasibility_reports_attempt');

  assertIncludes(stripped, 'create or replace function public.create_feasibility_attempt(');
  assertIncludes(stripped, 'p_project_id uuid,');
  assertIncludes(stripped, "p_inputs jsonb default '{}'::jsonb");
  assertIncludes(stripped, 'v_user_id uuid := auth.uid();');
  assertIncludes(stripped, 'for update;');
  assertIncludes(stripped, 'select coalesce(max(attempt_number), 0) + 1');
  assertIncludes(stripped, "'draft', 'attempt-v1'");
  assertIncludes(stripped, "errcode = '28000'");
  assertIncludes(stripped, "errcode = 'P0002'");

  assertIncludes(stripped, 'create or replace function public.confirm_feasibility_attempt(');
  assertIncludes(stripped, 'p_attempt_id uuid,');
  assertIncludes(stripped, 'p_confirmed_category text');
  assertIncludes(stripped, "if v_attempt.status in ('submitted', 'analyzing', 'completed') then");
  assertIncludes(stripped, "if v_attempt.status <> 'preliminary_ready' then");
  assertIncludes(stripped, 'pa.owner_id = v_user_id');
  assertIncludes(stripped, 'lower(trim(p_confirmed_category)) <> lower(trim(v_attempt.category))');
  assertIncludes(stripped, "set status = 'submitted',");
  assertIncludes(stripped, 'revoke all on function public.create_feasibility_attempt(uuid, jsonb) from public;');
  assertIncludes(stripped, 'revoke all on function public.create_feasibility_attempt(uuid, jsonb) from anon;');
  assertIncludes(stripped, 'grant execute on function public.create_feasibility_attempt(uuid, jsonb) to authenticated, service_role;');
  assertIncludes(stripped, 'revoke all on function public.confirm_feasibility_attempt(uuid, text) from public;');
  assertIncludes(stripped, 'grant execute on function public.confirm_feasibility_attempt(uuid, text) to authenticated, service_role;');
  assertIncludes(stripped, "notify pgrst, 'reload schema';");

  // Non-destructive backfill + no destructive DDL/DML outside comments.
  assertIncludes(stripped, 'insert into public.feasibility_attempts');
  assertIncludes(stripped, 'where not exists (');
  assertIncludes(stripped, 'select 1 from public.feasibility_attempts fa where fa.project_id = p.id');
  assert.equal(/\bdelete\s+from\b/i.test(stripped), false, 'migration must never delete historical rows');
  assert.equal(/\bdrop\s+table\b/i.test(stripped), false, 'migration must never drop tables');
  assert.equal(/\bupdate\s+public\.projects\b/i.test(stripped), false, 'legacy projects are preserved');
  assert.equal(/\bupdate\s+public\.feasibility_reports\b/i.test(stripped), false);
  assert.equal(/\btruncate\b/i.test(stripped), false);
});

// ---------------------------------------------------------------------------
// 4. Service, route and pipeline static wiring.
// ---------------------------------------------------------------------------

test('attempt service never deletes history and keeps immutable input guards', () => {
  const serviceSrc = read('apps/backend/src/lib/attempts/feasibility-attempt.ts');
  assert.equal(serviceSrc.includes('.delete('), false, 'attempt service must never delete attempts');
  assert.equal(/\bdelete\s+from\b/i.test(serviceSrc), false);
  for (const needle of [
    "export const ATTEMPT_ANALYSIS_VERSION = 'attempt-v1'",
    'const IMMUTABLE_ATTEMPT_KEYS = new Set([',
    'const WRITE_ONCE_ATTEMPT_KEYS = [',
    'const COMPLETED_APPEND_KEYS = new Set([',
    'isMissingAttemptTableError',
    'isMissingAttemptColumnError',
    'isMissingAttemptRpcError',
    'create_feasibility_attempt',
    'confirm_feasibility_attempt',
    'syncAttemptAfterCollection',
    'syncAttemptAfterProcessing',
    'syncAttemptAfterFeasibility',
    'syncAttemptAfterAdvisory',
    'direct_insert_fallback',
  ]) {
    assertIncludes(serviceSrc, needle, `attempt service must include ${needle}`);
  }
});

test('attempt API routes enforce authz, ownership, confirmation gate and no deletes', () => {
  const listRoute = read('apps/backend/src/app/api/projects/[id]/attempts/route.ts');
  const detailRoute = read('apps/backend/src/app/api/projects/[id]/attempts/[attemptId]/route.ts');
  const preliminaryRoute = read(
    'apps/backend/src/app/api/projects/[id]/attempts/[attemptId]/preliminary/route.ts'
  );
  const confirmRoute = read(
    'apps/backend/src/app/api/projects/[id]/attempts/[attemptId]/confirm/route.ts'
  );
  const compareRoute = read('apps/backend/src/app/api/projects/[id]/attempts/compare/route.ts');
  const allRoutes = [listRoute, detailRoute, preliminaryRoute, confirmRoute, compareRoute];

  for (const src of allRoutes) {
    assert.equal(src.includes('profile?.role'), false, 'routes must not rely on client-supplied role');
    assert.equal(src.includes('.delete('), false, 'attempt routes must never delete history');
    assert.equal(/service_role|createServiceClient/.test(src), false, 'routes use session-scoped client + RLS');
    assertIncludes(src, 'createClient()');
    assertIncludes(src, 'supabase.auth.getUser()');
  }

  for (const needle of [
    'requireProjectAccess(',
    'listAttempts(',
    'createAttempt(',
    'project.owner_id !== user.id',
    'retry_of_attempt_id',
    '{ status: 201 }',
    'unavailable: true',
  ]) {
    assertIncludes(listRoute, needle, `attempts route must include ${needle}`);
  }

  for (const needle of [
    'requireProjectAccess(',
    'getAttempt(',
    'loadOptionalRow',
    'preliminary_assessments',
    'aggregation_snapshots',
    'project_collection_runs',
    'project_processing_runs',
    'project_feasibility_runs',
    'project_advisory_reports',
    'disclosures:',
    'stale: Boolean(freshness.has_stale_data)',
    'snapshot_validation_status',
    'snapshot_expires_at',
  ]) {
    assertIncludes(detailRoute, needle, `attempt detail route must include ${needle}`);
  }

  for (const needle of [
    'project.owner_id !== user.id',
    'mapAttemptToProject(',
    'validateCompleteProject(',
    'buildPreliminaryAssessment(effectiveProject)',
    'attempt_id: attempt.id',
    'isMissingAttemptColumnError(',
    'linkAttemptPreliminary(',
    'collection_started: false',
    'already_preliminary: true',
  ]) {
    assertIncludes(preliminaryRoute, needle, `attempt preliminary route must include ${needle}`);
  }
  assert.equal(
    preliminaryRoute.includes('runDataCollection'),
    false,
    'preliminary stage must never start Smart Data Aggregation'
  );

  for (const needle of [
    'project.owner_id !== user.id',
    'body.confirmed !== true',
    'isCategoryConfirmationMatch(attempt.category, confirmedCategory)',
    'attempt.preliminary_assessment_id',
    'confirmAttempt(',
    'runDataCollection(id, user.id, { attemptId })',
    'markAttemptFailed(',
    'already_submitted: true',
  ]) {
    assertIncludes(confirmRoute, needle, `attempt confirm route must include ${needle}`);
  }
  assert.equal(confirmRoute.includes('p_user_id'), false);

  for (const needle of [
    'requireProjectAccess(',
    'ids.length < 2 || ids.length > 5',
    'compareAttempts(',
  ]) {
    assertIncludes(compareRoute, needle, `compare route must include ${needle}`);
  }
});

test('existing submit/confirm gate stays intact while linking attempts', () => {
  const submitSrc = read('apps/backend/src/app/api/projects/[id]/submit/route.ts');
  const confirmSrc = read('apps/backend/src/app/api/projects/[id]/confirm/route.ts');

  for (const needle of [
    'buildPreliminaryAssessment',
    "from('preliminary_assessments')",
    "'preliminary_ready'",
    'collection_started: false',
    'already_preliminary: true',
    'already_submitted: true',
    'ensureAttemptForProject(',
    'attempt_id: linkedAttemptId',
  ]) {
    assertIncludes(submitSrc, needle, `submit route must include ${needle}`);
  }
  assert.equal(submitSrc.includes('runDataCollection'), false);
  assert.equal(submitSrc.includes('submit_project_for_feasibility'), false);
  assert.equal(submitSrc.includes('feasibility_reports'), false);

  for (const needle of [
    'body.confirmed !== true',
    'isCategoryConfirmationMatch',
    'confirm_project_for_feasibility',
    'p_project_id: id',
    'p_confirmed_category: confirmedCategory',
    'runDataCollection(',
    'rpcData.already_submitted',
    'ensureAttemptForProject(',
    'confirmAttempt(',
    'attemptId ? { attemptId } : undefined',
    'markAttemptFailed(',
    'attempt_id: attemptId ?? null',
  ]) {
    assertIncludes(confirmSrc, needle, `confirm route must include ${needle}`);
  }
  assert.equal(confirmSrc.includes('p_user_id'), false);
});

test('pipeline propagation preserves B3 invariants and links attempt provenance end to end', () => {
  const orchestratorSrc = read('apps/backend/src/lib/data-collection/orchestrator.ts');
  const processorSrc = read('apps/backend/src/lib/data-processing/processor.ts');
  const mcdaSrc = read('apps/backend/src/lib/scoring/mcda.ts');
  const generatorSrc = read('apps/backend/src/lib/advisory/generator.ts');
  const snapshotSrc = read('apps/backend/src/lib/data-collection/snapshot.ts');
  const processRoute = read('apps/backend/src/app/api/projects/[id]/process/route.ts');
  const feasibilityRoute = read('apps/backend/src/app/api/projects/[id]/feasibility/route.ts');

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
    ".delete().eq('run_id', runId)",
    'attemptId?: string',
    'getAttempt(',
    'mapAttemptToProject(',
    'syncAttemptAfterCollection',
    'attempt_id: attemptId',
    'attemptId,',
  ]) {
    assertIncludes(orchestratorSrc, needle, `orchestrator must include ${needle}`);
  }
  assert.equal(
    orchestratorSrc.includes('.or(`run_id.is.null'),
    false,
    'cross-run deletion of historical rows stays forbidden'
  );
  assert.equal(orchestratorSrc.includes('feasibility_reports'), false);
  assertIncludes(orchestratorSrc, "status: 'submitted',");

  for (const needle of [
    'loadActiveSnapshot(',
    'buildAggregationScope(project).scope_key',
    'different category or locality',
    'processingRunInsert.aggregation_snapshot_id = aggregationSnapshotId',
    'attemptId?: string',
    'getAttempt(',
    'mapAttemptToProject(',
    'processingRunInsert.attempt_id = attemptId',
    'syncAttemptAfterProcessing',
    'markAttemptFailed(',
  ]) {
    assertIncludes(processorSrc, needle, `processor must include ${needle}`);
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
    'attemptId?: string',
    'getAttempt(',
    'versionedResult.attempt_id = attemptId',
    'delete legacyResult.attempt_id',
    'syncAttemptAfterFeasibility',
  ]) {
    assertIncludes(mcdaSrc, needle, `mcda must include ${needle}`);
  }
  const missingVersionRegexLine = mcdaSrc
    .split(/\r?\n/)
    .find((line) => line.includes('return /report_version|aggregation_run_id'));
  assert.ok(missingVersionRegexLine, 'versioning fallback detector must remain');
  assert.ok(missingVersionRegexLine.includes('attempt_id'));

  for (const needle of [
    'linkedAttemptId',
    'getAttempt(',
    'payload.attempt_id = attemptRecord.id',
    'isMissingAttemptColumnError(',
    'delete legacyPayload.attempt_id',
    'syncAttemptAfterAdvisory',
  ]) {
    assertIncludes(generatorSrc, needle, `advisory generator must include ${needle}`);
  }

  for (const needle of [
    'attemptId?: string | null',
    'stagedRow.attempt_id = params.attemptId',
    'delete legacyStagedRow.attempt_id',
  ]) {
    assertIncludes(snapshotSrc, needle, `snapshot finalizer must include ${needle}`);
  }

  for (const needle of ['attempt_id', 'processProjectFeatures(', 'attemptId ? { attemptId } : undefined']) {
    assertIncludes(processRoute, needle, `process route must include ${needle}`);
  }
  for (const needle of [
    'requireProjectAccess(',
    'attempt_id',
    'processFeasibility(',
    'attemptId ? { attemptId } : undefined',
    ".in('scoring_mode', ['provisional_mcda', 'unavailable'])",
  ]) {
    assertIncludes(feasibilityRoute, needle, `feasibility route must include ${needle}`);
  }
  assert.equal(feasibilityRoute.includes('profile?.role'), false);
});
