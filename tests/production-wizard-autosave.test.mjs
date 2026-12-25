/**
 * Production bug fix regression suite — wizard draft autosave, API routing,
 * Supabase persistence and preliminary submission.
 *
 * Run with: node --test tests/production-wizard-autosave.test.mjs
 *
 * Behavioural tests import the real TypeScript modules (autosave helpers,
 * backend API error mapper, frontend API client, same-origin API proxy route)
 * through Node's built-in type stripping + tests/helpers/ts-loader.mjs.
 * Supabase/fetch are mocked in-process; no live production data is touched.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import './helpers/ts-loader.mjs';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const urlFor = (rel) => pathToFileURL(path.join(root, rel)).href;

function assertIncludes(haystack, needle, message) {
  assert.ok(
    haystack.includes(needle),
    `${message || 'Expected source to include'}: ${JSON.stringify(needle)}`
  );
}

function assertNotIncludes(haystack, needle, message) {
  assert.ok(
    !haystack.includes(needle),
    `${message || 'Expected source NOT to include'}: ${JSON.stringify(needle)}`
  );
}

const autosave = await import(urlFor('apps/frontend/src/lib/wizard/autosave.ts'));
const {
  AUTOSAVE_DEBOUNCE_MS,
  AUTOSAVE_MAX_RETRIES,
  AUTOSAVE_RETRY_DELAYS_MS,
  AUTOSAVE_MAX_RETRY_DELAY_MS,
  DRAFT_BACKUP_STORAGE_PREFIX,
  buildDraftPayload,
  buildLocalDraftBackup,
  classifySaveException,
  classifySaveResponseError,
  clearLocalDraftBackup,
  computeDraftFingerprint,
  createIdempotencyKey,
  draftBackupKey,
  DraftSaveQueue,
  getBrowserStorage,
  hasMeaningfulDraftData,
  isRetryableStatus,
  nextRetryDelayMs,
  readApiResponseJson,
  readLocalDraftBackup,
  writeLocalDraftBackup,
} = autosave;

const errorsHelper = await import(urlFor('apps/backend/src/lib/api/errors.ts'));
const { apiError, readJsonBody, supabaseErrorToHttp, handleRouteError } = errorsHelper;

const apiClient = await import(urlFor('apps/frontend/src/lib/api/client.ts'));
const { ApiError, apiFetch } = apiClient;

function makeStorage({ throwing = false } = {}) {
  const map = new Map();
  return {
    _map: map,
    getItem(key) {
      if (throwing) throw new Error('storage disabled');
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (throwing) throw new Error('quota exceeded');
      map.set(key, String(value));
    },
    removeItem(key) {
      if (throwing) throw new Error('storage disabled');
      map.delete(key);
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Static source / contract checks                                            */
/* -------------------------------------------------------------------------- */

