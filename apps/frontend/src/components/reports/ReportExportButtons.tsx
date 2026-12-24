'use client';

import React, { useState } from 'react';
import {
  downloadReportExport,
  type ReportExportFormat,
  type ReportExportKind,
} from '@/lib/reports/download';

interface ReportExportButtonsProps {
  projectId: string;
  attemptId?: string | null;
  available?: { preliminary?: boolean; detailed?: boolean };
  compact?: boolean;
}

interface ExportOption {
  format: ReportExportFormat;
  label: string;
}

const FORMAT_OPTIONS: ExportOption[] = [
  { format: 'json', label: 'JSON' },
  { format: 'csv', label: 'CSV' },
  { format: 'print', label: 'Print-ready' },
];

export default function ReportExportButtons({
  projectId,
  attemptId = null,
  available = { preliminary: true, detailed: true },
  compact = false,
}: ReportExportButtonsProps) {
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const kinds: Array<{ kind: ReportExportKind; label: string }> = [];
  if (available.preliminary !== false) {
    kinds.push({ kind: 'preliminary', label: 'Preliminary report' });
  }
  if (available.detailed !== false) {
    kinds.push({ kind: 'detailed', label: 'Detailed report' });
  }

  if (kinds.length === 0) return null;

  const handleExport = async (kind: ReportExportKind, format: ReportExportFormat) => {
    const key = `${kind}:${format}`;
    setPending(key);
    setError(null);
    setMessage(null);
    try {
      const result = await downloadReportExport({ projectId, kind, format, attemptId });
      setMessage(
        result.openedPrintPreview
          ? `Opened print-ready preview for ${result.filename}.`
          : `Downloaded ${result.filename}.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Report export failed.');
    } finally {
      setPending(null);
    }
  };

  return (
    <div
      className={
        compact
          ? 'flex flex-col gap-1.5'
          : 'rounded-2xl border border-[#2d3449] bg-[#131b2e] p-4 flex flex-col gap-3'
      }
      data-testid="report-export-buttons"
    >
      {!compact && (
        <div>
          <h3 className="text-[14px] font-bold text-[#dae2fd]">Reports &amp; Exports</h3>
          <p className="text-[11px] text-[#bbcabf] mt-0.5">
            Download immutable report artifacts with their freshness and missing-data disclosures.
            PRELIMINARY reports are never market-validated scores.
          </p>
        </div>
      )}

      {kinds.map(({ kind, label }) => (
        <div key={kind} className="flex flex-wrap items-center gap-1.5">
          <span
            className={`text-[10px] font-mono uppercase tracking-wider ${
              kind === 'preliminary' ? 'text-[#4cd7f6]' : 'text-[#4edea3]'
            } ${compact ? 'w-full' : 'min-w-[118px]'}`}
          >
            {label}
          </span>
          {FORMAT_OPTIONS.map(({ format, label: formatLabel }) => {
            const key = `${kind}:${format}`;
            const isPending = pending === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleExport(kind, format)}
                disabled={pending !== null}
                data-testid={`report-export-${kind}-${format}`}
                className={`rounded-lg border border-[#2d3449] bg-[#171f33] hover:bg-[#222a3d] hover:border-[#4edea3]/40 text-[#dae2fd] font-semibold transition-colors disabled:opacity-50 ${
                  compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
                }`}
              >
                {isPending ? 'Preparing…' : formatLabel}
              </button>
            );
          })}
        </div>
      ))}

      {message && (
        <p className="text-[11px] text-[#4edea3]" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="text-[11px] text-[#ffb4ab]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
