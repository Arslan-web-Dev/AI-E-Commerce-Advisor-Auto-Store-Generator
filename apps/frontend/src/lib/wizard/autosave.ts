/**
 * Wizard draft autosave helpers.
 *
 * Pure, framework-agnostic utilities used by BusinessIdeaWizard to make draft
 * persistence reliable: debounced single-flight saves, bounded retry backoff,
 * meaningful HTTP/network error classification, local browser backup/recovery
 * and idempotent project creation.
 */

import {
  financialInputsFingerprint,
  hasAnyFinancialInput,
} from '../finance/financial-inputs';

export const AUTOSAVE_DEBOUNCE_MS = 1500;
export const AUTOSAVE_MAX_RETRIES = 3;
export const AUTOSAVE_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
export const AUTOSAVE_MAX_RETRY_DELAY_MS = 15000;
export const DRAFT_BACKUP_STORAGE_PREFIX = 'feasibility-advisor:draft-backup:v1:';

export interface SaveFailure {
  kind:
    | 'validation'
    | 'auth'
    | 'forbidden'
    | 'not_found'
    | 'conflict'
    | 'invalid'
    | 'rate_limit'
    | 'server'
    | 'network'
    | 'timeout'
    | 'unknown';
  status: number;
  message: string;
  retryable: boolean;
  retryAfterMs?: number;
  details?: unknown;
}

export type SaveOutcome<TResult> =
  | { ok: true; status: number; result: TResult }
  | { ok: false; status: number; error: SaveFailure };

export function createIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to deterministic-enough fallback
  }
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `draft-${Date.now().toString(36)}-${rand()}-${rand()}`;
}

/**
 * Whether the form contains enough user-entered data to justify creating a
 * draft record in PostgreSQL. Neutral defaults alone must not create drafts.
 */
export function hasMeaningfulDraftData(formData: Record<string, unknown> | null | undefined): boolean {
  const f = formData || {};
  const budget = Number(f.budget_amount);
  return Boolean(
    (typeof f.category === 'string' && f.category.trim()) ||
      (typeof f.title === 'string' && f.title.trim()) ||
      (typeof f.target_location === 'string' && f.target_location.trim()) ||
      (Number.isFinite(budget) && budget > 0) ||
      hasAnyFinancialInput(
        f.financial_inputs && typeof f.financial_inputs === 'object'
          ? (f.financial_inputs as Record<string, unknown>)
          : null
      )
  );
}

/**
 * Build the PATCH/POST payload for a draft snapshot. Explicit nulls are sent
 * for optional coordinates and attachment metadata so PATCH can clear values
 * the user removed (spreading the form alone would omit undefined keys).
 */
export function buildDraftPayload(
  formData: Record<string, unknown>,
  targetStep: number
): Record<string, unknown> {
  const f = formData || {};
  const title =
    typeof f.title === 'string' && f.title
      ? f.title
      : typeof f.category === 'string' && f.category
        ? `${f.category} - ${
            (typeof f.city === 'string' && f.city) ||
            (typeof f.target_location === 'string' && f.target_location.split(',')[0]) ||
            (typeof f.region === 'string' && f.region) ||
            'Pakistan'
          } Venture`
        : 'New Business Concept';
  const lat = typeof f.lat === 'number' && Number.isFinite(f.lat) ? f.lat : null;
  const lng = typeof f.lng === 'number' && Number.isFinite(f.lng) ? f.lng : null;
  return {
    ...f,
    current_step: targetStep,
    title,
    lat,
    lng,
    product_file_url: f.product_file_url ?? null,
    product_file_name: f.product_file_name ?? null,
    product_file_size: f.product_file_size ?? null,
  };
}

/**
 * Stable fingerprint of the persisted draft state. Used for dirty tracking and
 * to detect whether a local browser backup differs from the server snapshot.
 */