test('API route files exist for project create/list/update/submit and the frontend proxy', () => {
  for (const rel of [
    'apps/backend/src/app/api/projects/route.ts',
    'apps/backend/src/app/api/projects/[id]/route.ts',
    'apps/backend/src/app/api/projects/[id]/submit/route.ts',
    'apps/frontend/src/app/api/[...path]/route.ts',
    'apps/backend/src/lib/api/errors.ts',
    'apps/frontend/src/lib/wizard/autosave.ts',
  ]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} must exist`);
  }

  const collection = read('apps/backend/src/app/api/projects/route.ts');
  assertIncludes(collection, 'export async function GET(', 'projects collection GET');
  assertIncludes(collection, 'export async function POST(', 'projects collection POST');

  const item = read('apps/backend/src/app/api/projects/[id]/route.ts');
  assertIncludes(item, 'export async function GET(', 'project GET');
  assertIncludes(item, 'export async function PATCH(', 'project PATCH');
  assertIncludes(item, 'export async function DELETE(', 'project DELETE');

  const submit = read('apps/backend/src/app/api/projects/[id]/submit/route.ts');
  assertIncludes(submit, 'export async function POST(', 'submit POST');

  const proxy = read('apps/frontend/src/app/api/[...path]/route.ts');
  for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']) {
    assertIncludes(proxy, `export async function ${method}(`, `proxy must export ${method}`);
  }
  assertIncludes(proxy, "export const dynamic = 'force-dynamic'");
  assertIncludes(proxy, "'authorization'");
  assertIncludes(proxy, "'idempotency-key'");
  assertIncludes(proxy, 'status: upstream.status');
  assertNotIncludes(proxy, 'SERVICE_ROLE', 'proxy must never reference service-role keys');
  assertNotIncludes(proxy, 'service_role', 'proxy must never reference service-role keys');
});

test('POST /api/projects enforces auth, validates input, derives owner_id and supports idempotency', () => {
  const src = read('apps/backend/src/app/api/projects/route.ts');
  assertIncludes(src, "if (authError || !user)");
  assertIncludes(src, "'Unauthorized'");
  assertIncludes(src, '{ status: 401 }');
  assertIncludes(src, 'readJsonBody(request)');
  assertIncludes(src, 'validateProjectFields(body)');
  assertIncludes(src, 'owner_id: user.id');
  assertIncludes(src, 'const district = body.district');
  assertIncludes(src, 'buildCoverageSnapshot');
  assertIncludes(src, 'exchange_rate: exchangeRate');
  assertIncludes(src, 'BENCHMARK_EXCHANGE_RATE');
  assertIncludes(src, 'product_file_url: body.product_file_url');
  assertIncludes(src, "status: 'draft'");
  assertIncludes(src, '{ status: 201 }');
  // Idempotent draft creation (no duplicate projects from retried autosave)
  assertIncludes(src, "request.headers.get('idempotency-key')");
  assertIncludes(src, 'draft_idempotency_key');
  assertIncludes(src, 'idempotent_replay: true');
  assertIncludes(src, "insertError.code === '23505'");
  assertIncludes(src, 'supabaseErrorToHttp(insertError');
  // GET only returns own projects unless admin
  assertIncludes(src, "query = query.eq('owner_id', user.id)");
  // No fake success: errors always mapped from Supabase
  assertNotIncludes(src, "if (insertError) {\n      return NextResponse.json({ project: newProject");
});

test('GET/PATCH/DELETE /api/projects/[id] enforce ownership and map business errors', () => {
  const src = read('apps/backend/src/app/api/projects/[id]/route.ts');
  assertIncludes(src, "if (project.owner_id !== user.id && !isAdmin)");
  assertIncludes(src, "'Access denied: You do not own this project'");
  assertIncludes(src, '{ status: 403 }');
  assertIncludes(src, 'existingProject.owner_id !== user.id');
  assertIncludes(src, 'Access denied');
  assertIncludes(src, 'readJsonBody(request)');
  assertIncludes(src, 'validateProjectFields(body)');
  assertIncludes(src, 'hasGeoUpdate');
  assertIncludes(src, 'updates.district = body.district');
  assertIncludes(src, 'delete updates.owner_id');
  assertIncludes(src, 'buildCoverageSnapshot');
  assertIncludes(src, 'updates.exchange_rate');
  assertIncludes(src, "existingProject.status === 'preliminary_ready'");
  assertIncludes(src, "updates.status = 'draft'");
  assertIncludes(src, 'updates.preliminary_assessment_id = null');
  assertIncludes(src, 'updates.preliminary_confirmed_at = null');
  assertIncludes(src, "No valid fields provided to update.");
  assertIncludes(src, 'supabaseErrorToHttp(fetchError');
  assertIncludes(src, 'supabaseErrorToHttp(updateError');
  assertIncludes(src, 'supabaseErrorToHttp(deleteError');
});

test('database migration relaxes draft budget and adds owner-scoped idempotency without disabling RLS', () => {
  const migration = read(
    'supabase/migrations/20261224000000_relax_draft_budget_and_draft_idempotency.sql'
  );
  assertIncludes(migration, 'budget_amount');
  assertIncludes(migration, 'check (budget_amount >= 0)');
  assertIncludes(migration, 'drop constraint if exists');
  assertIncludes(migration, 'notify pgrst');
  assertIncludes(migration, "'reload schema'");
  assertIncludes(migration, 'create unique index if not exists idx_projects_owner_draft_idempotency');
  assertIncludes(migration, "metadata->>'draft_idempotency_key'");
  assertIncludes(migration, "metadata ? 'draft_idempotency_key'");
  assertIncludes(migration, 'owner_id');
  // Never disables RLS or drops policies, adds no arbitrary columns.
  const lower = migration.toLowerCase();
  assert.ok(!lower.includes('disable row level security'), 'must not disable RLS');
  assert.ok(!lower.includes('drop policy'), 'must not drop RLS policies');
  assert.ok(!/\badd column\b/i.test(migration), 'must not add arbitrary columns');

  const combined = read('supabase/combined_schema.sql');
  assertIncludes(combined, 'check (budget_amount >= 0)');
  assertIncludes(combined, "create unique index if not exists idx_projects_owner_draft_idempotency");
  assertIncludes(combined, 'exchange_rate');
  assertIncludes(combined, 'district');

  const manual = read('supabase/manual/relax_draft_budget_and_draft_idempotency.sql');
  assertIncludes(manual, 'check (budget_amount >= 0)');
  assertIncludes(manual, 'idx_projects_owner_draft_idempotency');
  assertIncludes(manual, "notify pgrst, 'reload schema'");

  // Existing RLS definitions on projects remain enabled + forced in the schema.
  const schemaLower = combined.toLowerCase();
  assert.ok(schemaLower.includes('alter table public.projects enable row level security'));
  assert.ok(schemaLower.includes('alter table public.projects force row level security'));
});

test('submit route keeps the preliminary-only handshake and never starts ingestion', () => {
  const submit = read('apps/backend/src/app/api/projects/[id]/submit/route.ts');
  assertIncludes(submit, 'buildPreliminaryAssessment');
  assertIncludes(submit, "from('preliminary_assessments')");
  assertIncludes(submit, "'preliminary_ready'");
  assertIncludes(submit, 'collection_started: false');
  assertIncludes(submit, 'already_preliminary: true');
  assertIncludes(submit, 'already_submitted: true');
  assertIncludes(submit, 'ensureAttemptForProject(');
  assertIncludes(submit, 'attempt_id: linkedAttemptId');
  assertIncludes(submit, 'validateCompleteProject');
  assertIncludes(submit, '10_000');
  assertIncludes(submit, '50_000_000');
  assertIncludes(submit, 'PAKISTAN_BOUNDS.minLat');
  // No ingestion / detailed-report path in Stage A.
  assertNotIncludes(submit, 'runDataCollection');
  assertNotIncludes(submit, 'submit_project_for_feasibility');
  assertNotIncludes(submit, 'feasibility_reports');
  assertNotIncludes(submit, 'confirm_project_for_feasibility');
  // RLS/service-role hygiene: only the orphan cleanup uses admin client.
  assertIncludes(submit, 'cleanupOrphanAssessment');

  // Ingestion is only reachable from the explicit confirm route.
  const confirm = read('apps/backend/src/app/api/projects/[id]/confirm/route.ts');
  assertIncludes(confirm, 'confirm_project_for_feasibility');
  assertIncludes(confirm, 'runDataCollection');

  // Wizard only calls /submit; it never auto-calls /confirm.
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');
  assertNotIncludes(wizard, '/confirm');
});

test('wizard submission preserves drafts until server-confirmed preliminary_ready', () => {
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');
  assertIncludes(wizard, 'if (submittingRef.current) return;');
  assertIncludes(wizard, 'validateCompleteProject(formData)');
  assertIncludes(wizard, 'await saveQueue.whenIdle()');
  assertIncludes(wizard, 'product_file_url: formData.product_file_url ?? null');
  assertIncludes(wizard, 'if (!saveRes.ok)');
  assertIncludes(wizard, 'Failed to save the latest draft before submission');
  assertIncludes(wizard, 'markLocalBackupPending({ formData, step: 3 })');
  assertIncludes(wizard, 'apiFetch(`/api/projects/${currentProjId}/submit`');
  assertIncludes(wizard, "submitData.status === 'preliminary_ready'");
  assertIncludes(wizard, 'clearLocalDraftBackup(getBrowserStorage(), currentProjId)');
  assertIncludes(wizard, 'router.push(`/projects/${currentProjId}/feasibility`)');
  assertIncludes(wizard, 'Failed to save the latest draft before submission');

  const confirmIdx = wizard.indexOf('const confirmedPreliminary');
  const successToastIdx = wizard.indexOf("Preliminary assessment ready! Review and confirm to start detailed analysis.");
  const clearIdx = wizard.lastIndexOf('clearLocalDraftBackup(getBrowserStorage(), currentProjId)');
  assert.ok(confirmIdx > 0, 'confirmation gate must exist');
  assert.ok(successToastIdx > confirmIdx, 'success toast only after server confirmation');
  assert.ok(clearIdx > confirmIdx, 'browser backup only cleared after confirmed success');
  // Failure path returns before redirect.
  assertIncludes(
    wizard,
    'The server did not confirm the preliminary assessment. Your draft is preserved — please retry.'
  );
});

test('wizard autosave wiring uses debounce, single-flight queue, backup, bounded retry and honest status', () => {
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');
  assertIncludes(wizard, 'autosaveTimerRef');
  assertIncludes(wizard, '1500');
  assertIncludes(wizard, 'DraftSaveQueue<DraftSnapshot, PersistSuccessResult>');
  assertIncludes(wizard, 'new DraftSaveQueue');
  assertIncludes(wizard, 'markLocalBackupPending');
  assertIncludes(wizard, 'markLocalBackupSynced');
  assertIncludes(wizard, 'scheduleRetry');
  assertIncludes(wizard, 'nextRetryDelayMs');
  assertIncludes(wizard, "'Idempotency-Key': idempotencyKeyRef.current");
  assertIncludes(wizard, 'lastSavedSnapshotRef.current = snapshotFingerprint');
  assertIncludes(wizard, 'setAutosaveError');
  assertIncludes(wizard, 'role="status"');
  assertIncludes(wizard, 'Draft not saved — latest edits are still in this browser');
  assertIncludes(wizard, 'Retry');
  assertIncludes(wizard, 'p.status !== \'preliminary_ready\'');
  assertIncludes(wizard, 'district: p.district || \'\'');
  assertIncludes(wizard, 'Generate Preliminary Assessment');
  // Status/footer must not claim saved before a confirmed save or after an error.
  assertNotIncludes(wizard, "{savingDraft ? 'Saving to cloud...' : 'Auto-saved to cloud'}");
  assertIncludes(wizard, "lastSavedTime\n                        ? 'Auto-saved to cloud'");
  assertIncludes(wizard, ": 'Cloud autosave active'}");
  // API base endpoints preserved.
  assertIncludes(wizard, "apiFetch('/api/projects'");
  assertIncludes(wizard, "method: 'PATCH'");
  assertIncludes(wizard, 'apiFetch(`/api/projects/${initialProjectId}`)');
  assertNotIncludes(wizard, "if (!silent) showToast(err.error || 'Failed to save draft', 'error')");
});

test('wizard creates the save queue lazily and syncs runSaveRef in an effect (no refs during render)', () => {
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');

  // Regression: constructing DraftSaveQueue in useMemo (passing the ref-reading
  // persistSnapshot callback during render) and assigning runSaveRef in the
  // render body both violated react-hooks/refs and failed CI frontend lint.
  assertNotIncludes(
    wizard,
    'useMemo',
    'save queue must not be constructed during render (useMemo removed)'
  );
  assert.equal(
    wizard.split('new DraftSaveQueue').length - 1,
    1,
    'exactly one DraftSaveQueue must be constructed'
  );

  const ensureIdx = wizard.indexOf('const ensureSaveQueue = useCallback(');
  const ensureEndIdx = wizard.indexOf('}, [persistSnapshot]);', ensureIdx);
  const ctorIdx = wizard.indexOf('new DraftSaveQueue');
  assert.ok(ensureIdx > 0, 'ensureSaveQueue callback must exist');
  assert.ok(ensureEndIdx > ensureIdx, 'ensureSaveQueue must depend on persistSnapshot');
  assert.ok(
    ctorIdx > ensureIdx && ctorIdx < ensureEndIdx,
    'DraftSaveQueue must only be constructed inside ensureSaveQueue, never during render'
  );
  assertIncludes(
    wizard,
    'const saveQueueRef = useRef<DraftSaveQueue<DraftSnapshot, PersistSuccessResult> | null>(null);'
  );
  assertIncludes(wizard, 'if (!saveQueueRef.current) {');
  assertIncludes(
    wizard,
    'saveQueueRef.current = new DraftSaveQueue<DraftSnapshot, PersistSuccessResult>(persistSnapshot);'
  );

  // runSaveRef must be mutated only inside an effect, never in the render body.
  const syncEffect = [
    'useEffect(() => {',
    '    runSaveRef.current = runSave;',
    '  }, [runSave]);',
  ].join('\n');
  assertIncludes(wizard, syncEffect, 'runSaveRef must be synced inside useEffect([runSave])');
  assert.equal(
    wizard.split('runSaveRef.current =').length - 1,
    1,
    'runSaveRef.current must only be assigned once, inside the sync effect'
  );

  // Debounced autosave and retry backoff still reach the latest runner via the ref.
  assertIncludes(wizard, 'void runSaveRef.current(latestStep, { silent: true });');
  assertIncludes(wizard, 'void runSaveRef.current(latestStep, { silent: true, isRetry: true });');

  // Both the autosave runner and submit path resolve the lazily created queue so
  // snapshot ordering stays single-flight across every caller.
  assertIncludes(
    wizard,
    'const saveQueue = ensureSaveQueue();\n      const outcome = await saveQueue.enqueue(snapshot);'
  );
  assertIncludes(wizard, 'const saveQueue = ensureSaveQueue();\n      await saveQueue.whenIdle();');
});

test('autosave constants match the documented contract', () => {
  assert.equal(AUTOSAVE_DEBOUNCE_MS, 1500);
  assert.equal(AUTOSAVE_MAX_RETRIES, 3);
  assert.deepEqual([...AUTOSAVE_RETRY_DELAYS_MS], [1000, 2000, 4000]);
  assert.equal(AUTOSAVE_MAX_RETRY_DELAY_MS, 15000);
  assert.equal(DRAFT_BACKUP_STORAGE_PREFIX, 'feasibility-advisor:draft-backup:v1:');
});

/* -------------------------------------------------------------------------- */
/* Runtime — autosave helpers                                                 */
/* -------------------------------------------------------------------------- */

test('buildDraftPayload sends explicit nulls, preserves draft budget 0 and provides a title fallback', () => {
  const payload = buildDraftPayload(
    {
      title: '',
      category: '',
      target_location: '',
      city: '',
      region: 'Punjab',
      budget_amount: 0,
      budget_currency: 'PKR',
      lat: undefined,
      lng: undefined,
    },
    1
  );
  assert.equal(payload.current_step, 1);
  assert.equal(payload.lat, null);
  assert.equal(payload.lng, null);
  assert.equal(payload.product_file_url, null);
  assert.equal(payload.product_file_name, null);
  assert.equal(payload.product_file_size, null);
  assert.equal(payload.budget_amount, 0);
  assert.equal(payload.title, 'New Business Concept');

  const named = buildDraftPayload(
    { title: '', category: 'Restaurants / Cafes', city: 'Lahore', target_location: 'Lahore, Pakistan', lat: 31.52, lng: 74.35 },
    2
  );
  assert.equal(named.title, 'Restaurants / Cafes - Lahore Venture');
  assert.equal(named.lat, 31.52);
  assert.equal(named.lng, 74.35);
  assert.equal(named.current_step, 2);

  const explicit = buildDraftPayload({ title: 'My Café' }, 3);
  assert.equal(explicit.title, 'My Café');
});

test('fingerprints and meaningful-data detection track draft state deterministically', () => {
  const base = { title: '', category: '', target_location: '', budget_amount: 0 };
  assert.equal(hasMeaningfulDraftData(base), false);
  assert.equal(hasMeaningfulDraftData({ ...base, title: 'Tea shop' }), true);
  assert.equal(hasMeaningfulDraftData({ ...base, category: 'Clothing / Footwear' }), true);
  assert.equal(hasMeaningfulDraftData({ ...base, budget_amount: 50000 }), true);

  const fp1 = computeDraftFingerprint(base, 1);
  assert.equal(fp1, computeDraftFingerprint({ ...base }, 1), 'stable for identical data');
  assert.notEqual(fp1, computeDraftFingerprint(base, 2), 'changes with step');
  assert.notEqual(fp1, computeDraftFingerprint({ ...base, title: 'Tea shop' }, 1), 'changes with edits');
  assert.equal(
    computeDraftFingerprint({ ...base, lat: undefined, lng: null }, 1),
    computeDraftFingerprint({ ...base, lat: null, lng: undefined }, 1),
    'missing coordinates normalize consistently'
  );
});

test('createIdempotencyKey returns unique non-empty keys', () => {
  const keys = new Set(Array.from({ length: 20 }, () => createIdempotencyKey()));
  assert.equal(keys.size, 20);
  for (const key of keys) assert.ok(typeof key === 'string' && key.length >= 8);
});

test('classifySaveResponseError maps every required HTTP failure to meaningful messages', () => {
  const cases = [
    [400, { error: 'Validation failed', details: { city: 'Unrecognised city' } }, 'validation', false],
    [401, { error: 'Unauthorized' }, 'auth', false],
    [403, { error: 'Access denied: You do not own this project' }, 'forbidden', false],
    [404, null, 'not_found', false],
    [409, { error: 'Project state changed concurrently' }, 'conflict', false],
    [422, { error: 'violates check constraint' }, 'invalid', false],
    [429, { error: 'Too many requests' }, 'rate_limit', true],
    [500, { error: 'Server exploded' }, 'server', true],
    [502, null, 'server', true],
    [503, null, 'server', true],
    [504, null, 'server', true],
  ];
  for (const [status, body, kind, retryable] of cases) {
    const failure = classifySaveResponseError(status, body);
    assert.equal(failure.status, status);
    assert.equal(failure.kind, kind, `kind for HTTP ${status}`);
    assert.equal(failure.retryable, retryable, `retryable for HTTP ${status}`);
    assert.ok(failure.message.length > 10, `message for HTTP ${status}`);
    assertIncludes(failure.message, `HTTP ${status}`, `message should name HTTP status ${status}`);
  }

  const validation = classifySaveResponseError(400, {
    error: 'Validation failed',
    details: { city: 'Unrecognised city' },
  });
  assertIncludes(validation.message, 'city: Unrecognised city');

  const conflict = classifySaveResponseError(409, { error: 'Project state changed concurrently' });
  assertIncludes(conflict.message, 'Project state changed concurrently');

  const notFound = classifySaveResponseError(404, null);
  assertIncludes(notFound.message, '404');
  assertIncludes(notFound.message, 'browser');

  const rateLimited = classifySaveResponseError(429, null, '2');
  assert.equal(rateLimited.retryAfterMs, 2000);

  const server = classifySaveResponseError(500, { error: 'Could not find column' });
  assertIncludes(server.message, 'Could not find column');

  assert.equal(isRetryableStatus(0), true);
  assert.equal(isRetryableStatus(408), true);
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(500), true);
  assert.equal(isRetryableStatus(400), false);
  assert.equal(isRetryableStatus(404), false);
  assert.equal(isRetryableStatus(422), false);
});

test('classifySaveException maps network failures and timeouts as retryable', () => {
  const network = classifySaveException(new TypeError('Failed to fetch'));
  assert.equal(network.kind, 'network');
  assert.equal(network.status, 0);
  assert.equal(network.retryable, true);
  assertIncludes(network.message, 'browser');

  const abort = classifySaveException(new DOMException('The operation was aborted.', 'AbortError'));
  assert.equal(abort.kind, 'timeout');
  assert.equal(abort.status, 408);
  assert.equal(abort.retryable, true);

  const apiTimeout = classifySaveException(new ApiError('timeout', 408, null));
  assert.equal(apiTimeout.kind, 'timeout');
  assert.equal(apiTimeout.status, 408);
  assert.equal(apiTimeout.retryable, true);

  const apiNotFound = classifySaveException(new ApiError('Not found', 404, null));
  assert.equal(apiNotFound.status, 404);
  assert.equal(apiNotFound.retryable, false);
});

test('nextRetryDelayMs is bounded and honours Retry-After up to a cap', () => {
  assert.equal(nextRetryDelayMs(1), 1000);
  assert.equal(nextRetryDelayMs(2), 2000);
  assert.equal(nextRetryDelayMs(3), 4000);
  assert.equal(nextRetryDelayMs(4), null, 'retry budget is bounded to 3 attempts');
  assert.equal(nextRetryDelayMs(0), null);
  assert.equal(nextRetryDelayMs(1, 3000), 3000);
  assert.equal(nextRetryDelayMs(1, 999999), AUTOSAVE_MAX_RETRY_DELAY_MS);
  assert.equal(nextRetryDelayMs(3, 500), 4000);
});

test('readApiResponseJson never throws on empty or malformed bodies', async () => {
  const ok = await readApiResponseJson(new Response(JSON.stringify({ project: { id: 'p1' } }), { status: 201 }));
  assert.equal(ok.parseError, null);
  assert.equal(ok.data.project.id, 'p1');

  const empty = await readApiResponseJson(new Response(null, { status: 204 }));
  assert.equal(empty.data, null);
  assert.equal(empty.parseError, null);

  const html = await readApiResponseJson(new Response('<html>Not Found</html>', { status: 404 }));
  assert.equal(html.data, null);
  assert.ok(html.parseError);

  const jsonOnly = await readApiResponseJson({ json: async () => ({ ok: true }) });
  assert.equal(jsonOnly.data.ok, true);

  const nullRes = await readApiResponseJson(null);
  assert.equal(nullRes.data, null);
});

test('local browser draft backup survives failures, rejects corruption and clears cleanly', () => {
  const storage = makeStorage();
  assert.equal(readLocalDraftBackup(storage, null), null);
  assert.equal(draftBackupKey(null), `${DRAFT_BACKUP_STORAGE_PREFIX}new`);
  assert.equal(draftBackupKey('p-1'), `${DRAFT_BACKUP_STORAGE_PREFIX}p-1`);

  const formData = { title: 'Recovered Shop', category: 'Grocery / General Stores', budget_amount: 0 };
  const backup = buildLocalDraftBackup({
    projectId: null,
    formData,
    currentStep: 2,
    idempotencyKey: 'idem-xyz',
  });
  assert.equal(writeLocalDraftBackup(storage, null, backup), true);

  const loaded = readLocalDraftBackup(storage, null);
  assert.ok(loaded);
  assert.equal(loaded.version, 1);
  assert.equal(loaded.currentStep, 2);
  assert.equal(loaded.idempotencyKey, 'idem-xyz');
  assert.deepEqual(loaded.formData, formData);
  assert.equal(loaded.syncedFingerprint, null);

  // Project-scoped backup is independent from the pre-create backup.
  assert.equal(readLocalDraftBackup(storage, 'p-1'), null);
  writeLocalDraftBackup(storage, 'p-1', { ...backup, projectId: 'p-1', syncedFingerprint: 'fp-1' });
  assert.equal(readLocalDraftBackup(storage, 'p-1').syncedFingerprint, 'fp-1');
  assert.equal(readLocalDraftBackup(storage, null).idempotencyKey, 'idem-xyz');

  clearLocalDraftBackup(storage, 'p-1');
  assert.equal(readLocalDraftBackup(storage, 'p-1'), null);
  assert.ok(readLocalDraftBackup(storage, null), 'clearing project backup leaves pre-create backup');

  // Corrupt / wrong-version payloads are rejected without throwing.
  storage.setItem(draftBackupKey(null), '{not-json');
  assert.equal(readLocalDraftBackup(storage, null), null);
  storage.setItem(draftBackupKey(null), JSON.stringify({ version: 99, formData: {} }));
  assert.equal(readLocalDraftBackup(storage, null), null);
  storage.setItem(draftBackupKey(null), JSON.stringify({ version: 1, formData: [] }));
  assert.equal(readLocalDraftBackup(storage, null), null);

  // Disabled / full storage never crashes autosave.
  const throwing = makeStorage({ throwing: true });
  assert.equal(readLocalDraftBackup(throwing, null), null);
  assert.equal(writeLocalDraftBackup(throwing, null, backup), false);
  clearLocalDraftBackup(throwing, null);

  // No window in Node → null storage, helpers stay safe.
  assert.equal(getBrowserStorage(), null);
  assert.equal(writeLocalDraftBackup(null, null, backup), false);
});

/* -------------------------------------------------------------------------- */
/* Runtime — DraftSaveQueue (single-flight sequencing)                        */
/* -------------------------------------------------------------------------- */

test('DraftSaveQueue serializes saves, drops superseded snapshots and resolves waiters in order', async () => {
  const events = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const queue = new DraftSaveQueue(async (snapshot) => {
    events.push(`start:${snapshot}`);
    if (snapshot === 'A') await firstGate;
    events.push(`end:${snapshot}`);
    return { ok: true, status: 201, result: snapshot };
  });

  const pA = queue.enqueue('A');
  const pB = queue.enqueue('B');
  const pC = queue.enqueue('C');
  assert.equal(queue.busy, true);
  assert.equal(queue.pendingCount, 1, 'only the latest pending snapshot is retained');

  releaseFirst();
  const [oA, oB, oC] = await Promise.all([pA, pB, pC]);
  await queue.whenIdle();

  assert.deepEqual(events, ['start:A', 'end:A', 'start:C', 'end:C']);
  assert.equal(oA.result, 'A');
  assert.equal(oB.result, 'C', 'superseded waiter resolves with the latest persisted outcome');
  assert.equal(oC.result, 'C');
  assert.equal(queue.busy, false);
});

test('DraftSaveQueue captures thrown persist errors as retryable failures and keeps working', async () => {
  let calls = 0;
  const queue = new DraftSaveQueue(async (snapshot) => {
    calls += 1;
    if (snapshot === 'fail') throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, result: snapshot };
  });

  const failed = await queue.enqueue('fail');
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 0);
  assert.equal(failed.error.kind, 'network');
  assert.equal(failed.error.retryable, true);
  await queue.whenIdle();
  assert.equal(queue.busy, false);

  const next = await queue.enqueue('ok');
  assert.equal(next.ok, true);
  assert.equal(next.result, 'ok');
  assert.equal(calls, 2);
});

test('DraftSaveQueue executes sequential saves strictly in enqueue order when idle', async () => {
  const order = [];
  const queue = new DraftSaveQueue(async (snapshot) => {
    order.push(snapshot);
    return { ok: true, status: 200, result: snapshot };
  });

  const first = await queue.enqueue('one');
  const second = await queue.enqueue('two');
  assert.equal(first.result, 'one');
  assert.equal(second.result, 'two');
  assert.deepEqual(order, ['one', 'two']);
});

test('lazily initialised DraftSaveQueue stays single-flight across enqueue, retry and submit-idle callers', async () => {
  const saved = [];
  let releaseSlow;
  const slowGate = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  let queueRef = null;
  const ensureSaveQueue = () => {
    if (!queueRef) {
      queueRef = new DraftSaveQueue(async (snapshot) => {
        if (snapshot === 'slow') await slowGate;
        saved.push(snapshot);
        return { ok: true, status: 200, result: snapshot };
      });
    }
    return queueRef;
  };

  // Submit path can call ensureSaveQueue() before any autosave has created the queue.
  const initialQueue = ensureSaveQueue();
  assert.equal(initialQueue.busy, false);
  await initialQueue.whenIdle();
  assert.equal(ensureSaveQueue(), initialQueue, 'lazy getter must reuse one queue instance');

  let idleResolved = false;
  const slow = initialQueue.enqueue('slow');
  const latest = initialQueue.enqueue('latest');
  const submitWait = initialQueue.whenIdle().then(() => {
    idleResolved = true;
  });
  await Promise.resolve();
  assert.equal(initialQueue.busy, true);
  assert.equal(idleResolved, false, 'whenIdle must wait for in-flight and pending saves');

  releaseSlow();
  const [slowOutcome, latestOutcome] = await Promise.all([slow, latest]);
  await submitWait;
  assert.equal(idleResolved, true);
  assert.equal(slowOutcome.result, 'slow');
  assert.equal(latestOutcome.result, 'latest');
  assert.deepEqual(
    saved,
    ['slow', 'latest'],
    'superseded snapshots are dropped and only the latest pending one persists'
  );
  assert.equal(initialQueue.busy, false);
});

/* -------------------------------------------------------------------------- */
/* Runtime — backend Supabase/API error mapper                                */
/* -------------------------------------------------------------------------- */

test('backend error mapper translates schema-cache, constraint, RLS and auth failures', async () => {
  const schema = supabaseErrorToHttp(
    {
      code: 'PGRST204',
      message: "Could not find the 'exchange_rate' column of 'projects' in the schema cache",
    },
    'Failed to save project draft'
  );
  assert.equal(schema.status, 500);
  const schemaBody = await schema.json();
  assert.equal(schemaBody.reason, 'schema_cache');
  assertIncludes(schemaBody.error, 'schema cache');

  const check = supabaseErrorToHttp(
    { code: '23514', message: 'new row for relation "projects" violates check constraint "projects_budget_amount_check"' },
    'Failed to save project draft'
  );
  assert.equal(check.status, 422);
  const checkBody = await check.json();
  assert.equal(checkBody.reason, 'invalid_business_data');
  assertIncludes(checkBody.error, 'constraint');

  const unique = supabaseErrorToHttp({ code: '23505', message: 'duplicate key value violates unique constraint' }, 'Failed');
  assert.equal(unique.status, 409);

  const rlsCode = supabaseErrorToHttp({ code: '42501', message: 'permission denied' }, 'Failed');
  assert.equal(rlsCode.status, 403);

  const rlsMessage = supabaseErrorToHttp(
    { code: '', message: 'new row violates row-level security policy for table "projects"' },
    'Failed'
  );
  assert.equal(rlsMessage.status, 403);

  const jwt = supabaseErrorToHttp({ code: 'PGRST301', message: 'JWT expired' }, 'Failed');
  assert.equal(jwt.status, 401);

  const notFound = supabaseErrorToHttp({ code: 'PGRST116', message: 'No rows returned' }, 'Failed');
  assert.equal(notFound.status, 404);

  const invalidUuid = supabaseErrorToHttp({ code: '22P02', message: 'invalid input syntax for type uuid' }, 'Failed');
  assert.equal(invalidUuid.status, 422);

  const generic = supabaseErrorToHttp({ code: '', message: 'boom' }, 'Fallback message');
  assert.equal(generic.status, 500);

  const timeout = handleRouteError(Object.assign(new Error('The operation was aborted'), { code: 'ABORT_ERR' }));
  assert.equal(timeout.status, 408);

  const custom = apiError('Custom conflict', 409, { reason: 'conflict' });
  assert.equal(custom.status, 409);
  assert.deepEqual(await custom.json(), { error: 'Custom conflict', reason: 'conflict' });
});

test('readJsonBody rejects malformed JSON and non-object bodies with HTTP 400', async () => {
  const malformed = await readJsonBody(new Request('https://api.example/api/projects', { method: 'POST', body: '{bad json' }));
  assert.equal(malformed.ok, false);
  assert.equal(malformed.response.status, 400);
  assertIncludes((await malformed.response.json()).error, 'Invalid JSON');

  const arrayBody = await readJsonBody(new Request('https://api.example/api/projects', { method: 'POST', body: '[1,2]' }));
  assert.equal(arrayBody.ok, false);
  assert.equal(arrayBody.response.status, 400);

  const nullBody = await readJsonBody(new Request('https://api.example/api/projects', { method: 'POST', body: 'null' }));
  assert.equal(nullBody.ok, false);
  assert.equal(nullBody.response.status, 400);

  const valid = await readJsonBody(
    new Request('https://api.example/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Shop', budget_amount: 0 }),
    })
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.body.title, 'Shop');
  assert.equal(valid.body.budget_amount, 0);
});

/* -------------------------------------------------------------------------- */
/* Runtime — frontend API client error surfacing                              */
/* -------------------------------------------------------------------------- */

test('apiFetch surfaces network failures as ApiError(0) and preserves HTTP 404 responses', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await assert.rejects(
      () => apiFetch('/api/projects', { method: 'POST', auth: false, body: '{}' }),
      (err) => err instanceof ApiError && err.status === 0 && /Network request failed/i.test(err.message)
    );

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    const res = await apiFetch('/api/projects', { method: 'POST', auth: false, body: '{}' });
    assert.equal(res.status, 404);
    const failure = classifySaveResponseError(res.status, await readApiResponseJson(res).then((r) => r.data));
    assert.equal(failure.kind, 'not_found');
    assert.equal(failure.retryable, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/* -------------------------------------------------------------------------- */
/* Runtime — frontend same-origin API proxy route                             */
/* -------------------------------------------------------------------------- */

async function loadProxyRoute() {
  const { NextRequest } = await import('next/server.js');
  const mod = await import(urlFor('apps/frontend/src/app/api/[...path]/route.ts'));
  return { NextRequest, mod };
}

async function withEnv(overrides, fn) {
  const saved = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined;
    const value = overrides[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('frontend API proxy returns an explicit 503 when no backend origin is configured', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  await withEnv(
    { NODE_ENV: 'production', BACKEND_API_ORIGIN: '', BACKEND_URL: '', NEXT_PUBLIC_API_BASE_URL: '' },
    async () => {
      const req = new NextRequest('https://frontend-lemon-three-92.vercel.app/api/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Draft' }),
      });
      const res = await mod.POST(req, { params: Promise.resolve({ path: ['projects'] }) });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, 'backend_unconfigured');
      assertIncludes(body.error, 'BACKEND_API_ORIGIN');
      assert.equal(body.project, undefined, 'must never fabricate success');
    }
  );
});

test('frontend API proxy forwards the authenticated request and upstream response status/body verbatim', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ project: { id: 'p-123', budget_amount: 0 } }), {
        status: 201,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req-1' },
      });
    };

    await withEnv(
      { NODE_ENV: 'production', BACKEND_API_ORIGIN: 'https://backend-api.example', BACKEND_URL: undefined },
      async () => {
        const req = new NextRequest('https://frontend.example/api/projects?debug=1', {
          method: 'POST',
          headers: {
            host: 'frontend.example',
            'x-forwarded-proto': 'https',
            'content-type': 'application/json',
            authorization: 'Bearer user-jwt',
            'idempotency-key': 'idem-abc',
          },
          body: JSON.stringify({ title: 'Shop', budget_amount: 0 }),
        });
        const res = await mod.POST(req, { params: Promise.resolve({ path: ['projects'] }) });
        assert.equal(res.status, 201);
        const body = await res.json();
        assert.equal(body.project.id, 'p-123');
        assert.equal(res.headers.get('x-request-id'), 'req-1');

        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://backend-api.example/api/projects?debug=1');
        assert.equal(calls[0].init.method, 'POST');
        assert.equal(calls[0].init.headers.get('authorization'), 'Bearer user-jwt');
        assert.equal(calls[0].init.headers.get('idempotency-key'), 'idem-abc');
        assert.equal(calls[0].init.headers.get('content-type'), 'application/json');
        assert.equal(calls[0].init.headers.get('apikey'), null, 'no secrets injected by proxy');
        assert.equal(calls[0].init.headers.get('x-service-role'), null);
        assert.match(Buffer.from(calls[0].init.body).toString('utf8'), /"budget_amount":0/);
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('frontend API proxy maps nested paths, query strings and unreachable upstream failures', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ project: { id: 'p-1' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    await withEnv({ NODE_ENV: 'production', BACKEND_API_ORIGIN: 'https://backend-api.example' }, async () => {
      const req = new NextRequest('https://frontend.example/api/projects/p-1/submit', { method: 'POST' });
      const res = await mod.POST(req, { params: Promise.resolve({ path: ['projects', 'p-1', 'submit'] }) });
      assert.equal(res.status, 200);
      assert.equal(calls[0].url, 'https://backend-api.example/api/projects/p-1/submit');
    });

    globalThis.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await withEnv({ NODE_ENV: 'production', BACKEND_API_ORIGIN: 'https://backend-api.example' }, async () => {
      const req = new NextRequest('https://frontend.example/api/projects', { method: 'GET' });
      const res = await mod.GET(req, { params: Promise.resolve({ path: ['projects'] }) });
      assert.equal(res.status, 502);
      const body = await res.json();
      assert.equal(body.code, 'backend_unreachable');
      assertIncludes(body.error, 'BACKEND_API_ORIGIN');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('frontend API proxy refuses to loop back into the frontend deployment', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  await withEnv({ NODE_ENV: 'production', BACKEND_API_ORIGIN: 'https://frontend.example' }, async () => {
    const req = new NextRequest('https://frontend.example/api/projects', {
      method: 'POST',
      headers: { host: 'frontend.example', 'x-forwarded-proto': 'https' },
    });
    const res = await mod.POST(req, { params: Promise.resolve({ path: ['projects'] }) });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'backend_loop');
  });
});

test('frontend API proxy converts Vercel Deployment Protection redirects into JSON 502 without forwarding SSO location/cookies', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        'Protected by Vercel Authentication\n\nTo access this deployment with an authenticated Vercel CLI, run: vercel curl <deployment-url>',
        {
          status: 302,
          headers: {
            location:
              'https://vercel.com/sso-api?url=https%3A%2F%2Fbackend.example%2Fapi%2Fprojects&nonce=abc',
            'set-cookie':
              '_vercel_sso_nonce=abc; Max-Age=3600; Path=/; Secure; HttpOnly; SameSite=Lax',
            'content-type': 'text/plain',
          },
        }
      );

    await withEnv(
      {
        NODE_ENV: 'production',
        BACKEND_API_ORIGIN: 'https://backend.example',
        VERCEL_AUTOMATION_BYPASS_SECRET: undefined,
        VERCEL_PROTECTION_BYPASS: undefined,
      },
      async () => {
        const req = new NextRequest('https://frontend.example/api/projects', {
          method: 'GET',
          headers: { host: 'frontend.example', 'x-forwarded-proto': 'https' },
        });
        const res = await mod.GET(req, { params: Promise.resolve({ path: ['projects'] }) });
        assert.equal(res.status, 502);
        assert.equal(res.headers.get('location'), null, 'must not redirect the browser to Vercel SSO');
        assert.equal(res.headers.get('set-cookie'), null, 'must not forward the SSO nonce cookie');
        const body = await res.json();
        assert.equal(body.code, 'backend_protection');
        assert.equal(body.reason, 'vercel_protection');
        assertIncludes(body.error, 'Vercel Authentication');
        assertIncludes(body.error, 'VERCEL_AUTOMATION_BYPASS_SECRET');
        assert.equal(body.project, undefined, 'must never fabricate success');
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('frontend API proxy attaches the server-only protection bypass secret and ignores client-supplied bypass headers', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    await withEnv(
      {
        NODE_ENV: 'production',
        BACKEND_API_ORIGIN: 'https://backend.example',
        VERCEL_AUTOMATION_BYPASS_SECRET: 'bypass-secret-123',
        VERCEL_PROTECTION_BYPASS: undefined,
      },
      async () => {
        const req = new NextRequest('https://frontend.example/api/projects', {
          method: 'GET',
          headers: {
            host: 'frontend.example',
            'x-forwarded-proto': 'https',
            'x-vercel-protection-bypass': 'client-forged',
          },
        });
        const res = await mod.GET(req, { params: Promise.resolve({ path: ['projects'] }) });
        assert.equal(res.status, 200);
        assert.equal(
          calls[0].init.headers.get('x-vercel-protection-bypass'),
          'bypass-secret-123',
          'server-only secret must override any client-supplied bypass header'
        );
      }
    );

    calls.length = 0;
    await withEnv(
      {
        NODE_ENV: 'production',
        BACKEND_API_ORIGIN: 'https://backend.example',
        VERCEL_AUTOMATION_BYPASS_SECRET: undefined,
        VERCEL_PROTECTION_BYPASS: undefined,
      },
      async () => {
        const req = new NextRequest('https://frontend.example/api/projects', {
          method: 'GET',
          headers: {
            host: 'frontend.example',
            'x-forwarded-proto': 'https',
            'x-vercel-protection-bypass': 'client-forged',
          },
        });
        const res = await mod.GET(req, { params: Promise.resolve({ path: ['projects'] }) });
        assert.equal(res.status, 200);
        assert.equal(
          calls[0].init.headers.get('x-vercel-protection-bypass'),
          null,
          'client-supplied bypass header must never reach the backend'
        );
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('frontend API proxy handles no-body statuses (204) and forwards content-disposition', async () => {
  const { NextRequest, mod } = await loadProxyRoute();
  const originalFetch = globalThis.fetch;
  let call = 0;
  try {
    globalThis.fetch = async () => {
      call += 1;
      if (call === 1) return new Response(null, { status: 204 });
      return new Response('file-content', {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="spec.pdf"',
        },
      });
    };

    await withEnv(
      { NODE_ENV: 'production', BACKEND_API_ORIGIN: 'https://backend.example' },
      async () => {
        const opt = new NextRequest('https://frontend.example/api/projects', { method: 'OPTIONS' });
        const res204 = await mod.OPTIONS(opt, { params: Promise.resolve({ path: ['projects'] }) });
        assert.equal(res204.status, 204);
        assert.equal(await res204.text(), '');

        const req = new NextRequest('https://frontend.example/api/files/1', { method: 'GET' });
        const resFile = await mod.GET(req, { params: Promise.resolve({ path: ['files', '1'] }) });
        assert.equal(resFile.status, 200);
        assert.equal(
          resFile.headers.get('content-disposition'),
          'attachment; filename="spec.pdf"'
        );
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('wizard surfaces persistent save errors with retry and recovers browser backups on thrown load failures', () => {
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');
  assertIncludes(wizard, 'const recoverLocalBackupInPlace');
  assertIncludes(wizard, 'if (recoverLocalBackupInPlace(message))');
  assertIncludes(wizard, 'Recovered unsaved draft from this browser. Retrying save...');
  assertIncludes(wizard, 'role="alert"');
  assertIncludes(wizard, 'Retry save');
  assertIncludes(wizard, '>{autosaveError}</span>');

  const patchBlockStart = wizard.indexOf('Never submit stale database state');
  const submitBlockStart = wizard.indexOf('Execute atomic preliminary submission');
  assert.ok(patchBlockStart > 0 && submitBlockStart > patchBlockStart, 'expected pre-submit save block');
  const patchBlock = wizard.slice(patchBlockStart, submitBlockStart);
  assertIncludes(patchBlock, 'classifySaveResponseError(');
  assertIncludes(patchBlock, 'Failed to save the latest draft before submission');
  assertIncludes(patchBlock, "saveRes.headers.get('retry-after')");
});

test('save error classifier surfaces a backend_protection 502 as a retryable server failure', () => {
  const failure = classifySaveResponseError(
    502,
    {
      error:
        'The API backend deployment is protected by Vercel Authentication, so requests from this site are being blocked (HTTP 502).',
      code: 'backend_protection',
    },
    null
  );
  assert.equal(failure.kind, 'server');
  assert.equal(failure.retryable, true);
  assertIncludes(failure.message, 'Vercel Authentication');
  assertIncludes(failure.message, 'HTTP 502');
});
