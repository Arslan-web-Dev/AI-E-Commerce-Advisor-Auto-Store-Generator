# Feasibility Attempts, Reports, History and Dashboard — Architecture

**Scope:** Stage B/C additions to the AI Business Feasibility Advisor (preliminary gate, one storefront per owner, aggregation snapshots, `feasibility_attempts`, reports/history/dashboard, hardening).
**Status:** Implemented locally. Migrations prepared but **not applied**. Existing Module 8 (storefront, SEO, administration) and Module 9 (analytics) are preserved without renumbering.

---

## 1. System overview

```mermaid
flowchart LR
    subgraph Browser["Entrepreneur / Admin browser"]
        UI_Dash["/dashboard<br/>Entrepreneur dashboard"]
        UI_Wiz["/wizard + project pages<br/>Preliminary panel"]
        UI_Att["/projects/[id]/attempts<br/>History + detail"]
        UI_Rep["Report export controls<br/>JSON / CSV / Print"]
        UI_Admin["/admin/feasibility<br/>Admin inspection"]
        UI_Store["Existing Module 8 storefront<br/>SEO + store management"]
    end

    subgraph Frontend["apps/frontend (Next.js 16 App Router)"]
        MW["middleware: auth + role + redirects"]
        Shared["@shared/lib/**<br/>(packages/shared)"]
    end

    subgraph Backend["apps/backend (Next.js route handlers)"]
        B1["/api/projects/[id]/preliminary<br/>/api/projects/[id]/confirm"]
        B2["/api/projects/[id]/store<br/>store-management/project-store.ts"]
        B3["collection / market-data / process / feasibility / advisory<br/>(snapshot-aware, attempt-aware)"]
        B4["/api/projects/[id]/attempts/**"]
        B5["/api/projects/[id]/reports/export<br/>/api/dashboard/metrics<br/>/api/admin/feasibility"]
        Libs["lib/feasibility/preliminary.ts<br/>lib/attempts/feasibility-attempt.ts<br/>lib/data-collection/snapshot.ts<br/>lib/reports/feasibility-reports.ts<br/>lib/reports/dashboard.ts"]
    end

    subgraph Supabase["Supabase (PostgreSQL + Auth)"]
        Auth["auth.users + profiles(role)"]
        P["projects"]
        PA["preliminary_assessments"]
        FA["feasibility_attempts"]
        AS["aggregation_snapshots"]
        Runs["project_collection_runs<br/>project_processing_runs<br/>project_feasibility_runs<br/>project_advisory_reports<br/>feasibility_reports"]
        Stores["stores (Module 8, unique owner_id)"]
        RPC["RPCs: submit_project_for_feasibility<br/>confirm_project_for_feasibility<br/>activate_aggregation_snapshot<br/>create_feasibility_attempt<br/>confirm_feasibility_attempt"]
    end

    subgraph External["External services (unchanged, mockable)"]
        Providers["Market data providers<br/>(competitors, regional, trends, costs)"]
        ML["ml-service (FastAPI)<br/>+ advisory AI gateway"]
    end

    subgraph E2E["tests/e2e (test-only)"]
        Mock["mock-server.mjs :3999<br/>labelled mock test double"]
        PW["Playwright journey.spec.ts"]
    end

    UI_Dash --> MW --> B5
    UI_Wiz --> MW --> B1
    UI_Att --> MW --> B4
    UI_Rep --> MW --> B5
    UI_Admin --> MW --> B5
    UI_Store --> MW --> B2
    Backend --> Shared
    Frontend --> Shared
    B1 --> Libs --> Supabase
    B4 --> Libs
    B5 --> Libs
    B3 --> Libs
    B1 --> Providers
    B3 --> Providers
    B3 --> ML
    B2 --> Stores
    PW --> Mock
    Mock -. replaces in E2E .-> Frontend
    Mock -. replaces in E2E .-> Backend
```

