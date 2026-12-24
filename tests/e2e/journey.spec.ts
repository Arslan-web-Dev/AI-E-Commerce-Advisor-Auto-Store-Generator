import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * End-to-end entrepreneur journey against the labelled E2E mock test double.
 *
 * Every external dependency (Supabase Auth / PostgREST, backend project,
 * attempt, advisory and store APIs, report exports) is served by
 * tests/e2e/mock-server.mjs. Every result produced by this suite is therefore
 * MOCKED test-double output: it is never real market data, real feasibility
 * evidence or live AI output.
 */

const MOCK_URL = (process.env.E2E_MOCK_URL || 'http://127.0.0.1:3999').replace(/\/+$/, '');
const APP_ORIGIN = (process.env.E2E_APP_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

const CATEGORY = 'Restaurants / Cafes';
const JOURNEY_TITLE = 'Lahore Bistro';
const SECOND_TITLE = 'Lahore Bistro Annex';
const HUB_NAME = 'Gulberg III, Lahore';
const BUDGET_PKR = 1_500_000;
const FIRST_RENDER_TIMEOUT = 120_000;
const MOCK_LABEL = 'E2E mock test double (mocked — not real market data)';

const STOREFRONT_CONFLICT_MESSAGE =
  'You already own a storefront. Only one independent storefront per entrepreneur is allowed; edit your existing storefront instead of creating a second one.';
const STOREFRONT_INELIGIBLE_MESSAGE =
  'Storefront cannot be provisioned until the project has been confirmed and submitted for feasibility analysis. Draft and preliminary projects are not eligible.';

const OWNER_A = {
  fullName: 'Ayesha Khan',
  email: 'ayesha.khan.e2e@example.test',
  password: 'MockPass123!',
};
const OWNER_B = {
  fullName: 'Bilal Ahmed',
  email: 'bilal.ahmed.e2e@example.test',
  password: 'MockPass123!',
};

interface OwnerCredentials {
  fullName: string;
  email: string;
  password: string;
}

interface OwnerSession extends OwnerCredentials {
  token: string;
  userId: string;
}

type JsonRecord = Record<string, unknown>;

interface MockResponse {
  status: number;
  body: JsonRecord;
  raw: string;
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function asRecordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map((item) => asRecord(item)) : [];
}

async function mockRequest(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options: { token?: string; data?: JsonRecord } = {}
): Promise<MockResponse> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.data !== undefined) headers['content-type'] = 'application/json';
  const response = await request.fetch(`${MOCK_URL}${path}`, {
    method,
    headers,
    data: options.data === undefined ? undefined : JSON.stringify(options.data),
    failOnStatusCode: false,
  });
  const raw = await response.text();
  let body: JsonRecord = {};
  try {
    body = asRecord(JSON.parse(raw));
  } catch {
    // Non-JSON responses are returned with an empty parsed body.
  }
  return { status: response.status(), body, raw };
}

async function resetMock(request: APIRequestContext): Promise<void> {
  const res = await mockRequest(request, 'POST', '/__mock/reset', { data: {} });
  expect(res.status).toBe(200);
  expect(res.body.ok).toBe(true);
  expect(res.body.reset).toBe(true);
  expect(res.body.mock).toBe(true);
}

async function signUpOwnerViaApi(
  request: APIRequestContext,
  owner: OwnerCredentials
): Promise<OwnerSession> {
  const res = await mockRequest(request, 'POST', '/auth/v1/signup', {
    data: { email: owner.email, password: owner.password, data: { full_name: owner.fullName } },
  });
  expect(res.status).toBe(200);
  const token = String(res.body.access_token || '');
  const user = asRecord(res.body.user);
  const userId = String(user.id || '');
  expect(token).toMatch(/^e2e-access-/);
  expect(userId).toMatch(/^usr-\d+$/);
  return { ...owner, token, userId };
}

async function signInOwnerViaApi(
  request: APIRequestContext,
  owner: OwnerCredentials
): Promise<OwnerSession> {
  const res = await mockRequest(request, 'POST', '/auth/v1/token?grant_type=password', {
    data: { email: owner.email, password: owner.password },
  });
  expect(res.status).toBe(200);
  const token = String(res.body.access_token || '');
  const user = asRecord(res.body.user);
  const userId = String(user.id || '');
  expect(token).toMatch(/^e2e-access-/);
  expect(userId).toMatch(/^usr-\d+$/);
  return { ...owner, token, userId };
}

function projectInput(title: string): JsonRecord {
  return {
    title,
    category: CATEGORY,
    product_description:
      'Artisan coffee, brunch plates and bakery items served in a boutique cafe format.',
    target_location: `${HUB_NAME}, Pakistan`,
    region: 'Punjab',
    district: 'Lahore',
    city: 'Lahore',
    country: 'Pakistan',
    lat: 31.5204,
    lng: 74.3587,
    radius_km: 10,
    budget_amount: BUDGET_PKR,
    budget_currency: 'PKR',
    business_scale: 'small',
    business_model: 'hybrid',
    storefront_footprint: 'boutique',
    current_step: 3,
  };
}

async function createProjectViaApi(
  request: APIRequestContext,
  token: string,
  title: string
): Promise<string> {
  const res = await mockRequest(request, 'POST', '/api/projects', {
    token,
    data: projectInput(title),
  });
  expect(res.status).toBe(201);
  const project = asRecord(res.body.project);
  const projectId = String(project.id || '');
  expect(projectId).toMatch(/^prj-\d+$/);
  return projectId;
}

