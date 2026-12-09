/**
 * Task 11 — admin sync reliability and API protection.
 *
 * Run: node --test tests/task11-admin-sync-api-protection.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { handleAdminSyncPost } = await import('../apps/backend/src/lib/store-management/admin-sync.ts');
const { handleAnalyticsEventPost } = await import('../apps/backend/src/lib/analytics/events-route.ts');
const { resetRateLimits } = await import('../apps/backend/src/lib/security/rate-limit.ts');
const { handleMarketTrendsGet, clearMarketTrendCache } =
  await import('../apps/backend/src/lib/market/trends-route.ts');
const { validateEventPayload } = await import('../apps/backend/src/lib/analytics/events.ts');

const STORE_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_USER = { id: 'admin-user' };

function authClient({ user = ADMIN_USER, profile = { role: 'admin' }, profileError = null } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from(table) {
      const entry = { table, calls: [] };
      calls.push(entry);
      const profileBuilder = {
        select() { return profileBuilder; },
        eq() { return profileBuilder; },
        maybeSingle: async () => ({ data: profile, error: profileError }),
      };
      return table === 'profiles' ? profileBuilder : { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: null }) };
    },
  };
}

function adminClientMock({ configRows = [{ config_key: 'scoring_thresholds', description: 'd', payload: { x: 1 }, updated_at: '2026-01-01T00:00:00.000Z' }], configError = null, rentRows = [{ city: 'Lahore', area: 'Gulberg', rent_per_sqft_pkr: 240 }], rentError = null, auditError = null } = {}) {
  const calls = { config: [], rent: [], audit: [] };
  return {
    calls,
    from(table) {
      if (table === 'system_config') {
        return {
          select: () => ({
            then: (resolve, reject) => Promise.resolve({ data: configRows, error: configError }).then(resolve, reject),
          }),
        };
      }
      if (table === 'rent_cache') {
        return {
          select: () => ({
            limit: () => ({
              then: (resolve, reject) => Promise.resolve({ data: rentRows, error: rentError }).then(resolve, reject),
            }),
          }),
        };
      }
      if (table === 'config_sync_audit_log') {
        return {
          insert: (entry) => {
            calls.audit.push(entry);
            return Promise.resolve({ data: null, error: auditError });
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

function githubFetchFactory({ getOk = true, getStatus = 200, putOk = true, putStatus = 200, message = 'ok', sha = 'new-sha' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (!init.method || init.method === 'GET') {
      if (!getOk) return new Response(JSON.stringify({ message }), { status: getStatus });
      return new Response(JSON.stringify({ sha: 'old-sha' }), { status: 200 });
    }
    if (putOk) return new Response(JSON.stringify({ commit: { sha } }), { status: putStatus });
    return new Response(JSON.stringify({ message }), { status: putStatus });
  };
  return { fetchImpl, calls };
}

function adminRequest() {
  return new Request('https://app.example.com/api/admin/sync', { method: 'POST' });
}

function adminDeps(overrides = {}) {
  const auth = overrides.auth ?? authClient();
  const admin = overrides.admin ?? adminClientMock();
  const gh = overrides.github ?? githubFetchFactory();
  return {
    auth,
    admin,
    gh,
    deps: {
      createClient: async () => auth,
      createAdminClient: () => admin,
      githubFetch: gh.fetchImpl,
      env: {
        GITHUB_SYNC_TOKEN: 'secret-token',
        GITHUB_SYNC_REPO: 'owner/repo',
        GITHUB_SYNC_BRANCH: 'main',
        ...overrides.env,
      },
      now: () => '2026-01-01T00:00:00.000Z',
      ...overrides.deps,
    },
  };
}

test('admin sync rejects unauthenticated requests', async () => {
  const { admin, gh, deps } = adminDeps({ auth: authClient({ user: null }) });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  assert.equal(res.status, 401);
  assert.equal(gh.calls.length, 0);
  assert.equal(admin.calls.audit.length, 0);
});

test('admin sync rejects non-admin users', async () => {
  const { gh, deps } = adminDeps({ auth: authClient({ profile: { role: 'user' } }) });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  assert.equal(res.status, 403);
  assert.equal(gh.calls.length, 0);
});

test('admin sync succeeds for authorized admins', async () => {
  const { admin, deps } = adminDeps();
  const res = await handleAdminSyncPost(adminRequest(), deps);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.audit_recorded, true);
  assert.equal(admin.calls.audit.length, 1);
  assert.equal(admin.calls.audit[0].status, 'success');
});

test('admin sync stops when configuration query fails', async () => {
  const admin = adminClientMock({ configError: { message: 'config down' } });
  const { gh, deps } = adminDeps({ admin });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  assert.equal(res.status, 500);
  assert.equal(gh.calls.length, 0);
  assert.equal(admin.calls.audit[0].status, 'failed');
});

test('admin sync stops when rent-cache query fails', async () => {
  const admin = adminClientMock({ rentError: { message: 'rent down' } });
  const { gh, deps } = adminDeps({ admin });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  assert.equal(res.status, 500);
  assert.equal(gh.calls.length, 0);
  assert.equal(admin.calls.audit[0].status, 'failed');
});

test('admin sync stops for invalid export data', async () => {
  const admin = adminClientMock({ configRows: [{ config_key: '   ' }] });
  const { gh, deps } = adminDeps({ admin });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  assert.equal(res.status, 422);
  assert.equal(gh.calls.length, 0);
});

test('admin sync reports external GitHub failures', async () => {
  const gh = githubFetchFactory({ putOk: false, putStatus: 500, message: 'github down' });
  const { admin, deps } = adminDeps({ github: gh });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  const body = await res.json();
  assert.equal(res.status, 502);
  assert.equal(body.success, false);
  assert.equal(admin.calls.audit[0].status, 'failed');
});

test('admin sync reports audit-write failure after GitHub success', async () => {
  const admin = adminClientMock({ auditError: { message: 'audit down' } });
  const { deps } = adminDeps({ admin });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.equal(body.github_success, true);
  assert.equal(body.audit_recorded, false);
  assert.equal(body.success, false);
});

test('admin sync does not leak secrets', async () => {
  const gh = githubFetchFactory({ putOk: false, putStatus: 500, message: 'bad token secret-token' });
  const { deps } = adminDeps({ github: gh });
  const res = await handleAdminSyncPost(adminRequest(), deps);
  const body = await res.json();
  assert.equal(res.status, 502);
  assert.equal(String(body.error).includes('secret-token'), false);
});

// Analytics
function analyticsClient({ store = { id: STORE_ID, is_banned: false, status: 'published' }, storeError = null, insertError = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      if (table === 'stores') {
        return {
          select() { return this; },
          eq() { return this; },
          maybeSingle: async () => ({ data: store, error: storeError }),
        };
      }
      if (table === 'store_analytics_events') {
        return {
          insert: (row) => {
            calls.push(row);
            return Promise.resolve({ error: insertError });
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

function analyticsRequest(body, ip = '203.0.113.10') {
  return new Request(`https://app.example.com/api/stores/${STORE_ID}/analytics/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

const analyticsContext = { params: Promise.resolve({ id: STORE_ID }) };

test('analytics accepts valid anonymous events', async () => {
  resetRateLimits();
  const client = analyticsClient();
  const res = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'page_view', session_id: 'session-1', metadata: { page: 'home' } }),
    analyticsContext,
    { createClient: async () => client },
  );
  const body = await res.json();
  assert.equal(res.status, 201);
  assert.equal(body.success, true);
  assert.equal(client.calls.length, 1);
});

test('analytics rejects invalid store IDs and payloads', async () => {
  resetRateLimits();
  const invalidStoreContext = { params: Promise.resolve({ id: 'not-a-uuid' }) };
  const res = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'page_view', session_id: 'session-1' }),
    invalidStoreContext,
    { createClient: async () => analyticsClient() },
  );
  assert.equal(res.status, 400);

  const client = analyticsClient();
  const invalidEvent = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'not_allowed', session_id: 'session-1' }),
    analyticsContext,
    { createClient: async () => client },
  );
  assert.equal(invalidEvent.status, 422);
});

test('analytics rejects oversized payloads and unsupported metadata', async () => {
  resetRateLimits();
  const client = analyticsClient();
  const oversized = 'x'.repeat(20 * 1024);
  const res = await handleAnalyticsEventPost(
    new Request(`https://app.example.com/api/stores/${STORE_ID}/analytics/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(20 * 1024), 'x-forwarded-for': '203.0.113.11' },
      body: JSON.stringify({ event_type: 'page_view', session_id: 'session-1', metadata: { blob: oversized } }),
    }),
    analyticsContext,
    { createClient: async () => client },
  );
  assert.ok([413, 422].includes(res.status));

  const badMetadata = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'page_view', session_id: 'session-1', metadata: { nested: { x: 1 } } }, '203.0.113.12'),
    analyticsContext,
    { createClient: async () => client },
  );
  assert.equal(badMetadata.status, 422);
});

test('analytics handles database failures safely', async () => {
  resetRateLimits();
  const storeFailure = analyticsClient({ store: null, storeError: { message: 'db down' } });
  const res = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'page_view', session_id: 'session-1' }, '203.0.113.13'),
    analyticsContext,
    { createClient: async () => storeFailure },
  );
  assert.equal(res.status, 500);

  const insertFailure = analyticsClient({ insertError: { message: 'insert down' } });
  const res2 = await handleAnalyticsEventPost(
    analyticsRequest({ event_type: 'page_view', session_id: 'session-1' }, '203.0.113.14'),
    analyticsContext,
    { createClient: async () => insertFailure },
  );
  assert.equal(res2.status, 500);
});

test('analytics enforces abuse protection', async () => {
  resetRateLimits();
  const client = analyticsClient();
  let lastStatus = 201;
  for (let i = 0; i < 101; i += 1) {
    const res = await handleAnalyticsEventPost(
      analyticsRequest({ event_type: 'page_view', session_id: `session-${i}` }, '203.0.113.15'),
      analyticsContext,
      { createClient: async () => client },
    );
    lastStatus = res.status;
    if (res.status === 429) break;
  }
  assert.equal(lastStatus, 429);
});

// Market trends
function trendsRequest(params = '') {
  return new Request(`https://app.example.com/api/market/trends?${params}`);
}

test('market trends validates requests and rate limits', async () => {
  clearMarketTrendCache();
  resetRateLimits();
  const client = { getTrends: async () => ({ source: 'live_google_trends', keywords: ['lawn'], interest_over_time: [], related_queries: {}, analytics: {} }) };
  const ok = await handleMarketTrendsGet(trendsRequest('keywords=lawn'), { mlClient: client });
  assert.equal(ok.status, 200);

  const invalidCategory = await handleMarketTrendsGet(trendsRequest('keywords=lawn&category=abc'), { mlClient: client });
  assert.equal(invalidCategory.status, 400);

  const invalidDate = await handleMarketTrendsGet(trendsRequest('keywords=lawn&start_date=2026-99-99'), { mlClient: client });
  assert.equal(invalidDate.status, 400);

  const tooMany = await handleMarketTrendsGet(trendsRequest(`keywords=${Array(6).fill('kw').join(',')}`), { mlClient: client });
  assert.equal(tooMany.status, 400);

  let lastStatus = 200;
  for (let i = 0; i < 21; i += 1) {
    clearMarketTrendCache();
    const res = await handleMarketTrendsGet(trendsRequest(`keywords=trend${i}`), { mlClient: client, now: () => 1000 + i });
    lastStatus = res.status;
    if (res.status === 429) break;
  }
  assert.equal(lastStatus, 429);
});

test('market trends handles provider failures and preserves source labels', async () => {
  clearMarketTrendCache();
  resetRateLimits();
  const failing = { getTrends: async () => { throw new Error('provider down secret'); } };
  const res = await handleMarketTrendsGet(trendsRequest('keywords=lawn'), { mlClient: failing });
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, 'Failed to fetch market trends');

  clearMarketTrendCache();
  resetRateLimits();
  const empirical = { getTrends: async () => ({ source: 'empirical_market_baseline', keywords: ['lawn'], interest_over_time: [], related_queries: {}, analytics: {} }) };
  const res2 = await handleMarketTrendsGet(trendsRequest('keywords=lawn'), { mlClient: empirical });
  const body2 = await res2.json();
  assert.equal(res2.status, 200);
  assert.equal(body2.trends.source, 'empirical_market_baseline');
});

test('validateEventPayload restricts metadata and store IDs', () => {
  assert.equal(validateEventPayload({ store_id: 'not-uuid', event_type: 'page_view', session_id: 's' }).valid, false);
  assert.equal(validateEventPayload({ store_id: STORE_ID, event_type: 'page_view', session_id: 's', metadata: { nested: { x: 1 } } }).valid, false);
  assert.equal(validateEventPayload({ store_id: STORE_ID, event_type: 'page_view', session_id: 's', metadata: { safe: 'value' } }).valid, true);
});
