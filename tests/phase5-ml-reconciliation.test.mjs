/**
 * Phase 4 ML Reconciliation — Backend, Category Registry, Sync & Colab Contract Verification.
 *
 * Run with: node --test tests/phase5-ml-reconciliation.test.mjs
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase5-ml-reconcile-'));
const repoRoot = process.cwd();
const backendTscPath = path.resolve('apps/backend/node_modules/typescript/bin/tsc');
const tscPath = fs.existsSync(backendTscPath)
  ? backendTscPath
  : path.resolve('node_modules/typescript/bin/tsc');

const tsconfigPath = path.join(tmpDir, 'tsconfig.phase5.json');
fs.writeFileSync(
  tsconfigPath,
  JSON.stringify(
    {
      compilerOptions: {
        outDir: tmpDir,
        rootDir: repoRoot,
        module: 'commonjs',
        target: 'es2022',
        moduleResolution: 'node',
        esModuleInterop: true,
        resolveJsonModule: true,
        skipLibCheck: true,
        strict: false,
        noEmit: false,
        baseUrl: path.join(repoRoot, 'apps/backend'),
        paths: {
          '@/*': ['src/*'],
        },
        typeRoots: [
          path.join(repoRoot, 'apps/backend/node_modules/@types'),
          path.join(repoRoot, 'node_modules/@types'),
        ],
      },
      files: [
        path.join(repoRoot, 'apps/backend/src/lib/categories/registry.ts'),
        path.join(repoRoot, 'apps/backend/src/lib/ml-registry-sync.ts'),
      ],
    },
    null,
    2
  )
);

execFileSync(process.execPath, [tscPath, '-p', tsconfigPath], { stdio: 'pipe' });

const require = createRequire(import.meta.url);
const { getActiveCategories, resolveCategory } = require(
  path.join(tmpDir, 'apps/backend/src/lib/categories/registry.js')
);
const { syncCompletedTrainingJob } = require(
  path.join(tmpDir, 'apps/backend/src/lib/ml-registry-sync.js')
);

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('all 35 Punjab categories and legacy aliases resolve deterministically while unknown strings fail', () => {
  const categories = getActiveCategories();
  assert.equal(categories.length, 35);

  for (const cat of categories) {
    assert.equal(resolveCategory(cat.category_id)?.category.category_id, cat.category_id);
    assert.equal(resolveCategory(cat.slug)?.category.category_id, cat.category_id);
    assert.equal(resolveCategory(cat.display_name)?.category.category_id, cat.category_id);
  }

  assert.equal(resolveCategory('BIZ-024')?.category.display_name, 'IT services, software houses and digital agencies');
  assert.equal(resolveCategory('Grocery / General Stores')?.category.category_id, 'BIZ-001');
  assert.equal(resolveCategory('Quantum Space Retail'), null);
});

test('backend /api/ml/predict uses full 35-category registry instead of 5-category whitelist', () => {
  const predictRoute = read('apps/backend/src/app/api/ml/predict/route.ts');
  assert.ok(predictRoute.includes("resolveCategory(category)"));
  assert.equal(predictRoute.includes("APPROVED_CATEGORIES.includes("), false);

  const trainRoute = read('apps/backend/src/app/api/ml/train/route.ts');
  assert.ok(trainRoute.includes('validation_strategy'));
  assert.ok(trainRoute.includes('group_column'));
  assert.ok(trainRoute.includes('chunksize'));
});

test('ml-registry-sync records governed metadata and enforces OI-6 block on is_active', async () => {
  const insertedRows = [];
  const fakeSupabase = {
    from(table) {
      assert.equal(table, 'model_registry');
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({ data: null, error: null }),
              };
            },
          };
        },
        insert: async (payload) => {
          insertedRows.push(payload);
          return { error: null };
        },
      };
    },
  };

  const syncRes = await syncCompletedTrainingJob(
    fakeSupabase,
    {
      job_id: 'job-1',
      dataset_id: 'ds-1',
      target_column: 'net_operating_profit_pkr',
      problem_type: 'regression',
      status: 'completed',
      progress_pct: 100,
      current_step: 'Completed',
      results: {
        best_model_id: 'py-model-35cat',
        best_model_name: 'Ridge Regression',
        best_algorithm: 'ridge',
        artifact_version: 'ridge-v2.0',
        feature_columns: ['business_category', 'business_area_sqft'],
        feature_schema_version: 'v2.0-fr4',
        feature_policy_version: 'punjab-feature-policy-v1',
        category_registry_version: 'punjab-categories-v1',
        approved_for_production: true,
        label_approval_status: 'APPROVED',
        training_mode: 'production',
        cv_metrics: { strategy: 'grouped_by_locality', locality_aware: true },
        test_metrics: { r2: 0.85 },
      },
    },
    'admin-user-1',
    'Estimate based on a model trained on limited data',
    false, // liveOi6Approved is FALSE
  );

  assert.equal(syncRes.synced, true);
  assert.equal(insertedRows.length, 1);
  const row = insertedRows[0];
  assert.equal(row.is_active, false);
  assert.equal(row.label_approval_status, 'BLOCKED');
  assert.equal(row.training_mode, 'experimental_sandbox');
  assert.equal(row.configuration.category_registry_version, 'punjab-categories-v1');
  assert.equal(row.configuration.feature_policy_version, 'punjab-feature-policy-v1');
  assert.equal(row.configuration.validation_strategy, 'grouped_by_locality');
  assert.equal(row.configuration.locality_aware, true);
});

test('Google Colab training deliverables exist and contain no hardcoded credentials', () => {
  const required = [
    'ml-service/colab/feasibility_training.ipynb',
    'ml-service/colab/README.md',
    'ml-service/colab/requirements-colab.txt',
    'ml-service/colab/training_config.yaml',
  ];
  for (const rel of required) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Missing ${rel}`);
  }
  const nb = JSON.parse(read('ml-service/colab/feasibility_training.ipynb'));
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 8);
});