export function computeDraftFingerprint(formData: Record<string, unknown> | null | undefined, step: number): string {
  const f = formData || {};
  const ta =
    f.target_audience && typeof f.target_audience === 'object'
      ? (f.target_audience as Record<string, unknown>)
      : {};
  return JSON.stringify([
    step,
    f.title ?? '',
    f.category ?? '',
    f.custom_category ?? '',
    f.target_location ?? '',
    f.city ?? '',
    f.district ?? '',
    f.region ?? '',
    f.country ?? '',
    f.postal_code ?? '',
    typeof f.lat === 'number' && Number.isFinite(f.lat) ? f.lat : null,
    typeof f.lng === 'number' && Number.isFinite(f.lng) ? f.lng : null,
    Number.isFinite(Number(f.radius_km)) ? Number(f.radius_km) : 10,
    Number.isFinite(Number(f.budget_amount)) ? Number(f.budget_amount) : 0,
    f.budget_currency ?? 'PKR',
    ta.age_group ?? '',
    ta.gender ?? '',
    ta.income_level ?? '',
    f.business_scale ?? 'small',
    f.business_model ?? 'hybrid',
    f.storefront_footprint ?? 'boutique',
    f.product_description ?? '',
    Array.isArray(f.product_types) ? f.product_types : [],
    f.product_file_url ?? null,
    f.product_file_name ?? null,
    f.product_file_size ?? null,
    financialInputsFingerprint(
      f.financial_inputs && typeof f.financial_inputs === 'object'
        ? (f.financial_inputs as Record<string, unknown>)
        : null
    ),
  ]);
}

export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Bounded exponential backoff. `attempt` is 1-based; returns null once the
 * retry budget (AUTOSAVE_MAX_RETRIES) is exhausted.
 */
export function nextRetryDelayMs(attempt: number, retryAfterMs?: number): number | null {
  if (!Number.isFinite(attempt) || attempt < 1 || attempt > AUTOSAVE_MAX_RETRIES) {
    return null;
  }
  const base: number = AUTOSAVE_RETRY_DELAYS_MS[attempt - 1];
  let delay: number = base;
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    delay = Math.max(delay, retryAfterMs);
  }
  return Math.min(delay, AUTOSAVE_MAX_RETRY_DELAY_MS);
}

function parseRetryAfterMs(headerValue: string | number | null | undefined): number | undefined {
  if (headerValue === null || headerValue === undefined) return undefined;
  if (typeof headerValue === 'number' && Number.isFinite(headerValue)) {
    return headerValue >= 0 ? headerValue : undefined;
  }
  const raw = String(headerValue).trim();
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) {
    return seconds >= 0 ? Math.min(seconds * 1000, AUTOSAVE_MAX_RETRY_DELAY_MS) : undefined;
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(delta, AUTOSAVE_MAX_RETRY_DELAY_MS) : 0;
  }
  return undefined;
}

function describeDetails(details: unknown): string {
  if (!details) return '';
  if (typeof details === 'string') return details.trim();
  if (Array.isArray(details)) {
    const parts = details
      .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
      .filter(Boolean);
    return parts.join('; ');
  }
  if (typeof details === 'object') {
    const parts = Object.entries(details as Record<string, unknown>)
      .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
      .filter(Boolean);
    return parts.join('; ');
  }
  return '';
}

function extractServerMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const record = body as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error.trim()) return record.error.trim();
  if (typeof record.message === 'string' && record.message.trim()) return record.message.trim();
  return '';
}

/**
 * Map a non-OK HTTP response into a meaningful, actionable failure. Never
 * reports success and never hides the HTTP status or server error message.
 */
export function classifySaveResponseError(
  status: number,
  body: unknown,
  retryAfterHeader?: string | number | null
): SaveFailure {
  const serverMessage = extractServerMessage(body);
  const details = body && typeof body === 'object' ? (body as Record<string, unknown>).details : undefined;
  const detailText = describeDetails(details);
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);

  switch (status) {
    case 400: {
      const base = serverMessage && serverMessage !== 'Validation failed' ? serverMessage : 'Validation failed';
      return {
        kind: 'validation',
        status,
        message: detailText
          ? `${base} (HTTP 400): ${detailText}. Your latest edits remain in this browser.`
          : `${base} (HTTP 400). Your latest edits remain in this browser.`,
        retryable: false,
        details,
      };
    }
    case 401:
      return {
        kind: 'auth',
        status,
        message:
          'Your session has expired (HTTP 401). Sign in again to save your draft — your latest edits remain in this browser.',
        retryable: false,
      };
    case 403:
      return {
        kind: 'forbidden',
        status,
        message:
          (serverMessage || 'Permission denied') +
          ' (HTTP 403). You do not have permission to save this project. Your latest edits remain in this browser.',
        retryable: false,
      };
    case 404:
      return {
        kind: 'not_found',
        status,
        message:
          (serverMessage || 'Save endpoint or project not found') +
          ' (HTTP 404). Your latest edits remain in this browser.',
        retryable: false,
      };
    case 408:
      return {
        kind: 'timeout',
        status,
        message: 'The save request timed out (HTTP 408). Your latest edits remain in this browser; retrying may help.',
        retryable: true,
      };
    case 409:
      return {
        kind: 'conflict',
        status,
        message:
          (serverMessage || 'Save conflict: the project was modified elsewhere') +
          ' (HTTP 409). Reload the project and try again.',
        retryable: false,
      };
    case 422: {
      const base = serverMessage || 'The draft contains invalid business data';
      return {
        kind: 'invalid',
        status,
        message: detailText
          ? `${base} (HTTP 422): ${detailText}.`
          : `${base} (HTTP 422). Your latest edits remain in this browser.`,
        retryable: false,
        details,
      };
    }
    case 429:
      return {
        kind: 'rate_limit',
        status,
        message: 'Too many save requests (HTTP 429). Retrying automatically...',
        retryable: true,
        retryAfterMs,
      };
    default:
      if (status >= 500) {
        return {
          kind: 'server',
          status,
          message:
            (serverMessage || 'Server error while saving draft') +
            ` (HTTP ${status}). Your latest edits remain in this browser.`,
          retryable: true,
          retryAfterMs,
        };
      }
      return {
        kind: 'unknown',
        status,
        message: `${serverMessage || `Save failed (HTTP ${status})`}. Your latest edits remain in this browser.`,
        retryable: isRetryableStatus(status),
      };
  }
}

