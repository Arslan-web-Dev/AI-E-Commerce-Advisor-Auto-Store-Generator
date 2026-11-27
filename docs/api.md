# REST API Documentation — AI E-Commerce Advisor

## Base URL
`/api`

All endpoints require an authenticated user session cookie (or Bearer token) unless explicitly marked as public.

---

## 1. Projects API (`/api/projects`)

### `GET /api/projects`
List all projects owned by the currently authenticated user.

- **Authentication**: Required (Session / User token)
- **Response `200 OK`**:
  ```json
  {
    "projects": [
      {
        "id": "c1f7a0e2-...",
        "title": "Hunza Wild Honey",
        "category": "Grocery / General Stores",
        "custom_category": null,
        "target_location": "Gulberg III, Lahore, Pakistan",
        "city": "Lahore",
        "district": "Lahore",
        "budget_amount": 500000,
        "budget_currency": "PKR",
        "business_scale": "small",
        "status": "submitted",
        "current_step": 3,
        "created_at": "2026-10-06T10:00:00Z",
        "updated_at": "2026-10-06T10:05:00Z",
        "submitted_at": "2026-10-06T10:05:00Z"
      }
    ]
  }
  ```

---

### `POST /api/projects`
Initialize a new project draft.

- **Authentication**: Required
- **Request Body**:
  ```json
  {
    "title": "Organic Skincare Line",
    "category": "Pharmacies / Medical Stores",
    "custom_category": null,
    "target_location": "DHA Phase 5, Lahore, Pakistan",
    "city": "Lahore",
    "district": "Lahore",
    "budget_amount": 750000,
    "budget_currency": "PKR",
    "current_step": 1,
    "target_audience": {
      "age_group": "Young Professionals (25-34)",
      "gender": "Female-skewed",
      "income_level": "Affluent / Premium"
    },
    "business_scale": "small",
    "business_model": "hybrid",
    "storefront_footprint": "boutique",
    "product_description": "Clean, chemical-free cold-pressed botanical oils."
  }
  ```
- **Response `201 Created`**:
  ```json
  {
    "project": { ... }
  }
  ```

---

### `GET /api/projects/[id]`
Retrieve full details of a specific project. Ownership is strictly verified on the server.

- **Authentication**: Required
- **Response `200 OK`**: Project object
- **Response `403 Forbidden`**: If project belongs to another user
- **Response `404 Not Found`**: If project does not exist

---

### `PATCH /api/projects/[id]`
Update a draft project. Note: Edits to submitted projects are rejected with `400 Bad Request`.

- **Authentication**: Required
- **Request Body**: Partial project fields to update.
- **Response `200 OK`**:
  ```json
  {
    "project": { ... }
  }
  ```

---

### `POST /api/projects/[id]/submit`
Submit an existing draft project for feasibility analysis.
Validates all required fields (category, location, budget). Transitions status from `draft` to `submitted`, creates a linked `feasibility_reports` row with status `pending`, and timestamps `submitted_at`.

- **Authentication**: Required
- **Response `200 OK`**:
  ```json
  {
    "message": "Project submitted successfully for feasibility analysis",
    "project": { ... },
    "report_id": "a93e...uuid"
  }
  ```

---

### `POST /api/projects/upload`
Upload an optional product specification document (PDF, CSV, JSON, PNG, JPG; max 5MB).

- **Authentication**: Required
- **Request**: `multipart/form-data` with `file` and `project_id`.
- **Response `200 OK`**:
  ```json
  {
    "file_url": "project-attachments/user-id/file-name.pdf",
    "file_name": "catalog.pdf",
    "file_size": 204850
  }
  ```

---

## 2. Market Data Collection API (`/api/projects/[id]/...`)

### `POST /api/projects/[id]/collect`
Initiate or retry external and benchmark data collection across competitors, demographics, trends, and cost models.

Successful live competitor responses are cached for seven days (`competitor_query_cache`). On live failure, an expired real cache row may be returned as `stale_cache`; if none exists the provider stays `failed` and is not replaced with synthetic competitors. Set `force_demo: true`, or the server-side `FORCE_DEMO_DATA` flag, only when you want explicitly labelled `synthetic_demo` results. If another provider fails, successful providers are kept and the run status is `partial`. In-progress runs return HTTP `409` with `status: "running"` and `success: false`; a run with no usable provider data returns HTTP `502`. Input errors return HTTP `400`. Cache outages are reported in an internal `_system` provider-status entry, never counted as a provider outcome. A successful rerun retires rows from earlier runs and preserves a fully empty partial snapshot instead of overwriting the last usable report. USD conversion uses a sourced project/DB rate or the disclosed configured benchmark; no silent hardcoded rate is presented as observed data.

- **Authentication**: Required (Project owner or system admin)
- **Request Body (Optional)**:
  ```json
  {
    "force_demo": false
  }
  ```
- **Provider status values**: `pending`, `running`, `completed`, `partial`, `failed`, `unavailable`
- **Freshness values**: `live`, `cached`, `stale_cache`, `verified_benchmark`, `manual_estimate`, `synthetic_demo`, `unavailable`
- **Response `200 OK`**:
  ```json
  {
    "message": "Data collection completed with partial provider coverage",
    "success": true,
    "run_id": "93f8e02d-...",
    "status": "partial",
    "providers_status": {
      "competitors": {
        "status": "completed",
        "provider": "overpass_osm",
        "provenance": "external_api",
        "freshness": "cached",
        "item_count": 14,
        "latency_ms": 40,
        "attribution": "© OpenStreetMap contributors",
        "requested_geo_scope": "31.5204,74.3587 r=10km",
        "actual_geo_scope": "31.5204,74.3587",
        "retrieved_at": "2026-11-18T10:00:00Z"
      },
      "regional_stats": {
        "status": "completed",
        "provider": "curated_regional_reference_estimates",
        "provenance": "manual_estimate",
        "freshness": "manual_estimate",
        "item_count": 3
      },
      "trends": {
        "status": "unavailable",
        "provider": "google_pytrends_market_service",
        "provenance": "external_api",
        "freshness": "unavailable",
        "item_count": 0,
        "error": "No verified demand-trend coverage for the requested region."
      },
      "costs": {
        "status": "partial",
        "provider": "sme_cost_benchmark_model",
        "provenance": "manual_estimate",
        "freshness": "unavailable",
        "item_count": 4,
        "warning": "No rent_cache coverage for the requested geography."
      }
    },
    "summary": {
      "competitor_count": 14,
      "market_metric_count": 3,
      "has_trend_data": false,
      "cost_estimate_count": 4
    }
  }
  ```

