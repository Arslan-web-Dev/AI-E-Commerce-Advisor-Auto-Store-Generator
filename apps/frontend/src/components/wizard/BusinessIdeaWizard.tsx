'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Project,
  ProjectFormData,
  PREDEFINED_CATEGORIES,
  AGE_GROUP_OPTIONS,
  GENDER_OPTIONS,
  INCOME_LEVEL_OPTIONS,
  BUSINESS_SCALE_OPTIONS,
  FOOTPRINT_OPTIONS,
  EXCHANGE_RATE_USD_TO_PKR,
  BudgetCurrency,
  BusinessModel,
} from '@/types/project';
import Image from 'next/image';
import { APP_IMAGES, getCategoryImage } from '@/lib/visual-assets';
import {
  PAKISTAN_REGIONS,
  DEFAULT_REGION_NAME,
  getRegion,
  getDistrict,
  getCitiesForDistrict,
  getHubPresetsForRegion,
} from '@/lib/geo/pakistan-geography';
import type { CommercialHubPreset } from '@/lib/geo/pakistan-geography';
import { validateProjectStep, validateCompleteProject } from '@/lib/validation/project';
import {
  FINANCIAL_INPUT_KEYS,
  countProvidedFinancialInputs,
  normalizeFinancialInputsFromUnknown,
  type FinancialInputKey,
  type FinancialInputs,
} from '@/lib/finance/financial-inputs';
import FinancialInputsSection from '@/components/wizard/FinancialInputsSection';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';
import {
  buildDraftPayload,
  buildLocalDraftBackup,
  classifySaveException,
  classifySaveResponseError,
  clearLocalDraftBackup,
  computeDraftFingerprint,
  createIdempotencyKey,
  DraftSaveQueue,
  getBrowserStorage,
  hasMeaningfulDraftData,
  nextRetryDelayMs,
  readApiResponseJson,
  readLocalDraftBackup,
  writeLocalDraftBackup,
} from '@/lib/wizard/autosave';
import type { LocalDraftBackup, SaveOutcome } from '@/lib/wizard/autosave';

interface DraftSnapshot {
  formData: ProjectFormData;
  step: number;
}

interface PersistSuccessResult {
  projectId: string;
  project: Project;
  snapshotFingerprint: string;
  savedAtIso: string;
}

function mapProjectToForm(p: Project): ProjectFormData {
  const step = Math.min(3, Math.max(1, p.current_step || 1));
  return {
    title: p.title || '',
    category: p.category || '',
    custom_category: p.custom_category || '',
    target_location: p.target_location || '',
    city: p.city || '',
    district: p.district || '',
    region: p.region || DEFAULT_REGION_NAME,
    country: p.country || 'Pakistan',
    postal_code: p.postal_code || '',
    lat: p.lat ?? undefined,
    lng: p.lng ?? undefined,
    radius_km: Math.min(15, Math.max(5, Math.round(p.radius_km || 10))),
    budget_amount: Number(p.budget_amount) || 0,
    budget_currency: p.budget_currency || 'PKR',
    target_audience: p.target_audience || {},
    business_scale: p.business_scale || 'small',
    business_model: p.business_model || 'hybrid',
    storefront_footprint: p.storefront_footprint || 'boutique',
    product_description: p.product_description || '',
    product_types: p.product_types || [],
    product_file_url: p.product_file_url || undefined,
    product_file_name: p.product_file_name || undefined,
    product_file_size: p.product_file_size || undefined,
    financial_inputs: normalizeFinancialInputsFromUnknown(
      p.metadata && typeof p.metadata === 'object'
        ? (p.metadata as Record<string, unknown>).financial_inputs
        : undefined
    ),
    current_step: step,
  };
}

function normalizeBackupForm(
  raw: Record<string, unknown>,
  fallback: ProjectFormData
): ProjectFormData {
  const str = (v: unknown, fb: string) => (typeof v === 'string' ? v : fb);
  const num = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  };
  const targetAudience =
    raw.target_audience && typeof raw.target_audience === 'object' && !Array.isArray(raw.target_audience)
      ? (raw.target_audience as ProjectFormData['target_audience'])
      : fallback.target_audience;
  const budgetCurrency =
    raw.budget_currency === 'USD' || raw.budget_currency === 'PKR'
      ? raw.budget_currency
      : fallback.budget_currency;
  const businessScale =
    raw.business_scale === 'small' || raw.business_scale === 'medium' || raw.business_scale === 'large'
      ? raw.business_scale
      : fallback.business_scale;
  const businessModel =
    raw.business_model === 'd2c' || raw.business_model === 'hybrid' || raw.business_model === 'physical'
      ? raw.business_model
      : fallback.business_model;
  const footprint =
    raw.storefront_footprint === 'kiosk' ||
    raw.storefront_footprint === 'boutique' ||
    raw.storefront_footprint === 'commercial' ||
    raw.storefront_footprint === 'flagship'
      ? raw.storefront_footprint
      : fallback.storefront_footprint;
  const financialInputs =
    raw.financial_inputs !== undefined
      ? normalizeFinancialInputsFromUnknown(raw.financial_inputs)
      : fallback.financial_inputs ?? {};
  return {
    title: str(raw.title, fallback.title),
    category: str(raw.category, fallback.category),
    custom_category: str(raw.custom_category, fallback.custom_category),
    target_location: str(raw.target_location, fallback.target_location),
    city: str(raw.city, fallback.city),
    district: str(raw.district, fallback.district),
    region: str(raw.region, fallback.region),
    country: str(raw.country, fallback.country),
    postal_code: str(raw.postal_code, fallback.postal_code),
    lat:
      typeof raw.lat === 'number' && Number.isFinite(raw.lat)
        ? raw.lat
        : raw.lat === null
          ? undefined
          : fallback.lat,
    lng:
      typeof raw.lng === 'number' && Number.isFinite(raw.lng)
        ? raw.lng
        : raw.lng === null
          ? undefined
          : fallback.lng,
    radius_km: Math.min(15, Math.max(5, Math.round(num(raw.radius_km, fallback.radius_km || 10)))),
    budget_amount: num(raw.budget_amount, fallback.budget_amount),
    budget_currency: budgetCurrency,
    target_audience: targetAudience,
    business_scale: businessScale,
    business_model: businessModel,
    storefront_footprint: footprint,
    product_description: str(raw.product_description, fallback.product_description),
    product_types: Array.isArray(raw.product_types)
      ? raw.product_types.filter((x): x is string => typeof x === 'string')
      : fallback.product_types,
    product_file_url: typeof raw.product_file_url === 'string' ? raw.product_file_url : undefined,
    product_file_name: typeof raw.product_file_name === 'string' ? raw.product_file_name : undefined,
    product_file_size:
      typeof raw.product_file_size === 'number' && Number.isFinite(raw.product_file_size)
        ? raw.product_file_size
        : undefined,
    financial_inputs: financialInputs,
    current_step: Math.min(3, Math.max(1, Math.round(num(raw.current_step, fallback.current_step)))),
  };
}

interface BusinessIdeaWizardProps {
  initialProjectId?: string;
}

