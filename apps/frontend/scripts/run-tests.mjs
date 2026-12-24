import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const testsDir = path.join(repoRoot, 'tests');

if (!fs.existsSync(testsDir)) {
  console.error(`Frontend test runner could not locate tests directory at: ${testsDir}`);
  process.exit(1);
}

const DEFAULT_FRONTEND_TESTS = [
  'tests/module2-wizard-project.test.mjs',
  'tests/module7-theme-configurator.test.mjs',
  'tests/module8-guest-checkout.test.mjs',
  'tests/module8-seo.test.mjs',
  'tests/module8-storefront-deployment.test.mjs',
  'tests/phase4-security-hardening.test.mjs',
  'tests/production-wizard-autosave.test.mjs',
  'tests/task3-wizard-feasibility.test.mjs',
  'tests/task8-oauth-project-authorization.test.mjs',
  'tests/task9-1-checkout-idempotency-fallback.test.mjs',
  'tests/task10-storefront-seo-integrity.test.mjs',
  'tests/task13-production-hardening.test.mjs',
];

const requestedArgs = process.argv.slice(2);
const testTargets =
  requestedArgs.length > 0
    ? requestedArgs
    : DEFAULT_FRONTEND_TESTS.filter((relPath) => fs.existsSync(path.join(repoRoot, relPath)));

if (testTargets.length === 0) {
  console.error(`No frontend test files found under: ${testsDir}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...testTargets], {
  cwd: repoRoot,
  stdio: 'inherit',
});

if (result.error) {
  console.error('Failed to launch node --test:', result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