**Key architectural decisions**
1. `projects` remains the business-idea/project container. `feasibility_attempts` is a separate entity holding an immutable input snapshot and its own pipeline artefact links (BR-07).
2. Every feasibility pipeline stage (preliminary, collection run, snapshot, processing, detailed report, advisory) can be linked to an `attempt_id`; legacy rows remain valid with `attempt_id = null`.
3. Aggregation results are reusable via `aggregation_snapshots` (Option A) with explicit scope keys, 24 h TTL, validation statuses and freshness/provenance disclosures.
4. Storefront uniqueness is enforced at the database with a unique index on `stores(owner_id)` plus an insert-only eligibility trigger; application code maps conflicts to HTTP 409 and never auto-deletes/merges/selects existing stores.
5. Authorization is defence-in-depth: route-level checks (`requireProjectAccess` owner-or-admin for reads, owner-only for mutations) plus forced RLS on every new table.

---

## 2. Database ER diagram

```mermaid
erDiagram
    AUTH_USERS ||--o{ PROFILES : "id"
    AUTH_USERS ||--o{ PROJECTS : "owner_id"
    AUTH_USERS ||--o{ STORES : "owner_id"
    AUTH_USERS ||--o{ FEASIBILITY_ATTEMPTS : "owner_id"
    AUTH_USERS ||--o{ PRELIMINARY_ASSESSMENTS : "owner_id"
    AUTH_USERS ||--o{ AGGREGATION_SNAPSHOTS : "owner_id"

    PROJECTS ||--o{ PRELIMINARY_ASSESSMENTS : "project_id"
    PROJECTS ||--o{ FEASIBILITY_ATTEMPTS : "project_id"
    PROJECTS ||--o{ AGGREGATION_SNAPSHOTS : "project_id"
    PROJECTS ||--o{ PROJECT_COLLECTION_RUNS : "project_id"
    PROJECTS ||--o{ PROJECT_PROCESSING_RUNS : "project_id"
    PROJECTS ||--o{ PROJECT_FEASIBILITY_RUNS : "project_id"
    PROJECTS ||--o{ PROJECT_ADVISORY_REPORTS : "project_id"
    PROJECTS ||--o| STORES : "project_id (unique)"

    FEASIBILITY_ATTEMPTS ||--o| PRELIMINARY_ASSESSMENTS : "preliminary_assessment_id"
    FEASIBILITY_ATTEMPTS ||--o| PROJECT_COLLECTION_RUNS : "aggregation_run_id"
    FEASIBILITY_ATTEMPTS ||--o| AGGREGATION_SNAPSHOTS : "aggregation_snapshot_id"
    FEASIBILITY_ATTEMPTS ||--o| PROJECT_PROCESSING_RUNS : "processing_run_id"
    FEASIBILITY_ATTEMPTS ||--o| PROJECT_FEASIBILITY_RUNS : "feasibility_report_id"
    FEASIBILITY_ATTEMPTS ||--o| PROJECT_ADVISORY_REPORTS : "advisory_report_id"
    FEASIBILITY_ATTEMPTS ||--o| FEASIBILITY_REPORTS : "legacy_report_id"

    PROJECT_COLLECTION_RUNS ||--o| AGGREGATION_SNAPSHOTS : "collection_run_id (unique)"
    AGGREGATION_SNAPSHOTS ||--o{ PROJECT_PROCESSING_RUNS : "aggregation_snapshot_id"
    AGGREGATION_SNAPSHOTS ||--o{ PROJECT_FEASIBILITY_RUNS : "aggregation_snapshot_id"
    PROJECT_FEASIBILITY_RUNS ||--o{ PROJECT_ADVISORY_REPORTS : "feasibility_run_id"

    PROJECTS {
        uuid id PK
        uuid owner_id FK
        text title
        text category
        text status "draft|preliminary_ready|submitted|analyzing|completed|failed"
        uuid preliminary_assessment_id FK
        timestamptz preliminary_confirmed_at
        uuid preliminary_confirmed_by
        text preliminary_confirmed_category
        uuid report_id
    }
    PRELIMINARY_ASSESSMENTS {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        uuid attempt_id FK
        text assessment_version "preliminary-v1"
        text label "PRELIMINARY"
        numeric score "0..100"
        text score_kind "preliminary_input_readiness"
        jsonb verified_information
        jsonb missing_information
        jsonb user_assumptions
        jsonb deterministic_estimates
        jsonb preliminary_risks
        jsonb limitations
        jsonb provenance
        timestamptz created_at
    }
    FEASIBILITY_ATTEMPTS {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        int attempt_number "unique per project"
        text status "draft|preliminary_ready|submitted|analyzing|completed|failed"
        text analysis_version "attempt-v1"
        jsonb inputs "immutable"
        uuid preliminary_assessment_id FK
        uuid aggregation_run_id FK
        uuid aggregation_snapshot_id FK
        uuid processing_run_id FK
        uuid feasibility_report_id FK
        uuid advisory_report_id FK
        text confirmed_category
        timestamptz confirmed_at
        timestamptz completed_at
        text failure_reason
    }
    AGGREGATION_SNAPSHOTS {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        uuid attempt_id FK
        uuid collection_run_id FK
        text status "staged|active|superseded|failed"
        text validation_status "pending|valid|partial|empty|invalid"
        text scope_key
        text category
        text city
        numeric radius_km
        jsonb counts
        jsonb freshness_summary
        jsonb missing_data
        boolean has_stale_data
        timestamptz activated_at
        timestamptz expires_at
    }
    PROJECT_COLLECTION_RUNS {
        uuid id PK
        uuid project_id FK
        uuid attempt_id FK
        text status
        text failure_reason
        text aggregation_snapshot_id
    }
    PROJECT_PROCESSING_RUNS {
        uuid id PK
        uuid project_id FK
        uuid attempt_id FK
        uuid aggregation_snapshot_id FK
    }
    PROJECT_FEASIBILITY_RUNS {
        uuid id PK
        uuid project_id FK
        uuid attempt_id FK
        uuid aggregation_snapshot_id FK
        text status
        text scoring_mode "provisional_mcda|unavailable"
        int report_version
        jsonb report_metadata
    }
    PROJECT_ADVISORY_REPORTS {
        uuid id PK
        uuid project_id FK
        uuid attempt_id FK
        uuid feasibility_run_id FK
    }
    STORES {
        uuid id PK
        uuid owner_id FK "UNIQUE uq_stores_owner_id_one_storefront"
        uuid project_id FK
    }
```