---

### `GET /api/projects/[id]/collection`
Retrieve current collection run status, latest run timestamp, and summary metrics.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "latest_run": { ... },
    "has_data": true,
    "summary": {
      "competitor_count": 14,
      "market_metric_count": 3,
      "has_trend_data": true,
      "cost_estimate_count": 4
    }
  }
  ```

---

### `GET /api/projects/[id]/competitors`
Retrieve paginated competitor POIs discovered for the project.

- **Authentication**: Required (Owner or Admin)
- **Query Parameters**:
  - `page`: Page number (default: 1)
  - `limit`: Items per page (default: 20, max: 50)
- **Response `200 OK`**:
  ```json
  {
    "competitors": [
      {
        "id": "...",
        "name": "Unnamed business",
        "category": "supermarket",
        "provider": "overpass_osm",
        "provenance": "external_api",
        "freshness": "live",
        "lat": 31.5204,
        "lng": 74.3587,
        "distance_km": 0.42,
        "address": "Gulberg III, Lahore",
        "attribution": "© OpenStreetMap contributors",
        "retrieved_at": "2026-10-06T10:00:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 14,
      "total_pages": 1
    }
  }
  ```

---

### `GET /api/projects/[id]/rent-map`
Return the stored area-level rent overlay for an authenticated project. This is a read-only projection of `rent_cache`; it never invokes a rent provider, writes to the cache, substitutes another city/province, or fabricates boundary polygons. Canonical province/city/district predicates are applied in the database query before its 500-row limit; overlapping scoped queries are deduplicated. There is no unfiltered global fallback, and a project without city/district identity returns unavailable coverage.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "projectGeography": {
      "city": "Lahore",
      "district": "Lahore",
      "province": "Punjab",
      "lat": 31.55,
      "lng": 74.5,
      "radiusKm": 10
    },
    "status": "coverage",
    "areas": [
      {
        "area": "Model Town",
        "city": "Lahore",
        "lat": 31.56,
        "lng": 74.54,
        "rentMin": 120,
        "rentMax": 180,
        "rentAvg": 150,
        "currency": "PKR",
        "sampleSize": 12,
        "source": "manual survey",
        "provenance": "manual_estimate",
        "freshness": "manual_estimate",
        "confidence": "medium",
        "retrievedAt": "2026-11-25T00:00:00Z",
        "isStale": false,
        "distanceKm": 1.2,
        "intensityBand": { "key": "moderate", "label": "Moderate" },
        "geometry": null,
        "markerType": "centroid"
      }
    ],
    "aggregate": null,
    "matchedRent": { "status": "found", "match_level": "exact" },
    "summary": {
      "status": "coverage",
      "areaCount": 1,
      "invalidCoordinateCount": 0,
      "invalidValueCount": 0,
      "manualEstimateCount": 1,
      "cachedCount": 0,
      "licensedCount": 0,
      "staleCount": 0,
      "unavailableCount": 0,
      "cityAggregateAvailable": false,
      "hasProjectCoordinates": true,
      "hasValidRadius": true,
      "radiusKm": 10,
      "newestRetrievedAt": "2026-11-25T00:00:00Z",
      "source": "rent_cache"
    },
    "sourceNote": "Stored rent_cache area estimates only. Centroid markers indicate sourced areas; no boundary polygons are stored or inferred."
  }
  ```
- **States**: `status` is `coverage`, `no_coverage` (same geography checked, no usable area point) or `unavailable` (no cache rows). Area freshness may be `manual_estimate`, `cached`, `stale_cache`, `verified_benchmark`, `synthetic_demo` or `unavailable`; stale/manual values remain visible and labelled.
- **Errors**: `401 Unauthorized`, `403 Access denied`, `404 Project not found`, `500` with a bounded message.

---

### `GET /api/projects/[id]/market-data`
Retrieve regional census demographics and 12-month demand trend observations.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "observations": [
      {
        "metric_name": "population",
        "metric_value": 13004135,
        "unit": "count",
        "geography": "Lahore, Pakistan",
        "period_year": 2023,
        "provenance": "manual_estimate"
      }
    ],
    "demand_trend": {
      "category": "Grocery / General Stores",
      "region": "PK-PB",
      "requested_geo_scope": "PK-PB",
      "actual_geo_scope": "PK-PB",
      "trend_series": [{ "month": "2025-10", "index": 78 }],
      "avg_interest": 74.2,
      "trend_slope": "stable",
      "provenance": "external_api",
      "freshness": "cached",
      "is_stale": false
    }
  }
  ```

---

### `GET /api/projects/[id]/costs`
Retrieve category-specific commercial setup, monthly rent, marketing, and logistics cost estimates.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "costs": [
      {
        "cost_type": "rent_monthly",
        "amount_min": 180000,
        "amount_max": 240000,
        "currency": "PKR",
        "period_or_unit": "per_month",
        "assumptions": "Commercial rent from rent_cache (exact match). Source geography: Gulberg, Lahore. Provenance: manual_estimate.",
        "provenance": "manual_estimate",
        "freshness": "manual_estimate"
      }
    ]
  }
  ```

When rent coverage is missing, `rent_monthly` is returned with `amount_min` and `amount_max` of `0`, `freshness: "unavailable"`, and an assumptions note. Analysis does not scrape live rent and does not substitute another city's cache row.

---

### `GET /api/cron/rent-cache`
Scheduled job that upserts aggregated Punjab commercial rent **estimates** into `rent_cache`.

- **Authentication**: Server-only `CRON_SECRET`. Send `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret: <CRON_SECRET>`.
- **Behaviour**: Writes `manual_estimate` rows (min, max, average, sample size, currency, source, confidence, coordinates). It does not scrape websites. The service-role key stays on the server.
- **Response `200 OK`**: `{ "ok": true, "updated": 12, "provenance": "manual_estimate", "coverage": "Punjab" }`
- **Response `401 Unauthorized`**: Missing or wrong cron secret.
- **Response `503`**: `CRON_SECRET` or the Supabase service-role client is not configured.

---

## 4. Feature Processing & Engineering API (`/api/projects/[id]`)

