'use client';

import React, { useState } from 'react';
import { apiFetch } from '@/lib/api/client';

export interface PreliminaryRisk {
  id: string;
  label: string;
  status: 'triggered' | 'not_triggered' | 'unavailable';
  severity: 'info' | 'warning' | 'high';
  message: string;
  provisional?: boolean;
  rule_version?: string;
}

export interface PreliminaryMetric {
  label: string;
  value: number | null;
  status: string;
  unit: string;
  formula: string;
  notes?: string[];
}

export interface PreliminaryRecord {
  id: string;
  project_id: string;
  assessment_version: string;
  engine_version: string;
  stage: 'preliminary';
  label: 'PRELIMINARY';
  score: number | string;
  score_kind: string;
  score_method: string;
  category_id: string | null;
  category_name: string | null;
  verified_information: string[];
  missing_information: string[];
  user_assumptions: string[];
  deterministic_estimates: {
    currency?: string;
    metrics?: Record<string, PreliminaryMetric>;
    calculation_status?: string;
    missing_inputs?: string[];
    invalid_inputs?: string[];
  };
  preliminary_risks: PreliminaryRisk[];
  limitations: string[];
  recommendations: string[];
  created_at?: string;
}

interface PreliminaryAssessmentPanelProps {
  projectId: string;
  project: {
    id: string;
    category: string;
    status: string;
    preliminary_confirmed_at?: string | null;
    preliminary_confirmed_category?: string | null;
  } | null;
  preliminary: PreliminaryRecord | null;
  onConfirmed?: () => void;
}

const SECTION_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--card)',
  border: '1px solid var(--border)',
  borderRadius: '1rem',
  padding: '1.25rem',
};

