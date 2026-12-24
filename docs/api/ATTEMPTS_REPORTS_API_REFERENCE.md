# API Reference — Feasibility Attempts, Preliminary Gate, Reports and Dashboard

**Scope:** new and behaviour-changed endpoints added in Stages B/C. Existing endpoints under `/api/stores/**`, `/api/storefront/**`, `/api/admin/stores/**`, `/api/market/**`, `/api/ml/**`, `/api/auth/**`, `/api/projects/[id]/advisory` etc. remain unchanged unless noted.

**Common conventions**
- All routes are Next.js App Router handlers under `apps/backend/src/app/api`.
- Authentication: Supabase session cookie (`createClient()` server client); missing/invalid session → `401 { "error": "Unauthorized" }`.
- Authorization:
  - `requireProjectAccess(supabase, projectId, userId)` allows the project owner **or** an admin (`profiles.role = 'admin'`).
  - Owner-only mutations return `403 { "error": "Access denied: You do not own this project" }` or a route-specific owner-only message.
- Dynamic routes use Next.js async params: `{ params: Promise<{ id: string; attemptId?: string }> }`.
- JSON errors use `{ "error": string, ... }`. Some routes include `unavailable: true` when the B4 attempt schema is not yet migrated on the deployment.
- All dashboard/admin/report responses set `Cache-Control: no-store`.

---