### `POST /api/projects/[id]/process`
Triggers deterministic feature engineering, deduplication, unavailable-field accounting and quality scoring on collected project records.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "success": true,
    "run": {
      "id": "e4f81c9a-...",
      "project_id": "c1f7a0e2-...",
      "status": "completed",
      "quality_score": 92.00,
      "data_completeness": "complete",
      "imputations_count": 0,
      "deduplication_stats": {
        "raw_count": 14,
        "unique_count": 13,
        "duplicates_removed": 1
      },
      "started_at": "2026-10-06T10:15:00Z",
      "completed_at": "2026-10-06T10:15:02Z"
    },
    "features": {
      "id": "b1a7d83f-...",
      "competitors_count": 13,
      "category_saturation": 0.00000100,
      "competitor_density_per_km2": 0.0414,
      "avg_competitor_rating": 4.10,
      "rent_per_sqft": 180.00,
      "estimated_monthly_rent": 210000.00,
      "rent_to_budget_ratio": 0.6043,
      "budget_to_setup_cost_ratio": 1.1914,
      "demand_score": 74.20,
      "saturation_index": 0.1000,
      "budget_ratio": 1.4200,
      "avg_demand_index": 74.20,
      "trend_slope": "stable",
      "trend_slope_score": 0.0,
      "population": 13004135,
      "total_estimated_annual_cost": 2940000,
      "user_budget": 4170000,
      "currency": "PKR",
      "engineered_vector": {
        "norm_competitors_density": 0.4333,
        "norm_category_saturation": 0.1000,
        "norm_budget_ratio": 0.7100,
        "norm_avg_demand": 0.7420,
        "trend_slope_score": 0.0,
        "norm_internet_penetration": 0.5430,
        "norm_ecommerce_growth": 0.4625,
        "footprint_scale": 2,
        "channel_type": 1
      },
      "feature_version": "v1.1-fr4"
    }
  }
  ```

---

### `GET /api/projects/[id]/features`
Retrieves the most recent engineered feature record and processing run metadata.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "features": {
      "id": "b1a7d83f-...",
      "competitors_count": 13,
      "category_saturation": 0.00000100,
      "competitor_density_per_km2": 0.0414,
      "avg_competitor_rating": 4.10,
      "rent_per_sqft": 180.00,
      "estimated_monthly_rent": 210000.00,
      "rent_to_budget_ratio": 0.6043,
      "budget_to_setup_cost_ratio": 1.1914,
      "demand_score": 74.20,
      "saturation_index": 0.1000,
      "budget_ratio": 1.4200,
      "avg_demand_index": 74.20,
      "trend_slope": "stable",
      "engineered_vector": { ... },
      "feature_version": "v1.1-fr4"
    },
    "latest_run": {
      "id": "e4f81c9a-...",
      "status": "completed",
      "quality_score": 92.00,
      "data_completeness": "complete"
    },
    "has_features": true
  }
  ```

---

### `GET /api/projects/[id]/processing-runs`
Retrieves the execution history of all feature engineering runs for auditability.