**Data invariants**
- `feasibility_attempts (project_id, attempt_number)` is unique; numbering is monotonic and assigned under a project row lock by `create_feasibility_attempt`.
- At most one `active` snapshot per project (`uq_aggregation_snapshots_active_project`); one snapshot per collection run (`uq_aggregation_snapshots_run`).
- Attempt identity/input snapshot/links/results are immutable after creation (trigger `enforce_feasibility_attempt_immutability`); retries create new attempts.
- `stores(owner_id)` is unique; one project maps to at most one storefront.
- No DELETE policies on `preliminary_assessments`, `aggregation_snapshots`, `feasibility_attempts`.

---

## 3. Attempt lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: create_feasibility_attempt<br/>(immutable inputs captured)
    draft --> preliminary_ready: preliminary assessment generated<br/>(attempt /preliminary)
    preliminary_ready --> draft: regenerate preliminary (link write-once,<br/>new assessment history row)
    preliminary_ready --> submitted: explicit confirm<br/>(confirmed:true + matching category)
    draft --> submitted: project-level confirm path<br/>(confirm_project_for_feasibility)
    submitted --> analyzing: Smart Data Aggregation + processing +<br/>feasibility pipeline running
    analyzing --> completed: detailed report + advisory linked
    submitted --> failed: pipeline error
    analyzing --> failed: pipeline error
    draft --> failed: pipeline/validation failure
    preliminary_ready --> failed: pipeline error
    failed --> [*]: immutable; retry creates a new attempt
    completed --> completed: advisory metadata/version refs may be appended only
