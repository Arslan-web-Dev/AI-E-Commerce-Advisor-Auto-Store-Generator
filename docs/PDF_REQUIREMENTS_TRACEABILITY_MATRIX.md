# PDF Requirements Traceability Matrix (Production Evidence → Code)

**Sources (extracted with pypdf, 12 pages total):**
- `docs/test  docoment  pdfs/FeasibilityAdvisor _ Business Feasibility & E-Commerce Planning.pdf` — 8 pages, production Feasibility page (`/projects/ed6e576b-.../feasibility`), captured 12/25/2026 12:51 PM.
- `docs/test  docoment  pdfs/FeasibilityAdvisor _ Business Feasibility & E-Commerce Planning p2.pdf` — 4 pages, production Project Overview (`/projects/ed6e576b-...`), captured 12/25/2026 12:56 PM.
- Project in both printouts: "arslan shop", Grocery / General Stores [BIZ-001], Hussain Agahi & Cantt, Multan, Punjab, 30.1984, 71.4687, radius 10 km, budget PKR 4,999,999, hybrid, small, boutique.

**Finding categories (10):**
1. `IMPLEMENTED-VERIFIED` — code + automated test evidence.
2. `IMPLEMENTED-UNVERIFIED-RUNTIME` — code + static/unit evidence, no live browser/Supabase/provider run in this changeset.
3. `FIXED-THIS-CHANGESET` — observed missing/partial in PDF, implemented now in working tree.
4. `PARTIAL` — some required scope delivered, remainder explicitly listed.
5. `UI-ONLY-RISK` — label/section exists without real data backing (none accepted as complete).
6. `DATA-PROVENANCE` — honesty/provenance of stored evidence (N/A instead of imputed values).
7. `WORKFLOW-STATE` — state machine / readiness / confirmation gating.
8. `EXPORT-REPORT` — report artifacts, exports, history, versioning.
9. `GOVERNANCE-BLOCKED` — intentionally blocked by OI-6 / model governance.
10. `BLOCKED` — cannot be verified without production credentials, deployment, or explicit authorization.