function ListSection({
  title,
  items,
  color,
  testId,
}: {
  title: string;
  items: string[];
  color: string;
  testId: string;
}) {
  if (!items || items.length === 0) {
    return (
      <div style={SECTION_STYLE} data-testid={testId}>
        <h3 style={{ fontSize: '0.85rem', fontWeight: 700, color, margin: '0 0 0.5rem' }}>{title}</h3>
        <p style={{ fontSize: '0.8rem', opacity: 0.6, margin: 0 }}>None reported.</p>
      </div>
    );
  }
  return (
    <div style={SECTION_STYLE} data-testid={testId}>
      <h3 style={{ fontSize: '0.85rem', fontWeight: 700, color, margin: '0 0 0.5rem' }}>{title}</h3>
      <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem', lineHeight: 1.55 }}>
        {items.map((item, index) => (
          <li key={`${testId}-${index}`} style={{ marginBottom: '0.3rem' }}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export default function PreliminaryAssessmentPanel({
  projectId,
  project,
  preliminary,
  onConfirmed,
}: PreliminaryAssessmentPanelProps) {
  const [confirmedCategory, setConfirmedCategory] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [confirmSuccess, setConfirmSuccess] = useState('');

  if (!preliminary) return null;

  const scoreNum = Number(preliminary.score);
  const displayScore = Number.isFinite(scoreNum) ? scoreNum : null;
  const isPreliminaryReady = project?.status === 'preliminary_ready';
  const isConfirmed = Boolean(project?.preliminary_confirmed_at);
  const metrics = preliminary.deterministic_estimates?.metrics ?? {};

  const handleConfirm = async () => {
    if (!project || !confirmedCategory) return;
    setConfirming(true);
    setConfirmError('');
    setConfirmSuccess('');
    try {
      const res = await apiFetch(`/api/projects/${projectId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, confirmed_category: project.category }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to confirm the preliminary assessment.');
      }
      setConfirmSuccess('Preliminary assessment confirmed. Detailed data aggregation has started.');
      onConfirmed?.();
    } catch (err: unknown) {
      setConfirmError(err instanceof Error ? err.message : 'Failed to confirm the preliminary assessment.');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <section
      data-testid="preliminary-assessment-panel"
      style={{
        backgroundColor: 'var(--surface-low)',
        border: '1px solid color-mix(in srgb, var(--info) 38%, transparent)',
        borderRadius: '1rem',
        padding: '1.5rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '1rem',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start' }}>
        <div>
          <span
            data-testid="preliminary-label"
            style={{
              display: 'inline-block',
              backgroundColor: 'color-mix(in srgb, var(--info) 13%, transparent)',
              color: 'var(--secondary)',
              border: '1px solid color-mix(in srgb, var(--info) 38%, transparent)',
              borderRadius: '999px',
              padding: '0.2rem 0.7rem',
              fontSize: '0.7rem',
              fontWeight: 800,
              letterSpacing: '0.08em',
            }}
          >
            {preliminary.label || 'PRELIMINARY'}
          </span>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0.5rem 0 0.25rem' }}>
            Preliminary Feasibility Assessment
          </h2>
          <p style={{ fontSize: '0.8rem', opacity: 0.75, margin: 0, maxWidth: '52rem' }}>
            Generated before Smart Data Aggregation. This is a preliminary assessment only — no competitor,
            rent, demand-trend, or cost-benchmark evidence has been collected yet, and no ML prediction is used.
          </p>
        </div>
        <div style={{ textAlign: 'center', backgroundColor: 'var(--surface-lowest)', border: '1px solid var(--border)', borderRadius: '0.75rem', padding: '0.9rem 1.25rem' }}>
          <div style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.65 }}>
            Preliminary Input Readiness
          </div>
          <div data-testid="preliminary-score" style={{ fontSize: '2rem', fontWeight: 900, color: 'var(--secondary)', lineHeight: 1.2 }}>
            {displayScore !== null ? `${Math.round(displayScore)}/100` : 'N/A'}
          </div>
          <div style={{ fontSize: '0.7rem', opacity: 0.7 }}>
            {preliminary.score_kind === 'preliminary_input_readiness'
              ? 'Not a market-validated feasibility score'
              : preliminary.score_kind}
          </div>
        </div>
      </div>

      <div
        style={{
          padding: '0.75rem 1rem',
          backgroundColor: 'color-mix(in srgb, var(--warning) 8%, transparent)',
          border: '1px solid color-mix(in srgb, var(--warning) 27%, transparent)',
          borderRadius: '0.5rem',
          fontSize: '0.78rem',
          color: 'var(--warning)',
          lineHeight: 1.5,
        }}
      >
        <strong>Preliminary only.</strong> The score above measures how complete and valid your supplied inputs are
        ({preliminary.score_method}). It is NOT a market-validated feasibility score. Detailed feasibility scoring
        starts only after you explicitly confirm this assessment and the business category below.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem' }}>
        <ListSection
          title="Verified available information (user-declared, validated)"
          items={preliminary.verified_information}
          color="var(--primary)"
          testId="preliminary-verified"
        />
        <ListSection
          title="Missing information"
          items={preliminary.missing_information}
          color="var(--destructive)"
          testId="preliminary-missing"
        />
        <ListSection
          title="User-provided assumptions"
          items={preliminary.user_assumptions}
          color="var(--foreground)"
          testId="preliminary-assumptions"
        />
        <ListSection
          title="Limitations"
          items={preliminary.limitations}
          color="var(--warning)"
          testId="preliminary-limitations"
        />
        <ListSection
          title="Recommendations"
          items={preliminary.recommendations}
          color="var(--secondary)"
          testId="preliminary-recommendations"
        />
      </div>

      {/* Deterministic financial estimates */}
      <div style={SECTION_STYLE} data-testid="preliminary-deterministic-estimates">
        <h3 style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--foreground)', margin: '0 0 0.5rem' }}>
          Deterministic financial estimates ({preliminary.deterministic_estimates?.currency ?? 'PKR'} ·{' '}
          {preliminary.engine_version})
        </h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
          {Object.entries(metrics).map(([key, metric]) => (
            <div key={key} style={{ backgroundColor: 'var(--surface-lowest)', border: '1px solid var(--border)', borderRadius: '0.5rem', padding: '0.6rem 0.75rem' }}>
              <div style={{ fontSize: '0.68rem', opacity: 0.65 }}>{metric.label || key}</div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700, color: metric.value === null ? 'var(--muted-foreground)' : 'var(--foreground)' }}>
                {metric.value === null || metric.value === undefined
                  ? 'N/A'
                  : `${Number(metric.value).toLocaleString('en-PK')}${metric.unit === 'percent' ? '%' : metric.unit === 'PKR' ? ' PKR' : ''}`}
              </div>
              <div style={{ fontSize: '0.65rem', opacity: 0.6 }}>{metric.status}</div>
            </div>
          ))}
        </div>
        <p style={{ fontSize: '0.72rem', opacity: 0.65, margin: '0.6rem 0 0' }}>
          Calculation status: <strong>{preliminary.deterministic_estimates?.calculation_status ?? 'incomplete'}</strong>.
          Missing inputs are never imputed; unavailable metrics are shown as N/A.
        </p>
      </div>

      {/* Preliminary risks */}
      <div style={SECTION_STYLE} data-testid="preliminary-risks">
        <h3 style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--destructive)', margin: '0 0 0.5rem' }}>
          Preliminary risks (rule-based, provisional)
        </h3>
        <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem', lineHeight: 1.55 }}>
          {(preliminary.preliminary_risks || []).map((risk) => (
            <li key={risk.id} style={{ marginBottom: '0.3rem' }}>
              <strong>{risk.label}</strong> [{risk.status}] — {risk.message}
            </li>
          ))}
        </ul>
      </div>

      {/* Confirmation action */}
      {isPreliminaryReady && !isConfirmed && project && (
        <div
          data-testid="preliminary-confirmation"
          style={{
            backgroundColor: 'var(--surface-lowest)',
            border: '1px solid color-mix(in srgb, var(--success) 38%, transparent)',
            borderRadius: '0.75rem',
            padding: '1rem 1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}
        >
          <h3 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--primary)', margin: 0 }}>
            Confirm to start detailed analysis
          </h3>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.8rem', cursor: 'pointer' }}>
            <input
              data-testid="preliminary-confirm-checkbox"
              type="checkbox"
              checked={confirmedCategory}
              onChange={(e) => setConfirmedCategory(e.target.checked)}
              style={{ marginTop: '0.15rem' }}
            />
            <span>
              I confirm the business category is{' '}
              <strong style={{ color: 'var(--primary)' }}>{project.category}</strong> and I have reviewed this
              PRELIMINARY assessment. I understand Smart Data Aggregation will start after confirmation.
            </span>
          </label>
          {confirmError && (
            <div data-testid="preliminary-confirm-error" style={{ color: 'var(--destructive)', fontSize: '0.8rem' }}>
              {confirmError}
            </div>
          )}
          {confirmSuccess && (
            <div data-testid="preliminary-confirm-success" style={{ color: 'var(--primary)', fontSize: '0.8rem' }}>
              {confirmSuccess}
            </div>
          )}
          <div>
            <button
              type="button"
              data-testid="preliminary-confirm-button"
              onClick={handleConfirm}
              disabled={!confirmedCategory || confirming}
              style={{
                backgroundColor: !confirmedCategory || confirming ? 'var(--border)' : 'var(--primary)',
                color: !confirmedCategory || confirming ? 'var(--muted-foreground)' : 'var(--background)',
                border: 'none',
                borderRadius: '0.5rem',
                padding: '0.6rem 1.1rem',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: !confirmedCategory || confirming ? 'not-allowed' : 'pointer',
              }}
            >
              {confirming ? 'Confirming & starting detailed analysis…' : 'Confirm & Start Detailed Analysis'}
            </button>
          </div>
        </div>
      )}

      {isConfirmed && (
        <div
          data-testid="preliminary-confirmed-badge"
          style={{
            padding: '0.75rem 1rem',
            backgroundColor: 'color-mix(in srgb, var(--success) 8%, transparent)',
            border: '1px solid color-mix(in srgb, var(--success) 27%, transparent)',
            borderRadius: '0.5rem',
            fontSize: '0.8rem',
            color: 'var(--primary)',
          }}
        >
          Preliminary assessment confirmed
          {project?.preliminary_confirmed_category ? ` for category: ${project.preliminary_confirmed_category}` : ''}. Detailed analysis is in progress.
        </div>
      )}
    </section>
  );
}