- **Authentication**: Required (Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "runs": [
      {
        "id": "e4f81c9a-...",
        "status": "completed",
        "quality_score": 92.00,
        "data_completeness": "complete",
        "deduplication_stats": { "duplicates_removed": 1 },
        "created_at": "2026-10-06T10:15:00Z"
      }
    ],
    "total": 1
  }
  ```

---

## 4A. Module 4 Scoring, Threshold and ML Sandbox API

### `POST /api/projects/[id]/feasibility`
Creates a **project-scoped** scoring report from a completed/partial processing run.

- **Authentication**: Required (project owner or admin); report ownership is also enforced by RLS.
- **Request Body**: `{ "processing_run_id": "e4f81c9a-..." }`
- **Validation**: the run must belong to `projectId`; otherwise `403`. Invalid or missing run data returns `400`/`404`. Invalid threshold configuration fails closed with `422`.
- **Current scoring mode**: `provisional_mcda`. OI-6 keeps supervised feasibility inference disabled.
- **Response `200 OK`** (abridged):
  ```json
  {
    "data": {
      "project_id": "c1f7a0e2-...",
      "processing_run_id": "e4f81c9a-...",
      "scoring_mode": "provisional_mcda",
      "score_value": 0.63,
      "classification": "Medium Feasibility",
      "risk_level": "moderate",
      "model_version": "provisional_mcda:v1.0-mcda",
      "threshold_version": "v1.0-srs-fr4.4",
      "evaluation_metrics": {
        "status": "not_applicable",
        "reason": "Provisional MCDA index; no supervised model was trained or evaluated."
      },
      "training_provenance": {
        "label_approval_status": "BLOCKED",
        "oi_id": "OI-6",
        "artifact": null
      },
      "disclaimer": "Estimate based on a model trained on limited data Provisional MCDA index, not a calibrated probability from a supervised model."
    }
  }
  ```
- When essential budget or in-scope demand inputs are absent, the same endpoint stores and returns `scoring_mode: "unavailable"`, `score_value: null`, `risk_level: null`, `model_version: "unavailable"`, `evaluation_metrics.status: "not_applicable"`, the blocked OI-6 provenance and the disclaimer—never a neutral numeric score.
- `GET /api/projects/[id]/feasibility` returns the newest report for the project, or `{ "data": null }`.

### `GET /api/admin/scoring-thresholds`
Admin-only view of the live `system_config.scoring_thresholds` payload and immutable version history.

### `POST /api/admin/scoring-thresholds`
Admin-only versioned threshold change.

- **Request Body**: `{ "version": "v1.1-review", "low_risk_min": 0.75, "moderate_risk_min": 0.55, "high_risk_min": 0.35 }`
- **Validation**: version matches `^[A-Za-z0-9._:-]{1,80}$`; boundaries are finite numbers in `[0,1]` and strictly ordered. Duplicate versions return `409`; invalid values return `422`.
- **Behaviour**: appends an immutable audit row first, then updates live config. If the live update fails, the attempted version remains auditable and the endpoint returns `500`.
- **Consumers**: project scoring, customer UI, admin UI and the Python service use the same contract version.

### `GET /api/ml/policy`
Admin-only view of the server-side OI-6 label gate, approved categories, exact 8-classifier/8-regressor candidate catalog (including ineligible candidates and XGBoost version), feature/artifact schema versions, risk thresholds, file-backed job-storage limits and exact disclaimer. If the Python service is unavailable, returns `502`.

### `GET /api/ml/datasets`, `POST /api/ml/datasets`
Admin-only list and synthetic-fixture generation. Generated datasets are labelled `data_source: synthetic`, validated, fingerprinted and never presented as verified market observations. `num_samples`, `random_seed` and `missing_rate` are server-validated; duplicate fingerprints are rejected.

### `GET /api/ml/train?job_id=...`, `POST /api/ml/train`
Admin-only ML training job status/start. `POST` returns HTTP `200` with a job id immediately; the Python service executes training through FastAPI `BackgroundTasks`. Runtime/DB-aligned job states are `pending`, `running`, `completed` and `failed`; duplicate active jobs for the same dataset/target/problem return `409`. Legacy `queued` values are normalized and never accepted from new requests. OI-6 is reported as an `oi6_warning` for rule-generated targets, not a training rejection: experimental sandbox training is allowed, but the artifact is ineligible for production activation or customer scoring. Jobs and activation are mirrored to atomic JSON files under `ml-service/data`; interrupted active jobs fail closed on restart, and concurrent workers remain last-write-wins because this is a sandbox store, not a database.

### `POST /api/ml/train/sync`
Admin-only, idempotent registry synchronisation for a **completed** job. It re-reads the job from the Python service, so the client cannot forge results or approval, and only then inserts an inactive `model_registry` row with artifact/CV metadata and provenance. Reconciliation also re-checks the live OI-6 state.

### `GET /api/ml/models`, `POST /api/ml/models`
Admin-only model listing/details and explicit activation. Before calling Python, the route requires complete live OI-6 approval plus a versioned, production-mode Supabase registry row with `label_approval_status = APPROVED` (`404`/`422` otherwise). Python also refuses unversioned, leaky, experimental or unapproved feasibility bundles. The registry state is reconciled after activation and inconsistency returns `409`.

### `POST /api/ml/predict`
Admin-only sandbox inference. Request body is `{ "input_features": { ... }, "model_id"?: "...", "risk_thresholds"?: { "version": "...", "low_risk_min": 0.75, "moderate_risk_min": 0.55, "high_risk_min": 0.35 } }`; the Next.js route supplies validated live thresholds automatically. Numeric inputs must be finite and within documented bounds and `business_category` is required and must be one of the five approved values (missing or invalid values return `422`). Non-serving-ready artifacts are rejected even when `model_id` is explicit; the serving gate requires matching `artifact_schema_version` and `feature_schema_version`, not a descriptive `artifact_version`.

Response includes `feasibility_score`, `risk_level`, `score_derivation`, `risk_level_basis`, `artifact_version`, applied `threshold_version`, `artifact_threshold_version`, `label_approval_status`, `live_label_approval_status`, `probability_basis`, `disclaimer`, local context factors and global drivers when available. Scores and bands come only from the raw model output and configured thresholds; no commercial-success or calibrated-probability claim is made. The outer `context` object returns `sandbox_only: true`, `project_report_persisted: false` and the applied threshold version.

**This endpoint does not persist a project report.** Project reports are written only by `POST /api/projects/[id]/feasibility`.

---

## 4B. Module 6 Advisory API (`/api/projects/[id]/advisory`)

All Module 6 endpoints require an authenticated session. The project owner is resolved from the session; a client cannot supply `owner_id`, a provider name, a model, or a feasibility run ID. Project/row access remains enforced by Supabase RLS.

### `GET /api/projects/[id]/advisory`
Returns the newest advisory report for the project. Owner-scoped checklist ticks are merged into `metadata.action_matrix` from `advisory_action_states`.

- **Authentication**: Required
- **Response `200 OK`**:
  ```json
  {
    "data": {
      "id": "advisory-uuid",
      "project_id": "project-uuid",
      "feasibility_run_id": "feasibility-uuid",
      "status": "completed",
      "budget_currency": "PKR",
      "budget_total": 12000000,
      "budget_allocations": {
        "inventory": 4800000,
        "marketing": 3000000,
        "operations": 2400000,
        "contingency": 1800000
      },
      "insights": { "strengths": [], "risks": [], "immediate_actions": [] },
      "location_recommendations": {
        "status": "unavailable",
        "reason": { "en": "No verified comparable spatial dataset is available.", "ur_roman": "..." }
      },
      "metadata": {
        "language_supported": ["en", "ur_roman"],
        "generated_from_mode": "provisional_mcda",
        "ai_summary": { "en": "...", "ur_roman": "..." },
        "ai_provider": { "en": "gemini", "ur_roman": "rule_fallback" },
        "ai_fallback": { "en": false, "ur_roman": true },
        "risk_engine": {
          "baselineRiskLevel": "moderate",
          "combinedRiskLevel": "high",
          "status": "partial",
          "flags": [],
          "triggeredFlags": [],
          "unknownFlags": ["low_budget_ratio"],
          "escalationScore": 1,
          "disclaimer": "Transparent rule aggregation for planning only..."
        },
        "action_matrix": []
      }
    }
  }
  ```
- `data: null` means no advisory report has been generated yet.

### `POST /api/projects/[id]/advisory`
Generates and saves an advisory report. The server resolves the latest **completed** `provisional_mcda` feasibility run with a numeric score and processing-run link. No request body is required or read.

- **Authentication**: Required
- **Request Body**: none; any client-supplied run ID/provider/owner is ignored.
- **Response `200 OK`**: `{ "data": { ...report... } }`
- **Response `404 Not Found`**: project not accessible, or no eligible completed feasibility run.
- **Response `403 Forbidden`**: resolved run does not belong to the project.
- **Response `500`**: report persistence failed. Provider exhaustion is not a 500; it produces bilingual deterministic fallback with `ai_fallback` set to `true`.

### `PATCH /api/projects/[id]/advisory/actions/[actionId]`
Saves the caller's action-matrix checklist state. `actionId` must be one of the stable IDs in the newest report's `metadata.action_matrix`.

- **Authentication**: Required
- **Request Body** (exactly one field):
  ```json
  { "completed": true }
  ```
- **Response `200 OK`**:
  ```json
  {
    "data": {
      "item_key": "reduce-rent-commitment",
      "is_completed": true,
      "completed_at": "2026-11-26T01:00:00Z",
      "updated_at": "2026-11-26T01:00:00Z"
    }
  }
  ```
- **Response `400`**: invalid ID or body; extra fields are rejected.
- **Response `404`**: no report or no such action in the report.

### `POST /api/projects/[id]/advisory/simulation`
Read-only budget re-simulation. It reuses stored Module 3 data, Module 4 feature engineering and provisional MCDA. It performs no external fetch, creates no run and does not modify the original report.

- **Authentication**: Required
- **Request Body**:
  ```json
  {
    "budget_amount": 15000000,
    "budget_currency": "PKR"
  }
  ```
  `budget_currency` is optional and defaults to the project currency. Only these two fields are accepted.
- **Validation**: PKR `10,000–50,000,000`; USD `50–200,000`; finite numeric amount or numeric string only (`422` otherwise).
- **Response `200 OK`**:
  ```json
  {
    "data": {
      "scoringMode": "provisional_mcda",
      "score": 0.68,
      "riskLevel": "moderate",
      "classification": "Medium Feasibility",
      "budgetRatio": 1.25,
      "rentToBudgetRatio": 0.2,
      "engineeredVectorBudgetRatio": 0.625,
      "budgetAmount": 15000000,
      "budgetCurrency": "PKR",
      "modelVersion": "provisional_mcda:v1.0-mcda",
      "thresholdVersion": "v1.0-srs-fr4.4",
      "deltas": { "score": 0.03, "riskLevel": null },
      "disclaimers": [
        "Estimate based on a model trained on limited data",
        "Provisional MCDA index, not a calibrated probability from a supervised model."
      ],
      "persisted": false,
      "externalFetch": false
    }
  }
  ```

---

## 5. Storefront Configurator & Compiler API (`/api/storefront` & `/api/projects/[id]/storefront-wizard`)

### `GET /api/storefront/variants`
Fetches the sanitized component variant catalog registry.

- **Authentication**: Required (User or Admin)
- **Query Parameters**:
  - `type` (optional): Filter by component type (e.g., `header`, `hero`, `product_card`)
  - `category` (optional): Filter variants compatible with a specific industry category
- **Response `200 OK`**:
  ```json
  {
    "data": [
      {
        "id": "hero-v1-fullbleed-image",
        "name": "Full-Bleed Image Hero",
        "componentType": "hero",
        "description": "High-impact editorial image banner with heading and primary CTA",
        "availability": "core",
        "supportedCategories": [],
        "pageSlots": ["home_hero"],
        "requiredProps": ["title", "cta_text"],
        "optionalProps": ["subtitle", "image_url"],
        "responsiveBehavior": "Image scales responsively; text centers on mobile",
        "accessibilityNotes": "Contrast ratio compliant; aria labels on CTA",
        "themeTokens": ["--primary", "--surface"],
        "requiresData": ["hero_image"],
        "fallbackBehavior": "Gradient background placeholder"
      }
    ],
    "count": 12
  }
  ```

---

### `GET /api/projects/[id]/storefront-wizard`
Retrieves the most recent active or saved MCQ wizard session for the project.

- **Authentication**: Required (Project Owner or Admin)
- **Response `200 OK`**:
  ```json
  {
    "data": {
      "id": "f29b46e8-...",
      "owner_id": "u1092-...",
      "project_id": "c1f7a0e2-...",
      "answers": {
        "style_preference": "modern",
        "audience": "general",
        "product_presentation": "balanced",
        "optional_features": ["faq", "announcement_bar"],
        "schema_version": "v1.0"
      },
      "current_step": 4,
      "recommended_template": "modern-urban",
      "recommended_variants": {
        "header": "header-v2-left-logo-full-nav",
        "hero": "hero-v1-fullbleed-image",
        "product_card": "product-card-v1-standard",
        "footer": "footer-v1-standard-columns"
      },
      "status": "in_progress"
    }
  }
  ```

---

### `POST /api/projects/[id]/storefront-wizard`
Saves MCQ wizard step answers, updates recommendations, and compiles immutable draft store manifests.

- **Authentication**: Required (Project Owner only)
- **Request Body**:
  ```json
  {
    "answers": {
      "style_preference": "modern",
      "audience": "general",
      "product_presentation": "balanced",
      "optional_features": ["faq"]
    },
    "current_step": 4,
    "custom_variants": {
      "hero": "hero-v2-split-text-image"
    },
    "action": "compile"
  }
  ```
- **Response `200 OK`**:
  ```json
  {
    "session": { ... },
    "compiled": true,
    "manifest": {
      "manifest_version": "v1.0",
      "template_id": "modern-urban",
      "variants": { ... },
      "theme_tokens": { ... },
      "missing_requirements": [],
      "compatibility_violations": []
    },
    "store_id": "s823a-...",
    "draft_version_id": "d918c-...",
    "approval_gate": {
      "status": "draft_compiled",
      "note": "Store is in draft status. Full publication requires project approval gate."
    }
  }
  ```

---

## 5B. Theme Configurator API (`/api/projects/[id]/theme-configurator`)

These endpoints back the SRS FR-7.1–FR-7.6 wizard. Authentication and project ownership are checked on the server; request bodies reject additional properties, and no client-supplied provider, model, API key or owner ID is accepted.

### `GET /api/projects/[id]/theme-configurator`
Retrieves the owner's saved wizard draft, current validated configuration, store version and recent theme history.

- **Authentication**: Required (Project Owner or Admin session resolving to the owning user)
- **Response `200 OK`**:
  ```json
  {
    "data": {
      "project": { "id": "c1f7a0e2-...", "name": "Lahore Studio", "category": "fashion" },
      "draft": { "answers": { "paletteId": "emerald_night" }, "step": 2 },
      "configuration": null,
      "store": { "id": "s823a-...", "name": "Lahore Studio", "status": "draft", "version": 1 },
      "history": [
        {
          "id": "d918c-...",
          "version": 1,
          "label": "v1",
          "createdAt": "2026-11-26T10:00:00.000Z",
          "valid": true,
          "configuration": { "...": "validated theme.v1 object" }
        }
      ]
    }
  }
  ```
- Invalid legacy or tampered `theme_config` values are returned as `configuration: null` rather than being trusted. History is limited to the latest 20 entries.

### `POST /api/projects/[id]/theme-configurator`
Accepts exactly one of three actions.

#### Action `save_draft`
```json
{
  "action": "save_draft",
  "answers": { "paletteId": "emerald_night", "navbarStyle": "split" },
  "step": 2
}
```
Answers must be a partial object containing only the four approved MCQ keys and valid enum IDs; `step` must be an integer from 1 to 4. The response is `{ "data": { "answers": { "...": "..." }, "step": 2 } }`.

#### Action `generate`
```json
{
  "action": "generate",
  "answers": {
    "paletteId": "emerald_night",
    "navbarStyle": "split",
    "heroStyle": "split_focus",
    "productGrid": "three_column"
  }
}
```
The server reads the sanitized project name/category, calls the Groq-only `theme` task policy (at most two attempts), validates strict JSON and WCAG AA contrast, and returns the full configuration:
```json
{
  "data": {
    "schemaVersion": "theme.v1",
    "storeName": "Lahore Studio",
    "storeCategory": "fashion",
    "answers": { "...": "unchanged approved IDs" },
    "colors": {
      "primary": "#34D399",
      "secondary": "#38BDF8",
      "surface": "#07130F",
      "onPrimary": "#07130F",
      "onSurface": "#FFFFFF"
    },
    "generation": {
      "provider": "groq",
      "model": "server-configured-model",
      "fallback": false,
      "promptVersion": "theme-prompt-v1",
      "generatedAt": "2026-11-26T10:00:00.000Z",
      "attempts": 1,
      "adjustedColors": [],
      "contrast": {
        "primaryOnSurface": 9.2,
        "secondaryOnSurface": 8.1,
        "onPrimaryOnPrimary": 9.2,
        "onSurfaceOnSurface": 17.4
      },
      "originalColors": { "...": "pre-adjustment colours" }
    }
  }
}
```
When Groq is unavailable, invalid or unconfigured, `provider` is `rule_fallback`, `model` is `deterministic`, `fallback` is `true` and `attempts` records only provider attempts.

#### Action `save`
```json
{
  "action": "save",
  "answers": { "...": "same four approved IDs" },
  "configuration": { "...": "valid theme.v1 configuration from generate" }
}
```
The submitted configuration and answers are revalidated and must agree. The response is `{ "data": { "storeId": "s823a-...", "version": 2, "previousPreserved": true, "configuration": { "...": "..." } } }`. A prior draft configuration is archived in `store_draft_versions` before replacement.

- **Errors**: `400` validation, `401` unauthenticated, `403` foreign project, `404` missing project/store, `409` published-store or unique-version conflict, `500` sanitized database failure.

---

## 8. Store Management API (`/api/stores`)

All store management endpoints require authentication and verify store ownership (`owner_id = auth.uid()`). Returns `403 Forbidden` for unauthorized access.

### `GET /api/projects/[id]/store`
Resolve a project to its associated store. Provisions a draft store if none exists.

- **Authentication**: Required (Owner)
- **Response `200 OK`**:
  ```json
  {
    "store": {
      "id": "s823a-...",
      "project_id": "c1f7a0e2-...",
      "owner_id": "u5e2f-...",
      "name": "Hunza Wild Honey Store",
      "status": "draft",
      "created_at": "2026-10-06T12:00:00Z"
    }
  }
  ```

---

### `GET /api/stores/[id]/overview`
Store dashboard KPIs.

- **Authentication**: Required (Owner)
- **Response `200 OK`**:
  ```json
  {
    "kpis": {
      "total_revenue_pkr": 458000,
      "total_orders": 23,
      "unfulfilled_orders": 5,
      "total_products": 18,
      "active_products": 15,
      "total_customers": 12,
      "low_stock_count": 3
    },
    "low_stock_products": [...],
    "recent_orders": [...]
  }
  ```

---

### `GET /api/stores/[id]/products`
List all products for this store.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?status=active|archived` (optional filter)
- **Response `200 OK`**:
  ```json
  {
    "products": [
      {
        "id": "p1234-...",
        "store_id": "s823a-...",
        "name": "Organic Wild Honey 500g",
        "slug": "organic-wild-honey-500g",
        "price_pkr": 4500,
        "compare_at_price_pkr": 5200,
        "stock": 48,
        "description": "Pure Hunza mountain honey",
        "status": "active",
        "created_at": "2026-10-06T12:10:00Z"
      }
    ]
  }
  ```