```

**Rules**
- Allowed transitions are enforced both in `canTransitionAttemptStatus` and by the DB immutability trigger: `draft → preliminary_ready|submitted|failed`, `preliminary_ready → submitted|failed`, `submitted → analyzing|completed|failed`, `analyzing → completed|failed`, `completed → completed` (append advisory metadata only), `failed → failed` (immutable).
- Unlimited attempts per project are supported; `retry_of_attempt_id` creates a new attempt and never overwrites history.
- Historical attempts and their linked reports remain readable at all times.
- Comparison endpoint (`GET /api/projects/[id]/attempts/compare?ids=`) compares 2–5 attempts across immutable inputs, status, scores, report version and snapshot freshness without mutation.
- If the B4 migration is not yet applied on a deployment, services return an explicit `unavailable` flag (HTTP 503) for attempt-specific routes; project-level confirm falls back to the pre-B4 flow.

---

## 4. Preliminary-to-detailed lifecycle

```mermaid
flowchart TD
    D["Project draft"] -->|"POST /api/projects/[id]/submit<br/>(or attempt /preliminary)"| PGen["Deterministic preliminary engine<br/>label PRELIMINARY<br/>score_kind preliminary_input_readiness"]
    PGen --> PReady["Project status: preliminary_ready<br/>Attempt status: preliminary_ready<br/>preliminary_assessments row (append-only)"]
    PReady --> Review["Owner reviews panel:<br/>verified info, missing info, assumptions,<br/>estimates, risks, limitations"]
    Review -->|"Owner edits inputs"| D
    Review -->|"POST /confirm with<br/>confirmed:true + confirmed_category<br/>matching project/attempt category"| Gate{"DB RPC gate:<br/>preliminary exists?<br/>category matches?<br/>confirmed?"}
    Gate -->|"No"| Err["400/409 error<br/>No aggregation started"]
    Gate -->|"Yes"| Conf["confirm_project_for_feasibility /<br/>confirm_feasibility_attempt<br/>confirmed_at recorded"]
    Conf --> Agg["Smart Data Aggregation starts<br/>(runDataCollection, attempt-scoped)"]
    Agg --> Snap["aggregation_snapshots staged → validate → activate"]
    Snap --> Proc["Processing run"]
    Proc --> Feas["Detailed feasibility run<br/>(report_version + snapshot link)"]
    Feas --> Adv["AI advisory report"]
    Adv --> Done["Attempt + project completed<br/>Reports/dashboard/history available"]