| ID | PDF evidence (page) | Requirement / observed behavior | Category | Implementation & verification |
| --- | --- | --- | --- | --- |
| P1-01 | p1 | PRELIMINARY 60/100 with `preliminary_readiness_v1` method text; explicit "NOT a market-validated feasibility score" | WORKFLOW-STATE + IMPLEMENTED-VERIFIED | `apps/backend/src/lib/feasibility/preliminary.ts` (`PRELIMINARY_SCORE_KIND`, `PRELIMINARY_SCORE_METHOD`); `tests/phase-b1-preliminary.test.mjs` |
| P1-02 | p1–2 | Verified available information list (category registry, locality, city/district/region, Pakistan bounds, radius 5–15, budget range, model/scale, description) | IMPLEMENTED-VERIFIED | Preliminary assessment `verified_available_information`; confirmed in printout |
| P1-03 | p1–2, p4 | Missing information lists 14 itemized financial inputs (`security_advance_pkr` … `business_area_sqft`) | FIXED-THIS-CHANGESET | Both PDFs show all 14 missing because the wizard had no financial inputs. Wizard now captures, validates, persists, restores and autosaves all 14 keys (`FinancialInputsSection.tsx`, `lib/finance/financial-inputs.ts`, `lib/wizard/autosave.ts`, `types/project.ts`); `tests/financial-inputs-wizard.test.mjs` 6/6 |
| P1-04 | p4 | Explicit confirmation gate "Confirm & Start Detailed Analysis" before Smart Data Aggregation | WORKFLOW-STATE + IMPLEMENTED-VERIFIED | `POST /api/projects/[id]/confirm`; `tests/phase-b1-preliminary.test.mjs` |
| P1-05 | p2–4 | Deterministic financial metrics (initial investment, fixed cost, gross profit/margin, operating profit, ROI, break-even, cash runway) with `unavailable_missing_input` and "missing inputs are never imputed" | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | `apps/backend/src/lib/finance/engine.ts` (`financial-engine-v1`), `config/financial-risk-rules-v1.json`; `tests/phase3-financial-engine.test.mjs`; cash-flow projection added in financial specialist (`agents/financial-feasibility.ts`, hand-checked in `tests/multi-agent-advisory.test.mjs`) |
| P1-06 | p4 | Preliminary risks: 9 rule-based provisional indicators with triggered/unavailable status and reasons | IMPLEMENTED-VERIFIED | Risk engine + `tests/phase3-financial-engine.test.mjs`, `tests/module6-ai-advisory.test.mjs` |
| P1-07 | p4–5 | Report exports: PRELIMINARY/DETAILED as JSON, CSV, print-ready HTML with immutable inputs + freshness/missing-data disclosures | EXPORT-REPORT + PARTIAL | `reports/export/route.ts` supports json/csv/print only; PDF export not supported (documented, not promised). `tests/phase-b5-reports-dashboard.test.mjs` |
| P1-08 | p5 | Attempt History & Comparison link and immutable versioned report artifacts | EXPORT-REPORT + IMPLEMENTED-VERIFIED | `/projects/[id]/attempts`, `attempts/compare`, `attempts/[attemptId]`; `tests/phase-b5-reports-dashboard.test.mjs` |
| P1-09 | p5 | OI-6 / Limited Data Advisory: no supervised model served; provisional MCDA clearly labelled | GOVERNANCE-BLOCKED + IMPLEMENTED-VERIFIED | `lib/scoring/mcda.ts`, `lib/ml/model-activation.ts`, `lib/advisory/run-selection.ts` (`provisional_mcda` only); `tests/phase5-ml-reconciliation.test.mjs`, `ml-service/test_task12_1_governance.py`, `ml-service/test_phase4_ml_reconciliation.py` |
| P1-10 | p5 | Provenance block: report version, mode, risk band, model, thresholds, budget, geography, aggregation run/snapshot, validation, freshness | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | Feasibility page provenance panel; `tests/phase-b3-snapshots-versioned-reports.test.mjs`, `phase-b6-hardening.test.mjs` |
| P1-11 | p6 | Location & Competitor Radar with radius, markers, popups, OSM attribution; explicit empty state | IMPLEMENTED-UNVERIFIED-RUNTIME | `CompetitorMap.tsx`, `tests/module5-competition-visualization.test.mjs` (mocked); live browser not run |
| P1-12 | p6 | Rent vs monthly budget share using monthly-equivalent budget (budget ÷ 12), bands in `config/module5-visualization.json` | IMPLEMENTED-VERIFIED | `RentBudgetGauge`, `tests/module5-competition-visualization.test.mjs` |
| P1-13 | p7 | Market saturation: raw competitors/100k + presentation index, four labels, N/A without denominator | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | `SaturationMeter`, `feature-engineer.ts`, `tests/module5-competition-visualization.test.mjs` |
| P1-14 | p7 | 12-month search interest trend with provider/scope/provenance/freshness; no synthetic curve | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | `TrendChart`, `providers/trends/google-trends.ts`, `tests/module3-smart-aggregation.test.mjs`, `module5-competition-visualization.test.mjs` |
| P1-15 | p7 | Competitor table: search, category, distance, rating filters, pagination, safe CSV export | IMPLEMENTED-VERIFIED | `CompetitorTable`, `tests/module5-competition-visualization.test.mjs`, `module5-pagination-regression.test.mjs` |
| P1-16 | p8 | Engineered features (FR-4.1) shown with N/A for unavailable sources; collection/processing status disclosure | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | `feature-engineer.ts` (explicit nulls), `tests/module4-feature-engineering.test.mjs` |
| P1-17 | p8 | "View AI Advisory" navigation from report | IMPLEMENTED-VERIFIED | Advisory page + new `SpecialistAgentsPanel`; `tests/module6-ai-advisory.test.mjs`, `multi-agent-advisory.test.mjs` |
| P2-01 | p1 | Project overview identity: archetype, title, submitted timestamp, linked report ID, project ID, status banner | IMPLEMENTED-VERIFIED | `projects/[id]/page.tsx`; `tests/phase-b1-preliminary.test.mjs`, `phase-b5-reports-dashboard.test.mjs` |
| P2-02 | p1 | Navigation: View Feasibility, Attempt History & Reports, All Projects, Storefront Wizard, Manage Store, New Business Idea | IMPLEMENTED-VERIFIED | Same page; existing tests keep `/projects/${project.id}/attempts` and `Attempt History` |
| P2-03 | p2 | Operating Hub & Catchment, Capital Runway, Advanced Feasibility Parameters | IMPLEMENTED-VERIFIED | Same page |
| P2-04 | p2–3 | Module 3 panel: OSM competitors / regional estimates / trends / cost baseline with explicit Unavailable labels; Run Data Collection + Force Demo Mode disclosure | DATA-PROVENANCE + IMPLEMENTED-VERIFIED | `MarketDataPanel.tsx`, `lib/data-collection/orchestrator.ts`, `providers/*` (timeouts, cache, stale cache, demo flag only when forced); `tests/module3-smart-aggregation.test.mjs` |
| P2-05 | p3 | Module 4 panel: awaiting pipeline state, Run Feature Pipeline, no-snapshot message | IMPLEMENTED-VERIFIED | `FeatureQualityPanel.tsx`; `tests/module4-feature-engineering.test.mjs` |
| P2-06 | p1–4 | **Gap seen in PDF:** overview shows no preliminary readiness summary, no financial-input/missing summary, no Module 5 status, no AI advisory status, no recent attempts/reports, no next recommended action | FIXED-THIS-CHANGESET | Added `apps/frontend/src/components/projects/ProjectWorkflowStatusPanel.tsx` wired into `projects/[id]/page.tsx`; reads only stored ownership-protected APIs; `tests/project-overview-status.test.mjs` 10/10 |
| P2-07 | p1–4 | **Gap seen in PDF:** status only "Submitted • Ready for Feasibility Engine"; 10-stage stored workflow not surfaced | FIXED-THIS-CHANGESET | Next-action state logic in the panel (wizard → preliminary → collection → processing → feasibility → advisory → regenerate → attempts), honest unavailable list; static tests |
| P2-08 | p1–4 | **Gap seen in PDF:** no view of specialist analyst outputs (Part 9/10) | FIXED-THIS-CHANGESET | 3 deterministic evidence-bound analysts + parallel orchestrator (`lib/advisory/agents/*`, `generator.ts` `v2.1-module6`) and `SpecialistAgentsPanel` in advisory page; `tests/multi-agent-advisory.test.mjs` 13/13 |
| P2-09 | p2–3 | Module 5 status visibility on overview (provisional MCDA / OI-6) | FIXED-THIS-CHANGESET | Panel Module 5 card (score, classification, mode label, report version, risk, disclaimer) |
| P2-10 | PDF1 p1–8 | 22-section feasibility report redesign with all new sections and visualizations (Part 12) | PARTIAL | Current 818-line feasibility page covers preliminary, provenance, radar, economics, saturation, trend, competitor table, engineered features, exports; the full 22-section redesign is not implemented |
| P2-11 | PDF1 p5 | PDF report artifact (Part 13 "PDF if supported") | NOT IMPLEMENTED | Only JSON/CSV/print-ready HTML are supported; no server-side PDF renderer exists |
| P2-12 | PDF1 p1–8, PDF2 p1–4 | New changeset verified in the deployed production environment | BLOCKED | Nothing committed, pushed, deployed or migrated; awaits explicit authorization |

**Do-not-overstate rule applied:** rows marked `IMPLEMENTED-VERIFIED` rely on executed automated tests in this repository; `IMPLEMENTED-UNVERIFIED-RUNTIME` and `BLOCKED` rows are not claimed as live-verified. No row is marked complete merely because a UI label exists.
