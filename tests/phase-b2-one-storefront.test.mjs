/**
 * Phase B2 / BR-03 — One independent storefront per entrepreneur (D-02 / D-06).
 *
 * Run: node --test tests/phase-b2-one-storefront.test.mjs
 *
 * All Supabase and filesystem-database access is mocked (or exercised through
 * offline JSON fixtures). No live database, production migration, deployment,
 * or network provider call is made.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const {
  resolveProjectStore,
  isProjectStatusEligibleForStoreProvisioning,
  STORE_PROVISIONING_ALLOWED_PROJECT_STATUSES,
  STORE_PROVISIONING_BLOCKED_PROJECT_STATUSES,
} = await import('../apps/backend/src/lib/store-management/project-store.ts');
const {
  saveThemeConfiguration,
  ThemePersistenceError,
} = await import('../apps/backend/src/lib/theme/persistence.ts');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function fakeProjectStoreSupabase({
  project,
  stores = [],
  insertOutcomes = [],
  projectError = null,
}) {
  const state = {
    stores: stores.map((row) => ({ ...row })),
    insertPayloads: [],
    insertAttempts: 0,
  };
  let outcomeIndex = 0;

  function matches(row, filters) {
    return Object.entries(filters).every(([key, value]) => row[key] === value);
  }

  function storesQuery() {
    let filters = {};
    let limit = null;
    let mode = 'select';
    let pending = null;

    const list = () => {
      const rows = state.stores.filter((row) => matches(row, filters));
      return limit === null ? rows : rows.slice(0, limit);
    };

    const api = {
      select() { return api; },
      eq(key, value) { filters[key] = value; return api; },
      limit(value) { limit = value; return api; },
      async maybeSingle() {
        return { data: list()[0] ?? null, error: null };
      },
      insert(payload) {
        mode = 'insert';
        state.insertPayloads.push({ ...payload });
        state.insertAttempts += 1;
        const outcome = insertOutcomes[outcomeIndex];
        outcomeIndex += 1;
        if (outcome?.addStoreOnRace) {
          state.stores.push({ ...outcome.addStoreOnRace });
        }
        if (outcome) {
          pending = { data: null, error: outcome.error };
        } else {
          pending = { data: { id: `store-${state.insertAttempts}`, ...payload }, error: null };
          state.stores.push(pending.data);
        }
        return api;
      },
      async single() {
        if (mode === 'insert') return { data: pending?.data ?? null, error: pending?.error ?? null };
        return { data: list()[0] ?? null, error: null };
      },
      then(resolve, reject) {
        return Promise.resolve({ data: list(), error: null }).then(resolve, reject);
      },
    };
    return api;
  }

  const supabase = {
    from(table) {
      if (table === 'projects') {
        const projectApi = {
          select() { return projectApi; },
          eq() { return projectApi; },
          async maybeSingle() { return { data: project, error: projectError }; },
        };
        return projectApi;
      }
      if (table === 'stores') return storesQuery();
      throw new Error(`Unexpected table ${table}`);
    },
  };
  return { supabase, state };
}

function submittedProject(overrides = {}) {
  return {
    id: 'p1',
    owner_id: 'owner',
    title: 'Boutique',
    category: 'fashion',
    status: 'submitted',
    ...overrides,
  };
}

const ANSWERS = {
  paletteId: 'emerald_night',
  navbarStyle: 'split',
  heroStyle: 'split_focus',
  productGrid: 'three_column',
};

function makeConfiguration() {
  const colors = {
    primary: '#34D399',
    secondary: '#38BDF8',
    surface: '#07130F',
    onPrimary: '#07130F',
    onSurface: '#FFFFFF',
  };
  return {
    schemaVersion: 'theme.v1',
    storeName: 'Lahore Studio',
    storeCategory: 'fashion',
    answers: ANSWERS,
    colors,
    generation: {
      provider: 'groq',
      model: 'llama-3.3-70b-versatile-test',
      fallback: false,
      promptVersion: 'theme-prompt-v1',
      generatedAt: '2026-11-26T10:00:00.000Z',
      attempts: 1,
      adjustedColors: [],
      contrast: {
        primaryOnSurface: 9.2,
        secondaryOnSurface: 8.1,
        onPrimaryOnPrimary: 9.2,
        onSurfaceOnSurface: 17.4,
      },
      originalColors: colors,
    },
  };
}

function fakeThemeSupabase(seed = {}) {
  const tables = {
    projects: seed.projects ?? [{
      id: 'project-1',
      owner_id: 'user-1',
      title: 'Lahore Studio',
      category: 'fashion',
      custom_category: null,
      status: 'submitted',
    }],
    stores: (seed.stores ?? []).map((row) => ({ ...row })),
    store_wizard_sessions: seed.sessions ?? [],
    store_draft_versions: (seed.history ?? []).map((row) => ({ ...row })),
  };
  const insertErrors = seed.insertErrors ?? {};
  const calls = [];

  function matches(row, filters) {
    return Object.entries(filters).every(([key, value]) => row[key] === value);
  }

  function query(table) {
    let filters = {};
    let order = null;
    let limit = null;
    let mode = 'select';
    let writePayload = null;
    let pending = null;

    const listResult = () => {
      let rows = tables[table].filter((row) => matches(row, filters));
      if (order) {
        const [key, options] = order;
        rows = [...rows].sort((a, b) => {
          const left = a[key] ?? 0;
          const right = b[key] ?? 0;
          return options?.ascending === false ? right - left : left - right;
        });
      }
      if (limit !== null) rows = rows.slice(0, limit);
      return { data: rows, error: null };
    };

    const writeResult = () => {
      if (mode === 'insert') {
        if (pending?.error) return { data: null, error: pending.error };
        return { data: pending?.data ?? null, error: null };
      }
      if (mode === 'update') {
        const rows = tables[table].filter((row) => matches(row, filters));
        const updated = { ...(rows[0] ?? {}), ...writePayload };
        if (rows[0]) Object.assign(rows[0], writePayload);
        return { data: rows.length ? updated : null, error: null };
      }
      const rows = listResult().data;
      return { data: rows[0] ?? null, error: null };
    };

    const api = {
      select() { calls.push(['select', table]); return api; },
      eq(key, value) { filters[key] = value; return api; },
      order(key, options) { order = [key, options]; return api; },
      limit(value) { limit = value; return api; },
      maybeSingle() { return Promise.resolve(writeResult()); },
      single() { return Promise.resolve(writeResult()); },
      insert(payload) {
        calls.push(['insert', table, payload]);
        mode = 'insert';
        writePayload = payload;
        const error = insertErrors[table] ?? null;
        if (error) {
          pending = { data: null, error };
          return api;
        }
        const row = { id: `${table}-${randomUUID()}`, ...payload };
        tables[table].push(row);
        pending = { data: row, error: null };
        return api;
      },
      update(payload) {
        calls.push(['update', table, payload]);
        mode = 'update';
        writePayload = payload;
        return api;
      },
      then(resolve, reject) {
        const result = mode === 'select' ? listResult() : writeResult();
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return api;
  }

  return { from: query, tables, calls };
}

test('B2 store provisioning eligibility only allows post-confirmation project statuses', () => {
  assert.deepEqual(
    [...STORE_PROVISIONING_BLOCKED_PROJECT_STATUSES],
    ['draft', 'preliminary_ready'],
  );
  assert.deepEqual(
    [...STORE_PROVISIONING_ALLOWED_PROJECT_STATUSES],
    ['submitted', 'analyzing', 'completed', 'failed'],
  );
  for (const status of ['draft', 'preliminary_ready', null, undefined, '', 'unknown']) {
    assert.equal(isProjectStatusEligibleForStoreProvisioning(status), false, `status=${status}`);
  }
  for (const status of ['submitted', 'analyzing', 'completed', 'failed']) {
    assert.equal(isProjectStatusEligibleForStoreProvisioning(status), true, `status=${status}`);
  }
});

test('B2 resolveProjectStore reuses the existing project storefront and checks ownership', async () => {
  const missing = fakeProjectStoreSupabase({ project: null });
  const notFound = await resolveProjectStore(missing.supabase, 'p1', 'owner', false);
  assert.equal(notFound.status, 404);
  assert.equal(missing.state.insertAttempts, 0);

  const forbidden = fakeProjectStoreSupabase({ project: submittedProject() });
  const denied = await resolveProjectStore(forbidden.supabase, 'p1', 'intruder', false);
  assert.equal(denied.status, 403);
  assert.equal(forbidden.state.insertAttempts, 0);

  const reusedFake = fakeProjectStoreSupabase({
    project: submittedProject(),
    stores: [{ id: 'store-1', owner_id: 'owner', project_id: 'p1', slug: 'boutique', status: 'draft' }],
  });
  const reused = await resolveProjectStore(reusedFake.supabase, 'p1', 'owner', false);
  assert.equal(reused.ok, true);
  assert.equal(reused.status, 200);
  assert.equal(reused.is_new, false);
  assert.equal(reused.store.id, 'store-1');
  assert.equal(reusedFake.state.insertAttempts, 0);

  // An already-existing linked storefront stays resolvable (and editable) even
  // while the project is still draft/preliminary: no new provisioning happens.
  const existingDraft = fakeProjectStoreSupabase({
    project: submittedProject({ status: 'draft' }),
    stores: [{ id: 'store-legacy', owner_id: 'owner', project_id: 'p1', slug: 'boutique', status: 'draft' }],
  });
  const resolvedDraft = await resolveProjectStore(existingDraft.supabase, 'p1', 'owner', false);
  assert.equal(resolvedDraft.ok, true);
  assert.equal(resolvedDraft.is_new, false);
  assert.equal(resolvedDraft.store.id, 'store-legacy');
  assert.equal(existingDraft.state.insertAttempts, 0);
});

test('B2 draft and preliminary projects cannot provision a storefront', async () => {
  for (const status of ['draft', 'preliminary_ready']) {
    const fake = fakeProjectStoreSupabase({ project: submittedProject({ status }) });
    const result = await resolveProjectStore(fake.supabase, 'p1', 'owner', false);
    assert.equal(result.ok, false, `status=${status}`);
    assert.equal(result.status, 409);
    assert.match(result.error, /confirmed and submitted/);
    assert.equal(fake.state.insertAttempts, 0, `status=${status} must not insert`);
  }
});

test('B2 submitted project provisions exactly one draft storefront for its owner', async () => {
  const fake = fakeProjectStoreSupabase({ project: submittedProject() });
  const result = await resolveProjectStore(fake.supabase, 'p1', 'owner', false);
  assert.equal(result.ok, true);
  assert.equal(result.status, 201);
  assert.equal(result.is_new, true);
  assert.equal(result.store.owner_id, 'owner');
  assert.equal(result.store.project_id, 'p1');
  assert.equal(result.store.status, 'draft');
  assert.equal(fake.state.insertAttempts, 1);
  assert.equal(fake.state.stores.length, 1);
  assert.equal(fake.state.insertPayloads[0].owner_id, 'owner');
  assert.equal(fake.state.insertPayloads[0].project_id, 'p1');

  // Admin access is authorized and still provisions for the project owner.
  const adminFake = fakeProjectStoreSupabase({ project: submittedProject() });
  const adminResult = await resolveProjectStore(adminFake.supabase, 'p1', 'admin-1', true);
  assert.equal(adminResult.status, 201);
  assert.equal(adminResult.store.owner_id, 'owner');
  assert.equal(adminFake.state.insertAttempts, 1);
});

test('B2 second independent storefront for the same owner is rejected with a clear conflict', async () => {
  const existingOtherProject = fakeProjectStoreSupabase({
    project: submittedProject(),
    stores: [{
      id: 'store-existing',
      owner_id: 'owner',
      project_id: 'p2',
      slug: 'existing-shop',
      status: 'published',
    }],
  });
  const conflict = await resolveProjectStore(existingOtherProject.supabase, 'p1', 'owner', false);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.existing_store_id, 'store-existing');
  assert.equal(conflict.existing_store_slug, 'existing-shop');
  assert.match(conflict.error, /Only one independent storefront per entrepreneur/);
  assert.equal(existingOtherProject.state.insertAttempts, 0);
  assert.equal(existingOtherProject.state.stores.length, 1);

  // Legacy duplicate storefronts are never auto-selected, merged or deleted.
  const duplicates = fakeProjectStoreSupabase({
    project: submittedProject(),
    stores: [
      { id: 'store-e1', owner_id: 'owner', project_id: 'p2', slug: 'shop-one', status: 'published' },
      { id: 'store-e2', owner_id: 'owner', project_id: 'p3', slug: 'shop-two', status: 'draft' },
    ],
  });
  const duplicateResult = await resolveProjectStore(duplicates.supabase, 'p1', 'owner', false);
  assert.equal(duplicateResult.ok, false);
  assert.equal(duplicateResult.status, 409);
  assert.match(duplicateResult.error, /Manual resolution is required/);
  assert.equal(duplicateResult.existing_store_id, undefined);
  assert.equal(duplicates.state.insertAttempts, 0);
  assert.equal(duplicates.state.stores.length, 2);
});

test('B2 concurrent provisioning races cannot create duplicate storefronts', async () => {
  // Same-project race: the other request won; the stored row is reused.
  const sameProjectRace = fakeProjectStoreSupabase({
    project: submittedProject(),
    insertOutcomes: [{
      error: { code: '23505', message: 'duplicate key value violates unique constraint "uq_stores_project_id_task9"' },
      addStoreOnRace: { id: 'store-winner', owner_id: 'owner', project_id: 'p1', slug: 'boutique', status: 'draft' },
    }],
  });
  const reused = await resolveProjectStore(sameProjectRace.supabase, 'p1', 'owner', false);
  assert.equal(reused.ok, true);
  assert.equal(reused.status, 200);
  assert.equal(reused.is_new, false);
  assert.equal(reused.store.id, 'store-winner');
  assert.equal(sameProjectRace.state.insertAttempts, 1);
  assert.equal(sameProjectRace.state.stores.length, 1);

  // Owner race: another project for the same owner won; clear 409 conflict.
  const ownerRace = fakeProjectStoreSupabase({
    project: submittedProject(),
    insertOutcomes: [{
      error: { code: '23505', message: 'duplicate key value violates unique constraint "uq_stores_owner_id_one_storefront"' },
      addStoreOnRace: { id: 'store-other', owner_id: 'owner', project_id: 'p2', slug: 'other-shop', status: 'draft' },
    }],
  });
  const conflict = await resolveProjectStore(ownerRace.supabase, 'p1', 'owner', false);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.existing_store_id, 'store-other');
  assert.match(conflict.error, /Only one independent storefront per entrepreneur/);
  assert.equal(ownerRace.state.insertAttempts, 1);
  assert.equal(ownerRace.state.stores.length, 1);

  // A slug collision retries the next candidate without creating duplicates.
  const slugCollision = fakeProjectStoreSupabase({
    project: submittedProject(),
    insertOutcomes: [{ error: { code: '23505', message: 'duplicate key value violates unique constraint "stores_slug_key"' } }],
  });
  const retried = await resolveProjectStore(slugCollision.supabase, 'p1', 'owner', false);
  assert.equal(retried.ok, true);
  assert.equal(retried.status, 201);
  assert.equal(slugCollision.state.insertAttempts, 2);
  assert.equal(slugCollision.state.stores.length, 1);
  assert.notEqual(
    slugCollision.state.insertPayloads[0].slug,
    slugCollision.state.insertPayloads[1].slug,
  );

  // Exhausted slug candidates and unexpected database errors fail without partial rows.
  const exhausted = fakeProjectStoreSupabase({
    project: submittedProject(),
    insertOutcomes: Array.from({ length: 10 }, () => ({
      error: { code: '23505', message: 'duplicate key value violates unique constraint "stores_slug_key"' },
    })),
  });
  const exhaustedResult = await resolveProjectStore(exhausted.supabase, 'p1', 'owner', false);
  assert.equal(exhaustedResult.ok, false);
  assert.equal(exhaustedResult.status, 409);
  assert.ok(exhausted.state.insertAttempts >= 2);
  assert.equal(exhausted.state.stores.length, 0);

  const dbFailure = fakeProjectStoreSupabase({
    project: submittedProject(),
    insertOutcomes: [{ error: { code: 'XX000', message: 'database unavailable' } }],
  });
  const failedResult = await resolveProjectStore(dbFailure.supabase, 'p1', 'owner', false);
  assert.equal(failedResult.ok, false);
  assert.equal(failedResult.status, 500);
  assert.match(failedResult.error, /database unavailable/);
  assert.equal(dbFailure.state.stores.length, 0);
});

test('B2 theme persistence enforces one storefront and project eligibility', async () => {
  for (const status of ['draft', 'preliminary_ready']) {
    const fake = fakeThemeSupabase({
      projects: [{
        id: 'project-1', owner_id: 'user-1', title: 'Lahore Studio', category: 'fashion',
        custom_category: null, status,
      }],
    });
    await assert.rejects(
      () => saveThemeConfiguration(fake, 'project-1', 'user-1', ANSWERS, makeConfiguration()),
      (error) => error instanceof ThemePersistenceError
        && error.code === 'conflict'
        && error.status === 409
        && /confirmed and submitted/.test(error.message),
      `status=${status}`,
    );
    assert.equal(fake.tables.stores.length, 0);
  }

  const existingOtherProject = fakeThemeSupabase({
    stores: [{
      id: 'store-other', owner_id: 'user-1', project_id: 'project-2', name: 'Other Store',
      slug: 'other-store', status: 'published', theme_config: {}, theme_config_version: 1,
    }],
  });
  await assert.rejects(
    () => saveThemeConfiguration(existingOtherProject, 'project-1', 'user-1', ANSWERS, makeConfiguration()),
    (error) => error instanceof ThemePersistenceError
      && error.code === 'conflict'
      && /already own a storefront/.test(error.message),
  );
  assert.equal(existingOtherProject.tables.stores.length, 1);

  const duplicates = fakeThemeSupabase({
    stores: [
      { id: 'store-1', owner_id: 'user-1', project_id: 'project-2', name: 'One', slug: 'one', status: 'draft', theme_config: {}, theme_config_version: 0 },
      { id: 'store-2', owner_id: 'user-1', project_id: 'project-3', name: 'Two', slug: 'two', status: 'draft', theme_config: {}, theme_config_version: 0 },
    ],
  });
  await assert.rejects(
    () => saveThemeConfiguration(duplicates, 'project-1', 'user-1', ANSWERS, makeConfiguration()),
    (error) => error instanceof ThemePersistenceError
      && error.code === 'conflict'
      && /Manual resolution is required/.test(error.message),
  );
  assert.equal(duplicates.tables.stores.length, 2);

  const created = fakeThemeSupabase();
  const saved = await saveThemeConfiguration(created, 'project-1', 'user-1', ANSWERS, makeConfiguration());
  assert.equal(saved.version, 1);
  assert.equal(saved.previousPreserved, false);
  assert.equal(created.tables.stores.length, 1);
  assert.equal(created.tables.stores[0].status, 'draft');
  assert.equal(created.tables.stores[0].owner_id, 'user-1');
  assert.equal(created.tables.stores[0].project_id, 'project-1');

  // Existing storefront remains editable regardless of project status.
  const editable = fakeThemeSupabase({
    projects: [{
      id: 'project-1', owner_id: 'user-1', title: 'Lahore Studio', category: 'fashion',
      custom_category: null, status: 'preliminary_ready',
    }],
    stores: [{
      id: 'store-1', owner_id: 'user-1', project_id: 'project-1', name: 'Lahore Studio',
      status: 'draft', theme_config: {}, theme_config_version: 0,
    }],
  });
  const edited = await saveThemeConfiguration(editable, 'project-1', 'user-1', ANSWERS, makeConfiguration());
  assert.equal(edited.storeId, 'store-1');
  assert.equal(edited.version, 1);
  assert.equal(editable.tables.stores.length, 1);

  const raced = fakeThemeSupabase({
    insertErrors: {
      stores: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_stores_owner_id_one_storefront"',
      },
    },
  });
  await assert.rejects(
    () => saveThemeConfiguration(raced, 'project-1', 'user-1', ANSWERS, makeConfiguration()),
    (error) => error instanceof ThemePersistenceError
      && error.code === 'conflict'
      && /Only one independent storefront per entrepreneur/.test(error.message),
  );
  assert.equal(raced.tables.stores.length, 0);
  assert.equal(raced.calls.filter((call) => call[0] === 'insert' && call[1] === 'stores').length, 3);
});

test('B2 migration enforces owner uniqueness atomically, fails closed and stays non-destructive', () => {
  const migration = read('supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql');
  assert.ok(migration.includes('begin;'));
  assert.ok(migration.includes('commit;'));
  assert.equal((migration.match(/create unique index if not exists/gi) ?? []).length, 1);
  assert.match(migration, /create unique index if not exists uq_stores_owner_id_one_storefront\s+on public\.stores \(owner_id\)/i);
  assert.ok(migration.includes('having count(*) > 1'));
  assert.match(migration, /if v_duplicate_owners > 0 then\s+raise exception/i);
  assert.ok(migration.includes('no store was deleted, merged or reassigned'));
  assert.ok(migration.includes('create or replace function public.enforce_store_provisioning_eligibility()'));
  assert.ok(migration.includes('before insert on public.stores'));
  assert.ok(migration.includes("in ('draft', 'preliminary_ready')"));
  assert.ok(migration.includes("errcode = 'P0001'"));
  assert.ok(migration.includes('Manual rollback'));

  const preflight = migration.indexOf('if v_duplicate_owners > 0 then');
  const uniqueIndex = migration.indexOf('create unique index if not exists uq_stores_owner_id_one_storefront');
  const trigger = migration.indexOf('create trigger trg_stores_provisioning_eligibility');
  assert.ok(preflight > 0 && preflight < uniqueIndex && uniqueIndex < trigger);

  // Forward-only: never mutates/deletes records and never constrains projects/attempts.
  assert.equal(/\bdelete\s+from\b/i.test(migration), false);
  assert.equal(/\btruncate\b/i.test(migration), false);
  assert.equal(/\bupdate\s+public\.stores\b/i.test(migration), false);
  assert.equal(/\balter\s+table\s+public\.projects\b/i.test(migration), false);
  assert.equal(/\bon\s+public\.projects\b/i.test(migration), false);
  assert.equal(migration.includes('feasibility_attempts'), false);
});

test('B2 manual audit SQL and offline audit report are strictly read-only', () => {
  const auditSql = read('supabase/manual/b2_storefront_duplicate_audit.sql');
  assert.ok(auditSql.includes('READ-ONLY'));
  assert.equal(/\binsert\s+into\b/i.test(auditSql), false);
  assert.equal(/\bdelete\s+from\b/i.test(auditSql), false);
  assert.equal(/\bupdate\s+public\./i.test(auditSql), false);
  assert.equal(/\bmerge\s+into\b/i.test(auditSql), false);
  assert.ok(auditSql.includes('from public.stores'));
  assert.ok(auditSql.includes('having count(*) > 1'));
  assert.ok(auditSql.includes("p.status::text in ('draft', 'preliminary_ready')"));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase-b2-audit-'));
  const reportPath = path.join(tmpDir, 'report.md');
  const stdout = execFileSync(process.execPath, [
    path.join(root, 'scripts/audit-storefront-ownership.mjs'),
    '--input', path.join(root, 'tests/fixtures/b2-storefront-audit-stores.json'),
    '--projects', path.join(root, 'tests/fixtures/b2-storefront-audit-projects.json'),
    '--output', reportPath,
  ], { encoding: 'utf8' });
  const report = fs.readFileSync(reportPath, 'utf8');

  for (const needle of [
    'Duplicate owners (manual resolution required)',
    'Owner `owner-e`',
    'store-e1',
    'store-e2',
    'Orphaned storefronts',
    'store-d',
    'Project relationship issues',
    'store-c',
    'Existing stores linked to draft/preliminary projects',
    'store-f',
    'Safety statement',
    'No storefront was deleted, merged, reassigned or automatically selected.',
  ]) {
    assert.ok(report.includes(needle), `audit report missing: ${needle}`);
  }

  const summary = JSON.parse(stdout.trim().split(/\r?\n/).pop());
  assert.deepEqual(summary, {
    totalStores: 7,
    distinctOwners: 6,
    duplicateOwners: 1,
    orphanStores: 1,
    projectRelationshipIssues: 1,
    duplicateProjects: 0,
    draftProjectStores: 1,
  });

  // The database mode refuses non-local hosts before creating any client.
  const refused = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/audit-storefront-ownership.mjs'), '--local-db'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: 'https://rspoyvqyzynqhiyjajbu.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'not-a-real-key',
      },
    },
  );
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Refusing to query non-local Supabase host/);
  assert.equal(refused.stdout.includes('store-e1'), false);
});

test('B2 backend and route source wiring propagates conflicts and never deletes stores', () => {
  const projectStore = read('apps/backend/src/lib/store-management/project-store.ts');
  assert.ok(projectStore.includes('isProjectStatusEligibleForStoreProvisioning(row.status)'));
  assert.ok(projectStore.includes('Manual resolution is required'));
  assert.ok(projectStore.includes('Only one independent storefront per entrepreneur is allowed'));
  assert.ok(projectStore.includes('is_new: false'));
  assert.equal(/\bdelete\s+from\b|\.delete\(/i.test(projectStore), false);

  const persistence = read('apps/backend/src/lib/theme/persistence.ts');
  assert.ok(persistence.includes('isProjectStatusEligibleForStoreProvisioning(project.status)'));
  assert.ok(persistence.includes('listOwnerStores(supabase, ownerId)'));
  assert.ok(persistence.includes('Multiple storefronts already exist for this owner'));
  assert.ok(persistence.includes('Only one independent storefront per entrepreneur is allowed.'));
  assert.equal(/\.delete\(/.test(persistence), false);

  const storeRoute = read('apps/backend/src/app/api/projects/[id]/store/route.ts');
  assert.ok(storeRoute.includes('resolveProjectStore'));
  assert.ok(storeRoute.includes('supabase.auth.getUser()'));
  assert.ok(storeRoute.includes('status: result.status'));

  const wizardRoute = read('apps/backend/src/app/api/projects/[id]/storefront-wizard/route.ts');
  assert.ok(wizardRoute.includes('resolveProjectStore'));
  assert.ok(wizardRoute.includes('status: resolved.status'));
});