---

### `POST /api/stores/[id]/products`
Create a new product.

- **Authentication**: Required (Owner)
- **Request Body**:
  ```json
  {
    "name": "Mountain Bee Pollen 250g",
    "price_pkr": 3200,
    "compare_at_price_pkr": 3800,
    "stock": 100,
    "description": "Raw, unprocessed bee pollen"
  }
  ```
- **Validation**: `price_pkr >= 0`, `stock >= 0`, `compare_at_price_pkr >= price_pkr`, unique slug per store
- **Response `201 Created`**: `{ "product": { ... } }`

---

### `PUT /api/stores/[id]/products/[productId]`
Update an existing product.

- **Authentication**: Required (Owner)
- **Request Body**: Partial product fields to update
- **Response `200 OK`**: `{ "product": { ... } }`

---

### `DELETE /api/stores/[id]/products/[productId]`
Soft-archive a product (sets `status = 'archived'`).

- **Authentication**: Required (Owner)
- **Response `200 OK`**: `{ "product": { ..., "status": "archived" } }`

---

### `GET /api/stores/[id]/inventory`
Stock monitor with optional low-stock filter.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?low_stock=true` (filter to only low-stock items)
- **Response `200 OK`**:
  ```json
  {
    "inventory": [
      {
        "product_id": "p1234-...",
        "name": "Organic Wild Honey 500g",
        "stock": 3,
        "low_stock_threshold": 10,
        "is_low_stock": true
      }
    ]
  }
  ```

---

### `POST /api/stores/[id]/inventory`
Atomic stock adjustment with audit log entry.

- **Authentication**: Required (Owner)
- **Request Body**:
  ```json
  {
    "product_id": "p1234-...",
    "delta": -5,
    "reason": "Damaged stock write-off"
  }
  ```
- **Validation**: Resulting stock must remain >= 0
- **Response `200 OK`**: `{ "product": { ..., "stock": 43 }, "log": { ... } }`

---

### `GET /api/stores/[id]/orders`
List orders with optional status filter.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?status=pending|confirmed|shipped` (optional)
- **Response `200 OK`**:
  ```json
  {
    "orders": [
      {
        "id": "o5678-...",
        "order_number": "ORD-00023",
        "status": "confirmed",
        "total_pkr": 13500,
        "customer_name": "Ahmad Khan",
        "items_count": 3,
        "created_at": "2026-10-06T14:00:00Z"
      }
    ]
  }
  ```

