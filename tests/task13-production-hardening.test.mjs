/**
 * Task 13 — production-readiness hardening regressions.
 * Run: node --test tests/task13-production-hardening.test.mjs
 *
 * Exercises pure helpers directly and asserts the security/SEO wiring that was
 * corrected after the production-readiness audit. No network calls are made.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { timingSafeEqualString, assertCronAuthorized } = await import('../apps/backend/src/lib/security/cron-auth.ts');
const { normalizeGaMeasurementId } = await import('../apps/backend/src/lib/analytics/ga.ts');
const { resolveAuthErrorMessage } = await import('../apps/backend/src/lib/auth/error-messages.ts');
const { checkRateLimit, resetRateLimits } = await import('../apps/backend/src/lib/security/rate-limit.ts');
const robots = (await import('../apps/backend/src/app/robots.ts')).default;

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('cron secret comparison is constant-time and rejects prefixes', () => {
  assert.equal(timingSafeEqualString('unit-test-cron-secret', 'unit-test-cron-secret'), true);
  assert.equal(timingSafeEqualString('unit-test-cron-secret', 'unit-test-cron-secreT'), false);
  assert.equal(timingSafeEqualString('unit-test-cron-secret', 'unit-test-cron-secret-extra'), false);
  assert.equal(timingSafeEqualString('short', 'a-much-longer-value'), false);
  assert.equal(timingSafeEqualString('', 'non-empty'), false);
  assert.equal(timingSafeEqualString('ünïcode-✓', 'ünïcode-✓'), true);

  const saved = process.env.CRON_SECRET;
  try {
    process.env.CRON_SECRET = 'unit-test-cron-secret';
    assert.equal(
      assertCronAuthorized(
        new Request('https://example.test/api/cron/rent-cache', {
          headers: { authorization: 'Bearer unit-test-cron-secre' },
        })
      ).status,
      401
    );
    assert.equal(
      assertCronAuthorized(
        new Request('https://example.test/api/cron/rent-cache', {
          headers: { 'x-cron-secret': 'unit-test-cron-secret' },
        })
      ).ok,
      true
    );
  } finally {
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
  }

  const source = read('apps/backend/src/lib/security/cron-auth.ts');
  assert.ok(source.includes('timingSafeEqualString(provided, configured)'));
  assert.equal(source.includes('provided !== configured'), false);
});

test('only well-formed GA4 measurement IDs reach the inline analytics script', () => {
  assert.equal(normalizeGaMeasurementId('G-ABC123XYZ'), 'G-ABC123XYZ');
  assert.equal(normalizeGaMeasurementId(' g-abc123xyz '), 'G-ABC123XYZ');
  assert.equal(normalizeGaMeasurementId(''), null);
  assert.equal(normalizeGaMeasurementId(undefined), null);
  assert.equal(normalizeGaMeasurementId('UA-12345-1'), null);
  assert.equal(normalizeGaMeasurementId('G-123'), null);
  assert.equal(normalizeGaMeasurementId('G-1234\');alert(1);//'), null);

  const consent = read('apps/frontend/src/components/CookieConsent.tsx');
  assert.ok(consent.includes('normalizeGaMeasurementId'));
  assert.equal(consent.includes('process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;'), false);
});

test('auth callbacks expose stable codes instead of provider error text', () => {
  assert.match(resolveAuthErrorMessage('access_denied'), /cancelled/i);
  assert.match(resolveAuthErrorMessage('oauth_failed'), /could not be completed/i);
  assert.match(resolveAuthErrorMessage('auth_exchange_failed'), /could not be completed/i);
  assert.match(resolveAuthErrorMessage('Invalid login credentials'), /could not be completed/i);
  assert.equal(resolveAuthErrorMessage(null), '');
  assert.equal(resolveAuthErrorMessage('  '), '');

  const callback = read('apps/frontend/src/app/auth/callback/route.ts');
  assert.ok(callback.includes("'oauth_failed'"));
  assert.ok(callback.includes("'auth_exchange_failed'"));
  assert.equal(callback.includes("error_description || error"), false);
  assert.equal(callback.includes("searchParams.set('error', exchangeError.message)"), false);
  assert.ok(read('apps/frontend/src/app/login/page.tsx').includes('resolveAuthErrorMessage'));
});

test('root metadata no longer advertises the home page as every page canonical', () => {
  const layout = read('apps/frontend/src/app/layout.tsx');
  assert.equal(layout.includes("alternates: { canonical: '/' }"), false);
  assert.ok(read('apps/frontend/src/app/market-intelligence/layout.tsx').includes("canonical: '/market-intelligence'"));
});

test('robots excludes exact private route roots as well as trailing-slash variants', () => {
  const rules = robots().rules[0];
  for (const route of ['/admin', '/account', '/api', '/auth', '/login', '/reset-password', '/update-password', '/wizard', '/projects']) {
    assert.ok(rules.disallow.includes(route), `robots must disallow ${route}`);
    assert.ok(rules.disallow.includes(`${route}/`), `robots must disallow ${route}/`);
  }
});

test('rate limits guard public ML inference and guest order lookup', () => {
  resetRateLimits();
  const options = { limit: 2, windowMs: 60_000 };
  assert.equal(checkRateLimit('task13-limit', options).allowed, true);
  assert.equal(checkRateLimit('task13-limit', options).allowed, true);
  const blocked = checkRateLimit('task13-limit', options);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  resetRateLimits();

  const demand = read('apps/backend/src/app/api/market/demand-analysis/route.ts');
  assert.ok(demand.includes('checkRateLimit('));
  assert.ok(demand.includes('getClientIp(request)'));
  assert.ok(demand.includes('status: 429'));

  const lookup = read('apps/backend/src/lib/store-management/guest-order-lookup-route.ts');
  assert.ok(lookup.includes('checkRateLimit('));
  assert.ok(lookup.includes('getClientIp(req)'));
  assert.ok(lookup.includes('status: 429'));
});

test('dataset provenance failures fail closed', () => {
  const route = read('apps/backend/src/app/api/ml/datasets/route.ts');
  assert.ok(route.includes('const { error: insertError } = await supabase.from(\'ml_datasets\')'));
  assert.ok(route.includes('if (insertError)'));
  assert.ok(route.includes('status: 500'));
  assert.equal(route.includes("console.warn('Note: ml_datasets table insert:'"), false);
});

test('CI runs the governance suite, Python compile check, and branch pushes', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.ok(ci.includes("'feat/**'"));
  assert.ok(ci.includes('python ml-service/test_task12_1_governance.py'));
  assert.ok(ci.includes('python -m compileall -q ml-service'));
  assert.ok(ci.includes('run: npm test'));

  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.test, 'node --test "tests/*.test.mjs"');
});