```

- The preliminary engine is deterministic and never calls market-data or ML providers.
- Preliminary assessments are immutable history rows; regenerating creates a new row rather than editing history.
- The confirmation gate exists in the API route **and** in the database RPC, so a direct RPC call without confirmation is rejected.
- Any edit while `preliminary_ready` resets the project/attempt back to draft (invalidating pending confirmation).

---

## 5. Aggregation snapshot and reuse strategy (Option A)

### 5.1 Scope and identity
- `buildAggregationScope` derives a deterministic `scope_key` from the business category plus target locality/coordinates/radius and relevant analysis parameters (competitors, regional stats, trends, costs domains).
- A snapshot stores the scope columns plus `scope` JSON and per-domain counts, freshness summary, missing data, validation errors/warnings and provenance summary.
- Domains: `competitors`, `regional_stats`, `trends`, `costs`; domain status: `ok | partial | missing | failed | unavailable`.

### 5.2 Validation and activation decision
`validateAggregationPayload` classifies a staged payload as `valid`, `partial`, `empty` or `invalid` (with `usable` flag, per-domain statuses, failure reason). `decideSnapshotActivation` then chooses:

| Staged payload | Previous active snapshot | Action |
| --- | --- | --- |
| `empty` / `invalid` (not usable) | exists | `preserve_previous` — previous active snapshot remains active and is disclosed |
| `empty` / `invalid` (not usable) | none | `fail` — capture fails explicitly (failure reason recorded) |
| `partial` (usable) | same `scope_key` | `preserve_previous` — incomplete refresh never replaces a same-scope active snapshot |
| `partial` (usable) | different scope or none | `activate` — new scope; prior snapshot (if any) marked `superseded` and preserved |
| `valid` | any | `activate` — `activate_aggregation_snapshot` RPC atomically supersedes the previous snapshot and activates the new one |

- Snapshot statuses: `staged → active → superseded`, or `staged → failed`.
- A staged snapshot that never activates is recorded with status/failure reason for auditability; rows are never deleted by application code.

### 5.3 Reuse rule (TTL)
`isSnapshotReusable(snapshot, scope_key, now)` returns true only when:
1. `status = 'active'`,
2. `scope_key` matches exactly,
3. `validation_status` is `valid` or `partial`, and
4. `expires_at` (or `activated_at + 24 h`) is in the future.

`AGGREGATION_SNAPSHOT_TTL_HOURS = 24`. On a reusable snapshot the orchestrator skips live provider collection and returns `snapshotReuseOutcome` with the snapshot's counts/provenance/freshness and explicit reuse disclosure (including stale warning if applicable). Otherwise it performs a fresh collection and goes through staged validation/activation as above.

### 5.4 Failed-refresh preservation and disclosures
- If a refresh fails or returns unusable/partial-same-scope data, the previous valid active snapshot is preserved and remains usable for processing until it expires; the failed attempt and reason are recorded (`failure_reason`, snapshot `status = failed` or preserved-previous reason).
- Every response/attempt/report includes freshness (`has_stale_data`, `expires_at`, snapshot validation status), missing-data lists, provenance and explicit disclosures.
- Detailed reports record the producing snapshot and report version; export documents include the snapshot/freshness/missing-data disclosures.

---

## 6. Storefront ownership restriction (BR-03)

```mermaid
flowchart TD
    Req["Owner requests storefront for project"] --> Resolve["resolveProjectStore / saveThemeConfiguration"]
    Resolve --> Status{"Project status in<br/>draft or preliminary_ready?"}
    Status -->|"Yes"| Block["409: confirm preliminary + submit first<br/>(DB trigger also blocks INSERT)"]
    Status -->|"No"| Existing{"Project already has store?"}
    Existing -->|"Yes"| Reuse["Return same store (is_new:false)"]
    Existing -->|"No"| OwnerHas{"Owner has store on<br/>another project?"}
    OwnerHas -->|"Yes"| Conflict["409 conflict + existing_store_id / existing_store_slug<br/>No auto-delete/merge/select"]
    OwnerHas -->|"No"| Insert["INSERT stores"]
    Insert --> Uniq{"Unique index<br/>uq_stores_owner_id_one_storefront"}
    Uniq -->|"23505 race"| Race["Reuse same-project winner or<br/>409 for owner race; retry slug candidate"]
    Uniq -->|"OK"| Created["Storefront provisioned<br/>Existing Module 8 management continues"]
    Legacy["Legacy duplicate owner rows"] --> Manual["409 requiring manual resolution<br/>(audit + approval-gated procedure)"]
