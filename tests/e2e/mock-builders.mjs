/**
 * E2E TEST DOUBLE — synthetic payload builders for the mocked backend.
 *
 * Everything in this file is fixture data served ONLY by tests/e2e/mock-server.mjs
 * to the local Next.js frontend during Playwright runs. It is never imported by
 * application code and must never be pointed at a real Supabase project, a real
 * backend, or production.
 *
 * External services (Supabase Auth/REST, market providers, AI provider) are
 * replaced by labelled test doubles so the browser journey can be verified
 * offline and deterministically.
 */

export const MOCK_LABEL = 'E2E mock test double (mocked — not real market data)';

export const MISSING_DATA = ['competitor_hours', 'verified_rent_benchmark', 'demand_trend_observations'];
export const SNAPSHOT_WARNINGS = ['Stored rent overlay is empty for this locality (mock).'];

export function isoAt(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

export function slugify(input) {
  const value = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return value || 'project';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CATEGORY_IDENTITY = {
  'Restaurants / Cafes': { id: 'BIZ-008', name: 'Restaurants and cafes' },
  'Restaurants and cafes': { id: 'BIZ-008', name: 'Restaurants and cafes' },
  'Grocery / General Stores': { id: 'BIZ-001', name: 'Grocery and general stores' },
  'Clothing / Footwear': { id: 'BIZ-002', name: 'Clothing and footwear' },
  'Mobile Phones / Accessories': { id: 'BIZ-003', name: 'Mobile phones and accessories' },
  'Pharmacies / Medical Stores': { id: 'BIZ-019', name: 'Pharmacies and medical stores' },
};

export function categoryIdentity(category) {
  return CATEGORY_IDENTITY[category] || { id: 'BIZ-000', name: category || 'Unspecified category' };
}

const PRELIMINARY_SCORES = [72, 68, 75, 70];

export function preliminaryScoreFor(attemptNumber) {
  return PRELIMINARY_SCORES[(Math.max(1, attemptNumber) - 1) % PRELIMINARY_SCORES.length];
}

const DETAILED_PROFILES = {
  1: { score: 0.64, classification: 'moderate', risk_level: 'moderate' },
  2: { score: 0.58, classification: 'moderate', risk_level: 'moderate' },
  3: { score: 0.71, classification: 'promising', risk_level: 'low' },
  4: { score: 0.52, classification: 'cautious', risk_level: 'high' },
};

export function detailedProfileFor(attemptNumber) {
  return DETAILED_PROFILES[attemptNumber] || { score: 0.6, classification: 'moderate', risk_level: 'moderate' };
}

/** BR-04 PRELIMINARY assessment — explicitly labelled, never a validated market score. */
export function buildPreliminary({ id, project, attemptNumber = 1, createdAt = isoAt() }) {
  const category = categoryIdentity(project.category);
  const currency = project.budget_currency === 'USD' ? 'USD' : 'PKR';
  const budget = Number(project.budget_amount) || 0;
  const score = preliminaryScoreFor(attemptNumber);
  const round = (n) => Math.round(n);
  return {
    id,
    project_id: project.id,
    assessment_version: 'preliminary-v1',
    engine_version: 'preliminary-engine-1.0.0',
    stage: 'preliminary',
    label: 'PRELIMINARY',
    score,
    score_kind: 'preliminary_input_readiness',
    score_method: 'Deterministic input completeness and financial readiness check (no ML, no market data)',
    category_id: category.id,
    category_name: category.name,
    verified_information: [
      `Business category: ${project.category} (${category.id})`,
      `Target locality: ${project.target_location || 'not specified'}`,
      `Region: ${project.region || 'not specified'} · District: ${project.district || 'not specified'} · City: ${project.city || 'not specified'}`,
      `Coordinates supplied: ${project.lat != null && project.lng != null ? `${project.lat}, ${project.lng}` : 'not supplied'}`,
      `Analysis radius: ${project.radius_km ?? 'not specified'} km`,
      `Declared initial budget: ${budget.toLocaleString('en-PK')} ${currency}`,
    ],
    missing_information: [
      'Competitor landscape (no Smart Data Aggregation run yet)',
      'Local commercial rent benchmarks',
      'In-scope demand trend observations',
      'Operating cost benchmarks',
    ],
    user_assumptions: [
      `Declared initial capital of ${budget.toLocaleString('en-PK')} ${currency} is available at launch`,
      `Analysis radius of ${project.radius_km ?? 10} km is acceptable for the competitor scan`,
      `Operating model: ${project.business_model || 'hybrid'} · footprint: ${project.storefront_footprint || 'boutique'}`,
    ],
    deterministic_estimates: {
      currency,
      calculation_status: 'partial',
      metrics: {
        declared_budget: { label: 'Declared initial budget', value: budget, status: 'computed', unit: currency, formula: 'user-entered budget_amount' },
        inventory_allocation: { label: 'Indicative inventory allocation (45%)', value: round(budget * 0.45), status: 'computed', unit: currency, formula: 'budget × 0.45' },
        monthly_rent_cap: { label: 'Indicative monthly rent cap (25%)', value: round(budget * 0.25), status: 'computed', unit: currency, formula: 'budget × 0.25' },
        marketing_allocation: { label: 'Indicative launch marketing (18%)', value: round(budget * 0.18), status: 'computed', unit: currency, formula: 'budget × 0.18' },
        contingency_reserve: { label: 'Contingency reserve (12%)', value: round(budget * 0.12), status: 'computed', unit: currency, formula: 'budget × 0.12' },
        monthly_runway_months: { label: 'Verified monthly runway (months)', value: null, status: 'unavailable', unit: 'months', formula: 'budget ÷ verified monthly operating cost', notes: ['Requires verified rent and cost benchmarks collected after confirmation.'] },
      },
      missing_inputs: ['verified_monthly_rent', 'verified_operating_costs'],
      invalid_inputs: [],
    },
    preliminary_risks: [
      {
        id: 'prelim_unverified_runway',
        label: 'Unverified operating runway',
        status: 'triggered',
        severity: 'warning',
        message: 'Runway cannot be verified until market rent and operating cost data are collected after category confirmation.',
        provisional: true,
        rule_version: 'preliminary-risk-rules-v1',
      },
      {
        id: 'prelim_location_coverage',
        label: 'Location within verified coverage region',
        status: project.region === 'Punjab' ? 'not_triggered' : 'unavailable',
        severity: 'info',
        message: project.region === 'Punjab'
          ? 'Punjab is the verified data-coverage region for detailed aggregation.'
          : 'Verified detailed benchmarks are not yet available for this region; results will be clearly labelled as limited.',
        provisional: true,
        rule_version: 'preliminary-risk-rules-v1',
      },
    ],
    limitations: [
      'This PRELIMINARY assessment is generated before Smart Data Aggregation and is NOT a market-validated feasibility score.',
      'Deterministic financial estimates use declared inputs only; missing inputs are never imputed.',
      'No ML prediction, competitor data, rent evidence, or demand-trend evidence is used at this stage.',
    ],
    recommendations: [
      'Review the verified inputs, missing information, and indicative allocations before confirming.',
      'Explicitly confirm the business category to start category-specific Smart Data Aggregation.',
      'Collect on-ground lease and supplier quotes while detailed analysis runs.',
    ],
    mock: true,
    mock_label: MOCK_LABEL,
    created_at: createdAt,
  };
}

/**
 * Simulated detailed pipeline result (aggregation run → snapshot → processing →
 * feature vector → provisional MCDA feasibility run). One independent set is
 * produced per attempt so historical attempts never share mutable state.
 */
export function buildPipelineArtifacts({ project, attemptNumber, timestamp, expiresAt, ids }) {
  const profile = detailedProfileFor(attemptNumber);
  const currency = project.budget_currency === 'USD' ? 'USD' : 'PKR';
  const budget = Number(project.budget_amount) || 0;

  const collectionRun = {
    id: ids.collectionRunId,
    project_id: project.id,
    owner_id: project.owner_id,
    status: 'partial',
    trigger: 'confirmation',
    started_at: timestamp,
    completed_at: timestamp,
    created_at: timestamp,
    providers_status: {
      osm_overpass: {
        status: 'completed',
        provider: 'OpenStreetMap Overpass',
        provenance: 'external_api',
        freshness: 'live',
        item_count: 0,
        latency_ms: 42,
        requested_geo_scope: project.target_location || 'unknown',
        actual_geo_scope: project.target_location || 'unknown',
        retrieved_at: timestamp,
        confidence: 'low',
        warning: 'Mock provider response contains no stored competitor POIs for this locality.',
      },
      rent_cache: {
        status: 'unavailable',
        provider: 'Stored rent cache',
        provenance: 'unavailable',
        freshness: 'unavailable',
        item_count: 0,
        error: 'No stored rent area matched this locality (mock).',
      },
      demand_trends: {
        status: 'unavailable',
        provider: 'Demand trend provider',
        provenance: 'unavailable',
        freshness: 'unavailable',
        item_count: 0,
        error: 'No in-scope demand trend is stored for this locality (mock).',
      },
      market_benchmarks: {
        status: 'unavailable',
        provider: 'Regional market benchmarks',
        provenance: 'unavailable',
        freshness: 'unavailable',
        item_count: 0,
        error: 'Benchmarks are not collected by the mock server.',
      },
      _snapshot: {
        snapshot_id: ids.snapshotId,
        snapshot_status: 'new',
        validation_status: 'partial',
        missing_data: MISSING_DATA,
        warnings: SNAPSHOT_WARNINGS,
        has_stale_data: false,
        activated_at: timestamp,
        expires_at: expiresAt,
      },
    },
    mock: true,
    mock_label: MOCK_LABEL,
  };

  const snapshot = {
    id: ids.snapshotId,
    project_id: project.id,
    owner_id: project.owner_id,
    collection_run_id: ids.collectionRunId,
    category: project.category,
    target_location: project.target_location || 'unknown',
    status: 'active',
    validation_status: 'partial',
    activated_at: timestamp,
    expires_at: expiresAt,
    freshness_summary: { live: 1, unavailable: 3 },
    missing_data: MISSING_DATA,
    warnings: SNAPSHOT_WARNINGS,
    has_stale_data: false,
    created_at: timestamp,
    mock: true,
  };

  const processingRun = {
    id: ids.processingRunId,
    project_id: project.id,
    collection_run_id: ids.collectionRunId,
    status: 'completed',
    quality_score: 62,
    data_completeness: 'partial',
    imputations_count: 0,
    deduplication_stats: { raw_count: 0, unique_count: 0, duplicates_removed: 0 },
    domain_completeness: {
      competitors: { available: false, item_count: 0, provenance: 'unavailable', quality_pct: 0, missing_fields: ['competitor_hours'] },
      regional_stats: { available: false, item_count: 0, provenance: 'unavailable', quality_pct: 0, missing_fields: ['population'] },
      trends: { available: false, item_count: 0, provenance: 'unavailable', quality_pct: 0, missing_fields: ['demand_trend'] },
      costs: { available: false, item_count: 0, provenance: 'unavailable', quality_pct: 0, missing_fields: ['rent_benchmark'] },
    },
    provenance_summary: {
      external_api_count: 0,
      synthetic_demo_count: 0,
      licensed_dataset_count: 0,
      manual_estimate_count: 0,
      primary_source: 'unavailable',
    },
    started_at: timestamp,
    completed_at: timestamp,
    created_at: timestamp,
    mock: true,
  };

  const features = {
    id: `feat-${project.id}-a${attemptNumber}`,
    project_id: project.id,
    processing_run_id: ids.processingRunId,
    competitors_count: 0,
    category_saturation: 0,
    competitor_density_per_km2: 0,
    avg_competitor_rating: null,
    rent_per_sqft: null,
    estimated_monthly_rent: null,
    budget_ratio: null,
    rent_to_budget_ratio: null,
    budget_to_setup_cost_ratio: null,
    demand_score: null,
    saturation_index: 0,
    avg_demand_index: null,
    trend_slope: null,
    trend_slope_score: null,
    population: null,
    internet_penetration_pct: null,
    ecommerce_growth_rate_pct: null,
    total_estimated_setup_cost: null,
    total_estimated_monthly_cost: null,
    total_estimated_annual_cost: null,
    user_budget: budget,
    currency,
    engineered_vector: {
      norm_competitors_density: 0,
      norm_category_saturation: null,
      norm_budget_ratio: null,
      norm_avg_demand: null,
      trend_slope_score: null,
      norm_internet_penetration: null,
      norm_ecommerce_growth: null,
      footprint_scale: 2,
      channel_type: 2,
    },
    feature_version: 'e2e-features-v1',
    created_at: timestamp,
    mock: true,
  };

  const feasibilityRun = {
    id: ids.runId,
    project_id: project.id,
    owner_id: project.owner_id,
    processing_run_id: ids.processingRunId,
    aggregation_run_id: ids.collectionRunId,
    aggregation_snapshot_id: ids.snapshotId,
    status: 'completed',
    score_value: profile.score,
    classification: profile.classification,
    scoring_mode: 'provisional_mcda',
    risk_level: profile.risk_level,
    report_version: attemptNumber,
    model_version: 'provisional-mcda-v1 (deterministic, non-ML)',
    threshold_version: 'mcda-thresholds-v1',
    disclaimer: 'Provisional deterministic MCDA index computed from available features only. Mocked E2E data.',
    evaluation_metrics: { status: 'not_applicable' },
    report_metadata: {
      aggregation_run_id: ids.collectionRunId,
      aggregation_snapshot_id: ids.snapshotId,
      snapshot_validation_status: 'partial',
      snapshot_activated_at: timestamp,
      snapshot_expires_at: expiresAt,
      snapshot_freshness_summary: { live: 1, unavailable: 3 },
      snapshot_missing_data: MISSING_DATA,
      snapshot_warnings: SNAPSHOT_WARNINGS,
      has_stale_data: false,
      generated_at: timestamp,
      mock: true,
    },
    created_at: timestamp,
    mock: true,
  };

  return { collectionRun, snapshot, processingRun, features, feasibilityRun };
}

/** Full RentMapPayload with no in-scope stored areas (honest empty overlay). */
export function buildRentMap(project) {
  const requested = {
    city: project.city || undefined,
    area: project.target_location || undefined,
    district: project.district || undefined,
    province: project.region || undefined,
    lat: project.lat != null ? Number(project.lat) : undefined,
    lng: project.lng != null ? Number(project.lng) : undefined,
  };
  const hasCoordinates = project.lat != null && project.lng != null;
  const radiusKm = Number(project.radius_km) > 0 ? Number(project.radius_km) : 10;
  return {
    projectGeography: {
      target_location: project.target_location || null,
      city: project.city || null,
      district: project.district || null,
      region: project.region || null,
      lat: project.lat != null ? Number(project.lat) : null,
      lng: project.lng != null ? Number(project.lng) : null,
      radius_km: radiusKm,
    },
    status: 'no_coverage',
    areas: [],
    aggregate: null,
    matchedRent: {
      status: 'unavailable',
      match_level: 'unavailable',
      requested_geography: requested,
      source_geography: null,
      currency: 'PKR',
      provenance: 'unavailable',
      freshness: 'unavailable',
      confidence: 'none',
      notes: 'No stored rent area matched this locality (mock). No unrelated city or province was substituted.',
    },
    summary: {
      status: 'no_coverage',
      areaCount: 0,
      invalidCoordinateCount: 0,
      invalidValueCount: 0,
      manualEstimateCount: 0,
      cachedCount: 0,
      licensedCount: 0,
      staleCount: 0,
      unavailableCount: 0,
      cityAggregateAvailable: false,
      hasProjectCoordinates: hasCoordinates,
      hasValidRadius: true,
      radiusKm,
      newestRetrievedAt: null,
      source: 'rent_cache',
    },
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

export function buildCompetitorPage(page = 1, limit = 50) {
  return {
    competitors: [],
    pagination: { page, limit, total: 0, total_pages: 0 },
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

/** AI advisory report with grounded, labelled, mocked bilingual content. */
export function buildAdvisoryReport({ id, project, run, attemptId, createdAt = isoAt() }) {
  const currency = project.budget_currency === 'USD' ? 'USD' : 'PKR';
  const budget = Number(project.budget_amount) || 0;
  const score = run ? Number(run.score_value) : null;
  const risk = run?.risk_level || 'moderate';
  return {
    id,
    project_id: project.id,
    owner_id: project.owner_id,
    attempt_id: attemptId || null,
    feasibility_report_id: run?.id || null,
    projects: {
      category: project.category,
      target_location: project.target_location,
      budget_currency: currency,
    },
    project_feasibility_runs: {
      id: run?.id || null,
      score_value: score,
      classification: run?.classification || 'moderate',
      scoring_mode: run?.scoring_mode || 'provisional_mcda',
      risk_level: risk,
    },
    budget_total: budget,
    budget_currency: currency,
    budget_allocations: {
      inventory: Math.round(budget * 0.45),
      marketing: Math.round(budget * 0.18),
      operations: Math.round(budget * 0.25),
      contingency: Math.round(budget * 0.12),
    },
    insights: {
      strengths: [
        {
          title: { en: 'Defined business category and locality', ur_roman: 'Category aur jagah wazeh hai' },
          description: {
            en: 'The project has a confirmed category and verified coordinates, so detailed data can be scoped to this exact locality.',
            ur_roman: 'Project ki category confirm ho chuki hai aur coordinates maujood hain, is liye data sirf isi ilaqe ke liye dekha ja sakta hai.',
          },
        },
      ],
      risks: [
        {
          title: { en: 'Stored market evidence is incomplete', ur_roman: 'Market data adhoora hai' },
          description: {
            en: 'Competitor hours, verified rent benchmarks and demand observations are missing from the snapshot; treat the provisional index as directional only.',
            ur_roman: 'Competitor hours, rent benchmark aur demand data snapshot mein nahi hain; provisional index ko sirf andaze ke tor par dekhein.',
          },
        },
      ],
      immediate_actions: [
        {
          title: { en: 'Validate rent and footfall on-site', ur_roman: 'Jagah par ja kar rent aur rush check karein' },
          description: {
            en: 'Collect written lease quotes and observe peak-hour footfall before committing capital.',
            ur_roman: 'Capital lagane se pehle lease quotes aur peak-hour rush ka jaiza lein.',
          },
        },
      ],
    },
    location_recommendations: {
      status: 'unavailable',
      reason: {
        en: 'No comparable stored rent or footfall evidence is available for this locality. Verify on-ground lease terms before committing capital.',
        ur_roman: 'Is ilaqe ke liye muqabla karne wala rent ya footfall data maujood nahi. Capital lagane se pehle ground par lease terms check karein.',
      },
    },
    metadata: {
      ai_summary: {
        en: `Mocked advisory summary: the confirmed ${project.category} project at ${project.target_location} shows a provisional MCDA index of ${score != null ? Math.round(score * 100) : 'N/A'}% (${run?.classification || 'moderate'}). This summary is generated by the E2E rule-based mock provider, not a live AI model, and must be treated as labelled sample output only.`,
        ur_roman: `Mocked advisory khulasa: ${project.target_location} par ${project.category} ka provisional MCDA index ${score != null ? Math.round(score * 100) : 'N/A'}% (${run?.classification || 'moderate'}) hai. Yeh khulasa E2E rule-based mock provider se bana hai, koi live AI model nahi.`,
      },
      ai_provider: {
        en: MOCK_LABEL,
        ur_roman: MOCK_LABEL,
      },
      ai_fallback: { en: true, ur_roman: true },
      risk_engine: {
        baselineRiskLevel: risk,
        combinedRiskLevel: risk,
        status: 'partial_evidence',
        flags: [
          {
            id: 'rent_burden',
            label: 'Rent burden',
            status: 'unknown',
            value: null,
            threshold: 0.25,
            reason: 'Verified rent benchmarks are unavailable for this locality (mock).',
            urRomanReason: 'Is ilaqe ke liye verified rent benchmark maujood nahi (mock).',
          },
          {
            id: 'budget_runway',
            label: 'Budget runway',
            status: 'not_triggered',
            value: 0.42,
            threshold: 0.5,
            reason: 'Declared budget covers the indicative first-year allocation in the mock snapshot.',
            urRomanReason: 'Mock snapshot ke mutabiq budget pehle saal ke andaze ko cover karta hai.',
          },
        ],
        triggeredFlags: [],
        unknownFlags: ['rent_burden'],
        disclaimer: 'Rule-based risk evaluation over stored snapshot evidence only; mocked test double.',
      },
      action_matrix: [
        {
          id: 'action-1',
          title: { en: 'Verify lease terms on-site', ur_roman: 'Lease terms ground par verify karein' },
          description: {
            en: 'Obtain written rent quotes for two or three comparable premises in the target locality.',
            ur_roman: 'Target ilaqe mein do teen muqabla premises ke written rent quotes lein.',
          },
          priority: 'High',
          impact: 'High',
          effort: 'Medium',
          relatedRisk: 'rent_burden',
          riskStatus: 'unknown',
          status: 'open',
          completedAt: null,
        },
        {
          id: 'action-2',
          title: { en: 'Re-run aggregation after supplier quotes', ur_roman: 'Supplier quotes ke baad aggregation dobara chalayein' },
          description: {
            en: 'Refresh the snapshot once verified cost inputs are available so the detailed report covers all domains.',
            ur_roman: 'Verified cost inputs milne par snapshot refresh karein taake detailed report tamam domains cover kare.',
          },
          priority: 'Med',
          impact: 'Medium',
          effort: 'Low',
          relatedRisk: 'budget_runway',
          riskStatus: 'not_triggered',
          status: 'open',
          completedAt: null,
        },
      ],
      generated_from_mode: run?.scoring_mode || 'provisional_mcda',
      mock: true,
      mock_label: MOCK_LABEL,
    },
    mock: true,
    mock_label: MOCK_LABEL,
    created_at: createdAt,
  };
}

export function buildSimulation({ budgetAmount, currency, baseScore }) {
  const amount = Number(budgetAmount) || 0;
  const base = Number.isFinite(Number(baseScore)) ? Number(baseScore) : 0.64;
  const delta = amount >= 1500000 ? 0.03 : -0.02;
  const score = Math.max(0, Math.min(1, Number((base + delta).toFixed(4))));
  return {
    score,
    riskLevel: amount >= 1500000 ? 'moderate' : 'high',
    classification: score >= 0.65 ? 'promising' : 'moderate',
    budgetRatio: Number((amount / 3600000).toFixed(4)),
    rentToBudgetRatio: null,
    deltas: { score: delta, riskLevel: amount >= 1500000 ? 'unchanged' : 'elevated' },
    disclaimers: [
      'Mocked stored-data simulation for E2E verification only; it does not mutate the original report and is not financial advice.',
    ],
    scoringMode: 'provisional_mcda',
    currency: currency || 'PKR',
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

export function buildAttemptDetail({ projectId, attempt, resources, snapshot }) {
  return {
    project_id: projectId,
    attempt,
    resources: {
      preliminary: resources.preliminary || null,
      aggregation_snapshot: resources.snapshot || null,
      collection_run: resources.collectionRun || null,
      processing_run: resources.processingRun || null,
      feasibility_report: resources.feasibilityRun || null,
      advisory_report: resources.advisoryReport || null,
    },
    disclosures: {
      freshness: snapshot
        ? {
            snapshot_freshness_summary: snapshot.freshness_summary,
            snapshot_scope_key: `${projectId}:${snapshot.category || ''}:${snapshot.target_location || ''}`,
            snapshot_activated_at: snapshot.activated_at,
            snapshot_expires_at: snapshot.expires_at,
            mock: true,
          }
        : {},
      missing_data: Array.isArray(attempt.missing_data) ? attempt.missing_data : [],
      stale: Boolean(attempt.has_stale_data),
      provenance: snapshot
        ? {
            primary_source: 'mock_test_double',
            snapshot_id: snapshot.id,
            collection_run_id: snapshot.collection_run_id,
            label: MOCK_LABEL,
          }
        : {},
      snapshot_validation_status: snapshot?.validation_status ?? null,
      snapshot_expires_at: snapshot?.expires_at ?? null,
    },
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

const COMPARISON_FIELDS = [
  'attempt_number',
  'status',
  'category',
  'target_location',
  'budget_amount',
  'budget_currency',
  'preliminary_score',
  'detailed_score',
  'classification',
  'scoring_mode',
  'risk_level',
  'report_version',
  'created_at',
  'completed_at',
];

/** Builds the attempt comparison contract used by the Attempts history page. */
export function buildComparison({ projectId, selectedAttempts, generatedAt = isoAt() }) {
  const rows = selectedAttempts.map((attempt) => ({
    id: attempt.id,
    attempt_number: attempt.attempt_number,
    status: attempt.status,
    created_at: attempt.created_at ?? null,
    completed_at: attempt.completed_at ?? null,
    links: {
      self: `/projects/${projectId}/attempts/${attempt.id}`,
      report: attempt.feasibility_report_id
        ? `/projects/${projectId}/attempts/${attempt.id}`
        : null,
    },
    values: Object.fromEntries(COMPARISON_FIELDS.map((field) => [field, attempt[field] ?? null])),
  }));

  const fields = COMPARISON_FIELDS.map((field) => {
    const distinct = new Set(
      rows
        .map((row) => row.values[field])
        .filter((value) => value !== null && value !== undefined && value !== '')
        .map((value) => JSON.stringify(value)),
    );
    return { field, differs: distinct.size > 1 };
  });

  return {
    project_id: projectId,
    comparison: {
      attempt_count: rows.length,
      attempts: rows,
      fields,
      differing_fields: fields.filter((entry) => entry.differs).map((entry) => entry.field),
      generated_at: generatedAt,
    },
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

/** Builds the downloadable/printable report export body served by the mock. */
export function buildExportFile({ kind, format, project, attempt, preliminary, run, advisory, generatedAt = isoAt() }) {
  const base = `${slugify(project.title || 'project')}_${kind}_report`;
  const reportLabel = kind === 'preliminary' ? 'PRELIMINARY' : 'DETAILED';
  const payload = {
    mock: true,
    mock_label: MOCK_LABEL,
    export_version: 'e2e-mock-export-v1',
    report_kind: kind,
    report_label: reportLabel,
    generated_at: generatedAt,
    project: {
      id: project.id,
      title: project.title,
      category: project.category,
      target_location: project.target_location,
      status: project.status,
    },
    attempt: attempt
      ? {
          id: attempt.id,
          attempt_number: attempt.attempt_number,
          status: attempt.status,
          report_version: attempt.report_version ?? null,
        }
      : null,
    report: kind === 'preliminary' ? preliminary : run,
    advisory: advisory ?? null,
    disclosures: {
      mock: true,
      note: 'Generated by the E2E mock server test double; not real feasibility evidence.',
    },
  };

  if (format === 'json') {
    return {
      filename: `${base}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(payload, null, 2),
    };
  }

  if (format === 'csv') {
    const rows = [['Section', 'Field', 'Value']];
    const pushSection = (section, obj) => {
      for (const [key, value] of Object.entries(obj || {})) {
        const serialized = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
        rows.push([section, key, serialized]);
      }
    };
    pushSection('project', payload.project);
    pushSection('attempt', payload.attempt || {});
    if (kind === 'preliminary') {
      pushSection('report', {
        report_label: reportLabel,
        id: preliminary?.id,
        label: preliminary?.label,
        score: preliminary?.score,
        score_kind: preliminary?.score_kind,
        assessment_version: preliminary?.assessment_version,
      });
    } else {
      pushSection('report', {
        report_label: reportLabel,
        id: run?.id,
        score_value: run?.score_value,
        classification: run?.classification,
        scoring_mode: run?.scoring_mode,
        risk_level: run?.risk_level,
        report_version: run?.report_version,
      });
    }
    rows.push(['export', 'mock', 'true']);
    const csv = `\uFEFF${rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\r\n')}\r\n`;
    return { filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: csv };
  }

  const summaryRows = kind === 'preliminary'
    ? [
        ['Report label', reportLabel],
        ['PRELIMINARY score (input readiness, not market-validated)', preliminary?.score ?? 'N/A'],
        ['Assessment version', preliminary?.assessment_version ?? 'N/A'],
      ]
    : [
        ['Report label', reportLabel],
        ['Provisional MCDA score', run?.score_value ?? 'N/A'],
        ['Classification', run?.classification ?? 'N/A'],
        ['Scoring mode', run?.scoring_mode ?? 'N/A'],
        ['Report version', run?.report_version ?? 'N/A'],
      ];
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(reportLabel)} Feasibility Report — ${escapeHtml(project.title || 'Project')}</title>
<style>body{font-family:Arial,sans-serif;margin:2rem;color:#111}h1{font-size:1.4rem}table{border-collapse:collapse;width:100%;margin-top:1rem}td,th{border:1px solid #ccc;padding:.5rem;text-align:left;font-size:.9rem}</style>
</head>
<body data-mock-report="true">
<h1>${escapeHtml(reportLabel)} Feasibility Report</h1>
<p><strong>${escapeHtml(MOCK_LABEL)}</strong> — mocked E2E print preview.</p>
<p>Project: ${escapeHtml(project.title || 'Untitled project')} · Category: ${escapeHtml(project.category || 'N/A')} · Locality: ${escapeHtml(project.target_location || 'N/A')}</p>
<table>
<tbody>
${summaryRows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('\n')}
<tr><th>Generated at</th><td>${escapeHtml(generatedAt)}</td></tr>
</tbody>
</table>
</body>
</html>`;
  return { filename: `${base}.html`, contentType: 'text/html; charset=utf-8', body: html };
}

function attemptSummary(attempt) {
  const missing = Array.isArray(attempt.missing_data) ? attempt.missing_data : [];
  return {
    id: attempt.id,
    project_id: attempt.project_id,
    attempt_number: attempt.attempt_number ?? null,
    status: attempt.status,
    analysis_version: attempt.analysis_version ?? null,
    category: attempt.category ?? null,
    target_location: attempt.target_location ?? null,
    city: attempt.city ?? null,
    created_at: attempt.created_at ?? null,
    confirmed_at: attempt.confirmed_at ?? null,
    submitted_at: attempt.submitted_at ?? null,
    completed_at: attempt.completed_at ?? null,
    failed_at: attempt.failed_at ?? null,
    failure_reason: attempt.failure_reason ?? null,
    report_version: attempt.report_version ?? null,
    preliminary_score: attempt.preliminary_score ?? null,
    preliminary_label: attempt.preliminary_label ?? null,
    detailed_score: attempt.detailed_score ?? null,
    classification: attempt.classification ?? null,
    scoring_mode: attempt.scoring_mode ?? null,
    risk_level: attempt.risk_level ?? null,
    has_stale_data: Boolean(attempt.has_stale_data),
    missing_data_count: missing.length,
    missing_data_items: missing,
    has_preliminary: Boolean(attempt.preliminary_assessment_id || attempt.preliminary_result || attempt.preliminary_label),
    has_detailed: Boolean(attempt.feasibility_report_id || attempt.detailed_result),
    has_advisory: Boolean(attempt.advisory_report_id),
  };
}

/** Aggregates scoped projects/attempts into the DashboardMetrics contract. */
export function buildDashboardMetrics({ scope, generatedAt = isoAt(), projects, attemptsByProject, advisoryProjectIds }) {
  const projectSummaries = [];
  const projectsByStatus = {};
  const attemptsByStatus = {};
  const missingItemSet = new Set();
  let totalAttempts = 0;
  let projectsWithAttempts = 0;
  let projectsWithFailedAttempts = 0;
  let projectsWithStaleData = 0;
  let projectsWithMissingData = 0;
  let projectsAwaitingConfirmation = 0;
  let staleAttempts = 0;
  let attemptsWithMissingData = 0;
  let preliminaryReports = 0;
  let detailedReports = 0;
  let advisoryReports = 0;

  for (const project of projects) {
    const attempts = [...(attemptsByProject.get(project.id) || [])].sort(
      (a, b) => (b.attempt_number || 0) - (a.attempt_number || 0),
    );
    const latest = attempts[0] || null;
    const summaries = attempts.map(attemptSummary);
    const hasAdvisory = Boolean(advisoryProjectIds?.has(project.id)) || attempts.some((a) => Boolean(a.advisory_report_id));
    const hasPreliminaryReport = Boolean(
      project.preliminary_assessment_id || attempts.some((a) => Boolean(a.preliminary_assessment_id)),
    );
    const hasDetailedReport = attempts.some((a) => a.status === 'completed' && Boolean(a.feasibility_report_id));
    const hasStale = attempts.some((a) => Boolean(a.has_stale_data));
    const missingCount = latest ? (Array.isArray(latest.missing_data) ? latest.missing_data.length : 0) : 0;

    const reasons = [];
    if (attempts.length === 0) {
      if (project.status === 'preliminary_ready' || project.status === 'submitted') reasons.push('awaiting_confirmation');
      else if (project.status !== 'draft') reasons.push('no_attempt_linked');
    }
    if (project.status === 'preliminary_ready' || latest?.status === 'preliminary_ready') reasons.push('awaiting_confirmation');
    if (attempts.some((a) => a.status === 'failed')) reasons.push('failed_attempt');
    if (hasStale) reasons.push('stale_snapshot');
    if (missingCount > 0) reasons.push('missing_data');
    if (project.status === 'completed' && !hasDetailedReport) reasons.push('detailed_report_missing');
    const uniqueReasons = Array.from(new Set(reasons));

    projectsByStatus[project.status] = (projectsByStatus[project.status] || 0) + 1;
    totalAttempts += attempts.length;
    if (attempts.length > 0) projectsWithAttempts += 1;
    if (attempts.some((a) => a.status === 'failed')) projectsWithFailedAttempts += 1;
    if (hasStale) projectsWithStaleData += 1;
    if (missingCount > 0) projectsWithMissingData += 1;
    if (uniqueReasons.includes('awaiting_confirmation')) projectsAwaitingConfirmation += 1;
    if (hasPreliminaryReport) preliminaryReports += 1;
    if (hasDetailedReport) detailedReports += 1;
    if (hasAdvisory) advisoryReports += 1;

    for (const attempt of attempts) {
      attemptsByStatus[attempt.status] = (attemptsByStatus[attempt.status] || 0) + 1;
      if (attempt.has_stale_data) staleAttempts += 1;
      const missing = Array.isArray(attempt.missing_data) ? attempt.missing_data : [];
      if (missing.length > 0) attemptsWithMissingData += 1;
      for (const item of missing) missingItemSet.add(typeof item === 'string' ? item : JSON.stringify(item));
    }

    projectSummaries.push({
      id: project.id,
      owner_id: project.owner_id ?? null,
      title: project.title ?? null,
      category: project.category ?? null,
      custom_category: project.custom_category ?? null,
      target_location: project.target_location ?? null,
      city: project.city ?? null,
      district: project.district ?? null,
      region: project.region ?? null,
      status: project.status,
      created_at: project.created_at ?? null,
      updated_at: project.updated_at ?? null,
      submitted_at: project.submitted_at ?? null,
      attempt_count: attempts.length,
      latest_attempt: summaries[0] || null,
      has_preliminary_report: hasPreliminaryReport,
      has_detailed_report: hasDetailedReport,
      has_advisory_report: hasAdvisory,
      has_stale_data: hasStale,
      missing_data_count: missingCount,
      needs_attention: uniqueReasons.length > 0,
      attention_reasons: uniqueReasons,
    });
  }

  projectSummaries.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  return {
    version: 'e2e-mock-v1',
    scope,
    generated_at: generatedAt,
    attempts_unavailable: false,
    totals: {
      projects: projects.length,
      projects_by_status: projectsByStatus,
      attempts: totalAttempts,
      attempts_by_status: attemptsByStatus,
      projects_with_attempts: projectsWithAttempts,
      projects_without_attempts: projects.length - projectsWithAttempts,
      projects_needing_attention: projectSummaries.filter((p) => p.needs_attention).length,
      projects_awaiting_confirmation: projectsAwaitingConfirmation,
      projects_with_failed_attempts: projectsWithFailedAttempts,
      projects_with_stale_data: projectsWithStaleData,
      projects_with_missing_data: projectsWithMissingData,
      stale_attempts: staleAttempts,
      attempts_with_missing_data: attemptsWithMissingData,
      unique_missing_data_items: missingItemSet.size,
      preliminary_reports_available: preliminaryReports,
      detailed_reports_available: detailedReports,
      advisory_reports_available: advisoryReports,
    },
    projects: projectSummaries,
    disclosures: {
      attempts_unavailable: false,
      freshness_note: 'Mock freshness summary: snapshots are labelled live/unavailable by the E2E test double.',
      missing_data_note: 'Missing domains are disclosed per attempt and never imputed.',
      scope_note:
        scope === 'admin'
          ? 'Admin scope (mock): all entrepreneur projects are listed for inspection.'
          : 'Owner scope (mock): only your own projects are listed.',
      attempts_unavailable_note: null,
      mock: true,
      mock_label: MOCK_LABEL,
    },
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

/** Storefront ownership error text shared by the mock and the E2E assertions. */
export const STOREFRONT_CONFLICT_MESSAGE =
  'You already own a storefront. Only one independent storefront per entrepreneur is allowed; edit your existing storefront instead of creating a second one.';

export const STOREFRONT_INELIGIBLE_MESSAGE =
  'Storefront cannot be provisioned until the project has been confirmed and submitted for feasibility analysis. Draft and preliminary projects are not eligible.';

export function buildStore({ id, project, createdAt = isoAt() }) {
  const slug = `${slugify(project.title || 'store')}-${id}`;
  return {
    id,
    owner_id: project.owner_id,
    project_id: project.id,
    name: project.title || 'My Storefront',
    slug,
    status: 'draft',
    is_published: false,
    currency: project.budget_currency === 'USD' ? 'USD' : 'PKR',
    theme_config: {},
    theme_config_version: 0,
    seo_config: {},
    created_at: createdAt,
    updated_at: createdAt,
    mock: true,
    mock_label: MOCK_LABEL,
  };
}