---

### `POST /api/stores/[id]/orders`
Create a new order.

- **Authentication**: Required (Owner)
- **Request Body**:
  ```json
  {
    "customer_name": "Ahmad Khan",
    "customer_phone": "+923001234567",
    "customer_address": "123 Gulberg III, Lahore",
    "items": [
      { "product_id": "p1234-...", "quantity": 2 },
      { "product_id": "p5678-...", "quantity": 1 }
    ]
  }
  ```
- **Validation**: All products must exist and have sufficient stock
- **Response `201 Created`**: `{ "order": { ... } }`

---

### `PATCH /api/stores/[id]/orders/[orderId]`
Transition order status through the fulfillment state machine.

- **Authentication**: Required (Owner)
- **Request Body**:
  ```json
  {
    "status": "confirmed"
  }
  ```
- **Allowed transitions**:
  - `pending` → `confirmed`, `cancelled`
  - `confirmed` → `packed`, `cancelled`
  - `packed` → `shipped`, `cancelled`
  - `shipped` → `delivered`, `returned`
  - `delivered` → `returned`
  - `cancelled`, `returned` → *(terminal)*
- **Side effects**: Stock decrements on `confirmed`, stock restores on `cancelled`/`returned`
- **Response `200 OK`**: `{ "order": { ..., "status": "confirmed" } }`
- **Error `422`**: Invalid transition

