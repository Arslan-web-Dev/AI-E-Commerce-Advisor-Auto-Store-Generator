import { defineConfig } from '@playwright/test';

/**
 * Playwright configuration for the mocked end-to-end entrepreneur journey.
 *
 * External services (Supabase Auth/PostgREST, application API, market data
 * providers) are replaced by a controlled local test double
 * (`tests/e2e/mock-server.mjs`). Every mock response is tagged with
 * `mock: true` / `mock_label` so results are clearly labelled as mocked.
 */
const MOCK_PORT = Number(process.env.E2E_MOCK_PORT || 3999);
const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT || 3000);
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const APP_URL = `http://127.0.0.1:${FRONTEND_PORT}`;
const E2E_PUBLIC_KEY = 'e2e-public-anon-key';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 600_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: {
    baseURL: APP_URL,
    channel: 'chrome',
    headless: true,
    acceptDownloads: true,
    navigationTimeout: 120_000,
    actionTimeout: 60_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: [
    {
      command: 'node tests/e2e/mock-server.mjs',
      url: `${MOCK_URL}/__mock/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { E2E_MOCK_PORT: String(MOCK_PORT) },
    },
    {
      command: 'npm --prefix apps/frontend run dev',
      url: APP_URL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: MOCK_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: E2E_PUBLIC_KEY,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: E2E_PUBLIC_KEY,
        NEXT_PUBLIC_API_BASE_URL: MOCK_URL,
        NEXT_PUBLIC_APP_URL: APP_URL,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