async function submitProjectViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string
): Promise<{ attemptId: string; preliminaryScore: number }> {
  const res = await mockRequest(request, 'POST', `/api/projects/${projectId}/submit`, {
    token,
    data: {},
  });
  expect(res.status).toBe(200);
  expect(res.body.stage).toBe('preliminary');
  expect(res.body.status).toBe('preliminary_ready');
  expect(res.body.collection_started).toBe(false);
  const preliminary = asRecord(res.body.preliminary);
  expect(preliminary.label).toBe('PRELIMINARY');
  const attemptId = String(res.body.attempt_id || '');
  expect(attemptId).toMatch(/^att-\d+$/);
  return { attemptId, preliminaryScore: Number(preliminary.score) };
}

async function confirmProjectViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string
): Promise<{ attemptId: string; reportId: string }> {
  const res = await mockRequest(request, 'POST', `/api/projects/${projectId}/confirm`, {
    token,
    data: { confirmed: true, confirmed_category: CATEGORY },
  });
  expect(res.status).toBe(200);
  expect(res.body.confirmed).toBe(true);
  expect(res.body.confirmed_category).toBe(CATEGORY);
  const collection = asRecord(res.body.collection);
  expect(collection.status).toBe('partial');
  const reportId = String(res.body.report_id || '');
  expect(reportId).toMatch(/^run-att-\d+$/);
  return { attemptId: String(res.body.attempt_id || ''), reportId };
}

async function createAttemptViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string
): Promise<{ attemptId: string; attemptNumber: number }> {
  const res = await mockRequest(request, 'POST', `/api/projects/${projectId}/attempts`, {
    token,
    data: {},
  });
  expect(res.status).toBe(201);
  const attempt = asRecord(res.body.attempt);
  const attemptId = String(res.body.attempt_id || attempt.id || '');
  expect(attemptId).toMatch(/^att-\d+$/);
  return { attemptId, attemptNumber: Number(attempt.attempt_number) };
}

async function generatePreliminaryViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string,
  attemptId: string
): Promise<number> {
  const res = await mockRequest(
    request,
    'POST',
    `/api/projects/${projectId}/attempts/${attemptId}/preliminary`,
    { token, data: {} }
  );
  expect(res.status).toBe(200);
  expect(res.body.stage).toBe('preliminary');
  expect(res.body.collection_started).toBe(false);
  const preliminary = asRecord(res.body.preliminary);
  expect(preliminary.label).toBe('PRELIMINARY');
  return Number(preliminary.score);
}

async function confirmAttemptViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string,
  attemptId: string
): Promise<void> {
  const res = await mockRequest(
    request,
    'POST',
    `/api/projects/${projectId}/attempts/${attemptId}/confirm`,
    { token, data: { confirmed: true, confirmed_category: CATEGORY } }
  );
  expect(res.status).toBe(200);
  expect(res.body.confirmed).toBe(true);
  const attempt = asRecord(res.body.attempt);
  expect(attempt.status).toBe('completed');
}

async function getAttemptsViaApi(
  request: APIRequestContext,
  token: string,
  projectId: string
): Promise<JsonRecord[]> {
  const res = await mockRequest(request, 'GET', `/api/projects/${projectId}/attempts`, { token });
  expect(res.status).toBe(200);
  expect(res.body.unavailable).toBe(false);
  return asRecordArray(res.body.attempts);
}

async function openHydrated(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  // Full page loads render SSR HTML before Next.js hydration attaches React
  // handlers. Wait for the network to settle so controlled inputs keep the
  // values Playwright types into them instead of resetting to initial state.
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
}

async function registerViaUi(page: Page, owner: OwnerCredentials): Promise<void> {
  await openHydrated(page, '/login?mode=signup');
  await expect(page.locator('#fullNameInput')).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
  await page.locator('#fullNameInput').fill(owner.fullName);
  await page.locator('#emailInput').fill(owner.email);
  await page.locator('#passwordInput').fill(owner.password);
  await expect(page.locator('#fullNameInput')).toHaveValue(owner.fullName);
  await expect(page.locator('#emailInput')).toHaveValue(owner.email);
  await expect(page.locator('#passwordInput')).toHaveValue(owner.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/account\/security$/, { timeout: FIRST_RENDER_TIMEOUT });
}

async function signInViaUi(page: Page, owner: OwnerCredentials): Promise<void> {
  await openHydrated(page, '/login');
  await expect(page.locator('#emailInput')).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
  await page.locator('#emailInput').fill(owner.email);
  await page.locator('#passwordInput').fill(owner.password);
  await expect(page.locator('#emailInput')).toHaveValue(owner.email);
  await expect(page.locator('#passwordInput')).toHaveValue(owner.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/account\/security$/, { timeout: FIRST_RENDER_TIMEOUT });
}

async function setRangeValue(page: Page, selector: string, value: number): Promise<void> {
  await page.locator(selector).evaluate((element, nextValue) => {
    const input = element as HTMLInputElement;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    descriptor?.set?.call(input, String(nextValue));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    return Math.max(doc.scrollWidth, body.scrollWidth) - doc.clientWidth;
  });
}

function corsJsonHeaders(): Record<string, string> {
  return {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': APP_ORIGIN,
    'access-control-allow-credentials': 'true',
    'cache-control': 'no-store',
  };
}

