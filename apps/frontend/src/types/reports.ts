/** Shared frontend types for Phase B5 dashboard, attempt history and report exports. */

export interface DashboardAttemptSummary {
  id: string;
  project_id: string;
  attempt_number: number | null;
  status: string;
  analysis_version: string | null;
  category: string | null;
  target_location: string | null;
  city: string | null;
  created_at: string | null;
  confirmed_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  report_version: number | null;
  preliminary_score: number | null;
  preliminary_label: string | null;
  detailed_score: number | null;
  classification: string | null;
  scoring_mode: string | null;
  risk_level: string | null;
  has_stale_data: boolean;
  missing_data_count: number;
  missing_data_items: string[];
  has_preliminary: boolean;
  has_detailed: boolean;
  has_advisory: boolean;
}

export interface DashboardProjectSummary {
  id: string;
  owner_id: string | null;
  title: string | null;
  category: string | null;
  custom_category: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
  submitted_at: string | null;
  attempt_count: number;
  latest_attempt: DashboardAttemptSummary | null;
  has_preliminary_report: boolean;
  has_detailed_report: boolean;
  has_advisory_report: boolean;
  has_stale_data: boolean;
  missing_data_count: number;
  needs_attention: boolean;
  attention_reasons: string[];
}

export interface DashboardTotals {
  projects: number;
  projects_by_status: Record<string, number>;
  attempts: number;
  attempts_by_status: Record<string, number>;
  projects_with_attempts: number;
  projects_without_attempts: number;
  projects_needing_attention: number;
  projects_awaiting_confirmation: number;
  projects_with_failed_attempts: number;
  projects_with_stale_data: number;
  projects_with_missing_data: number;
  stale_attempts: number;
  attempts_with_missing_data: number;
  unique_missing_data_items: number;
  preliminary_reports_available: number;
  detailed_reports_available: number;
  advisory_reports_available: number;
}

export interface DashboardDisclosures {
  attempts_unavailable: boolean;
  freshness_note: string;
  missing_data_note: string;
  scope_note: string;
  attempts_unavailable_note: string | null;
}

export interface DashboardMetrics {
  version: string;
  scope: 'owner' | 'admin';
  generated_at: string;
  attempts_unavailable: boolean;
  totals: DashboardTotals;
  projects: DashboardProjectSummary[];
  disclosures: DashboardDisclosures;
}

export interface AdminInspectionProject extends DashboardProjectSummary {
  attempts: DashboardAttemptSummary[];
}

export interface AdminInspection {
  version: string;
  scope: 'admin';
  generated_at: string;
  attempts_unavailable: boolean;
  sampled: boolean;
  totals: DashboardTotals;
  projects: AdminInspectionProject[];
  disclosures: DashboardDisclosures;
}

export interface AttemptRecord {
  id: string;
  project_id: string;
  owner_id?: string;
  attempt_number: number;
  status: string;
  analysis_version?: string | null;
  title?: string | null;
  category?: string | null;
  custom_category?: string | null;
  idea_description?: string | null;
  target_location?: string | null;
  city?: string | null;
  district?: string | null;
  region?: string | null;
  country?: string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  radius_km?: number | string | null;
  budget_amount?: number | string | null;
  budget_currency?: string | null;
  budget_pkr?: number | string | null;
  business_model?: string | null;
  business_scale?: string | null;
  storefront_footprint?: string | null;
  target_audience?: Record<string, unknown> | null;
  product_types?: string[] | null;
  inputs?: Record<string, unknown> | null;
  preliminary_assessment_id?: string | null;
  aggregation_run_id?: string | null;
  aggregation_snapshot_id?: string | null;
  processing_run_id?: string | null;
  feasibility_report_id?: string | null;
  advisory_report_id?: string | null;
  legacy_report_id?: string | null;
  report_version?: number | null;
  preliminary_result?: Record<string, unknown> | null;
  preliminary_label?: string | null;
  detailed_result?: Record<string, unknown> | null;
  preliminary_score?: number | null;
  detailed_score?: number | null;
  classification?: string | null;
  scoring_mode?: string | null;
  risk_level?: string | null;
  risks_and_recommendations?: Record<string, unknown> | null;
  report_version_refs?: Record<string, unknown> | null;
  provenance?: Record<string, unknown> | null;
  freshness?: Record<string, unknown> | null;
  missing_data?: unknown[] | null;
  failure_reason?: string | null;
  confirmed_category?: string | null;
  confirmed_at?: string | null;
  submitted_at?: string | null;
  completed_at?: string | null;
  failed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface AttemptDetailResources {
  preliminary: Record<string, unknown> | null;
  aggregation_snapshot: Record<string, unknown> | null;
  collection_run: Record<string, unknown> | null;
  processing_run: Record<string, unknown> | null;
  feasibility_report: Record<string, unknown> | null;
  advisory_report: Record<string, unknown> | null;
}

export interface AttemptDetailResponse {
  project_id: string;
  attempt: AttemptRecord;
  resources: AttemptDetailResources;
  disclosures: {
    freshness: Record<string, unknown>;
    missing_data: unknown[];
    stale: boolean;
    provenance: Record<string, unknown>;
    snapshot_validation_status: string | null;
    snapshot_expires_at: string | null;
  };
}

export interface AttemptComparisonRow {
  id: string;
  attempt_number: number;
  status: string;
  created_at: string | null;
  completed_at: string | null;
  links: Record<string, string | null>;
  values: Record<string, unknown>;
}

export interface AttemptComparison {
  attempt_count: number;
  attempts: AttemptComparisonRow[];
  fields: Array<{ field: string; differs: boolean }>;
  differing_fields: string[];
  generated_at: string;
}

export function formatAttentionReason(reason: string): string {
  switch (reason) {
    case 'no_attempt_linked':
      return 'No feasibility attempt linked';
    case 'awaiting_confirmation':
      return 'Awaiting category confirmation';
    case 'analysis_in_progress':
      return 'Analysis in progress';
    case 'failed_attempt':
      return 'Latest attempt failed';
    case 'draft_attempt':
      return 'Latest attempt is a draft';
    case 'detailed_report_missing':
      return 'Detailed report missing';
    case 'stale_snapshot':
      return 'Stale or incomplete snapshot';
    case 'missing_data':
      return 'Missing data reported';
    case 'project_failed':
      return 'Project analysis failed';
    default:
      return reason.replace(/_/g, ' ');
  }
}

export function attemptStatusClasses(status: string): string {
  switch (status) {
    case 'completed':
      return 'bg-[#10b981]/20 text-[#4edea3] border-[#4edea3]/30';
    case 'failed':
      return 'bg-[#93000a]/30 text-[#ffb4ab] border-[#ffb4ab]/30';
    case 'preliminary_ready':
      return 'bg-[#03b5d3]/20 text-[#4cd7f6] border-[#4cd7f6]/30';
    case 'submitted':
    case 'analyzing':
      return 'bg-[#d97706]/20 text-[#f59e0b] border-[#f59e0b]/30';
    default:
      return 'bg-[#222a3d] text-[#bbcabf] border-[#2d3449]';
  }
}
