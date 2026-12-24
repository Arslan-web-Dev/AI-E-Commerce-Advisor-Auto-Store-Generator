'use client';

import { apiFetch, ApiError } from '@/lib/api/client';

export type ReportExportKind = 'preliminary' | 'detailed';
export type ReportExportFormat = 'json' | 'csv' | 'print';

export interface ReportExportRequest {
  projectId: string;
  kind: ReportExportKind;
  format: ReportExportFormat;
  attemptId?: string | null;
}

export interface ReportExportResult {
  filename: string;
  openedPrintPreview: boolean;
}

/** Build the authenticated report export URL for the given project/attempt. */
export function buildReportExportUrl(request: ReportExportRequest): string {
  const params = new URLSearchParams({ kind: request.kind, format: request.format });
  if (request.attemptId) params.set('attempt_id', request.attemptId);
  return `/api/projects/${encodeURIComponent(request.projectId)}/reports/export?${params.toString()}`;
}

/** Parse `Content-Disposition` (RFC 5987 or quoted filename) with a fallback. */
export function parseDownloadFilename(
  contentDisposition: string | null | undefined,
  fallback: string
): string {
  if (!contentDisposition) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // Fall through to the quoted filename form.
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(contentDisposition);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();
  const bareMatch = /filename=([^;]+)/i.exec(contentDisposition);
  if (bareMatch?.[1]) return bareMatch[1].trim().replace(/^"|"$/g, '');
  return fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openReportPrintPreview(blob: Blob, filename: string): boolean {
  if (typeof window === 'undefined') return false;
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, '_blank');
  if (!opened) {
    URL.revokeObjectURL(url);
    triggerBlobDownload(blob, filename);
    return false;
  }
  try {
    opened.opener = null;
  } catch {
    // Cross-origin opener hardening is best-effort.
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

async function readExportError(res: Response): Promise<string> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return body.error;
  }
  return `Report export failed (${res.status}).`;
}

/**
 * Fetch an authenticated report export and trigger a browser download (or
 * print-ready preview tab for the `print` format). The bearer token comes from
 * `apiFetch`, so exports work without exposing a public URL.
 */
export async function downloadReportExport(
  request: ReportExportRequest
): Promise<ReportExportResult> {
  const res = await apiFetch(buildReportExportUrl(request), { method: 'GET', auth: true });
  if (!res.ok) {
    const message = await readExportError(res);
    throw new ApiError(message, res.status, null);
  }
  const blob = await res.blob();
  const fallback = `report.${request.format === 'print' ? 'html' : request.format}`;
  const filename = parseDownloadFilename(res.headers.get('content-disposition'), fallback);

  if (request.format === 'print') {
    const openedPrintPreview = openReportPrintPreview(blob, filename);
    return { filename, openedPrintPreview };
  }
  triggerBlobDownload(blob, filename);
  return { filename, openedPrintPreview: false };
}