```

- **Audit first:** `scripts/audit-storefront-ownership.mjs` and read-only `supabase/manual/b2_storefront_duplicate_audit.sql` report duplicates, orphans, owner mismatches and draft/preliminary-linked stores. The migration preflight fails closed if duplicates exist.
- **No automatic action:** no storefront is ever deleted, merged, reassigned or automatically selected.
- **Existing stores remain editable:** the eligibility trigger is `BEFORE INSERT` only, and the unique index applies to `stores.owner_id` only (projects and attempts are unconstrained).
- **Storefront provisioning is separate from feasibility:** a duplicate/absent storefront never blocks feasibility projects or attempts.
- Full audit and manual resolution procedure: `docs/storefront-ownership-audit-b2.md`.

---

## 7. Module 8 numbering conflict resolution and new Reports/History/Dashboard scope

**Conflict:** the new requirements describe "Reports, History and Entrepreneur Dashboard" alongside existing project modules. The repository already has:

- **Module 8 — Store Management / Storefront / SEO / Administration** (`docs/module-8-store-management.md`, `docs/module-8-implementation-audit.md`, Module 8 API routes under `/api/stores/**`, `/api/admin/stores/**`, `/api/storefront/**`).
- **Module 9 — Analytics** (`docs/module-9-analytics.md`).
- **Module 7 — Storefront Compiler / Theme Configurator**.

**Resolution (approved):**
1. Preserve the existing Module 8 storefront, SEO and administration functionality and keep its numbering and documentation intact. No existing route, page, table or doc was deleted or renumbered.
2. Document the new reports, history, dashboard and admin feasibility inspection scope separately as **"Stage B — Feasibility Reports, Attempt History and Entrepreneur Dashboard"** (rather than assigning a conflicting "Module 8" label). Its implementation surface is:
   - Pages: `/dashboard`, `/projects/[id]/attempts`, `/projects/[id]/attempts/[attemptId]`, `/admin/feasibility`.
   - APIs: `/api/dashboard/metrics`, `/api/projects/[id]/reports/export`, `/api/projects/[id]/attempts/**`, `/api/admin/feasibility`.
   - Libraries: `lib/reports/dashboard.ts`, `lib/reports/feasibility-reports.ts`, `lib/attempts/feasibility-attempt.ts`.
3. Storefront provisioning added for BR-03 lives at `/api/projects/[id]/store` and inside existing store-management libraries; it is an extension of existing Module 8 capabilities, not a replacement.
4. Module 8 admin routes and existing storefront pages remain preserved (existing tests such as `module7-theme-configurator`, `module8-*`, `task9*`, `task10*`, `task11*` still pass).

---

## 8. Security and authorization summary

See `docs/security/ATTEMPTS_REPORTS_AUTHORIZATION_RLS.md` for the complete matrix.

- Read routes for project/attempt/report resources: `requireProjectAccess` — project owner **or** admin.
- Mutating routes (confirm, create attempt, generate attempt preliminary, confirm attempt): **owner only**; admins may inspect but not mutate another owner's attempt.
- Admin inspection `/api/admin/feasibility`: authenticated + server-side `profiles.role === 'admin'` check; `403` otherwise; no service-role client.
- Dashboard metrics: authenticated; non-admin queries filter `owner_id = user.id` on both `projects` and `feasibility_attempts`.
- Export route: read-only, no DB writes, no service-role client; validates `kind`, `format`, `attempt_id`; blocks supervised-model rows.
- RLS forced on `preliminary_assessments`, `aggregation_snapshots`, `feasibility_attempts`, and `stores` uniqueness enforced by index/trigger. No DELETE policies on immutable history tables.
- Rate limiting on guest orders (`10/min/IP/store slug`, 429 + `Retry-After`) and guest order lookup (`30/min/IP`).

---

## 9. E2E test architecture (mock test double)

- `playwright.config.ts` starts two web servers: `node tests/e2e/mock-server.mjs` (port 3999) and `npm --prefix apps/frontend run dev` (port 3000) with `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_API_BASE_URL` pointed at the mock server.
- The mock server implements only the surface required by the journey (Supabase Auth + profiles projection, project/preliminary/attempt/collection/processing/feasibility/advisory/report/storefront APIs, dashboard, admin, rate-limit, error injection) and tags every response with `mock: true` and `E2E mock test double (mocked — not real market data)`.
- `tests/e2e/journey.spec.ts` runs the full mocked journey plus owner-isolation/error-retry and mobile-overflow tests. It is a verification aid, not a replacement for live integration/RLS tests.
- Test-only files are never imported by application code.

---

## 10. Known limitations

- Live PostgreSQL/Supabase migration execution, RLS integration tests and live duplicate audit have not been run; see Stage D verification report.
- Additional attempt creation is API-only (no dedicated UI button in the attempts history page).
- E2E uses a labelled mock test double; no real external provider or AI gateway calls are made.
- Snapshot reuse and attempt numbering concurrency are verified through logic/static tests and in-process fakes, not against a live Postgres concurrency test.
