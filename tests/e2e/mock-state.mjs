/**
 * E2E mock server state + domain helpers (mocked test double).
 *
 * Holds synthetic users, sessions, projects, immutable feasibility attempts,
 * pipeline artifacts, preliminary assessments, advisory reports and stores.
 * All state is in-memory and reset through POST /__mock/reset between tests.
 *
 * This file is test-only and never imported by application code.
 */
import { randomUUID } from 'node:crypto';
import {
  MOCK_LABEL,
  MISSING_DATA,
  buildPipelineArtifacts,
  buildPreliminary,
  buildStore,
  isoAt,
} from './mock-builders.mjs';

/** Allowed project input fields accepted from wizard / API payloads. */
const PROJECT_INPUT_KEYS = [
  'title',
  'category',
  'custom_category',
  'product_description',
  'target_location',
  'region',
  'district',
  'city',
  'country',
  'lat',
  'lng',
  'radius_km',
  'budget_amount',
  'budget_currency',
  'business_scale',
  'business_model',
  'storefront_footprint',
  'target_audience',
  'product_types',
  'current_step',
  'product_file_url',
  'product_file_name',
];

const NUMERIC_PROJECT_KEYS = new Set([
  'lat',
  'lng',
  'radius_km',
  'budget_amount',
  'current_step',
]);

export function createState() {
  return {
    users: new Map(),
    usersByEmail: new Map(),
    tokens: new Map(),
    refreshTokens: new Map(),
    projects: new Map(),
    attempts: new Map(),
    resources: new Map(),
    preliminaries: new Map(),
    advisories: new Map(),
    stores: new Map(),
    storeByOwner: new Map(),
    counters: { usr: 0, prj: 0, att: 0, store: 0, adv: 0 },
  };
}

export const state = createState();

export function resetState() {
  for (const value of Object.values(state)) {
    if (value instanceof Map) value.clear();
  }
  state.counters = { usr: 0, prj: 0, att: 0, store: 0, adv: 0 };
}

export function nextId(prefix) {
  state.counters[prefix] = (state.counters[prefix] || 0) + 1;
  return `${prefix}-${state.counters[prefix]}`;
}

// ---------------------------------------------------------------------------
// Users + sessions (mock Supabase auth identities)
// ---------------------------------------------------------------------------

export function createUser({ email, password, full_name = '', role = 'owner' }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const user = {
    id: nextId('usr'),
    email: normalizedEmail,
    password: String(password || ''),
    full_name: String(full_name || ''),
    role,
    must_change_password: false,
    created_at: isoAt(),
  };
  state.users.set(user.id, user);
  state.usersByEmail.set(normalizedEmail, user.id);
  return user;
}

export function findUserByEmail(email) {
  const id = state.usersByEmail.get(String(email || '').trim().toLowerCase());
  return id ? state.users.get(id) || null : null;
}

export function toProfile(user) {
  return {
    id: user.id,
    role: user.role,
    must_change_password: Boolean(user.must_change_password),
    full_name: user.full_name,
    email: user.email,
    created_at: user.created_at,
  };
}

export function toAuthUser(user) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    email_confirmed_at: user.created_at,
    phone: '',
    confirmed_at: user.created_at,
    last_sign_in_at: isoAt(),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { full_name: user.full_name || '' },
    identities: [
      {
        identity_id: user.id,
        id: user.id,
        user_id: user.id,
        identity_data: {
          email: user.email,
          email_verified: true,
          phone_verified: false,
          sub: user.id,
        },
        provider: 'email',
        last_sign_in_at: user.created_at,
        created_at: user.created_at,
        updated_at: user.created_at,
        email: user.email,
      },
    ],
    created_at: user.created_at,
    updated_at: user.created_at,
    is_anonymous: false,
  };
}

export function issueSession(user) {
  const accessToken = `e2e-access-${randomUUID()}`;
  const refreshToken = `e2e-refresh-${randomUUID()}`;
  state.tokens.set(accessToken, user.id);
  state.refreshTokens.set(refreshToken, user.id);
  const expiresIn = 36000;
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    refresh_token: refreshToken,
    user: toAuthUser(user),
  };
}

export function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