---

### `GET /api/stores/[id]/orders/[orderId]/invoice`
Generate a printable invoice.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?format=html|json` (default: `html`)
- **Response `200 OK`** (`format=html`): HTML document with print button
- **Response `200 OK`** (`format=json`): Invoice data as JSON

---

### `GET /api/stores/[id]/customers`
Customer directory with aggregated metrics.

- **Authentication**: Required (Owner)
- **Response `200 OK`**:
  ```json
  {
    "customers": [
      {
        "id": "c9012-...",
        "name": "Ahmad Khan",
        "phone": "+923001234567",
        "total_orders": 5,
        "lifetime_spend_pkr": 67500,
        "last_order_at": "2026-10-06T14:00:00Z"
      }
    ]
  }
  ```

---

### `GET /api/stores/[id]/payments`
List payment providers and their status.

- **Authentication**: Required (Owner)
- **Response `200 OK`**:
  ```json
  {
    "providers": [
      { "id": "cod", "name": "Cash on Delivery", "status": "active", "is_default": true, "is_enabled": true },
      { "id": "stripe", "name": "Stripe", "status": "not_configured", "is_enabled": false },
      { "id": "paypal", "name": "PayPal", "status": "unsupported", "is_enabled": false },
      { "id": "jazzcash", "name": "JazzCash / EasyPaisa", "status": "planned", "is_enabled": false }
    ]
  }
  ```

---

### `POST /api/stores/[id]/payments`
Toggle a payment provider on or off.

- **Authentication**: Required (Owner)
- **Request Body**:
  ```json
  {
    "provider_id": "stripe",
    "is_enabled": true
  }
  ```
- **Validation**: Cannot enable unsupported/planned providers
- **Response `200 OK`**: `{ "provider": { ..., "is_enabled": true } }`

---

## 9. Store Analytics API (`/api/stores/[id]/analytics`)

All analytics endpoints require authentication and verify store ownership (`owner_id = auth.uid()`), returning `403 Forbidden` on cross-tenant requests.

### `GET /api/stores/[id]/analytics/overview`
Aggregated sales KPIs, order counts, average order value, visitors, and period-over-period percentage deltas.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?range=7d|30d|90d|all` (default: `7d`)
- **Response `200 OK`**:
  ```json
  {
    "storeId": "s823a-...",
    "storeName": "Organic Wild Honey Store",
    "currency": "PKR",
    "dateRange": { "preset": "7d", "startDate": "...", "endDate": "..." },
    "kpis": {
      "grossSalesPkr": 145000,
      "netRevenuePkr": 132000,
      "totalOrders": 18,
      "averageOrderValuePkr": 8250,
      "visitorsCount": 420,
      "pageViewsCount": 1850,
      "conversionRatePercent": 3.8,
      "cartAbandonmentRatePercent": 62.5,
      "cancelledOrdersCount": 2,
      "cancelledOrdersAmountPkr": 8000,
      "returnedOrdersCount": 1,
      "returnedOrdersAmountPkr": 5000,
      "delta": {
        "grossSalesDeltaPercent": 14.2,
        "netRevenueDeltaPercent": 11.5,
        "ordersDeltaPercent": 5.8,
        "aovDeltaPercent": 4.1
      }
    }
  }
  ```

---

### `GET /api/stores/[id]/analytics/trends`
Daily time-series metrics for gross sales, net revenue, orders count, visitors, and page views.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?range=7d|30d|90d` (default: `7d`)
- **Response `200 OK`**:
  ```json
  {
    "storeId": "s823a-...",
    "daysCount": 7,
    "trends": [
      {
        "date": "2026-10-06",
        "label": "Oct 6",
        "grossSalesPkr": 24000,
        "netRevenuePkr": 21000,
        "orders": 3,
        "visitors": 64,
        "pageViews": 280
      }
    ]
  }
  ```

---

### `GET /api/stores/[id]/analytics/products`
Product catalog performance breakdown sorted by revenue.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?range=7d|30d|90d` (default: `7d`)
- **Response `200 OK`**:
  ```json
  {
    "storeId": "s823a-...",
    "totalProducts": 12,
    "products": [
      {
        "productId": "p123-...",
        "productName": "Wild Mountain Honey 500g",
        "views": 340,
        "unitsSold": 24,
        "revenuePkr": 72000,
        "conversionRatePercent": 7.1
      }
    ]
  }
  ```

---