export function classifySaveException(err: unknown): SaveFailure {
  const record = (err && typeof err === 'object' ? err : {}) as {
    name?: string;
    message?: string;
    status?: number;
  };
  if (typeof record.status === 'number') {
    if (record.status === 408) {
      return {
        kind: 'timeout',
        status: 408,
        message: 'The save request timed out. Check your connection — your latest edits remain in this browser.',
        retryable: true,
      };
    }
    if (record.status === 0 || record.status === undefined) {
      return {
        kind: 'network',
        status: 0,
        message: 'Network error while saving draft. Check your connection — your latest edits remain in this browser.',
        retryable: true,
      };
    }
    // Non-zero statuses on ApiError should not be retried blindly unless retryable.
    return {
      kind: isRetryableStatus(record.status) ? 'server' : 'unknown',
      status: record.status,
      message: `${record.message || 'Failed to save draft'} (HTTP ${record.status}).`,
      retryable: isRetryableStatus(record.status),
    };
  }
  if (record.name === 'AbortError' || record.name === 'TimeoutError') {
    return {
      kind: 'timeout',
      status: 408,
      message: 'The save request timed out. Check your connection — your latest edits remain in this browser.',
      retryable: true,
    };
  }
  return {
    kind: 'network',
    status: 0,
    message:
      record.message && /network|fetch|failed to fetch/i.test(record.message)
        ? 'Network error while saving draft. Check your connection — your latest edits remain in this browser.'
        : 'Network error while saving draft. Your latest edits remain in this browser.',
    retryable: true,
  };
}

/**
 * Safely read a Response body as JSON without throwing. Returns null data and
 * a parse error message when the body is empty or not JSON.
 */
export async function readApiResponseJson(
  res: { text?: () => Promise<string>; json?: () => Promise<unknown> } | null | undefined
): Promise<{ data: unknown; parseError: string | null }> {
  if (!res) return { data: null, parseError: 'No response received' };
  try {
    if (typeof res.text === 'function') {
      const text = await res.text();
      if (!text || !text.trim()) return { data: null, parseError: null };
      try {
        return { data: JSON.parse(text), parseError: null };
      } catch {
        return { data: null, parseError: 'Response body was not valid JSON' };
      }
    }
    if (typeof res.json === 'function') {
      const data = await res.json();
      return { data, parseError: null };
    }
    return { data: null, parseError: null };
  } catch {
    return { data: null, parseError: 'Failed to read response body' };
  }
}

/* -------------------------------------------------------------------------- */
/* Local browser draft backup (crash/network-failure recovery)                */
/* -------------------------------------------------------------------------- */

export interface LocalDraftBackup {
  version: 1;
  projectId: string | null;
  formData: Record<string, unknown>;
  currentStep: number;
  idempotencyKey: string;
  updatedAt: string;
  syncedAt: string | null;
  syncedFingerprint: string | null;
}

export interface DraftBackupStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function draftBackupKey(projectId: string | null): string {
  return `${DRAFT_BACKUP_STORAGE_PREFIX}${projectId || 'new'}`;
}