test.describe('Entrepreneur feasibility journey (mocked test double)', () => {
  test('register → preliminary → confirm → detailed report → advisory → exports → attempts → compare → storefront restriction', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(600_000);
    await resetMock(request);

    // ---------------------------------------------------------------- 1. Auth
    await registerViaUi(page, OWNER_A);
    await context.clearCookies();
    await signInViaUi(page, OWNER_A);

    // ------------------------------------------------------- 2. Dashboard shell
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    const emptyState = page.getByTestId('dashboard-empty');
    await expect(emptyState).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByTestId('dashboard-kpis')).toBeVisible();
    await expect(
      page.getByText('Owner scope (mock): only your own projects are listed.').first()
    ).toBeVisible();
    await emptyState.getByRole('link', { name: 'Start Guided Wizard' }).click();
    await expect(page).toHaveURL(/\/wizard$/, { timeout: FIRST_RENDER_TIMEOUT });

    // --------------------------------------- 3. Guided wizard (business details)
    const titleInput = page.getByPlaceholder('e.g. Al-Madina Artisan Textiles, Gourmet Spice Hub...');
    await expect(titleInput).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByText('Step 1 of 3 (33%)', { exact: true })).toBeVisible();

    await titleInput.fill(JOURNEY_TITLE);
    await page.getByText(CATEGORY, { exact: true }).first().click();
    await page
      .getByPlaceholder(
        'Describe your commercial products, sourcing, quality differentiation, customer value proposition, and intended offerings...'
      )
      .fill('Artisan coffee, brunch plates and bakery items served in a boutique cafe format.');
    await page.getByRole('button', { name: new RegExp(HUB_NAME) }).first().click();
    await expect(page.getByText('Verified hub coordinates:').first()).toBeVisible();

    // Debounced autosave creates the draft project and rewrites the wizard URL.
    await expect.poll(() => page.url(), { timeout: 30_000 }).toMatch(/\/wizard\/prj-1$/);
    await expect(page.getByText('Auto-saved to cloud').first()).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: /^Continue/ }).click();
    await expect(page.getByText('Step 2 of 3 (67%)', { exact: true })).toBeVisible();

    // Budget on step 2.
    await page.getByPlaceholder('e.g. 500000').fill(String(BUDGET_PKR));
    await page.getByRole('button', { name: /^Continue/ }).click();
    await expect(page.getByText('Step 3 of 3 (100%)', { exact: true })).toBeVisible();
    await expect(page.getByText(new RegExp(`Venture Name:\\s*${JOURNEY_TITLE}`)).first()).toBeVisible();
    await expect(
      page.getByText(/Commercial Category:\s*Restaurants \/ Cafes/).first()
    ).toBeVisible();

    // ------------------------------- 4. Generate + review the PRELIMINARY result
    await page.getByRole('button', { name: /Generate Preliminary Assessment/ }).click();
    await expect(page).toHaveURL(/\/projects\/prj-1\/feasibility$/, {
      timeout: FIRST_RENDER_TIMEOUT,
    });

    const panel = page.getByTestId('preliminary-assessment-panel');
    await expect(panel).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByTestId('preliminary-label')).toHaveText('PRELIMINARY');
    await expect(page.getByTestId('preliminary-score')).toHaveText('72/100');
    await expect(page.getByTestId('preliminary-verified')).toContainText(
      'Business category: Restaurants / Cafes (BIZ-008)'
    );
    await expect(page.getByTestId('preliminary-missing')).toContainText(
      'Competitor landscape (no Smart Data Aggregation run yet)'
    );
    await expect(page.getByTestId('preliminary-deterministic-estimates')).toContainText(
      'Calculation status: partial'
    );
    await expect(page.getByTestId('preliminary-risks')).toContainText('Unverified operating runway');
    await expect(page.getByTestId('preliminary-risks')).toContainText('[triggered]');
    await expect(page.getByTestId('preliminary-limitations')).toContainText(
      'NOT a market-validated feasibility score'
    );

    const indexBox = page.getByText('Feasibility Index', { exact: true }).locator('..');
    await expect(indexBox).toContainText('N/A');
    await expect(indexBox).toContainText('Not scored');
    await expect(page.getByText(/Mode:\s*Not scored/).first()).toBeVisible();

    const exportCard = page.getByTestId('report-export-buttons');
    await expect(exportCard).toBeVisible();
    await expect(exportCard.getByTestId('report-export-preliminary-json')).toBeVisible();
    await expect(exportCard.getByTestId('report-export-detailed-json')).toHaveCount(0);

    // ------------------------------------------- 5. Explicit category confirmation
    await expect(page.getByTestId('preliminary-confirmation')).toBeVisible();
    const confirmButton = page.getByTestId('preliminary-confirm-button');
    await expect(confirmButton).toBeDisabled();
    await expect(page.getByTestId('preliminary-confirmed-badge')).toHaveCount(0);

    await page.getByTestId('preliminary-confirm-checkbox').check();
    await expect(confirmButton).toBeEnabled();

    const [confirmResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes('/api/projects/prj-1/confirm') &&
          response.request().method() === 'POST'
      ),
      confirmButton.click(),
    ]);
    expect(confirmResponse.status()).toBe(200);

    // The page reloads after confirmation: PRELIMINARY stays immutable, detail unlocks.
    await expect(page.getByTestId('preliminary-confirmed-badge')).toContainText(
      'Preliminary assessment confirmed for category: Restaurants / Cafes. Detailed analysis is in progress.',
      { timeout: FIRST_RENDER_TIMEOUT }
    );
    await expect(page.getByTestId('preliminary-confirmation')).toHaveCount(0);
    await expect(panel).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });

    // ------------------------ 6. Detailed feasibility result + provenance card
    await expect(indexBox).toContainText('64%', { timeout: FIRST_RENDER_TIMEOUT });
    await expect(indexBox).toContainText('moderate');
    await expect(page.getByText(/Mode:\s*Provisional MCDA/).first()).toBeVisible();
    await expect(page.getByText(/Report version:\s*v1/).first()).toBeVisible();
    await expect(page.getByText(/Risk band:\s*moderate/).first()).toBeVisible();

    const provenanceHeading = page.getByRole('heading', {
      name: 'Report Provenance & Aggregation Snapshot',
    });
    await expect(provenanceHeading).toBeVisible();
    const provenanceCard = provenanceHeading.locator('..').locator('..');
    await expect(provenanceCard.getByText(/Aggregation run:\s*col-att-1/).first()).toBeVisible();
    await expect(
      provenanceCard.getByText(/Aggregation snapshot:\s*snap-att-1/).first()
    ).toBeVisible();
    await expect(provenanceCard.getByText(/Snapshot validation:\s*partial/).first()).toBeVisible();
    await expect(provenanceCard.getByText('Freshness:', { exact: true })).toBeVisible();
    await expect(provenanceCard.getByText('Stale data warning:', { exact: true })).toBeVisible();
    await expect(provenanceCard.getByText('Missing data in this snapshot', { exact: true })).toBeVisible();
    await expect(provenanceCard.getByText('competitor_hours', { exact: true })).toBeVisible();
    await expect(provenanceCard.getByText('verified_rent_benchmark', { exact: true })).toBeVisible();
    await expect(
      provenanceCard.getByText('demand_trend_observations', { exact: true })
    ).toBeVisible();
    await expect(provenanceCard.getByText('Snapshot warnings', { exact: true })).toBeVisible();
    await expect(
      provenanceCard.getByText('Stored rent overlay is empty for this locality (mock).', {
        exact: true,
      })
    ).toBeVisible();

    await expect(
      page.getByRole('heading', { name: 'Location & Competitor Radar' })
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Market Signals & Economics' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Search Interest Trend' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Engineered Features (FR-4.1)' })).toBeVisible();

    // ------------------------------------------------------- 7. Report exports
    await expect(exportCard.getByTestId('report-export-detailed-json')).toBeVisible();

    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      exportCard.getByTestId('report-export-preliminary-json').click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toBe('lahore_bistro_preliminary_report.json');
    const jsonText = await readFile(await jsonDownload.path(), 'utf8');
    expect(jsonText).toContain('"report_kind": "preliminary"');
    expect(jsonText).toContain('"report_label": "PRELIMINARY"');
    expect(jsonText).toContain('"mock": true');
    expect(jsonText).toContain(MOCK_LABEL);
    await expect(exportCard.getByRole('status')).toHaveText(
      'Downloaded lahore_bistro_preliminary_report.json.'
    );

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      exportCard.getByTestId('report-export-detailed-csv').click(),
    ]);
    expect(csvDownload.suggestedFilename()).toBe('lahore_bistro_detailed_report.csv');
    const csvText = await readFile(await csvDownload.path(), 'utf8');
    expect(csvText).toContain('"Section","Field","Value"');
    expect(csvText).toContain('"report","report_label","DETAILED"');
    expect(csvText).toContain('"export","mock","true"');
    await expect(exportCard.getByRole('status')).toHaveText(
      'Downloaded lahore_bistro_detailed_report.csv.'
    );

    const popupPromise = page.waitForEvent('popup', { timeout: 20_000 }).catch(() => null);
    await exportCard.getByTestId('report-export-preliminary-print').click();
    const popup = await popupPromise;
    if (popup) {
      await expect(popup.locator('body')).toHaveAttribute('data-mock-report', 'true', {
        timeout: FIRST_RENDER_TIMEOUT,
      });
      await popup.close();
    }
    await expect(exportCard.getByRole('status')).toHaveText(
      /Opened print-ready preview for lahore_bistro_preliminary_report\.html\.|Downloaded lahore_bistro_preliminary_report\.html\./
    );

    // ---------------------------------------------------------- 8. AI advisory
    await page.getByRole('link', { name: /View AI Advisory/ }).click();
    await expect(page).toHaveURL(/\/projects\/prj-1\/advisory$/, {
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(
      page
        .getByText('No advisory report yet. Generate one from the latest completed feasibility run.')
        .first()
    ).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });

    const [advisoryResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/projects/prj-1/advisory') &&
          response.request().method() === 'POST'
      ),
      page.getByRole('button', { name: 'Generate Advisory Report', exact: true }).click(),
    ]);
    expect(advisoryResponse.status()).toBe(200);

    await expect(page.getByText('Rule-based fallback', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'AI Advisory Summary' })).toBeVisible();
    await expect(
      page
        .getByText(
          /Mocked advisory summary: the confirmed Restaurants \/ Cafes project at Gulberg III, Lahore, Pakistan shows a provisional MCDA index of 64% \(moderate\)/
        )
        .first()
    ).toBeVisible();
    await expect(page.getByText(/E2E rule-based mock provider/).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project Overview' })).toBeVisible();
    await expect(page.getByText(/Baseline:\s*moderate/).first()).toBeVisible();
    await expect(page.getByText(/Combined:\s*moderate/).first()).toBeVisible();
    await expect(page.getByText(/Status:\s*partial_evidence/).first()).toBeVisible();

    await expect(page.getByText('Rent burden', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Verified rent benchmarks are unavailable for this locality (mock).').first()
    ).toBeVisible();
    await expect(page.getByText(/^Unknown$/i).first()).toBeVisible();
    await expect(page.getByText('Budget runway', { exact: true })).toBeVisible();
    await expect(
      page
        .getByText('Declared budget covers the indicative first-year allocation in the mock snapshot.')
        .first()
    ).toBeVisible();
    await expect(page.getByText(/^Within limit$/i).first()).toBeVisible();

    await expect(page.getByText('Verify lease terms on-site', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Re-run aggregation after supplier quotes', { exact: true })
    ).toBeVisible();

    const actionCheckbox = page.locator('#action-action-1');
    await expect(actionCheckbox).not.toBeChecked();
    const [actionResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes('/api/projects/prj-1/advisory/actions/action-1') &&
          response.request().method() === 'PATCH'
      ),
      actionCheckbox.click(),
    ]);
    expect(actionResponse.status()).toBe(200);
    await expect(actionCheckbox).toBeChecked();

    await page.getByRole('button', { name: 'Roman Urdu', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Roman Urdu', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByRole('heading', { level: 1 }).last()).toHaveText(
      'Hikmat-e-Amli (Strategy)'
    );
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByRole('button', { name: 'English', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByRole('heading', { level: 1 }).last()).toHaveText('Strategic Advisory');

    await setRangeValue(page, '#simulation-budget', 2_000_000);
    await expect(page.locator('label[for="simulation-budget"]')).toContainText(
      'Proposed total budget: 2,000,000 PKR'
    );
    await expect(
      page.getByText('Adjust the budget and run a stored-data simulation.', { exact: true })
    ).toBeVisible();

    const [simulationResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/projects/prj-1/advisory/simulation') &&
          response.request().method() === 'POST'
      ),
      page.getByRole('button', { name: 'Re-simulate budget', exact: true }).click(),
    ]);
    expect(simulationResponse.status()).toBe(200);

    const simulationResult = page.locator('div[role="status"]').filter({ hasText: 'Budget ratio:' });
    await expect(simulationResult).toBeVisible();
    await expect(simulationResult).toContainText('Score: 0.67');
    await expect(simulationResult).toContainText('Risk: moderate');
    await expect(simulationResult).toContainText('Budget ratio: 0.5556');
    await expect(simulationResult).toContainText('Rent ratio: -');
    await expect(simulationResult).toContainText('Score delta: 0.03');
    await expect(simulationResult).toContainText('Risk change: unchanged');
    await expect(simulationResult).toContainText(
      'Mocked stored-data simulation for E2E verification only'
    );

    // ------------------- 9. Additional immutable attempts via owner API session
    const ownerSession = await signInOwnerViaApi(request, OWNER_A);
    expect(ownerSession.userId).toBe('usr-1');

    const initialAttempts = await getAttemptsViaApi(request, ownerSession.token, 'prj-1');
    expect(initialAttempts).toHaveLength(1);
    expect(Number(initialAttempts[0].attempt_number)).toBe(1);
    const attempt1Id = String(initialAttempts[0].id);

    const attemptIdsByNumber = new Map<number, string>([[1, attempt1Id]]);
    for (let expectedNumber = 2; expectedNumber <= 4; expectedNumber += 1) {
      const created = await createAttemptViaApi(request, ownerSession.token, 'prj-1');
      expect(created.attemptNumber).toBe(expectedNumber);
      attemptIdsByNumber.set(expectedNumber, created.attemptId);
    }

    const expectedPreliminaryScores: Array<[number, number]> = [
      [2, 68],
      [3, 75],
      [4, 70],
    ];
    for (const [attemptNumber, expectedScore] of expectedPreliminaryScores) {
      const attemptId = attemptIdsByNumber.get(attemptNumber);
      if (!attemptId) throw new Error(`Missing attempt id for attempt ${attemptNumber}`);
      const score = await generatePreliminaryViaApi(
        request,
        ownerSession.token,
        'prj-1',
        attemptId
      );
      expect(score).toBe(expectedScore);
    }

    for (const attemptNumber of [2, 3]) {
      const attemptId = attemptIdsByNumber.get(attemptNumber);
      if (!attemptId) throw new Error(`Missing attempt id for attempt ${attemptNumber}`);
      await confirmAttemptViaApi(request, ownerSession.token, 'prj-1', attemptId);
    }
    const attempt4Id = attemptIdsByNumber.get(4);
    if (!attempt4Id) throw new Error('Missing attempt id for attempt 4');

    const allAttempts = await getAttemptsViaApi(request, ownerSession.token, 'prj-1');
    expect(allAttempts.map((attempt) => Number(attempt.attempt_number))).toEqual([4, 3, 2, 1]);
    const attempt1Record = allAttempts.find((attempt) => Number(attempt.attempt_number) === 1);
    expect(attempt1Record?.status).toBe('completed');
    expect(attempt1Record?.detailed_score).toBe(0.64);
    expect(attempt1Record?.report_version).toBe(1);

    // -------------------------- 10. Storefront ownership + second project limit
    await page.goto('/projects/prj-1/store', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { level: 1, name: JOURNEY_TITLE, exact: true })
    ).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByText(/Sandbox Mode \(Draft\)/i).first()).toBeVisible();
    await expect(page.getByText('Draft /lahore_bistro-store-1').first()).toBeVisible();

    const [publishResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes('/api/stores/store-1/publish') &&
          response.request().method() === 'POST'
      ),
      page.getByRole('button', { name: /Publish Store/ }).click(),
    ]);
    expect(publishResponse.status()).toBe(200);
    await expect(
      page.getByText('Store published! Public URL: /lahore_bistro-store-1').first()
    ).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByText(/Live: \/lahore_bistro-store-1/).first()).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByRole('button', { name: /Unpublish/ })).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });

    // Storefront limit never blocks feasibility attempts on a second project.
    const secondProjectId = await createProjectViaApi(
      request,
      ownerSession.token,
      SECOND_TITLE
    );
    expect(secondProjectId).toBe('prj-2');
    const secondSubmit = await submitProjectViaApi(
      request,
      ownerSession.token,
      secondProjectId
    );
    expect(secondSubmit.attemptId).toBe('att-5');
    expect(secondSubmit.preliminaryScore).toBe(72);
    const secondConfirm = await confirmProjectViaApi(
      request,
      ownerSession.token,
      secondProjectId
    );
    expect(secondConfirm.attemptId).toBe('att-5');
    const secondAttempt = await createAttemptViaApi(
      request,
      ownerSession.token,
      secondProjectId
    );
    expect(secondAttempt.attemptNumber).toBe(2);
    expect(secondAttempt.attemptId).toBe('att-6');

    const conflict = await mockRequest(
      request,
      'GET',
      `/api/projects/${secondProjectId}/store`,
      { token: ownerSession.token }
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('storefront_conflict');
    expect(conflict.body.error).toBe(STOREFRONT_CONFLICT_MESSAGE);
    expect(conflict.body.existing_store_id).toBe('store-1');
    expect(conflict.body.existing_store_slug).toBe('lahore_bistro-store-1');

    const prj1AttemptsAfter = await getAttemptsViaApi(request, ownerSession.token, 'prj-1');
    expect(prj1AttemptsAfter).toHaveLength(4);

    await page.goto('/projects/prj-2/store', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Store Not Initialized' })).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByText(STOREFRONT_CONFLICT_MESSAGE).first()).toBeVisible();

    // ------------------------------------- 11. Attempt history + comparison UI
    await page.goto('/projects/prj-1/attempts', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('attempts-list')).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.locator('[data-testid^="attempt-row-"]')).toHaveCount(4);
    await expect(
      page.getByText(/4 attempt\(s\) ·\s*Select 2–5 to compare \(0 selected\)/).first()
    ).toBeVisible();

    const row1 = page.getByTestId('attempt-row-1');
    await expect(row1).toContainText('Attempt #1');
    await expect(row1).toContainText(/completed/i);
    await expect(row1).toContainText('Report v1');
    await expect(row1).toContainText('72 (PRELIMINARY)');
    await expect(row1).toContainText('0.64 · moderate');
    await expect(row1.getByTestId('report-export-preliminary-json')).toBeVisible();
    await expect(row1.getByTestId('report-export-detailed-json')).toBeVisible();
    await expect(row1.getByRole('link', { name: 'View Attempt #1' })).toHaveAttribute(
      'href',
      `/projects/prj-1/attempts/${attempt1Id}`
    );

    const row2 = page.getByTestId('attempt-row-2');
    await expect(row2).toContainText('Report v2');
    await expect(row2).toContainText('68 (PRELIMINARY)');
    await expect(row2).toContainText('0.58 · moderate');

    const row3 = page.getByTestId('attempt-row-3');
    await expect(row3).toContainText('Report v3');
    await expect(row3).toContainText('75 (PRELIMINARY)');
    await expect(row3).toContainText('0.71 · promising');

    const row4 = page.getByTestId('attempt-row-4');
    await expect(row4).toContainText(/preliminary ready/i);
    await expect(row4).toContainText('70 (PRELIMINARY)');
    await expect(row4).toContainText('Not generated');
    await expect(row4.getByText(/Report v/)).toHaveCount(0);
    await expect(row4.getByTestId('report-export-preliminary-json')).toBeVisible();
    await expect(row4.getByTestId('report-export-detailed-json')).toHaveCount(0);

    const compareButton = page.getByTestId('compare-attempts-button');
    await expect(compareButton).toBeDisabled();
    await page.getByLabel('Select attempt 1 for comparison').check();
    await expect(compareButton).toBeDisabled();
    await page.getByLabel('Select attempt 2 for comparison').check();
    await expect(compareButton).toBeEnabled();
    await expect(
      page.getByText(/4 attempt\(s\) ·\s*Select 2–5 to compare \(2 selected\)/).first()
    ).toBeVisible();

    const [compareResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes('/api/projects/prj-1/attempts/compare') &&
          response.request().method() === 'GET'
      ),
      compareButton.click(),
    ]);
    expect(compareResponse.status()).toBe(200);

    const comparison = page.getByTestId('attempt-comparison');
    await expect(comparison).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Attempt Comparison (2 attempts)', exact: true })
    ).toBeVisible();
    await expect(comparison.getByText(/\d+ differing field\(s\)/).first()).toBeVisible();
    await expect(comparison.locator('tr[data-differs="true"]').first()).toBeVisible();

    // -------------------------------------- 12. Historical attempt detail pages
    await row1.getByRole('link', { name: 'View Attempt #1' }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/prj-1/attempts/${attempt1Id}$`), {
      timeout: FIRST_RENDER_TIMEOUT,
    });
    const summary1 = page.getByTestId('attempt-detail-summary');
    await expect(summary1).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/completed/i);
    await expect(summary1).toContainText('report v1');
    await expect(summary1).toContainText('72 · PRELIMINARY');
    await expect(summary1).toContainText('0.64 · moderate');
    await expect(summary1).toContainText('provisional_mcda');
    const disclosures1 = page.getByTestId('attempt-detail-disclosures');
    await expect(disclosures1).toContainText('3 item(s)');
    await expect(disclosures1).toContainText('partial');
    await expect(disclosures1).toContainText('No stale-data flag recorded');
    await expect(page.getByTestId('report-export-preliminary-json')).toBeVisible();
    await expect(page.getByTestId('report-export-detailed-json')).toBeVisible();

    await page.goto(`/projects/prj-1/attempts/${attempt4Id}`, {
      waitUntil: 'domcontentloaded',
    });
    const summary4 = page.getByTestId('attempt-detail-summary');
    await expect(summary4).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/preliminary ready/i);
    await expect(summary4).toContainText('70 · PRELIMINARY');
    const disclosures4 = page.getByTestId('attempt-detail-disclosures');
    await expect(disclosures4).toContainText('None reported');
    await expect(page.getByTestId('report-export-preliminary-json')).toBeVisible();
    await expect(page.getByTestId('report-export-detailed-json')).toHaveCount(0);

    // ------------------------------------------ 13. Entrepreneur dashboard view
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('dashboard-kpis')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });

    const card1 = page.getByTestId('dashboard-project-prj-1');
    await expect(card1).toBeVisible();
    await expect(card1).toContainText(JOURNEY_TITLE);
    await expect(card1).toContainText('Attempt #4');
    await expect(card1).toContainText(/PRELIMINARY\s+70/);
    await expect(card1.getByRole('link', { name: 'Attempt History', exact: true })).toHaveAttribute(
      'href',
      '/projects/prj-1/attempts'
    );
    await expect(card1.getByRole('link', { name: 'Reports', exact: true })).toHaveAttribute(
      'href',
      '/projects/prj-1/feasibility'
    );
    await expect(card1.getByRole('link', { name: 'Latest Attempt', exact: true })).toHaveAttribute(
      'href',
      `/projects/prj-1/attempts/${attempt4Id}`
    );
    await expect(page.getByTestId('dashboard-project-prj-2')).toBeVisible();
  });

  test('owner isolation, storefront ineligibility and loading/error/retry states (mocked)', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(600_000);
    await resetMock(request);

    const ownerA = await signUpOwnerViaApi(request, OWNER_A);
    const draftProjectId = await createProjectViaApi(
      request,
      ownerA.token,
      'Draft Isolation Venture'
    );
    expect(draftProjectId).toBe('prj-1');

    const ownerB = await signUpOwnerViaApi(request, OWNER_B);
    expect(ownerA.userId).toBe('usr-1');
    expect(ownerB.userId).toBe('usr-2');

    // Owner B only sees their own workspace (BR-01 / BR-07 isolation).
    await signInViaUi(page, OWNER_B);
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('dashboard-empty')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(
      page.getByText('Owner scope (mock): only your own projects are listed.').first()
    ).toBeVisible();
    await expect(page.getByTestId('dashboard-project-prj-1')).toHaveCount(0);

    await page.goto(`/projects/${draftProjectId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Unable to Display Project' })).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(
      page
        .getByText('Access denied: You do not have permission to view this project.')
        .first()
    ).toBeVisible();

    const deniedProject = await mockRequest(
      request,
      'GET',
      `/api/projects/${draftProjectId}`,
      { token: ownerB.token }
    );
    expect(deniedProject.status).toBe(403);
    expect(deniedProject.body.error).toBe(
      'Access denied: you do not have permission to access this project.'
    );

    const deniedAttempts = await mockRequest(
      request,
      'GET',
      `/api/projects/${draftProjectId}/attempts`,
      { token: ownerB.token }
    );
    expect(deniedAttempts.status).toBe(403);
    expect(deniedAttempts.body.error).toBe(
      'Access denied: you do not have permission to access this project.'
    );

    const deniedCreateAttempt = await mockRequest(
      request,
      'POST',
      `/api/projects/${draftProjectId}/attempts`,
      { token: ownerB.token, data: {} }
    );
    expect(deniedCreateAttempt.status).toBe(403);
    expect(deniedCreateAttempt.body.error).toBe(
      'Access denied: you do not have permission to access this project.'
    );

    // Owner A cannot provision a storefront for a draft project (BR-03 lifecycle gate).
    await context.clearCookies();
    await signInViaUi(page, OWNER_A);
    const ineligible = await mockRequest(
      request,
      'GET',
      `/api/projects/${draftProjectId}/store`,
      { token: ownerA.token }
    );
    expect(ineligible.status).toBe(409);
    expect(ineligible.body.code).toBe('storefront_ineligible');
    expect(ineligible.body.error).toBe(STOREFRONT_INELIGIBLE_MESSAGE);

    await page.goto(`/projects/${draftProjectId}/store`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Store Not Initialized' })).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByText(STOREFRONT_INELIGIBLE_MESSAGE).first()).toBeVisible();

    // Attempts page: loading → error → retry → empty state.
    let attemptsOutageArmed = true;
    const attemptsRoutePattern = '**/api/projects/*/attempts';
    await page.route(attemptsRoutePattern, async (route) => {
      if (route.request().method() !== 'GET' || !attemptsOutageArmed) {
        await route.continue();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({
        status: 500,
        headers: corsJsonHeaders(),
        body: JSON.stringify({ error: 'Simulated attempts outage (mocked test).' }),
      });
    });

    await page.goto(`/projects/${draftProjectId}/attempts`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('attempts-loading')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    const attemptsError = page.getByTestId('attempts-error');
    await expect(attemptsError).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(attemptsError).toContainText('Simulated attempts outage (mocked test).');
    await expect(page.getByTestId('attempts-loading')).toHaveCount(0);

    attemptsOutageArmed = false;
    await page.unroute(attemptsRoutePattern);
    await attemptsError.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByTestId('attempts-empty')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByTestId('attempts-error')).toHaveCount(0);

    // Dashboard: loading → error → retry → populated KPIs.
    let dashboardOutageArmed = true;
    const dashboardRoutePattern = '**/api/dashboard/metrics';
    await page.route(dashboardRoutePattern, async (route) => {
      if (route.request().method() !== 'GET' || !dashboardOutageArmed) {
        await route.continue();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.fulfill({
        status: 500,
        headers: corsJsonHeaders(),
        body: JSON.stringify({ error: 'Simulated dashboard outage (mocked test).' }),
      });
    });

    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('dashboard-loading')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    const dashboardError = page.getByTestId('dashboard-error');
    await expect(dashboardError).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(dashboardError).toContainText('Simulated dashboard outage (mocked test).');
    await expect(page.getByTestId('dashboard-loading')).toHaveCount(0);

    dashboardOutageArmed = false;
    await page.unroute(dashboardRoutePattern);
    await dashboardError.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByTestId('dashboard-kpis')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByTestId('dashboard-loading')).toHaveCount(0);
    await expect(page.getByTestId('dashboard-project-prj-1')).toBeVisible();
  });

  test('attempt workflow UI: New Attempt → PRELIMINARY → explicit confirm → prior attempt unchanged (mocked)', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    await resetMock(request);

    const ownerSession = await signUpOwnerViaApi(request, OWNER_A);
    const projectId = await createProjectViaApi(request, ownerSession.token, JOURNEY_TITLE);
    const first = await submitProjectViaApi(request, ownerSession.token, projectId);
    expect(first.attemptId).toBe('att-1');
    expect(first.preliminaryScore).toBe(72);

    await signInViaUi(page, OWNER_A);

    await page.goto(`/projects/${projectId}/attempts`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('attempts-list')).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.locator('[data-testid^="attempt-row-"]')).toHaveCount(1);

    const newAttemptButton = page.getByTestId('new-attempt-button');
    await expect(newAttemptButton).toBeEnabled({ timeout: FIRST_RENDER_TIMEOUT });

    const [createResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/projects/${projectId}/attempts`) &&
          response.request().method() === 'POST'
      ),
      newAttemptButton.click(),
    ]);
    expect(createResponse.status()).toBe(201);
    const createBody = asRecord(await createResponse.json());
    const secondAttemptId = String(asRecord(createBody.attempt).id || '');
    expect(secondAttemptId).toMatch(/^att-\d+$/);
    expect(secondAttemptId).not.toBe(first.attemptId);

    await expect(page).toHaveURL(
      new RegExp(`/projects/${projectId}/attempts/${secondAttemptId}$`),
      { timeout: FIRST_RENDER_TIMEOUT }
    );

    // Draft attempt: immutable inputs, PRELIMINARY must be generated first (BR-04).
    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/draft/i, {
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByTestId('attempt-actions')).toBeVisible();
    await expect(page.getByTestId('attempt-confirm-checkbox')).toHaveCount(0);
    await expect(page.getByTestId('confirm-attempt-button')).toHaveCount(0);

    // API failure is surfaced without leaving the attempt stuck.
    let preliminaryFailureArmed = true;
    const preliminaryPattern = `**/api/projects/${projectId}/attempts/${secondAttemptId}/preliminary`;
    await page.route(preliminaryPattern, async (route) => {
      if (route.request().method() !== 'POST' || !preliminaryFailureArmed) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        headers: corsJsonHeaders(),
        body: JSON.stringify({ error: 'Simulated preliminary outage (mocked test).' }),
      });
    });
    const generateButton = page.getByTestId('generate-attempt-preliminary-button');
    await generateButton.click();
    const actionError = page.getByTestId('attempt-action-error');
    await expect(actionError).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(actionError).toContainText('Simulated preliminary outage (mocked test).');
    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/draft/i);
    preliminaryFailureArmed = false;
    await page.unroute(preliminaryPattern);

    const [preliminaryResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response
            .url()
            .endsWith(`/api/projects/${projectId}/attempts/${secondAttemptId}/preliminary`) &&
          response.request().method() === 'POST'
      ),
      generateButton.click(),
    ]);
    expect(preliminaryResponse.status()).toBe(200);

    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/preliminary ready/i, {
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByTestId('attempt-action-message')).toContainText(/preliminary/i);
    const confirmCheckbox = page.getByTestId('attempt-confirm-checkbox');
    await expect(confirmCheckbox).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    const confirmButton = page.getByTestId('confirm-attempt-button');
    await expect(confirmButton).toBeDisabled();
    await confirmCheckbox.check();
    await expect(confirmButton).toBeEnabled();

    const [confirmResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/projects/${projectId}/attempts/${secondAttemptId}/confirm`) &&
          response.request().method() === 'POST'
      ),
      confirmButton.click(),
    ]);
    expect(confirmResponse.status()).toBe(200);
    await expect(page.getByTestId('attempt-detail-status')).toHaveText(/completed/i, {
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByTestId('attempt-action-message')).toContainText(/confirmed/i);
    await expect(page.getByTestId('attempt-detail-summary')).toContainText(/report v2/i);

    // Prior attempt history is preserved unchanged (BR-02).
    await page.goto(`/projects/${projectId}/attempts`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('attempts-list')).toBeVisible({ timeout: FIRST_RENDER_TIMEOUT });
    await expect(page.locator('[data-testid^="attempt-row-"]')).toHaveCount(2);
    const row1 = page.getByTestId('attempt-row-1');
    await expect(row1).toContainText(/preliminary ready/i);
    await expect(row1).toContainText('72 (PRELIMINARY)');
    await expect(row1).toContainText('Not generated');
    const row2 = page.getByTestId('attempt-row-2');
    await expect(row2).toContainText(/completed/i);
    await expect(row2).toContainText(/Report v2/i);

    const attempts = await getAttemptsViaApi(request, ownerSession.token, projectId);
    expect(attempts).toHaveLength(2);
    const firstRecord = attempts.find((attempt) => Number(attempt.attempt_number) === 1);
    const secondRecord = attempts.find((attempt) => Number(attempt.attempt_number) === 2);
    expect(firstRecord?.status).toBe('preliminary_ready');
    expect(firstRecord?.preliminary_score).toBe(72);
    expect(firstRecord?.feasibility_report_id ?? null).toBeNull();
    expect(secondRecord?.status).toBe('completed');
    expect(secondRecord?.confirmed_category).toBe(CATEGORY);
    expect(secondRecord?.report_version).toBe(2);
  });
});

test.describe('Mobile / responsive states (mocked test double)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('register, dashboard empty state and wizard render without horizontal overflow', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    await resetMock(request);

    await registerViaUi(page, OWNER_A);

    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('dashboard-empty')).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(
      page.getByText('Owner scope (mock): only your own projects are listed.').first()
    ).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

    await page.goto('/wizard', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Step 1 of 3 (33%)', { exact: true })).toBeVisible({
      timeout: FIRST_RENDER_TIMEOUT,
    });
    await expect(page.getByRole('button', { name: /^Continue/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Previous Step/ })).toBeDisabled();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  });
});