### `GET /api/stores/[id]/analytics/behavior`
Customer conversion funnel, cart abandonment rate analysis, and traffic sources breakdown.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?range=7d|30d|90d` (default: `7d`)
- **Response `200 OK`**:
  ```json
  {
    "storeId": "s823a-...",
    "funnel": [
      { "stage": "Visitors", "key": "visitors", "count": 420, "conversionFromFirstPercent": 100, "dropoffPercent": 0 },
      { "stage": "Product Views", "key": "product_view", "count": 310, "conversionFromFirstPercent": 73.8, "dropoffPercent": 26.2 },
      { "stage": "Added to Cart", "key": "add_to_cart", "count": 84, "conversionFromFirstPercent": 20.0, "dropoffPercent": 72.9 },
      { "stage": "Checkout Started", "key": "begin_checkout", "count": 28, "conversionFromFirstPercent": 6.7, "dropoffPercent": 66.7 },
      { "stage": "Purchased", "key": "purchase", "count": 16, "conversionFromFirstPercent": 3.8, "dropoffPercent": 42.9 }
    ],
    "cartAbandonment": {
      "cartsStarted": 84,
      "cartsPurchased": 28,
      "cartsAbandoned": 56,
      "abandonmentRatePercent": 66.7,
      "isAvailable": true,
      "notes": "Derived from 84 cart sessions within the reporting window."
    },
    "trafficSources": [
      { "source": "Direct / Internal", "count": 240, "percentage": 57.1 },
      { "source": "Social Media (Instagram/TikTok)", "count": 110, "percentage": 26.2 },
      { "source": "Google Search", "count": 70, "percentage": 16.7 }
    ]
  }
  ```

---

### `POST /api/stores/[id]/analytics/events`
First-party telemetry event ingestion. Publicly callable for valid, unbanned stores.

- **Authentication**: Public (Visitors)
- **Request Body**:
  ```json
  {
    "event_type": "page_view",
    "session_id": "anon_session_hash_9a8f2",
    "product_id": "p123-...",
    "referrer": "https://instagram.com/shop",
    "utm_source": "instagram"
  }
  ```
- **Validation**: Strict allowlist for `event_type`, payload string length bounds.
- **Response `201 Created`**: `{ "success": true, "recorded": true }`

---

### `GET /api/stores/[id]/analytics/reports`
Executive analytics summary report for store owners.

- **Authentication**: Required (Owner)
- **Query Parameters**: `?range=30d&format=html|json` (default: `html`)
- **Response `200 OK` (`format=html`)**: Print-ready HTML document with `@media print` layout and print trigger.
- **Response `200 OK` (`format=json`)**: Full JSON executive analytics report object.

---

## Task 9 / Module 8 — tenant storefront, publication and domain APIs

All privileged routes derive authorization from the authenticated `auth.uid()`, `public.is_admin()` and `public.can_manage_store()`; no client-supplied owner, price, status or store ID is trusted. Requests are mocked in `tests/module8-*.test.mjs`; no live Supabase, Vercel, DNS or payment call is claimed.

### `GET|POST /api/stores/[id]/publish`
- **Authentication**: store owner or system admin.
- **Contract**: explicit `action: 'publish' | 'unpublish'`; no accidental toggle. Calls the transactional `set_store_publication` RPC, which locks the store, rejects banned/reserved slugs and writes an append-only lifecycle event.
- **Response**: `{ store, is_published, public_url }`. `public_url` uses `STORE_ROOT_DOMAIN` as `https://<slug>.<root-domain>`, or the configured app host path when no root domain is configured. A `published` database row alone is not proof of DNS/provider readiness.

### `GET|POST /api/stores/[id]/domain`
- **Authentication**: store owner or system admin; unauthenticated reads are rejected.
- **Provider flow**: server-only `POST /v10/projects/{id}/domains`, `GET /v9/projects/{id}/domains/{domain}` and `POST /v9/projects/{id}/domains/{domain}/verify`, with `VERCEL_TOKEN`, `VERCEL_PROJECT_ID` and optional `VERCEL_TEAM_ID`/`VERCEL_TEAM_SLUG`.
- **Actions**: `add`, `verify`, `status`, `remove`. DNS records and the verification token come only from the provider response; no hard-coded CNAME or client-declared `verified` value is accepted.
- **States**: `not_configured`, `pending`, `verified`, `failed`, `provider_unavailable`. Only provider-confirmed `verified: true` permits `domain_status='verified'` and a verified-host rewrite in `src/proxy.ts`.

### `GET /api/storefront/[slug]/products`
Public catalogue read against canonical `products` rows (`is_active`, `is_archived=false`, `stock>0`), with optional `category`, `search` and `limit` filters. It rejects unpublished/banned stores and never touches the removed `store_products` model.

### `POST /api/storefront/[slug]/orders`
Anonymous COD checkout. The route validates only customer/cart shape and calls `place_store_order`. The RPC locks the store and products, derives all prices from `products.price_pkr`, upserts the customer, enforces idempotency and a hashed-IP per-store rate limit, and writes order/items/history atomically. Stock is **not** decremented at placement; it is decremented only on `pending → confirmed`.

### `GET /api/storefront/[slug]/orders/[orderNumber]`
Narrow guest lookup requiring order number plus phone. `lookup_store_order` returns status, timestamps and an estimated total only; no address, line items or unmasked customer phone is exposed.

### `GET|PATCH /api/stores/[id]/orders/[orderId]`
Owner/admin order detail and transition. `PATCH` validates the closed state machine locally, then calls `transition_store_order_status`, which revalidates under row locks, applies stock effects and appends timestamped history in one transaction. Allowed additions: `shipped → cancelled|returned`, `cancelled` cancellation restock from `confirmed|packed|shipped`, and `delivered → returned` restock.

### `PATCH /api/stores/[id]/inventory`
Owner/admin atomic stock adjustment through `adjust_store_inventory`. Only allowlisted reasons (`manual_adjustment`, `restock`, `damage`) are accepted; the RPC writes a signed delta and before/after stock to `inventory_logs`.

### `GET /api/stores/[id]/overview`
Owner/admin KPI payload: order count, revenue excluding cancelled/returned orders, unfulfilled count, active products, low-stock list and SEO summary.

### `GET /api/admin/stores`, `POST /api/admin/stores/[id]/publish`, `POST /api/admin/stores/[id]/suspend`
Admin-only tenant list (status, ban state, domain state and canonical product/order counts) plus explicit publish/unpublish and ban/unban RPC calls. Ban forces `status='draft'` and logs `suspend`; unban clears the ban flag but preserves the existing status.

### `POST /api/stores/[id]/products/images`
Owner/admin multipart upload (`file`, optional `productId`) to the additive `product-images` Supabase Storage bucket. Only JPEG/PNG/WebP up to 5 MB are accepted; the object path starts with the store UUID and Storage RLS requires `can_manage_store(store_id)`. Returns `{ path, url }`; the public URL is added to the product's `images` array only after owner review/save.

### `POST /api/stores/[id]/products/[productId]/description`
Governed product-description suggestion. Optional body: `{ tone, language: 'en'|'ur_roman', keywords: string[], length }`. Returns `{ description, provider, fallback, requiresReview: true, checks: { length, keywords } }`. It never writes the product; the owner reviews/edits before saving. No paid/live provider call is made by tests.

### `GET /api/admin/usage`
Admin-only aggregated platform counts (stores, active products, orders, customers), AI call counts by purpose, and the 20 most recent sanitized `ai_call_log` rows. No prompts, owner IDs, emails or tokens are returned.

### `GET /[slug]/sitemap.xml`, `GET /[slug]/robots.txt`
Per-tenant crawl files generated only for published, unbanned stores. Canonical URLs come from configured hosts; no hardcoded `platform.pk` value remains.