export function resolveUserFromRequest(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const userId = state.tokens.get(token);
  return userId ? state.users.get(userId) || null : null;
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

function applyProjectPayload(project, payload) {
  if (!payload || typeof payload !== 'object') return;
  for (const key of PROJECT_INPUT_KEYS) {
    if (!Object.hasOwn(payload, key)) continue;
    const value = payload[key];
    if (value === undefined) continue;
    if (NUMERIC_PROJECT_KEYS.has(key)) {
      if (value === null || value === '') {
        project[key] = key === 'current_step' ? project[key] : null;
      } else {
        const parsed = Number(value);
        project[key] = Number.isFinite(parsed) ? parsed : project[key];
      }
    } else {
      project[key] = value;
    }
  }
}

export function createProject(ownerId, payload = {}) {
  const now = isoAt();
  const project = {
    id: nextId('prj'),
    owner_id: ownerId,
    title: 'Untitled business idea',
    category: null,
    custom_category: null,
    product_description: null,
    target_location: null,
    region: null,
    district: null,
    city: null,
    country: 'Pakistan',
    lat: null,
    lng: null,
    radius_km: 10,
    budget_amount: 0,
    budget_currency: 'PKR',
    business_scale: 'small',
    business_model: 'hybrid',
    storefront_footprint: 'boutique',
    target_audience: null,
    product_types: null,
    current_step: 1,
    status: 'draft',
    product_file_url: null,
    product_file_name: null,
    preliminary_assessment_id: null,
    preliminary_confirmed_at: null,
    preliminary_confirmed_category: null,
    confirmed_category: null,
    submitted_at: null,
    created_at: now,
    updated_at: now,
  };
  applyProjectPayload(project, payload);
  state.projects.set(project.id, project);
  state.attempts.set(project.id, []);
  return project;
}

export function updateProject(project, payload = {}) {
  applyProjectPayload(project, payload);
  project.updated_at = isoAt();
  return project;
}

export function listProjectsForUser(user) {
  const all = [...state.projects.values()];
  if (user.role === 'admin') return all;
  return all.filter((project) => project.owner_id === user.id);
}

// ---------------------------------------------------------------------------
// Attempts + pipeline resources
// ---------------------------------------------------------------------------

export function resourcesKey(projectId, attemptId) {
  return `${projectId}:${attemptId}`;
}

export function getAttempts(projectId) {
  return state.attempts.get(projectId) || [];
}

export function findAttempt(projectId, attemptId) {
  return getAttempts(projectId).find((attempt) => attempt.id === attemptId) || null;
}

export function primaryAttempt(projectId) {
  const attempts = getAttempts(projectId);
  if (attempts.length === 0) return null;
  return attempts.find((attempt) => attempt.attempt_number === 1) || attempts[0];
}

export function getResources(projectId, attemptId) {
  return state.resources.get(resourcesKey(projectId, attemptId)) || null;
}

export function primaryResources(projectId) {
  const attempt = primaryAttempt(projectId);
  return attempt ? getResources(projectId, attempt.id) : null;
}

function buildAttemptSnapshot(project, attemptNumber, status, at) {
  const budget = Number(project.budget_amount) || 0;
  const currency = project.budget_currency === 'USD' ? 'USD' : 'PKR';
  return {
    id: nextId('att'),
    project_id: project.id,
    owner_id: project.owner_id,
    attempt_number: attemptNumber,
    status,
    analysis_version: 'attempt-analysis-v1',
    title: project.title,
    category: project.category,
    custom_category: project.custom_category,
    idea_description: project.product_description,
    target_location: project.target_location,
    city: project.city,
    district: project.district,
    region: project.region,
    country: project.country || 'Pakistan',
    lat: project.lat,
    lng: project.lng,
    radius_km: project.radius_km,
    budget_amount: budget,
    budget_currency: currency,
    budget_pkr: currency === 'USD' ? Math.round(budget * 278) : budget,
    business_model: project.business_model,
    business_scale: project.business_scale,
    storefront_footprint: project.storefront_footprint,
    target_audience: project.target_audience ?? null,
    product_types: project.product_types ?? null,
    inputs: {
      target_location: project.target_location,
      city: project.city,
      district: project.district,
      region: project.region,
      lat: project.lat,
      lng: project.lng,
      radius_km: project.radius_km,
      budget_amount: budget,
      budget_currency: currency,
      business_model: project.business_model,
      business_scale: project.business_scale,
      storefront_footprint: project.storefront_footprint,
      product_description: project.product_description,
      mock: true,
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
    preliminary_label: null,
    detailed_result: null,
    preliminary_score: null,
    detailed_score: null,
    classification: null,
    scoring_mode: null,
    risk_level: null,
    risks_and_recommendations: null,
    report_version_refs: null,
    provenance: null,
    freshness: null,
    missing_data: [],
    has_stale_data: false,
    failure_reason: null,
    confirmed_category: null,
    confirmed_at: null,
    submitted_at: null,
    completed_at: null,
    failed_at: null,
    created_at: at,
    updated_at: at,
  };
}

export function createAttempt(project, status = 'draft', at = isoAt()) {
  const list = getAttempts(project.id);
  const attemptNumber = list.reduce((max, item) => Math.max(max, item.attempt_number || 0), 0) + 1;
  const attempt = buildAttemptSnapshot(project, attemptNumber, status, at);
  list.push(attempt);
  state.attempts.set(project.id, list);
  return attempt;
}

export function ensurePreliminary(project, attempt) {
  const key = resourcesKey(project.id, attempt.id);
  const existing = state.resources.get(key) || {};
  if (existing.preliminary) return existing.preliminary;
  const preliminary = buildPreliminary({
    id: `prelim-${attempt.id}`,
    project: { ...attempt, id: project.id },
    attemptNumber: attempt.attempt_number,
    createdAt: isoAt(),
  });
  state.resources.set(key, { ...existing, preliminary });
  if (attempt.attempt_number === 1) state.preliminaries.set(project.id, preliminary);
  return preliminary;
}

export function markAttemptPreliminaryReady(project, attempt) {
  const preliminary = ensurePreliminary(project, attempt);
  const now = isoAt();
  attempt.status = 'preliminary_ready';
  attempt.preliminary_assessment_id = preliminary.id;
  attempt.preliminary_score = preliminary.score;
  attempt.preliminary_result = preliminary;
  attempt.preliminary_label = 'PRELIMINARY';
  attempt.submitted_at = attempt.submitted_at || now;
  attempt.updated_at = now;
  if (attempt.attempt_number === 1) {
    project.preliminary_assessment_id = preliminary.id;
  }
  return preliminary;
}

export function confirmAttempt(project, attempt, confirmedCategory) {
  const key = resourcesKey(project.id, attempt.id);
  const existing = state.resources.get(key) || {};
  if (attempt.status === 'completed' && existing.feasibilityRun) return existing;

  const now = isoAt();
  const expiresAt = isoAt(7 * 24 * 60 * 60 * 1000);
  const attemptProject = { ...attempt, id: project.id, owner_id: project.owner_id };
  const { collectionRun, snapshot, processingRun, features, feasibilityRun } =
    buildPipelineArtifacts({
      project: attemptProject,
      attemptNumber: attempt.attempt_number,
      timestamp: now,
      expiresAt,
      ids: {
        collectionRunId: `col-${attempt.id}`,
        snapshotId: `snap-${attempt.id}`,
        processingRunId: `proc-${attempt.id}`,
        runId: `run-${attempt.id}`,
      },
    });

  attempt.status = 'completed';
  attempt.confirmed_category = confirmedCategory;
  attempt.confirmed_at = now;
  attempt.completed_at = now;
  attempt.aggregation_run_id = collectionRun.id;
  attempt.aggregation_snapshot_id = snapshot.id;
  attempt.processing_run_id = processingRun.id;
  attempt.feasibility_report_id = feasibilityRun.id;
  attempt.report_version = attempt.attempt_number;
  attempt.detailed_score = feasibilityRun.score_value;
  attempt.classification = feasibilityRun.classification;
  attempt.scoring_mode = feasibilityRun.scoring_mode;
  attempt.risk_level = feasibilityRun.risk_level;
  attempt.detailed_result = feasibilityRun;
  attempt.missing_data = [...MISSING_DATA];
  attempt.has_stale_data = false;
  attempt.freshness = {
    snapshot_freshness_summary: snapshot.freshness_summary,
    snapshot_activated_at: snapshot.activated_at,
    snapshot_expires_at: snapshot.expires_at,
    has_stale_data: false,
    mock: true,
  };
  attempt.provenance = {
    primary_source: 'mock_test_double',
    snapshot_id: snapshot.id,
    collection_run_id: collectionRun.id,
    label: MOCK_LABEL,
    mock: true,
  };
  attempt.report_version_refs = {
    preliminary_assessment_id: attempt.preliminary_assessment_id,
    preliminary_version: 'preliminary-v1',
    aggregation_run_id: collectionRun.id,
    aggregation_snapshot_id: snapshot.id,
    processing_run_id: processingRun.id,
    feasibility_report_id: feasibilityRun.id,
    report_version: attempt.report_version,
    mock: true,
  };
  attempt.risks_and_recommendations = {
    risks: [
      {
        id: 'rent_burden',
        status: 'unknown',
        note: 'Verified rent evidence is unavailable for this locality (mock).',
      },
    ],
    recommendations: [
      'Verify on-ground lease terms and supplier quotes before committing capital.',
    ],
    mock: true,
  };
  attempt.updated_at = now;

  const nextResources = {
    ...existing,
    snapshot,
    collectionRun,
    processingRun,
    feasibilityRun,
    features,
    advisoryReport: existing.advisoryReport || null,
  };
  state.resources.set(key, nextResources);
  return nextResources;
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

export function createStoreForProject(project) {
  const store = buildStore({ id: nextId('store'), project, createdAt: isoAt() });
  state.stores.set(project.id, store);
  state.storeByOwner.set(project.owner_id, project.id);
  return store;
}

export function findStoreById(storeId) {
  for (const store of state.stores.values()) {
    if (store.id === storeId) return store;
  }
  return null;
}