export function getBrowserStorage(): DraftBackupStorage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLocalDraftBackup(
  storage: DraftBackupStorage | null | undefined,
  projectId: string | null
): LocalDraftBackup | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(draftBackupKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraftBackup> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== 1) return null;
    if (!parsed.formData || typeof parsed.formData !== 'object' || Array.isArray(parsed.formData)) return null;
    const step = Number(parsed.currentStep);
    return {
      version: 1,
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null,
      formData: parsed.formData as Record<string, unknown>,
      currentStep: Number.isFinite(step) ? Math.min(3, Math.max(1, Math.round(step))) : 1,
      idempotencyKey:
        typeof parsed.idempotencyKey === 'string' && parsed.idempotencyKey
          ? parsed.idempotencyKey
          : createIdempotencyKey(),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : null,
      syncedFingerprint:
        typeof parsed.syncedFingerprint === 'string' ? parsed.syncedFingerprint : null,
    };
  } catch {
    return null;
  }
}

export function writeLocalDraftBackup(
  storage: DraftBackupStorage | null | undefined,
  projectId: string | null,
  backup: LocalDraftBackup
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftBackupKey(projectId), JSON.stringify(backup));
    return true;
  } catch {
    // Storage may be full or disabled (private mode). Never crash autosave.
    return false;
  }
}

export function clearLocalDraftBackup(
  storage: DraftBackupStorage | null | undefined,
  projectId: string | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(draftBackupKey(projectId));
  } catch {
    // ignore
  }
}

export function buildLocalDraftBackup(input: {
  projectId: string | null;
  formData: Record<string, unknown>;
  currentStep: number;
  idempotencyKey: string;
  syncedAt?: string | null;
  syncedFingerprint?: string | null;
}): LocalDraftBackup {
  return {
    version: 1,
    projectId: input.projectId,
    formData: input.formData,
    currentStep: input.currentStep,
    idempotencyKey: input.idempotencyKey,
    updatedAt: new Date().toISOString(),
    syncedAt: input.syncedAt ?? null,
    syncedFingerprint: input.syncedFingerprint ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Single-flight save queue (request sequencing / no stale overwrites)        */
/* -------------------------------------------------------------------------- */

/**
 * Serializes draft persistence so an older request can never overwrite newer
 * form data:
 * - Only one persist() call runs at a time.
 * - While a save is in flight, newer enqueues replace the single pending
 *   snapshot (intermediate stale snapshots are dropped, latest always runs).
 * - Each enqueue resolves with the outcome of the persist call that covered
 *   its snapshot.
 */
export class DraftSaveQueue<TSnapshot, TResult = unknown> {
  private running: Promise<void> | null = null;
  private pending: TSnapshot | null = null;
  private waiters: Array<(outcome: SaveOutcome<TResult>) => void> = [];
  private readonly persist: (snapshot: TSnapshot) => Promise<SaveOutcome<TResult>>;

  constructor(persist: (snapshot: TSnapshot) => Promise<SaveOutcome<TResult>>) {
    this.persist = persist;
  }

  get busy(): boolean {
    return this.running !== null || this.pending !== null;
  }

  get pendingCount(): number {
    return this.pending !== null ? 1 : 0;
  }

  enqueue(snapshot: TSnapshot): Promise<SaveOutcome<TResult>> {
    return new Promise<SaveOutcome<TResult>>((resolve) => {
      this.pending = snapshot;
      this.waiters.push(resolve);
      if (!this.running) this.schedule();
    });
  }

  private schedule(): void {
    if (this.running) return;
    const run: Promise<void> = this.drainLoop()
      .catch(() => undefined)
      .finally(() => {
        if (this.running === run) this.running = null;
        // A snapshot enqueued in the microtask gap before `running` cleared
        // must still be drained.
        if (this.pending !== null && this.running === null) this.schedule();
      });
    this.running = run;
  }

  private async drainLoop(): Promise<void> {
    while (this.pending !== null) {
      const snapshot = this.pending;
      this.pending = null;
      const waiters = this.waiters;
      this.waiters = [];
      let outcome: SaveOutcome<TResult>;
      try {
        outcome = await this.persist(snapshot);
      } catch (err) {
        const failure = classifySaveException(err);
        outcome = { ok: false, status: failure.status, error: failure };
      }
      for (const resolve of waiters) resolve(outcome);
    }
  }

  async whenIdle(): Promise<void> {
    while (this.running) {
      try {
        await this.running;
      } catch {
        // drainLoop never rejects
      }
    }
  }
}