## 1. Endpoint summary

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/api/projects/[id]/preliminary` | Owner or admin | Latest PRELIMINARY assessment + confirmation state |
| POST | `/api/projects/[id]/confirm` | Owner only | Explicitly confirm preliminary & start detailed aggregation |
| GET | `/api/projects/[id]/attempts` | Owner or admin | List feasibility attempts (newest first) |
| POST | `/api/projects/[id]/attempts` | Owner only | Create a new immutable-input attempt |
| GET | `/api/projects/[id]/attempts/[attemptId]` | Owner or admin | Attempt detail + linked artefacts + disclosures |
| POST | `/api/projects/[id]/attempts/[attemptId]/preliminary` | Owner only | Generate preliminary for this attempt (no aggregation) |
| POST | `/api/projects/[id]/attempts/[attemptId]/confirm` | Owner only | Explicitly confirm this attempt's preliminary & start aggregation |
| GET | `/api/projects/[id]/attempts/compare?ids=a,b` | Owner or admin | Compare 2–5 attempts of the same project |
| GET | `/api/projects/[id]/reports/export?kind=&format=&attempt_id=` | Owner or admin | Read-only export of preliminary or detailed report |
| GET | `/api/dashboard/metrics` | Authenticated (owner scope / admin scope) | Dashboard KPIs + per-project attempt summaries |
| GET | `/api/admin/feasibility` | Admin only | System-wide project/attempt inspection |
| GET | `/api/projects/[id]/store` | Owner or admin | Resolve or provision the project storefront (BR-03) |

### Behaviour changes to existing endpoints

| Method | Path | Change |
| --- | --- | --- |
| POST | `/api/projects/[id]/submit` | Now produces the deterministic **PRELIMINARY** assessment only, sets `preliminary_ready` and returns `stage: 'preliminary'`, `preliminary`, `preliminary_assessment_id`; it no longer invokes detailed submission or starts Smart Data Aggregation. Idempotent when already `preliminary_ready` (includes `already_preliminary`). |
| POST | `/api/projects/[id]/storefront-wizard`, theme persistence | Enforces one storefront per owner and blocks provisioning for `draft`/`preliminary_ready` projects (409). |
| POST | `/api/projects/[id]/collection`, `market-data`, `competitors`, `costs`, `process`, `feasibility`, `advisory`, `features`, `collect` | Accept/forward optional `attempt_id`; link runs to attempts and aggregation snapshots; expose freshness/provenance/missing-data and attempt linkage. |
| POST | `/api/storefront/[slug]/orders` | Rate limit `GUEST_ORDER_RATE_LIMIT` (10 requests / 60 s per IP + slug) → `429` + `Retry-After`; DB RPC symbolic `RATE_LIMITED`/`RATEL...` codes map to `429`. |
| GET | `/api/storefront/[slug]/orders/[orderNumber]` (guest lookup) | Rate limit 30/min per IP → `429` + `Retry-After`. |
| POST | `/api/stores/[id]/products/[productId]/description` | Requires authentication; store owner or admin only; product looked up by `store_id`; `401`/`403`/`404`; response includes `requiresReview: true`. |

---

## 2. Preliminary gate endpoints

### GET `/api/projects/[id]/preliminary`
- **Auth:** owner or admin (`requireProjectAccess`).
- **Response 200:**
  ```json
  {
    "preliminary": { "...preliminary_assessments row or null..." },
    "project_status": "preliminary_ready",
    "preliminary_confirmed_at": null,
    "preliminary_confirmed_category": null
  }
  ```
- **Errors:** `401`, `403`/`404` from project access gate, `404 Project not found`, `500`.

### POST `/api/projects/[id]/confirm`
- **Auth:** project owner only.
- **Request body:**
  ```json
  { "confirmed": true, "confirmed_category": "<must match project category>" }
  ```
- **Behaviour:** requires project status `preliminary_ready`; requires linked `preliminary_assessment_id`; validates explicit `confirmed === true`; validates category via `isCategoryConfirmationMatch`; calls RPC `confirm_project_for_feasibility(p_project_id, p_confirmed_category)`; on new confirmation ensures/links/confirms the B4 attempt and starts `runDataCollection(id, user.id, { attemptId })`.
- **Response 200:**
  ```json
  {
    "message": "Preliminary assessment confirmed. Detailed feasibility analysis has started.",
    "confirmed": true,
    "confirmed_category": "Retail & General Store",
    "project": { "...refreshed project..." },
    "report_id": "<uuid|null>",
    "attempt_id": "<uuid|null>",
    "attempt": {
      "id": "...", "attempt_number": 1, "status": "submitted",
      "category": "...", "preliminary_assessment_id": "...",
      "confirmed_category": "..."
    },
    "collection": { "...runDataCollection result..." }
  }
  ```
  If already submitted: `already_submitted: true`, no duplicate collection run.
- **Errors:**
  - `400` missing/malformed body, `confirmed !== true`, missing `confirmed_category`, category mismatch (`expected_category` included), or RPC client-side validation message.
  - `401` unauthorized.
  - `403` `Access denied: You do not own this project`.
  - `404 Project not found`.
  - `409` project not in `preliminary_ready` ("A preliminary feasibility assessment must be generated before confirming..."), or no linked preliminary ("No preliminary assessment is linked to this project.").
  - `500`.

---

## 3. Feasibility attempts endpoints

### GET `/api/projects/[id]/attempts`
- **Auth:** owner or admin (`requireProjectAccess`).
- **Response 200:**
  ```json
  {
    "project_id": "<uuid>",
    "attempts": [ { "...feasibility_attempts row..." } ],
    "count": 2,
    "unavailable": false
  }
  ```
  Ordered newest first (`attempt_number desc`). `unavailable: true` if the B4 migration is absent (empty list, HTTP 200 for read).
- **Errors:** `401`, access-gate `403`/`404`, `500`.

### POST `/api/projects/[id]/attempts`
- **Auth:** owner only.
- **Request body:** optional JSON object. May include immutable input overrides either at top level or under `inputs`/`overrides`, and optional `retry_of_attempt_id` (string). Non-object JSON → `400`.
- **Behaviour:** calls `createAttempt` → `create_feasibility_attempt` RPC (atomic monotonic `attempt_number`, immutable input snapshot captured from project + overrides). Unlimited attempts; history never overwritten.
- **Response 201:**
  ```json
  {
    "message": "Feasibility attempt created. Generate the preliminary assessment before confirmation.",
    "attempt": { "id": "...", "attempt_number": 2, "status": "draft", "...": "..." }
  }
  ```
- **Errors:**
  - `400 Request body must be a JSON object.` or validation message from service.
  - `401`, `403 Access denied: only the project owner can create feasibility attempts.`, `404 Project not found`.
  - `503 { "error": "Feasibility attempts are not available on this deployment.", "unavailable": true }`.
  - `500`.

### GET `/api/projects/[id]/attempts/[attemptId]`
- **Auth:** owner or admin.
- **Response 200:**
  ```json
  {
    "project_id": "<uuid>",
    "attempt": { "...feasibility_attempts row..." },
    "resources": {
      "preliminary": { "...or null..." },
      "aggregation_snapshot": { "...or null..." },
      "collection_run": { "...or null..." },
      "processing_run": { "...or null..." },
      "feasibility_report": { "...or null..." },
      "advisory_report": { "...or null..." }
    },
    "disclosures": {
      "freshness": {},
      "missing_data": [],
      "stale": false,
      "provenance": {},
      "snapshot_validation_status": "valid",
      "snapshot_expires_at": "<iso|null>"
    }
  }
  ```
- **Errors:** `401`, access gate, `404` attempt not found, `503 unavailable: true`, `500`.

### POST `/api/projects/[id]/attempts/[attemptId]/preliminary`
- **Auth:** project owner only (`403 Access denied: only the project owner can generate attempt assessments.`).
- **Behaviour:**
  - Idempotent if `attempt.preliminary_assessment_id` already exists → `200` with `already_preliminary: true`, existing preliminary, `collection_started: false`.
  - Rejects `failed` attempts (`409 Failed feasibility attempts are immutable; create a new attempt to retry.`) and already `submitted`/`analyzing`/`completed` attempts (`409 This feasibility attempt has already been confirmed and submitted.`).
  - Validates the attempt's immutable inputs via `validateCompleteProject`, Pakistan bounds, non-empty city, country Pakistan, radius 5–15 km, budget 10,000–50,000,000 PKR.
  - Generates deterministic preliminary (`buildPreliminaryAssessment`), inserts a new `preliminary_assessments` row linked via `attempt_id`, links the attempt (write-once), and syncs the project container only while `draft`/`preliminary_ready` (never overwrites a confirmed/submitted project).
- **Response 200:**
  ```json
  {
    "message": "Preliminary feasibility assessment generated (PRELIMINARY). Review it and explicitly confirm the business category before Smart Data Aggregation starts.",
    "stage": "preliminary",
    "status": "preliminary_ready",
    "preliminary_assessment_id": "<uuid>",
    "preliminary": { "...preliminary_assessments row..." },
    "attempt": { "...updated attempt..." },
    "already_preliminary": false,
    "collection_started": false
  }
  ```
- **Errors:** `400` validation messages with `details` where applicable; `401`; `403`; `404 Project not found` or attempt not found; `409` as above; `503 unavailable: true`; `500`.

### POST `/api/projects/[id]/attempts/[attemptId]/confirm`
- **Auth:** project owner only (`403 Access denied: only the project owner can confirm feasibility attempts.`).
- **Request body:**
  ```json
  { "confirmed": true, "confirmed_category": "<must match attempt.category>" }
  ```
- **Behaviour:**
  - Already `submitted`/`analyzing`/`completed` → `200` with `already_submitted: true`, `collection: null`.
  - `failed` → `409 Failed feasibility attempts cannot be confirmed; create a new attempt.`
  - Requires `confirmed === true`, non-empty `confirmed_category`, `isCategoryConfirmationMatch(attempt.category, confirmed_category)`, and `attempt.preliminary_assessment_id`.
  - Calls `confirm_feasibility_attempt` RPC (atomic DB gate) then `runDataCollection(id, user.id, { attemptId })`. If collection throws, attempt is marked `failed` and response includes failed collection info.
- **Response 200:**
  ```json
  {
    "message": "Attempt preliminary assessment confirmed. Detailed feasibility analysis has started.",
    "confirmed": true,
    "confirmed_category": "...",
    "project": { "...project..." },
    "attempt": { "...confirmed attempt..." },
    "attempt_id": "<uuid>",
    "collection": { "...runDataCollection result or null..." }
  }
  ```
- **Errors:** `400` explicit confirmation/category errors; `401`; `403`; `404`; `409` failed attempt / missing preliminary; `503 unavailable: true`; `500`.

### GET `/api/projects/[id]/attempts/compare`
- **Query:** `ids=a,b[,c,d,e]` (alias `attempt_ids` accepted; comma-separated).
- **Auth:** owner or admin.
- **Validation:** must select between 2 and 5 attempts → otherwise `400 { "error": "Select between 2 and 5 attempts to compare." }`.
- **Response 200:**
  ```json
  {
    "project_id": "<uuid>",
    "comparison": {
      "attempts": [ { "id": "...", "attempt_number": 2, "values": {} } ],
      "fields": [ { "field": "category", "differs": true } ],
      "...": "..."
    }
  }
  ```
  Comparison fields include immutable inputs (`category`, `idea_description`, `target_location`, `city`, etc.), status, scores, `report_version` and `snapshot_freshness`. No mutation.
- **Errors:** `400` invalid selection or attempts not in project (service status), `401`, access gate, `503 unavailable: true`, `500`.

---

## 4. Reports export

### GET `/api/projects/[id]/reports/export`
- **Query parameters:**
  - `kind` (required): `preliminary` | `detailed`.
  - `format` (required): `json` | `csv` | `print`.
  - `attempt_id` (optional): matches `^[A-Za-z0-9_-]{1,128}$`; selects that attempt's linked preliminary/detailed report.
- **Auth:** owner or admin (`requireProjectAccess`).
- **Behaviour:** strictly read-only; uses the user-scoped Supabase client (no service role). Never writes.
  - Preliminary report resolves the attempt's preliminary row (or project's latest preliminary). Missing → `404 No preliminary assessment is available for this project yet.`
  - Detailed report resolves the attempt's `project_feasibility_runs` row or latest completed run with `scoring_mode` in `('provisional_mcda','unavailable')`. Supervised-model rows are refused with `409` (`SUPERVISED_EXPORT_BLOCK_MESSAGE`). Missing → `404 No detailed feasibility report is available for this project yet.`
  - Builds document (`report-export-v1`, `PRELIMINARY`/`DETAILED` label, disclaimers, missing-data/freshness disclosures, attempt/provenance summary) and serializes to JSON, flattened CSV (depth-limited), or print-ready HTML.
- **Response 200 headers:**
  - `Cache-Control: no-store`
  - `Content-Type`: `application/json; charset=utf-8` / `text/csv; charset=utf-8` / `text/html; charset=utf-8`
  - `Content-Disposition`: `attachment` (json/csv) or `inline` (print) with generated filename including project title, kind, attempt number and extension
  - `X-Content-Type-Options: nosniff`
- **Errors:** `400` missing/invalid `kind`/`format`/`attempt_id`; `401`; access gate; `404` project/attempt/preliminary/detailed report not found; `409` supervised export blocked; `500`; `503 unavailable: true` when `attempt_id` is provided but B4 is not migrated.

---

## 5. Dashboard and admin

### GET `/api/dashboard/metrics`
- **Auth:** any authenticated user.
- **Scope:**
  - Admin (`profiles.role === 'admin'`): all projects and all attempts; `scope: 'admin'`.
  - Non-admin: `projects.owner_id = user.id` and `feasibility_attempts.owner_id = user.id`; `scope: 'owner'`.
- **Response 200:** `{ "data": DashboardMetrics }` with `Cache-Control: no-store`. Includes totals, per-project summaries, per-attempt summaries, disclosures (including `attempts_unavailable` when the B4 table is missing and a graceful degradation message).
- **Errors:** `401`, `500` (with `no-store`).

### GET `/api/admin/feasibility`
- **Auth:** authenticated **and** server-side `profiles.role === 'admin'`. Non-admin → `403 { "error": "Forbidden" }`. No service-role client.
- **Behaviour:** queries up to 500 projects and 500 attempts in parallel (`Promise.all`); missing B4 table degrades with `attemptsUnavailable: true`; sets `sampled: true` if either result reaches the 500 limit.
- **Response 200:** `{ "data": AdminInspection }` (`projects`, `attempts`, `totals`, `disclosures`, `sampled`) with `Cache-Control: no-store`.
- **Errors:** `401`, `403`, `500`.

---

## 6. Storefront resolution (BR-03)

### GET `/api/projects/[id]/store`
- **Auth:** authenticated; delegating to `resolveProjectStore(supabase, projectId, userId, isAdmin)`.
- **Response 200:** `{ "store": { "...store row..." }, "is_new": false }` — reuses the project-linked storefront (provisioning it when eligible and none exists).
- **Errors:**
  - `401 Unauthorized`.
  - `403 Forbidden: You do not own this project`.
  - `404 Project not found`.
  - `409` cases:
    - Project is `draft`/`preliminary_ready`: `Storefront cannot be provisioned until the project has been confirmed and submitted...`
    - Owner already has a storefront on another project: message includes `Only one independent storefront per entrepreneur is allowed` (plus existing store reference details in the service result).
    - Owner has legacy duplicate storefronts: `Multiple storefronts already exist for this owner. Manual resolution is required...` (no auto-selection/deletion/merge).
  - `500` other errors.

---

## 7. Error code conventions

| Status | Meaning |
| --- | --- |
| `400` | Malformed JSON, missing required fields, explicit confirmation/category mismatch, invalid query parameters, validation errors on attempt inputs. |
| `401` | No valid Supabase session. |
| `403` | Authenticated but not permitted (foreign project/attempt, admin-only route, owner-only mutation). |
| `404` | Project/attempt/report/artefact not found (also used for foreign products in module 8 routes to avoid resource disclosure). |
| `409` | Business-state conflict (preliminary not generated, already confirmed or failed attempt, duplicate storefront, ineligible project status, supervised export blocked). |
| `429` | Rate limit exceeded (guest orders / guest order lookup) with `Retry-After`. |
| `500` | Unexpected server/database error. |
| `503` | Deployment lacks the B4 attempts migration (`unavailable: true`) or DB RPC unavailable. |