export default function BusinessIdeaWizard({ initialProjectId }: BusinessIdeaWizardProps) {
  const router = useRouter();

  // Wizard state: Unified 3-step architecture (SRS v1.0 Reconciliation)
  const [currentStep, setCurrentStep] = useState(1);
  const [projectId, setProjectId] = useState<string | null>(initialProjectId || null);
  const [loading, setLoading] = useState(!!initialProjectId);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Form State: Strictly neutral, non-fabricated defaults (SRS FR-2.1)
  const [formData, setFormData] = useState<ProjectFormData>({
    title: '',
    category: '',
    custom_category: '',
    target_location: '',
    city: '',
    district: '',
    region: DEFAULT_REGION_NAME,
    country: 'Pakistan',
    postal_code: '',
    lat: undefined,
    lng: undefined,
    radius_km: 10,
    budget_amount: 0,
    budget_currency: 'PKR',
    target_audience: {
      age_group: '',
      gender: '',
      income_level: '',
    },
    business_scale: 'small',
    business_model: 'hybrid',
    storefront_footprint: 'boutique',
    product_description: '',
    product_types: [],
    financial_inputs: {},
    current_step: 1,
  });

  const [productTypeInput, setProductTypeInput] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);

  const autosaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isInitialMount = useRef(true);
  const autosaveErrorShownRef = useRef(false);
  const projectIdRef = useRef<string | null>(initialProjectId || null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const lastSavedSnapshotRef = useRef<string | null>(null);
  const formDataRef = useRef<ProjectFormData>(formData);
  const currentStepRef = useRef<number>(currentStep);
  const loadingRef = useRef<boolean>(loading);
  const submittingRef = useRef<boolean>(false);
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSeqRef = useRef(0);
  const saveQueueRef = useRef<DraftSaveQueue<DraftSnapshot, PersistSuccessResult> | null>(null);
  const runSaveRef = useRef<
    (step: number, options: { silent: boolean; isRetry?: boolean }) => Promise<boolean>
  >(async () => false);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }, []);

  // Keep refs synced with the latest rendered state so timers/queues never read stale data.
  useEffect(() => {
    formDataRef.current = formData;
  }, [formData]);
  useEffect(() => {
    currentStepRef.current = currentStep;
  }, [currentStep]);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  // Clear timers on unmount so nothing fires against an unmounted component.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, []);

  // 1. Draft Restoration: Restores actual saved values without fabricating defaults
  //    and recovers any unsynced browser backup after a failed save/refresh.
  useEffect(() => {
    let cancelled = false;

    const applyBackupOverlay = (
      baseForm: ProjectFormData,
      baseStep: number,
      baseHash: string,
      backup: LocalDraftBackup
    ): boolean => {
      const overlayForm = normalizeBackupForm(backup.formData, baseForm);
      const overlayStep = backup.currentStep >= 1 && backup.currentStep <= 3 ? backup.currentStep : baseStep;
      const overlayHash = computeDraftFingerprint(
        overlayForm as unknown as Record<string, unknown>,
        overlayStep
      );
      if (overlayHash === baseHash) return false;
      if (!hasMeaningfulDraftData(overlayForm as unknown as Record<string, unknown>)) return false;
      if (backup.idempotencyKey) idempotencyKeyRef.current = backup.idempotencyKey;
      formDataRef.current = overlayForm;
      currentStepRef.current = overlayStep;
      // The server snapshot remains the last confirmed state; the overlay stays dirty
      // so the debounced autosave pushes the recovered edits back to PostgreSQL.
      lastSavedSnapshotRef.current = baseHash;
      setFormData(overlayForm);
      setCurrentStep(overlayStep);
      if (overlayForm.product_file_name) setUploadedFileName(overlayForm.product_file_name);
      return true;
    };

    if (!initialProjectId) {
      // New draft: recover unsaved browser backup (e.g. after refresh/network failure).
      const storage = getBrowserStorage();
      const backup = readLocalDraftBackup(storage, null);
      if (backup && hasMeaningfulDraftData(backup.formData)) {
        const restoredForm = normalizeBackupForm(backup.formData, formDataRef.current);
        formDataRef.current = restoredForm;
        currentStepRef.current = backup.currentStep;
        if (backup.idempotencyKey) idempotencyKeyRef.current = backup.idempotencyKey;
        lastSavedSnapshotRef.current = null; // force a cloud save attempt for recovered edits
        setFormData(restoredForm);
        setCurrentStep(backup.currentStep);
        if (restoredForm.product_file_name) setUploadedFileName(restoredForm.product_file_name);
        showToast('Recovered unsaved draft from this browser. Saving to cloud...', 'success');
      }
      loadingRef.current = false;
      setLoading(false);
      return;
    }

    if (projectIdRef.current !== initialProjectId) {
      projectIdRef.current = initialProjectId;
      setProjectId(initialProjectId);
    }

    // Backend unreachable (HTTP error or thrown network failure): restore the
    // latest browser backup in place so edits are never lost and the autosave
    // effect can push them back to PostgreSQL once the API is reachable.
    const recoverLocalBackupInPlace = (failureMessage?: string): boolean => {
      if (!initialProjectId) return false;
      const storage = getBrowserStorage();
      const backup = readLocalDraftBackup(storage, initialProjectId);
      if (!backup || !hasMeaningfulDraftData(backup.formData)) return false;
      const restoredForm = normalizeBackupForm(backup.formData, formDataRef.current);
      const restoredStep =
        backup.currentStep >= 1 && backup.currentStep <= 3 ? backup.currentStep : 1;
      if (backup.idempotencyKey) idempotencyKeyRef.current = backup.idempotencyKey;
      formDataRef.current = restoredForm;
      currentStepRef.current = restoredStep;
      lastSavedSnapshotRef.current = null;
      setFormData(restoredForm);
      setCurrentStep(restoredStep);
      if (restoredForm.product_file_name) setUploadedFileName(restoredForm.product_file_name);
      if (failureMessage) setAutosaveError(failureMessage);
      return true;
    };

    async function fetchProject() {
      if (!initialProjectId) return;
      try {
        setLoading(true);
        loadingRef.current = true;
        const res = await apiFetch(`/api/projects/${initialProjectId}`);
        const parsed = await readApiResponseJson(res);
        if (cancelled) return;

        if (!res.ok) {
          const failure = classifySaveResponseError(
            res.status,
            parsed.data,
            res.headers.get('retry-after')
          );
          showToast(failure.message, 'error');
          if (res.status === 404 || res.status === 403) {
            router.push('/projects');
            return;
          }
          // Backend temporarily unreachable: recover unsynced browser backup in place.
          recoverLocalBackupInPlace(failure.message);
          return;
        }

        const data = parsed.data as { project?: Project } | null;
        const p = data?.project;
        if (!p || !p.id) {
          showToast('Unexpected response while loading the project draft. Please retry.', 'error');
          return;
        }

        if (p.status !== 'draft' && p.status !== 'preliminary_ready') {
          showToast('This project was already submitted. Viewing submission details.', 'success');
          router.push(`/projects/${p.id}`);
          return;
        }

        // Restore saved draft properties strictly from database record
        const restoredForm = mapProjectToForm(p);
        const restoredStep = restoredForm.current_step;
        const serverHash = computeDraftFingerprint(
          restoredForm as unknown as Record<string, unknown>,
          restoredStep
        );
        formDataRef.current = restoredForm;
        currentStepRef.current = restoredStep;
        lastSavedSnapshotRef.current = serverHash;
        setFormData(restoredForm);
        setCurrentStep(restoredStep);

        if (p.product_file_name) {
          setUploadedFileName(p.product_file_name);
        }
        setAutosaveError(null);
        autosaveErrorShownRef.current = false;
        setLastSavedTime(
          new Date(p.updated_at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );

        // Overlay any unsynced local backup newer than the stored server snapshot.
        const storage = getBrowserStorage();
        const backup = readLocalDraftBackup(storage, p.id);
        if (backup && applyBackupOverlay(restoredForm, restoredStep, serverHash, backup)) {
          showToast('Recovered unsaved changes from this browser. Syncing to cloud...', 'success');
        }
      } catch (err) {
        if (cancelled) return;
        const failure = classifySaveException(err);
        const message = failure.message || 'Error connecting to project service';
        showToast(message, 'error');
        // Thrown network/timeout failures must recover local backups too.
        if (recoverLocalBackupInPlace(message)) {
          showToast('Recovered unsaved draft from this browser. Retrying save...', 'success');
        }
      } finally {
        if (!cancelled) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    }

    fetchProject();
    return () => {
      cancelled = true;
    };
  }, [initialProjectId, router, showToast]);

  // 2. Draft Persistence Pipeline
  //    Single-flight queue (no stale overwrites) + idempotent create + local
  //    browser backup + bounded retry backoff. "Saved" is only shown after the
  //    server confirms the persisted project row.
  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const markLocalBackupPending = useCallback((snapshot: DraftSnapshot) => {
    const storage = getBrowserStorage();
    if (!storage) return;
    const keyProjectId = projectIdRef.current;
    const existing = readLocalDraftBackup(storage, keyProjectId);
    writeLocalDraftBackup(
      storage,
      keyProjectId,
      buildLocalDraftBackup({
        projectId: keyProjectId,
        formData: snapshot.formData as unknown as Record<string, unknown>,
        currentStep: snapshot.step,
        idempotencyKey: idempotencyKeyRef.current,
        syncedAt: existing?.syncedAt ?? null,
        syncedFingerprint: existing?.syncedFingerprint ?? lastSavedSnapshotRef.current,
      })
    );
  }, []);

  const markLocalBackupSynced = useCallback((savedProjectId: string, snapshotFingerprint: string) => {
    const storage = getBrowserStorage();
    if (!storage) return;
    const savedAtIso = new Date().toISOString();
    // Move a pre-create ("new") backup to the persisted project key without
    // overwriting newer pending local edits.
    const preCreate = readLocalDraftBackup(storage, null);
    if (preCreate) {
      writeLocalDraftBackup(storage, savedProjectId, {
        ...preCreate,
        projectId: savedProjectId,
        syncedAt: savedAtIso,
        syncedFingerprint: snapshotFingerprint,
      });
      clearLocalDraftBackup(storage, null);
    }
    const existing = readLocalDraftBackup(storage, savedProjectId);
    if (existing) {
      writeLocalDraftBackup(storage, savedProjectId, {
        ...existing,
        projectId: savedProjectId,
        syncedAt: savedAtIso,
        syncedFingerprint: snapshotFingerprint,
      });
    }
  }, []);

  const persistSnapshot = useCallback(
    async (snapshot: DraftSnapshot): Promise<SaveOutcome<PersistSuccessResult>> => {
      const payload = buildDraftPayload(
        snapshot.formData as unknown as Record<string, unknown>,
        snapshot.step
      );
      const snapshotFingerprint = computeDraftFingerprint(
        snapshot.formData as unknown as Record<string, unknown>,
        snapshot.step
      );
      // Read the project id at execution time: a queued snapshot enqueued before
      // project creation must PATCH the created project, not POST a duplicate.
      const targetId = projectIdRef.current;
      try {
        let res: Response;
        if (targetId) {
          res = await apiFetch(`/api/projects/${targetId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } else {
          res = await apiFetch('/api/projects', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': idempotencyKeyRef.current,
            },
            body: JSON.stringify(payload),
          });
        }

        const parsed = await readApiResponseJson(res);
        if (!res.ok) {
          const failure = classifySaveResponseError(
            res.status,
            parsed.data,
            res.headers.get('retry-after')
          );
          return { ok: false, status: res.status, error: failure };
        }

        const savedProject =
          parsed.data && typeof parsed.data === 'object'
            ? (parsed.data as { project?: Project }).project
            : undefined;
        if (!savedProject || !savedProject.id) {
          return {
            ok: false,
            status: res.status,
            error: {
              kind: 'server',
              status: res.status,
              retryable: true,
              message:
                'The server did not confirm the saved draft. Your latest edits remain in this browser and will be retried.',
            },
          };
        }

        const wasCreate = !targetId;
        if (wasCreate) {
          projectIdRef.current = savedProject.id;
          setProjectId(savedProject.id);
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', `/wizard/${savedProject.id}`);
          }
        }

        // Confirm server state only after the response proves persistence.
        lastSavedSnapshotRef.current = snapshotFingerprint;
        markLocalBackupSynced(savedProject.id, snapshotFingerprint);

        return {
          ok: true,
          status: res.status,
          result: {
            projectId: savedProject.id,
            project: savedProject,
            snapshotFingerprint,
            savedAtIso: savedProject.updated_at || new Date().toISOString(),
          },
        };
      } catch (err) {
        const failure = classifySaveException(err);
        return { ok: false, status: failure.status, error: failure };
      }
    },
    [markLocalBackupSynced]
  );

  // The single-flight queue is created lazily on first use (never during render).
  // `persistSnapshot` reads refs at call time, so constructing the queue while
  // rendering would be flagged by react-hooks/refs. One queue instance is kept
  // for the lifetime of the component in `saveQueueRef`.
  const ensureSaveQueue = useCallback((): DraftSaveQueue<DraftSnapshot, PersistSuccessResult> => {
    if (!saveQueueRef.current) {
      saveQueueRef.current = new DraftSaveQueue<DraftSnapshot, PersistSuccessResult>(persistSnapshot);
    }
    return saveQueueRef.current;
  }, [persistSnapshot]);

  const scheduleRetry = useCallback((retryAfterMs?: number) => {
    if (retryTimerRef.current) return;
    const attempt = retryAttemptRef.current + 1;
    const delay = nextRetryDelayMs(attempt, retryAfterMs);
    if (delay === null) return; // bounded retry budget exhausted
    retryAttemptRef.current = attempt;
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (!mountedRef.current || submittingRef.current) return;
      const latestForm = formDataRef.current;
      const latestStep = currentStepRef.current;
      if (!hasMeaningfulDraftData(latestForm as unknown as Record<string, unknown>)) return;
      const latestFingerprint = computeDraftFingerprint(
        latestForm as unknown as Record<string, unknown>,
        latestStep
      );
      if (latestFingerprint === lastSavedSnapshotRef.current) return;
      void runSaveRef.current(latestStep, { silent: true, isRetry: true });
    }, delay);
  }, []);

  const runSave = useCallback(
    async (step: number, options: { silent: boolean; isRetry?: boolean }): Promise<boolean> => {
      const snapshot: DraftSnapshot = { formData: formDataRef.current, step };
      // Write the browser backup before the network call so a failed save never loses edits.
      markLocalBackupPending(snapshot);
      const seq = ++saveSeqRef.current;
      if (mountedRef.current) setSavingDraft(true);

      const saveQueue = ensureSaveQueue();
      const outcome = await saveQueue.enqueue(snapshot);
      await saveQueue.whenIdle();

      if (mountedRef.current) {
        setSavingDraft(saveQueue.busy);
      }

      if (seq !== saveSeqRef.current) {
        // A newer save request superseded this one; never regress status UI.
        return outcome.ok;
      }

      if (outcome.ok) {
        if (mountedRef.current) {
          setAutosaveError(null);
          autosaveErrorShownRef.current = false;
          retryAttemptRef.current = 0;
          clearRetryTimer();
          setLastSavedTime(
            new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          );
          if (!options.silent) showToast('Draft saved successfully', 'success');
        }
        return true;
      }

      const failure = outcome.error;
      if (mountedRef.current) {
        setAutosaveError(failure.message);
        if (!autosaveErrorShownRef.current) {
          showToast(failure.message, 'error');
          autosaveErrorShownRef.current = true;
        }
      }
      if (failure.retryable) {
        scheduleRetry(failure.retryAfterMs);
      }
      return false;
    },
    [clearRetryTimer, ensureSaveQueue, markLocalBackupPending, scheduleRetry, showToast]
  );

  // Keep timer callbacks (debounced autosave, retry backoff) pointed at the
  // latest save runner without mutating refs during render (react-hooks/refs).
  // runSave only depends on stable callbacks, so this syncs once per identity
  // change and never resets pending timers.
  useEffect(() => {
    runSaveRef.current = runSave;
  }, [runSave]);

  // 2b. Save Draft Action (debounced autosave, manual save, Save & Exit, Retry)
  // `silent` suppresses only the success toast: every failure is persisted in the
  // status strip and notified once, including debounced autosave failures.
  const saveDraft = useCallback(
    async (stepToSave?: number, silent = false): Promise<boolean> => {
      const targetStep = typeof stepToSave === 'number' ? stepToSave : currentStepRef.current;
      // Explicit/manual attempts get a fresh bounded retry budget.
      clearRetryTimer();
      retryAttemptRef.current = 0;
      return runSave(targetStep, { silent });
    },
    [clearRetryTimer, runSave]
  );

  // 3. Real Debounced Autosave (1500ms delay after field edits)
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    if (loading || submitting) return;

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const fingerprint = computeDraftFingerprint(
      formData as unknown as Record<string, unknown>,
      currentStep
    );
    const isDirty = fingerprint !== lastSavedSnapshotRef.current;
    if (!isDirty || !hasMeaningfulDraftData(formData as unknown as Record<string, unknown>)) {
      return;
    }

    // Preserve latest edits in the browser immediately; a failed save must never lose them.
    markLocalBackupPending({ formData, step: currentStep });

    // New edits reset the retry budget; the next save attempt starts fresh.
    clearRetryTimer();
    retryAttemptRef.current = 0;

    autosaveTimerRef.current = setTimeout(() => {
      if (submittingRef.current || loadingRef.current) return;
      const latestForm = formDataRef.current;
      const latestStep = currentStepRef.current;
      if (!hasMeaningfulDraftData(latestForm as unknown as Record<string, unknown>)) return;
      const latestFingerprint = computeDraftFingerprint(
        latestForm as unknown as Record<string, unknown>,
        latestStep
      );
      if (latestFingerprint === lastSavedSnapshotRef.current) return;
      void runSaveRef.current(latestStep, { silent: true });
    }, 1500);

    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [formData, currentStep, loading, submitting, markLocalBackupPending, clearRetryTimer]);

  // 4. Step Navigation with Validation Gatekeeping
  const goToStep = async (step: number) => {
    if (step > currentStep) {
      const stepVal = validateProjectStep(currentStep, formData);
      if (!stepVal.valid) {
        setErrors(stepVal.errors);
        showToast('Please complete the required fields before continuing', 'error');
        return;
      }
    }

    setErrors({});
    currentStepRef.current = step;
    setCurrentStep(step);
    await saveDraft(step, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNext = () => {
    if (currentStep < 3) {
      goToStep(currentStep + 1);
    } else {
      handleSubmit();
    }
  };

  const handlePrev = () => {
    if (currentStep > 1) {
      goToStep(currentStep - 1);
    }
  };

  // 5. Final Submission Trigger (Atomic & Idempotent via /api/projects/[id]/submit)
  const handleSubmit = async () => {
    if (submittingRef.current) return; // prevent duplicate submissions
    const fullValidation = validateCompleteProject(formData);
    if (!fullValidation.valid) {
      setErrors(fullValidation.errors);
      showToast('Validation errors found. Please review the highlighted fields.', 'error');
      return;
    }

    submittingRef.current = true;
    try {
      setSubmitting(true);
      setErrors({});

      // Cancel pending debounce/retry timers and let in-flight autosave settle
      // so the final draft write is guaranteed to be the latest snapshot.
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      clearRetryTimer();
      retryAttemptRef.current = 0;
      const saveQueue = ensureSaveQueue();
      await saveQueue.whenIdle();

      // Ensure draft exists and contains the latest form state before submitting.
      const draftPayload = {
        ...formData,
        current_step: 3,
        lat: formData.lat ?? null,
        lng: formData.lng ?? null,
        product_file_url: formData.product_file_url ?? null,
        product_file_name: formData.product_file_name ?? null,
        product_file_size: formData.product_file_size ?? null,
      };
      const submitFingerprint = computeDraftFingerprint(
        formData as unknown as Record<string, unknown>,
        3
      );

      // Preserve latest edits in browser storage until submission is confirmed.
      markLocalBackupPending({ formData, step: 3 });

      let currentProjId = projectIdRef.current;
      if (!currentProjId) {
        const createRes = await apiFetch('/api/projects', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKeyRef.current,
          },
          body: JSON.stringify(draftPayload),
        });
        const createParsed = await readApiResponseJson(createRes);
        if (!createRes.ok) {
          const failure = classifySaveResponseError(
            createRes.status,
            createParsed.data,
            createRes.headers.get('retry-after')
          );
          const message = failure.message || 'Failed to initialize project record';
          showToast(message, 'error');
          setAutosaveError(message);
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        const createData = createParsed.data as { project?: Project } | null;
        if (!createData?.project?.id) {
          const message =
            'Server did not confirm creation of the project record. Your draft is preserved; please retry.';
          showToast(message, 'error');
          setAutosaveError(message);
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        currentProjId = createData.project.id;
        projectIdRef.current = currentProjId;
        setProjectId(currentProjId);
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', `/wizard/${currentProjId}`);
        }
        lastSavedSnapshotRef.current = submitFingerprint;
        markLocalBackupSynced(currentProjId, submitFingerprint);
      } else {
        // Never submit stale database state: a failed final save blocks submission.
        const saveRes = await apiFetch(`/api/projects/${currentProjId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draftPayload),
        });
        const saveParsed = await readApiResponseJson(saveRes);
        if (!saveRes.ok) {
          const failure = classifySaveResponseError(
            saveRes.status,
            saveParsed.data,
            saveRes.headers.get('retry-after')
          );
          const message = failure.message || 'Failed to save the latest draft before submission';
          setAutosaveError(message);
          showToast(message, 'error');
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        const savedProject = (saveParsed.data as { project?: Project } | null)?.project;
        if (!savedProject || !savedProject.id) {
          const message =
            'Server did not confirm the latest draft save. Submission cancelled — your draft is preserved.';
          setAutosaveError(message);
          showToast(message, 'error');
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        lastSavedSnapshotRef.current = submitFingerprint;
        markLocalBackupSynced(currentProjId, submitFingerprint);
      }
      setAutosaveError(null);
      autosaveErrorShownRef.current = false;
      retryAttemptRef.current = 0;

      if (typeof currentProjId !== 'string' || !currentProjId) {
        showToast('Project record is unavailable. Your draft is preserved; please retry.', 'error');
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      // Execute atomic preliminary submission (Stage A — no market data collection yet).
      const submitRes = await apiFetch(`/api/projects/${currentProjId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const submitParsed = await readApiResponseJson(submitRes);
      const submitData = (submitParsed.data || {}) as {
        status?: string;
        preliminary?: unknown;
        preliminary_assessment_id?: string | null;
        already_submitted?: boolean;
        already_preliminary?: boolean;
        error?: string;
        details?: Record<string, string>;
        message?: string;
      };

      if (!submitRes.ok) {
        const failure = classifySaveResponseError(
          submitRes.status,
          submitParsed.data,
          submitRes.headers.get('retry-after')
        );
        const message = submitData.error || failure.message || 'Submission failed. Please check inputs.';
        showToast(message, 'error');
        setAutosaveError(
          `Submission failed (HTTP ${submitRes.status}). Your draft is safely preserved — retry when ready.`
        );
        if (submitData.details) setErrors(submitData.details);
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      if (submitData.already_submitted === true) {
        clearLocalDraftBackup(getBrowserStorage(), currentProjId);
        showToast(submitData.message || 'This project has already been submitted.', 'success');
        if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = setTimeout(() => {
          router.push(`/projects/${currentProjId}/feasibility`);
          submittingRef.current = false;
          setSubmitting(false);
          redirectTimerRef.current = null;
        }, 1200);
        return;
      }

      // Show success only after the server confirms the preliminary stage was persisted.
      const confirmedPreliminary =
        submitData.status === 'preliminary_ready' &&
        (submitData.preliminary != null ||
          (submitData.already_preliminary === true && Boolean(submitData.preliminary_assessment_id)));
      if (!confirmedPreliminary) {
        const message =
          'The server did not confirm the preliminary assessment. Your draft is preserved — please retry.';
        showToast(message, 'error');
        setAutosaveError(message);
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      // Confirmed success: project is preliminary_ready; clear browser backup.
      clearLocalDraftBackup(getBrowserStorage(), currentProjId);
      lastSavedSnapshotRef.current = submitFingerprint;
      showToast(
        'Preliminary assessment ready! Review and confirm to start detailed analysis.',
        'success'
      );
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = setTimeout(() => {
        router.push(`/projects/${currentProjId}/feasibility`);
        submittingRef.current = false;
        setSubmitting(false);
        redirectTimerRef.current = null;
      }, 1200);
    } catch (err) {
      const failure = classifySaveException(err);
      showToast(
        failure.status === 408 || failure.status === 0
          ? 'A network error occurred while submitting. Your draft is preserved — please try again.'
          : `Submission could not be completed: ${failure.message}`,
        'error'
      );
      setAutosaveError(`Submission failed: ${failure.message}`);
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Verified commercial hub selector (coverage-backed preset)
  const handleSelectHub = (hub: CommercialHubPreset) => {
    setFormData((prev) => ({
      ...prev,
      target_location: `${hub.name}, Pakistan`,
      city: hub.city,
      district: hub.district,
      lat: hub.lat,
      lng: hub.lng,
    }));
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy.target_location;
      delete copy.coordinates;
      return copy;
    });
  };

  // Currency toggle with canonical PKR tracking
  const handleCurrencyChange = (newCurrency: BudgetCurrency) => {
    if (newCurrency === formData.budget_currency) return;

    let newAmount: number;
    if (newCurrency === 'PKR') {
      newAmount = Math.round((Number(formData.budget_amount) || 0) * EXCHANGE_RATE_USD_TO_PKR);
    } else {
      newAmount = Math.max(100, Math.round((Number(formData.budget_amount) || 0) / EXCHANGE_RATE_USD_TO_PKR));
    }

    setFormData((prev) => ({
      ...prev,
      budget_currency: newCurrency,
      budget_amount: newAmount,
    }));
  };

  // Itemized financial inputs (14 fields). Blank input clears the value (unset);
  // "Mark unavailable" stores an explicit null. Neither is ever coerced to zero.
  const handleFinancialInputChange = (key: FinancialInputKey, rawValue: string) => {
    setFormData((prev) => {
      const next: FinancialInputs = { ...(prev.financial_inputs ?? {}) };
      if (rawValue === '') {
        delete next[key];
      } else {
        const parsed = Number(rawValue);
        if (Number.isFinite(parsed)) {
          next[key] = parsed;
        } else {
          delete next[key];
        }
      }
      return { ...prev, financial_inputs: next };
    });
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy[`financial_inputs.${key}`];
      return copy;
    });
  };

  const handleToggleFinancialUnavailable = (key: FinancialInputKey) => {
    setFormData((prev) => {
      const next: FinancialInputs = { ...(prev.financial_inputs ?? {}) };
      if (next[key] === null) {
        delete next[key];
      } else {
        next[key] = null;
      }
      return { ...prev, financial_inputs: next };
    });
    setErrors((prev) => {
      const copy = { ...prev };
      delete copy[`financial_inputs.${key}`];
      return copy;
    });
  };

  const appendKeyword = (keyword: string) => {
    const cur = formData.product_description || '';
    if (cur.length + keyword.length < 1500) {
      setFormData((prev) => ({
        ...prev,
        product_description: cur ? `${cur.trim()} Focus on ${keyword}.` : `Focus on ${keyword}.`,
      }));
    }
  };

  const addProductType = () => {
    const tag = productTypeInput.trim();
    if (tag && !formData.product_types.includes(tag)) {
      setFormData((prev) => ({
        ...prev,
        product_types: [...prev.product_types, tag],
      }));
      setProductTypeInput('');
    }
  };

  const removeProductType = (indexToRemove: number) => {
    setFormData((prev) => ({
      ...prev,
      product_types: prev.product_types.filter((_, i) => i !== indexToRemove),
    }));
  };

  // Secure File Upload to private storage
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      showToast('File size exceeds the 5MB limit', 'error');
      return;
    }

    try {
      setUploadingFile(true);
      const data = new FormData();
      data.append('file', file);
      if (projectId) data.append('project_id', projectId);

      const res = await apiFetch('/api/projects/upload', {
        method: 'POST',
        body: data,
      });

      const resData = await res.json();
      if (!res.ok) {
        showToast(resData.error || 'Failed to upload specification document', 'error');
      } else {
        const canonicalPath = resData.storage_path || resData.file_url;
        setUploadedFileName(resData.file_name);
        setFormData((prev) => ({
          ...prev,
          product_file_url: canonicalPath,
          product_file_name: resData.file_name,
          product_file_size: resData.file_size,
        }));
        showToast('Document uploaded and attached successfully', 'success');
      }
    } catch {
      showToast('Upload failed due to network connection', 'error');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleRemoveAttachment = () => {
    setUploadedFileName(null);
    setFormData((prev) => ({
      ...prev,
      product_file_url: undefined,
      product_file_name: undefined,
      product_file_size: undefined,
    }));
    showToast('Attachment removed from draft', 'success');
  };

  // Region / District / City cascading selectors (national, Pakistan-wide; Task 3 §4)
  const selectedRegion = getRegion(formData.region);
  const regionDistricts = selectedRegion?.districts ?? [];
  const districtCurated = getDistrict(formData.region, formData.district);
  const cityOptions = getCitiesForDistrict(formData.region, formData.district);
  const regionHubs = getHubPresetsForRegion(formData.region);
  const regionHasCoverage = selectedRegion?.analysis_enabled === true;

  // Financial allocations
  const budgetNum = Number(formData.budget_amount) || 0;
  const currencyPrefix = formData.budget_currency === 'PKR' ? 'Rs. ' : '$ ';
  const allocInv = Math.round(budgetNum * 0.45);
  const allocRent = Math.round(budgetNum * 0.25);
  const allocMkt = Math.round(budgetNum * 0.18);
  const allocBuf = Math.round(budgetNum * 0.12);
  const financialInputsProvidedCount = countProvidedFinancialInputs(formData.financial_inputs);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[13px] font-mono text-muted-foreground">Restoring Project Draft...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground font-sans flex flex-col justify-between selection:bg-primary/30 selection:text-primary">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-24 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 transition-all duration-300 border ${
            toast.type === 'success'
              ? 'bg-card border-primary text-primary'
              : 'bg-card border-destructive text-destructive'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">
            {toast.type === 'success' ? 'check_circle' : 'error'}
          </span>
          <span className="text-[13px] font-medium">{toast.message}</span>
        </div>
      )}

      {/* Top Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-background/90 backdrop-blur-xl border-b border-border/50 shadow-[var(--shadow-sm)]">
        <div className="h-16 max-w-[1440px] mx-auto px-4 md:px-8 flex items-center justify-between gap-4">
          <Link href="/" className="flex min-w-0 items-center gap-2.5 group" aria-label="Feasibility Advisor home">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-primary/20 border border-primary/40 flex items-center justify-center text-primary group-hover:scale-105 transition-transform">
              <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
            </div>
            <div className="hidden flex-col sm:flex">
              <span className="font-semibold text-[17px] text-foreground tracking-tight leading-none">
                Feasibility Advisor
              </span>
              <span className="text-[11px] text-muted-foreground font-mono">Module 2 • 3-Step Wizard</span>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-3 sm:gap-4">
            <ThemeSelector />
            <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-full bg-card border border-border whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
              <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                Pakistan Market Engine Active
              </span>
            </div>

            <Link
              href="/projects"
              onClick={async (e) => {
                e.preventDefault();
                const saved = await saveDraft(currentStep, false);
                if (saved) router.push('/projects');
              }}
              className="text-muted-foreground hover:text-foreground text-[13px] font-medium px-3 py-1.5 rounded-lg hover:bg-card transition-all flex items-center gap-1.5 border border-transparent hover:border-border whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]">exit_to_app</span>
              <span>Save &amp; Exit</span>
            </Link>

            <Link
              href="/account/security"
              className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-[14px] hover:ring-2 hover:ring-primary/40 transition-all"
              title="Account Security"
            >
              <span className="material-symbols-outlined text-[18px]">person</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Wizard Area */}
      <main className="w-full pt-20 pb-32 flex-1 flex flex-col">
        <section className="w-full max-w-[1440px] mx-auto px-4 md:px-8 py-4 flex flex-col gap-6">
          {/* Sub-Header Status Tracker & Stepper Pill Navigation */}
          <div className="w-full bg-surface-low rounded-xl p-4 md:p-6 shadow-xl relative overflow-hidden flex flex-col gap-4 border border-border/40">
            <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full bg-primary/5 blur-3xl pointer-events-none"></div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-surface-lowest p-1.5 flex items-center justify-center text-primary border border-border">
                  <span className="material-symbols-outlined text-[20px]">rocket_launch</span>
                </div>
                <div>
                  <h1 className="text-[17px] font-semibold text-foreground tracking-tight">Business Intake &amp; Location Wizard</h1>
                  <p className="text-[12px] text-muted-foreground">3-Step Intelligent Business Creation</p>
                </div>
                <span className="hidden sm:inline bg-primary/10 border border-primary/30 text-primary text-[11px] font-semibold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                  Pakistan SME Launchpad
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div
                  className={`flex items-center gap-2 bg-card px-3 py-1.5 rounded-full text-[12px] border ${
                    autosaveError ? 'border-destructive text-destructive' : 'border-border text-muted-foreground'
                  }`}
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      autosaveError ? 'bg-destructive' : 'bg-secondary animate-pulse'
                    }`}
                  ></span>
                  <span>
                    {autosaveError
                      ? 'Draft not saved — latest edits are still in this browser'
                      : savingDraft
                        ? 'Autosaving...'
                        : lastSavedTime
                          ? `Draft saved ${lastSavedTime}`
                          : 'Cloud Autosave Active'}
                  </span>
                  {autosaveError && (
                    <button
                      type="button"
                      onClick={() => void saveDraft(currentStep, false)}
                      disabled={savingDraft}
                      className="underline hover:opacity-80 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                      title={autosaveError}
                    >
                      Retry
                    </button>
                  )}
                </div>
              </div>
            </div>

            {autosaveError && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
              >
                <span className="leading-relaxed break-words">{autosaveError}</span>
                <button
                  type="button"
                  onClick={() => void saveDraft(currentStep, false)}
                  disabled={savingDraft}
                  className="shrink-0 underline font-semibold hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Retry save
                </button>
              </div>
            )}

            {/* Stepper Tabs (3 Unified Logical Steps) */}
            <nav aria-label="Wizard Steps" className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
              {[
                { step: 1, title: 'Business Profile & Location', subtitle: 'Step 01 — Profile & Location' },
                { step: 2, title: 'Financial & Operational', subtitle: 'Step 02 — Finance & Operations' },
                { step: 3, title: 'Review & Submission', subtitle: 'Step 03 — Review & Submission' },
              ].map((s) => {
                const isActive = currentStep === s.step;
                const isCompleted = currentStep > s.step;

                return (
                  <button
                    key={s.step}
                    type="button"
                    onClick={() => goToStep(s.step)}
                    className={`text-left p-3.5 rounded-xl transition-all duration-200 flex items-center gap-3 border ${
                      isActive
                        ? 'bg-muted text-foreground border-primary/60 shadow-[0_0_15px_color-mix(in_srgb,var(--primary)_15%,transparent)] ring-1 ring-primary/40'
                        : isCompleted
                          ? 'bg-card text-foreground border-border hover:bg-muted/80'
                          : 'bg-card/60 text-muted-foreground border-border/40 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-full text-[12px] font-semibold flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-primary text-primary-foreground'
                          : isCompleted
                            ? 'bg-primary/20 text-primary'
                            : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {isCompleted ? (
                        <span className="material-symbols-outlined text-[16px]">check</span>
                      ) : (
                        s.step
                      )}
                    </div>
                    <div className="min-w-0 flex flex-col">
                      <span
                        className={`text-[10px] uppercase font-semibold tracking-wider ${
                          isActive ? 'text-primary' : 'text-muted-foreground'
                        }`}
                      >
                        {s.subtitle}
                      </span>
                      <span className="text-[13px] font-medium truncate text-foreground">
                        {s.title}
                      </span>
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* ============================================================== */}
          {/* STEP 1: BUSINESS PROFILE & LOCATION (Task 3 §4)              */}
          {/* ============================================================== */}

          {/* Visual banner */}
          <div className="relative overflow-hidden rounded-2xl border border-border bg-surface-low min-h-[140px] mb-2">
            <Image src={APP_IMAGES.wizard.src} alt={APP_IMAGES.wizard.alt} fill sizes="100vw" className="object-cover opacity-25" />
            <div className="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/35" />
            <div className="relative p-5 md:p-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-primary font-semibold">Guided setup</p>
                <h1 className="text-[24px] md:text-[30px] font-bold text-foreground mt-1">Business Idea &amp; Feasibility Wizard</h1>
                <p className="text-[13px] text-muted-foreground mt-1 max-w-2xl">Define your concept, location, and budget using real project inputs.</p>
              </div>
              {formData.category && (
                <div className="flex items-center gap-3 rounded-xl bg-background/55 backdrop-blur-sm border border-border p-2 pr-4">
                  <div className="relative w-14 h-14 rounded-lg overflow-hidden border border-border flex-shrink-0">
                    <Image src={getCategoryImage(formData.category).src} alt={getCategoryImage(formData.category).alt} fill sizes="56px" className="object-cover" />
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Selected category</div>
                    <div className="text-[13px] font-semibold text-foreground">{formData.category}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
          {currentStep === 1 && (
            <div className="flex flex-col gap-6 w-full animate-fadeIn">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-primary text-[13px] font-medium">
                  <span className="material-symbols-outlined text-[18px]">lightbulb</span>
                  <span>Step 1 — Business Profile &amp; Location (Task 3 §4)</span>
                </div>
                <h2 className="text-[28px] md:text-[34px] font-bold text-foreground tracking-tight">
                  What business are you planning to establish in Pakistan?
                </h2>
                <p className="text-[15px] text-muted-foreground max-w-3xl leading-relaxed">
                  Provide your business name and description, select one of the five approved categories, and choose a province / region, district, city and commercial location.
                </p>
              </div>

              {/* Business Title & Category Selection */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-12 bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[13px] font-medium text-muted-foreground">
                      Business Venture Name / Working Title
                    </label>
                    <input
                      type="text"
                      value={formData.title}
                      onChange={(e) => setFormData((p) => ({ ...p, title: e.target.value }))}
                      placeholder="e.g. Al-Madina Artisan Textiles, Gourmet Spice Hub..."
                      className="w-full bg-card border border-border rounded-xl px-4 py-2.5 text-[14px] text-foreground focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <label className="text-[13px] font-medium text-muted-foreground flex items-center justify-between">
                      <span>Primary Commercial Category *</span>
                      {errors.category && <span className="text-destructive text-[12px]">{errors.category}</span>}
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                      {PREDEFINED_CATEGORIES.map((cat) => {
                        const isSelected = formData.category === cat.name;
                        return (
                          <div
                            key={cat.id}
                            onClick={() => {
                              setFormData((p) => ({ ...p, category: cat.name }));
                              setErrors((p) => {
                                const c = { ...p };
                                delete c.category;
                                return c;
                              });
                            }}
                            className={`cursor-pointer p-3.5 rounded-xl transition-all border flex flex-col justify-between ${
                              isSelected
                                ? 'bg-muted border-primary ring-1 ring-primary/40'
                                : 'bg-card border-border hover:bg-muted/60'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[13px] font-semibold text-foreground">{cat.name}</span>
                              {isSelected && (
                                <span className="material-symbols-outlined text-primary text-[18px]">
                                  check_circle
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                              {cat.description}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                  </div>
                </div>
              </div>

              {/* Product Concept & Tag Builder */}
              <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[14px] font-semibold text-foreground">
                      Product &amp; Proposition Details
                    </label>
                    <span className="text-[12px] text-muted-foreground font-mono">
                      {(formData.product_description || '').length} / 2000 chars
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    value={formData.product_description || ''}
                    onChange={(e) => setFormData((p) => ({ ...p, product_description: e.target.value }))}
                    placeholder="Describe your commercial products, sourcing, quality differentiation, customer value proposition, and intended offerings..."
                    className="w-full bg-card border border-border rounded-xl p-4 text-[13px] text-foreground focus:outline-none focus:border-primary resize-none transition-colors"
                  />
                  {errors.product_description && (
                    <span className="text-destructive text-[12px]">{errors.product_description}</span>
                  )}
                </div>

                {/* Keyword Chips for Quick Inspiration */}
                <div className="flex flex-col gap-2">
                  <span className="text-[12px] text-muted-foreground font-medium">Quick Context Tags (click to append):</span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Direct Local Sourcing',
                      'High Street Footfall',
                      'Same-Day COD Delivery',
                      'Premium Packaging',
                      'B2B Wholesale Channel',
                      'Export Quality Standards',
                    ].map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => appendKeyword(kw)}
                        className="bg-card hover:bg-muted text-foreground px-2.5 py-1 rounded-full text-[11px] transition-colors border border-border"
                      >
                        + {kw}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Product Tags Adder */}
                <div className="flex flex-col gap-2 pt-2 border-t border-border/40">
                  <label className="text-[13px] font-medium text-muted-foreground">
                    Individual Product Types &amp; Catalog Tags
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={productTypeInput}
                      onChange={(e) => setProductTypeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addProductType();
                        }
                      }}
                      placeholder="Add an item type (e.g. Lawn Stitched, Embroidered Kurtis, Unstitched) and press Enter"
                      className="flex-1 bg-card border border-border rounded-xl px-4 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={addProductType}
                      className="bg-muted hover:bg-surface-high text-foreground px-4 py-2 rounded-xl text-[13px] font-semibold transition-colors"
                    >
                      Add Tag
                    </button>
                  </div>
                  {formData.product_types.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-1">
                      {formData.product_types.map((tag, idx) => (
                        <span
                          key={idx}
                          className="bg-muted border border-primary/40 text-primary px-3 py-1 rounded-full text-[12px] flex items-center gap-1.5"
                        >
                          {tag}
                          <button
                            type="button"
                            onClick={() => removeProductType(idx)}
                            className="hover:text-destructive"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* National Business Location: Region / District / City (Task 3 §4; Pakistan-wide) */}
              <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <label className="text-[15px] font-semibold text-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[20px]">pin_drop</span>
                    Business Location (Pakistan) *
                  </label>
                  <p className="text-[12px] text-muted-foreground">
                    Country is fixed to Pakistan. Select a province or administrative region, then a district and city. Verified feasibility data currently covers Punjab; every other recognised region stays selectable and is analysed on a best-effort, clearly-labelled basis.
                  </p>
                </div>

                {/* Region / District / City */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="wizard-region" className="text-[12px] text-muted-foreground font-medium">Province / Region *</label>
                    <select
                      id="wizard-region"
                      value={formData.region || ''}
                      onChange={(e) => {
                        const region = e.target.value;
                        setFormData((p) => ({ ...p, region, district: '', city: '', target_location: '', lat: undefined, lng: undefined }));
                        setErrors((p) => {
                          const c = { ...p };
                          delete c.region;
                          delete c.district;
                          delete c.city;
                          delete c.coordinates;
                          return c;
                        });
                      }}
                      className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select province / region...</option>
                      {PAKISTAN_REGIONS.map((r) => (
                        <option key={r.code} value={r.name}>
                          {r.name} ({r.code})
                        </option>
                      ))}
                    </select>
                    {errors.region && <span className="text-destructive text-[12px]">{errors.region}</span>}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="wizard-district" className="text-[12px] text-muted-foreground font-medium">District *</label>
                    {selectedRegion?.district_registry_complete ? (
                      <select
                        id="wizard-district"
                        value={formData.district || ''}
                        onChange={(e) => {
                          const district = e.target.value;
                          setFormData((p) => ({ ...p, district, city: '', target_location: '', lat: undefined, lng: undefined }));
                          setErrors((p) => {
                            const c = { ...p };
                            delete c.district;
                            delete c.city;
                            delete c.coordinates;
                            return c;
                          });
                        }}
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary"
                      >
                        <option value="">Select district...</option>
                        {regionDistricts.map((d) => (
                          <option key={d.name} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="wizard-district"
                        type="text"
                        list="wizard-district-options"
                        value={formData.district || ''}
                        disabled={!selectedRegion}
                        placeholder={selectedRegion ? 'Enter district...' : 'Select region first'}
                        onChange={(e) => {
                          const district = e.target.value;
                          setFormData((p) => ({ ...p, district, city: '', lat: undefined, lng: undefined }));
                          setErrors((p) => {
                            const c = { ...p };
                            delete c.district;
                            delete c.city;
                            delete c.coordinates;
                            return c;
                          });
                        }}
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary disabled:opacity-50"
                      />
                    )}
                    <datalist id="wizard-district-options">
                      {regionDistricts.map((d) => (
                        <option key={d.name} value={d.name} />
                      ))}
                    </datalist>
                    {errors.district && <span className="text-destructive text-[12px]">{errors.district}</span>}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="wizard-city" className="text-[12px] text-muted-foreground font-medium">City / Tehsil *</label>
                    {cityOptions.length > 0 ? (
                      <select
                        id="wizard-city"
                        value={formData.city || ''}
                        disabled={!districtCurated}
                        onChange={(e) => {
                          setFormData((p) => ({ ...p, city: e.target.value }));
                          setErrors((p) => {
                            const c = { ...p };
                            delete c.city;
                            return c;
                          });
                        }}
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary disabled:opacity-50"
                      >
                        <option value="">{districtCurated ? 'Select city...' : 'Select district first'}</option>
                        {cityOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="wizard-city"
                        type="text"
                        list="wizard-city-options"
                        value={formData.city || ''}
                        disabled={!selectedRegion}
                        placeholder={selectedRegion ? 'Enter city / tehsil...' : 'Select region first'}
                        onChange={(e) => {
                          setFormData((p) => ({ ...p, city: e.target.value }));
                          setErrors((p) => {
                            const c = { ...p };
                            delete c.city;
                            return c;
                          });
                        }}
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary disabled:opacity-50"
                      />
                    )}
                    <datalist id="wizard-city-options">
                      {cityOptions.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                    {errors.city && <span className="text-destructive text-[12px]">{errors.city}</span>}
                  </div>
                </div>

                {/* Coverage badge — separates geographic identity from data coverage */}
                {selectedRegion && (
                  <div
                    className={`p-3 rounded-xl text-[12px] flex items-start gap-2 border ${
                      regionHasCoverage
                        ? 'bg-primary/15 border-primary/40 text-primary'
                        : 'bg-warning/15 border-warning/40 text-warning'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {regionHasCoverage ? 'verified' : 'info'}
                    </span>
                    <span>
                      <strong>
                        {selectedRegion.name} — data coverage:{' '}
                        {selectedRegion.coverage === 'verified' ? 'Verified' : selectedRegion.coverage === 'limited' ? 'Limited' : 'Not yet available'}.
                      </strong>{' '}
                      {selectedRegion.source_note}
                      {!regionHasCoverage && ' Recognised locations remain selectable; Punjab data is never substituted as local evidence.'}
                    </span>
                  </div>
                )}

                {/* Hub Presets Chips (only for regions with verified hub coverage) */}
                {regionHubs.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {regionHubs.map((hub) => {
                      const isSelected = formData.city === hub.city && formData.target_location.includes(hub.name);
                      return (
                        <button
                          key={hub.name}
                          type="button"
                          onClick={() => handleSelectHub(hub)}
                          className={`px-3 py-1.5 rounded-xl text-[12px] font-medium transition-all border flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-muted border-primary text-primary ring-1 ring-primary/30'
                              : 'bg-card border-border text-muted-foreground hover:text-foreground hover:bg-muted/50'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[14px]">location_on</span>
                          <span>{hub.name}</span>
                          <span className="text-[10px] opacity-60">({hub.city})</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Manual coordinates for regions without verified hub presets (enables the
                    nationwide OpenStreetMap provider where coordinates are supplied) */}
                {selectedRegion && regionHubs.length === 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="wizard-lat" className="text-[12px] text-muted-foreground font-medium">Latitude *</label>
                      <input
                        id="wizard-lat"
                        type="number"
                        step="0.0001"
                        value={formData.lat ?? ''}
                        onChange={(e) =>
                          setFormData((p) => ({ ...p, lat: e.target.value === '' ? undefined : Number(e.target.value) }))
                        }
                        placeholder="e.g. 24.8607"
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="wizard-lng" className="text-[12px] text-muted-foreground font-medium">Longitude *</label>
                      <input
                        id="wizard-lng"
                        type="number"
                        step="0.0001"
                        value={formData.lng ?? ''}
                        onChange={(e) =>
                          setFormData((p) => ({ ...p, lng: e.target.value === '' ? undefined : Number(e.target.value) }))
                        }
                        placeholder="e.g. 67.0011"
                        className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                )}

                {/* Manual Target Location Entry */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="wizard-locality" className="text-[12px] text-muted-foreground font-medium">Specific Locality / Address Description *</label>
                  <input
                    id="wizard-locality"
                    type="text"
                    value={formData.target_location}
                    onChange={(e) => {
                      setFormData((p) => ({ ...p, target_location: e.target.value }));
                      setErrors((p) => {
                        const c = { ...p };
                        delete c.target_location;
                        return c;
                      });
                    }}
                    placeholder="e.g. M.M. Alam Road, Gulberg III, Lahore, Punjab"
                    className="bg-card border border-border rounded-xl px-4 py-2.5 text-[13px] text-foreground focus:outline-none focus:border-primary"
                  />
                  {errors.target_location && (
                    <span className="text-destructive text-[12px]">{errors.target_location}</span>
                  )}
                </div>

                {/* Coordinate Status */}
                {formData.lat && formData.lng ? (
                  <div className="p-3 bg-primary/15 border border-primary/40 rounded-xl text-[12px] text-primary flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">verified</span>
                    <span>
                      <strong>{regionHasCoverage ? 'Verified hub coordinates:' : 'Coordinates provided:'}</strong>{' '}
                      {formData.lat.toFixed(4)}° N, {formData.lng.toFixed(4)}° E ({formData.city || formData.district || selectedRegion?.name || 'Pakistan'}, Pakistan)
                    </span>
                  </div>
                ) : regionHasCoverage ? (
                  <div className="p-3 bg-warning/15 border border-warning/40 rounded-xl text-[12px] text-warning flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">location_searching</span>
                    <span>
                      Please select a verified commercial hub above to attach exact spatial coordinates for competitive radar analysis.
                    </span>
                  </div>
                ) : (
                  <div className="p-3 bg-muted border border-border rounded-xl text-[12px] text-muted-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">public</span>
                    <span>
                      No verified hubs are bundled for this region. Enter latitude and longitude manually to continue; they are required for submission. Verified local feasibility data is not yet available for this region.
                    </span>
                  </div>
                )}
                {errors.coordinates && (
                  <span className="text-destructive text-[12px]">{errors.coordinates}</span>
                )}

                {/* Analysis Radius Slider (5 - 15 km) */}
                <div className="flex flex-col gap-2 pt-3 border-t border-border/40">
                  <div className="flex items-center justify-between">
                    <label className="text-[13px] font-semibold text-foreground flex items-center gap-2">
                      <span className="material-symbols-outlined text-primary text-[18px]">radar</span>
                      Competitor Analysis Catchment Radius:
                      <span className="text-primary font-mono text-[14px]">
                        {formData.radius_km || 10} km
                      </span>
                    </label>
                    <span className="text-[11px] text-muted-foreground">Configurable: 5 km to 15 km (10 km standard default)</span>
                  </div>

                  <input
                    type="range"
                    min="5"
                    max="15"
                    step="1"
                    value={formData.radius_km || 10}
                    onChange={(e) => setFormData((p) => ({ ...p, radius_km: parseFloat(e.target.value) }))}
                    className="w-full accent-primary bg-muted rounded-lg cursor-pointer h-2"
                  />
                  <div className="flex justify-between text-[11px] text-muted-foreground font-mono">
                    <span>5 km</span>
                    <span>10 km (Recommended)</span>
                    <span>15 km (Max)</span>
                  </div>
                  {errors.radius_km && (
                    <span className="text-destructive text-[12px]">{errors.radius_km}</span>
                  )}
                </div>

                {/* Spatial Radar Simulation Preview */}
                <div className="bg-surface-lowest border border-border rounded-xl relative overflow-hidden min-h-[220px] p-5 flex flex-col justify-between shadow-inner">
                  <svg className="absolute inset-0 w-full h-full opacity-20 pointer-events-none">
                    <defs>
                      <pattern id="grid-pattern-step1" width="30" height="30" patternUnits="userSpaceOnUse">
                        <path d="M 30 0 L 0 0 0 30" fill="none" stroke="var(--muted-foreground)" strokeWidth="0.5" />
                      </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#grid-pattern-step1)" />
                  </svg>

                  <div className="relative z-10 flex items-center justify-between">
                    <div className="bg-card/90 px-3 py-1 rounded-lg text-[11px] text-primary border border-border flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-primary animate-ping"></span>
                      <span>Illustrative Catchment Radius ({formData.radius_km || 10} km)</span>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-mono">
                      {formData.lat ? `${formData.lat.toFixed(4)}° N, ${formData.lng?.toFixed(4)}° E` : 'No coordinates'}
                    </span>
                  </div>

                  <div className="relative z-10 my-auto flex flex-col items-center justify-center py-4">
                    <div className="w-10 h-10 rounded-full bg-primary/20 border border-primary flex items-center justify-center text-primary shadow-lg animate-pulse">
                      <span className="material-symbols-outlined text-[20px]">storefront</span>
                    </div>
                    <span className="text-[12px] font-semibold text-foreground mt-1">
                      {formData.target_location ? formData.target_location.split(',')[0] : 'Selected Target Hub'}
                    </span>
                  </div>

                  <div className="relative z-10 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Map Data: © OpenStreetMap Contributors</span>
                    <span>Live POI discovery runs upon submission</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 2: FINANCIAL & OPERATIONAL INFORMATION                   */}
          {/* ============================================================== */}
          {currentStep === 2 && (
            <div className="flex flex-col gap-6 w-full animate-fadeIn">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-primary text-[13px] font-medium">
                  <span className="material-symbols-outlined text-[18px]">payments</span>
                  <span>Step 2 — Financial &amp; Operational Information (Task 3 §4)</span>
                </div>
                <h2 className="text-[28px] md:text-[34px] font-bold text-foreground tracking-tight">
                  Define your investment budget &amp; operating assumptions
                </h2>
                <p className="text-[15px] text-muted-foreground max-w-3xl leading-relaxed">
                  Allocate your planned initial capital in PKR (canonical) or USD, and describe your scale, operating model, footprint and target customer audience.
                </p>
              </div>

              {/* Budget Configuration Card */}
              <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <label className="text-[15px] font-semibold text-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[20px]">account_balance_wallet</span>
                    Initial Investment Budget *
                  </label>

                  {/* Currency Switcher */}
                  <div className="flex items-center bg-card p-1 rounded-xl border border-border">
                    <button
                      type="button"
                      onClick={() => handleCurrencyChange('PKR')}
                      className={`px-3.5 py-1.5 rounded-lg text-[12px] font-bold transition-all ${
                        formData.budget_currency === 'PKR'
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      PKR (Rs.)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCurrencyChange('USD')}
                      className={`px-3.5 py-1.5 rounded-lg text-[12px] font-bold transition-all ${
                        formData.budget_currency === 'USD'
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      USD ($)
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground font-mono text-[16px]">
                      {currencyPrefix}
                    </span>
                    <input
                      type="number"
                      value={formData.budget_amount || ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? 0 : parseFloat(e.target.value);
                        setFormData((p) => ({ ...p, budget_amount: val }));
                        setErrors((p) => {
                          const c = { ...p };
                          delete c.budget_amount;
                          return c;
                        });
                      }}
                      placeholder="e.g. 500000"
                      className="w-full bg-card border border-border rounded-xl pl-12 pr-4 py-3 text-[18px] font-mono text-foreground focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  {errors.budget_amount && (
                    <span className="text-destructive text-[12px]">{errors.budget_amount}</span>
                  )}
                  <span className="text-[12px] text-muted-foreground">
                    Acceptable platform range: Rs. 10,000 to Rs. 50,000,000 PKR (or USD equivalent).
                  </span>
                </div>

                {/* SBP Conversion Provenance Disclosure */}
                {formData.budget_currency === 'USD' && (
                  <div className="p-3 bg-card border border-border rounded-xl flex items-center gap-2 text-[12px] text-muted-foreground">
                    <span className="material-symbols-outlined text-[16px] text-secondary">info</span>
                    <span>
                      Converted to canonical PKR using State Bank of Pakistan benchmark rate: <strong>Rs. 278.00 / USD</strong> (~Rs. {(budgetNum * EXCHANGE_RATE_USD_TO_PKR).toLocaleString()} PKR).
                    </span>
                  </div>
                )}

                {/* Financial Runway Breakdown Estimator */}
                {budgetNum > 0 && (
                  <div className="pt-4 border-t border-border/40 flex flex-col gap-3">
                    <span className="text-[12px] uppercase tracking-wider font-semibold text-muted-foreground">
                      Estimated Capital Allocation Breakdown (Rule-Based Guidelines)
                    </span>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className="bg-card p-3 rounded-xl border border-border flex flex-col">
                        <span className="text-[11px] text-muted-foreground">Inventory &amp; Production (45%)</span>
                        <span className="text-[14px] font-bold text-foreground font-mono">
                          {currencyPrefix}{allocInv.toLocaleString()}
                        </span>
                      </div>
                      <div className="bg-card p-3 rounded-xl border border-border flex flex-col">
                        <span className="text-[11px] text-muted-foreground">Rent &amp; Lease Reserve (25%)</span>
                        <span className="text-[14px] font-bold text-foreground font-mono">
                          {currencyPrefix}{allocRent.toLocaleString()}
                        </span>
                      </div>
                      <div className="bg-card p-3 rounded-xl border border-border flex flex-col">
                        <span className="text-[11px] text-muted-foreground">Marketing &amp; Digital Launch (18%)</span>
                        <span className="text-[14px] font-bold text-foreground font-mono">
                          {currencyPrefix}{allocMkt.toLocaleString()}
                        </span>
                      </div>
                      <div className="bg-card p-3 rounded-xl border border-border flex flex-col">
                        <span className="text-[11px] text-muted-foreground">Working Capital Buffer (12%)</span>
                        <span className="text-[14px] font-bold text-primary font-mono">
                          {currencyPrefix}{allocBuf.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Itemized Financial & Operational Inputs (14 fields) */}
              <FinancialInputsSection
                category={formData.category}
                values={formData.financial_inputs ?? {}}
                errors={errors}
                onChange={handleFinancialInputChange}
                onToggleUnavailable={handleToggleFinancialUnavailable}
              />

              {/* Operational Scope & Audience Profiling */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Business Scale */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <label className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[18px]">straighten</span>
                    Planned Scale
                  </label>
                  <div className="flex flex-col gap-2">
                    {BUSINESS_SCALE_OPTIONS.map((scale) => (
                      <div
                        key={scale.id}
                        onClick={() => setFormData((p) => ({ ...p, business_scale: scale.id }))}
                        className={`cursor-pointer p-3 rounded-xl transition-all border flex flex-col ${
                          formData.business_scale === scale.id
                            ? 'bg-muted border-primary'
                            : 'bg-card border-border hover:bg-muted/50'
                        }`}
                      >
                        <span className="text-[13px] font-bold text-foreground">{scale.label}</span>
                        <span className="text-[11px] text-muted-foreground">{scale.desc}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Business Model */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <label className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[18px]">hub</span>
                    Business Model
                  </label>
                  <div className="flex flex-col gap-2">
                    {[
                      { id: 'hybrid', label: 'Hybrid Retail', desc: 'Physical showroom/outlet + online COD storefront' },
                      { id: 'd2c', label: 'Online Only (D2C)', desc: 'Pure digital store with courier fulfillment' },
                      { id: 'physical', label: 'Physical Storefront', desc: 'Walk-in high-street retail outlet' },
                    ].map((model) => (
                      <div
                        key={model.id}
                        onClick={() => setFormData((p) => ({ ...p, business_model: model.id as BusinessModel }))}
                        className={`cursor-pointer p-3 rounded-xl transition-all border flex flex-col ${
                          formData.business_model === model.id
                            ? 'bg-muted border-primary'
                            : 'bg-card border-border hover:bg-muted/50'
                        }`}
                      >
                        <span className="text-[13px] font-bold text-foreground">{model.label}</span>
                        <span className="text-[11px] text-muted-foreground">{model.desc}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Storefront Footprint */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <label className="text-[14px] font-semibold text-foreground flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[18px]">store</span>
                    Storefront Footprint
                  </label>
                  <div className="flex flex-col gap-2">
                    {FOOTPRINT_OPTIONS.map((fp) => (
                      <div
                        key={fp.id}
                        onClick={() => setFormData((p) => ({ ...p, storefront_footprint: fp.id }))}
                        className={`cursor-pointer p-2.5 rounded-xl transition-all border flex flex-col ${
                          formData.storefront_footprint === fp.id
                            ? 'bg-muted border-primary'
                            : 'bg-card border-border hover:bg-muted/50'
                        }`}
                      >
                        <span className="text-[12px] font-bold text-foreground">{fp.label}</span>
                        <span className="text-[11px] text-muted-foreground">{fp.sub}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Target Audience Profiling */}
              <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-4">
                <label className="text-[15px] font-semibold text-foreground flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[18px]">groups</span>
                  Target Customer Audience Profiling (Optional Planning Matrix)
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] text-muted-foreground font-medium">Age Group</label>
                    <select
                      value={formData.target_audience?.age_group || ''}
                      onChange={(e) =>
                        setFormData((p) => ({
                          ...p,
                          target_audience: { ...p.target_audience, age_group: e.target.value },
                        }))
                      }
                      className="bg-card border border-border rounded-xl px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select age bracket...</option>
                      {AGE_GROUP_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] text-muted-foreground font-medium">Gender Focus</label>
                    <select
                      value={formData.target_audience?.gender || ''}
                      onChange={(e) =>
                        setFormData((p) => ({
                          ...p,
                          target_audience: { ...p.target_audience, gender: e.target.value },
                        }))
                      }
                      className="bg-card border border-border rounded-xl px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select gender demographic...</option>
                      {GENDER_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] text-muted-foreground font-medium">Income Bracket</label>
                    <select
                      value={formData.target_audience?.income_level || ''}
                      onChange={(e) =>
                        setFormData((p) => ({
                          ...p,
                          target_audience: { ...p.target_audience, income_level: e.target.value },
                        }))
                      }
                      className="bg-card border border-border rounded-xl px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Select income class...</option>
                      {INCOME_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Private Document Attachment Upload */}
              <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-3">
                <label className="text-[15px] font-semibold text-foreground flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[18px]">attachment</span>
                  Specification Document / Product Catalog Attachment (Max 5MB)
                </label>
                <p className="text-[12px] text-muted-foreground">
                  Upload a PDF specification, CSV price list, or product image. Files are stored in a private Supabase bucket and accessed only via short-lived signed URLs.
                </p>

                <div className="flex items-center gap-4 mt-2">
                  <label className="cursor-pointer bg-muted hover:bg-surface-high text-foreground text-[13px] font-medium px-4 py-2.5 rounded-xl border border-border flex items-center gap-2 transition-colors">
                    <span className="material-symbols-outlined text-[18px]">upload_file</span>
                    <span>{uploadingFile ? 'Uploading...' : uploadedFileName ? 'Replace File' : 'Upload Specification'}</span>
                    <input
                      type="file"
                      accept=".pdf,.csv,.json,.png,.jpg,.jpeg,.webp"
                      onChange={handleFileUpload}
                      disabled={uploadingFile}
                      className="hidden"
                    />
                  </label>

                  {uploadedFileName && (
                    <div className="flex items-center gap-2 bg-card px-3.5 py-2 rounded-xl border border-primary/40 text-primary text-[13px]">
                      <span className="material-symbols-outlined text-[16px]">task_alt</span>
                      <span className="font-medium">{uploadedFileName}</span>
                      <button
                        type="button"
                        onClick={handleRemoveAttachment}
                        className="ml-2 text-destructive hover:opacity-80 text-[12px]"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* STEP 3: REVIEW & FEASIBILITY AUDIT SUBMISSION                 */}
          {/* ============================================================== */}
          {currentStep === 3 && (
            <div className="flex flex-col gap-6 w-full animate-fadeIn">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-primary text-[13px] font-medium">
                  <span className="material-symbols-outlined text-[18px]">verified</span>
                  <span>Step 3 — Review &amp; Submission (Task 3 §4)</span>
                </div>
                <h2 className="text-[28px] md:text-[34px] font-bold text-foreground tracking-tight">
                  Review your business idea before feasibility submission
                </h2>
                <p className="text-[15px] text-muted-foreground max-w-3xl leading-relaxed">
                  Verify all entered details. Generating the preliminary assessment validates your inputs and produces a clearly labelled PRELIMINARY result. Detailed Smart Data Aggregation runs only after you explicitly confirm the preliminary assessment and business category.
                </p>
              </div>

              {/* Review Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* 1. Business Profile */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-foreground flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-primary text-[16px]">lightbulb</span>
                      Business Profile
                    </span>
                    <button
                      type="button"
                      onClick={() => goToStep(1)}
                      className="text-primary hover:underline text-[11px]"
                    >
                      Edit
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5 text-[12px]">
                    <div>
                      <span className="text-muted-foreground">Venture Name: </span>
                      <strong className="text-foreground">{formData.title || 'Untitled Venture'}</strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Commercial Category: </span>
                      <strong className="text-primary">{formData.category || 'Not selected'}</strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Business Description: </span>
                      <span className="text-foreground">{formData.product_description || 'Not provided'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Product Types: </span>
                      <span className="text-foreground">
                        {formData.product_types.length > 0 ? formData.product_types.join(', ') : 'None specified'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 2. Location & Spatial Catchment */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-foreground flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-primary text-[16px]">pin_drop</span>
                      Location &amp; Catchment Radius
                    </span>
                    <button
                      type="button"
                      onClick={() => goToStep(1)}
                      className="text-primary hover:underline text-[11px]"
                    >
                      Edit
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5 text-[12px]">
                    <div>
                      <span className="text-muted-foreground">Province / Country: </span>
                      <span className="text-foreground capitalize">{formData.region || DEFAULT_REGION_NAME}, Pakistan</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">District: </span>
                      <span className="text-foreground">{formData.district || 'Not selected'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">City: </span>
                      <span className="text-foreground">{formData.city || 'Not selected'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Target Hub: </span>
                      <strong className="text-foreground">{formData.target_location || 'Not entered'}</strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Spatial Coordinates: </span>
                      <span className="text-foreground font-mono">
                        {formData.lat && formData.lng
                          ? `${formData.lat.toFixed(4)}° N, ${formData.lng.toFixed(4)}° E`
                          : 'Not assigned'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Analysis Radius: </span>
                      <span className="text-primary font-mono font-bold">{formData.radius_km || 10} km</span>
                    </div>
                  </div>
                </div>

                {/* 3. Budget & Capital Runway */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-foreground flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-primary text-[16px]">payments</span>
                      Capital Allocation &amp; Currency
                    </span>
                    <button
                      type="button"
                      onClick={() => goToStep(2)}
                      className="text-primary hover:underline text-[11px]"
                    >
                      Edit
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5 text-[12px]">
                    <div>
                      <span className="text-muted-foreground">Declared Investment: </span>
                      <strong className="text-foreground font-mono text-[14px]">
                        {currencyPrefix}{Number(formData.budget_amount || 0).toLocaleString()} {formData.budget_currency}
                      </strong>
                    </div>
                    {formData.budget_currency === 'USD' && (
                      <div>
                        <span className="text-muted-foreground">Canonical PKR Benchmark: </span>
                        <span className="text-primary font-mono">
                          Rs. {(Number(formData.budget_amount || 0) * EXCHANGE_RATE_USD_TO_PKR).toLocaleString()} PKR
                        </span>
                      </div>
                    )}
                    <div>
                      <span className="text-muted-foreground">Inventory Reserve (45%): </span>
                      <span className="text-foreground font-mono">{currencyPrefix}{allocInv.toLocaleString()}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Rent Reserve (25%): </span>
                      <span className="text-foreground font-mono">{currencyPrefix}{allocRent.toLocaleString()}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Itemized Financial Inputs: </span>
                      <span className="text-foreground">
                        {financialInputsProvidedCount} of {FINANCIAL_INPUT_KEYS.length} provided
                      </span>
                    </div>
                  </div>
                </div>

                {/* 4. Operational Setup */}
                <div className="bg-surface-low border border-border/60 rounded-xl p-5 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-foreground flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-primary text-[16px]">hub</span>
                      Operational Setup
                    </span>
                    <button
                      type="button"
                      onClick={() => goToStep(2)}
                      className="text-primary hover:underline text-[11px]"
                    >
                      Edit
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5 text-[12px]">
                    <div>
                      <span className="text-muted-foreground">Business Scale: </span>
                      <span className="text-foreground capitalize">{formData.business_scale}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Store Model: </span>
                      <span className="text-foreground uppercase">{formData.business_model}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Storefront Footprint: </span>
                      <span className="text-foreground capitalize">{formData.storefront_footprint}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Audience Focus: </span>
                      <span className="text-foreground">
                        {formData.target_audience?.gender || 'All'} • {formData.target_audience?.age_group || 'Broad'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Specification Document: </span>
                      <span className="text-foreground">{uploadedFileName || 'No attachment'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Factual Integrity Banner (SRS Boundary Safeguard) */}
              <div className="bg-card border border-primary/30 rounded-xl p-5 flex items-start gap-4">
                <div className="w-10 h-10 rounded-full bg-primary/20 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[24px]">verified_user</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[14px] font-semibold text-foreground">
                    Atomic Submission &amp; Feasibility Ingestion Handshake
                  </span>
                  <p className="text-[13px] text-muted-foreground leading-relaxed">
                    By submitting this project, your inputs will be recorded in PostgreSQL with status <code className="text-primary">preliminary_ready</code> and a clearly labelled PRELIMINARY feasibility assessment will be generated. No market data collection starts yet. Full OpenStreetMap POI aggregation and market data sourcing begin only after you explicitly confirm the preliminary assessment and business category.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Floating Docked Bottom Action Bar */}
      <aside className="fixed bottom-0 left-0 right-0 z-40 bg-background/95 backdrop-blur-xl border-t border-border shadow-[0_-10px_30px_color-mix(in_srgb,var(--foreground)_18%,transparent)]">
        <div className="max-w-[1440px] mx-auto px-4 md:px-8 py-3.5 flex flex-col md:flex-row items-center justify-between gap-4">
          {/* Left: Previous CTA & Step Progress */}
          <div className="flex items-center gap-4 w-full md:w-auto justify-between md:justify-start">
            <button
              type="button"
              onClick={handlePrev}
              disabled={currentStep === 1}
              className={`text-[13px] font-medium px-4 py-2 rounded-lg transition-all flex items-center gap-1.5 border border-border ${
                currentStep === 1
                  ? 'opacity-40 cursor-not-allowed text-muted-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span>Previous Step</span>
            </button>

            <div className="flex items-center gap-3">
              <div className="w-28 bg-muted h-2 rounded-full overflow-hidden">
                <div
                  className="bg-primary h-full transition-all duration-300"
                  style={{ width: `${(currentStep / 3) * 100}%` }}
                ></div>
              </div>
              <div className="flex flex-col">
                <span className="text-[11px] font-semibold text-foreground">
                  Step {currentStep} of 3 ({Math.round((currentStep / 3) * 100)}%)
                </span>
                <span className="text-[10px] text-muted-foreground hidden sm:inline">
                  {savingDraft
                    ? 'Saving to cloud...'
                    : autosaveError
                      ? 'Not saved — retry above'
                      : lastSavedTime
                        ? 'Auto-saved to cloud'
                        : 'Cloud autosave active'}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Save Draft & Primary Continue/Submit CTA */}
          <div className="flex items-center gap-3 w-full md:w-auto justify-end">
            <button
              type="button"
              onClick={() => saveDraft(currentStep, false)}
              disabled={savingDraft || submitting}
              className="text-muted-foreground hover:text-foreground text-[13px] font-medium px-4 py-2 rounded-xl hover:bg-card transition-all flex items-center gap-1.5 border border-border"
            >
              {savingDraft ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[17px]">bookmark</span>
                  <span>Save Draft</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={submitting}
              className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-primary-foreground px-6 py-2.5 rounded-xl text-[14px] font-bold shadow-[0_0_25px_color-mix(in_srgb,var(--primary)_35%,transparent)] hover:shadow-[0_0_35px_color-mix(in_srgb,var(--primary)_55%,transparent)] transition-all flex items-center justify-center gap-2 group disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <div className="w-4 h-4 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin"></div>
                  <span>Generating Preliminary Assessment...</span>
                </>
              ) : currentStep === 3 ? (
                <>
                  <span>Generate Preliminary Assessment</span>
                  <span className="material-symbols-outlined text-[20px]">send</span>
                </>
              ) : (
                <>
                  <span>Continue</span>
                  <span className="material-symbols-outlined text-[20px] group-hover:translate-x-1 transition-transform">
                    arrow_forward
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Micro Trust Stamp */}
        <div className="w-full bg-surface-lowest py-1 px-4 text-center border-t border-border/40">
          <span className="text-muted-foreground text-[11px]">
            Pakistan Commercial Feasibility Engine • OpenStreetMap POI Radar • Continuous 0.00–1.00 Viability Evaluation
          </span>
        </div>
      </aside>
    </div>
  );
}
