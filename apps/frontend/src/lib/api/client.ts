export type ApiErrorBody = { error?: string; details?: unknown; code?: string };
export class ApiError extends Error { status: number; body: ApiErrorBody | null; constructor(message: string, status: number, body: ApiErrorBody | null = null) { super(message); this.name = 'ApiError'; this.status = status; this.body = body; } }
const RAW_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
export const API_BASE_URL = RAW_BASE;
export function apiUrl(path: string): string { if (/^https?:\/\//i.test(path)) return path; const normalized = path.startsWith('/') ? path : `/${path}`; return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized; }
export async function getAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try { const { createClient } = await import('@/lib/supabase/client'); const supabase = createClient(); const { data } = await supabase.auth.getSession(); return data.session?.access_token ?? null; } catch { return null; }
}
export type ApiRequestOptions = RequestInit & { timeoutMs?: number; auth?: boolean; json?: unknown };
export async function apiRequest<T = unknown>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { timeoutMs = 30000, auth = true, json, headers, ...rest } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  if (rest.signal) { if (rest.signal.aborted) controller.abort(); else rest.signal.addEventListener('abort', () => controller.abort(), { once: true }); }
  try {
    const finalHeaders = new Headers(headers || {});
    if (json !== undefined && !finalHeaders.has('Content-Type')) finalHeaders.set('Content-Type', 'application/json');
    const isApi = path.startsWith('/api') || /^https?:\/\//i.test(path);
    if (auth && isApi) { const token = await getAccessToken(); if (token && !finalHeaders.has('Authorization')) finalHeaders.set('Authorization', `Bearer ${token}`); }
    const res = await fetch(apiUrl(path), { ...rest, headers: finalHeaders, body: json !== undefined ? JSON.stringify(json) : rest.body, signal: controller.signal, credentials: rest.credentials ?? 'include' });
    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await res.json().catch(() => null) : await res.text().catch(() => null);
    if (!res.ok) {
      const errBody = (body && typeof body === 'object') ? (body as ApiErrorBody) : null;
      const message = errBody?.error || `Request failed (${res.status})`;
      if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('app:auth-expired', { detail: { status: 401 } }));
      throw new ApiError(message, res.status, errBody);
    }
    return body as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') throw new ApiError('Request timed out. Please check your connection and try again.', 408, null);
    throw new ApiError(err instanceof Error ? err.message : 'Network request failed', 0, null);
  } finally { clearTimeout(timeout); }
}
export async function apiFetch(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { timeoutMs = 30000, auth = true, json, headers, ...rest } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  if (rest.signal) { if (rest.signal.aborted) controller.abort(); else rest.signal.addEventListener('abort', () => controller.abort(), { once: true }); }
  try {
    const finalHeaders = new Headers(headers || {});
    if (json !== undefined && !finalHeaders.has('Content-Type')) finalHeaders.set('Content-Type', 'application/json');
    const isApi = path.startsWith('/api') || /^https?:///i.test(path) || (API_BASE_URL && path.startsWith(API_BASE_URL));
    if (auth && isApi) { const token = await getAccessToken(); if (token && !finalHeaders.has('Authorization')) finalHeaders.set('Authorization', `Bearer ${token}`); }
    const res = await fetch(apiUrl(path), { ...rest, headers: finalHeaders, body: json !== undefined ? JSON.stringify(json) : rest.body, signal: controller.signal, credentials: rest.credentials ?? 'include' });
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('app:auth-expired', { detail: { status: 401 } }));
    }
    return res;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your connection and try again.', 408, null);
    }
    const isAbort = err instanceof Error && /abort/i.test(`${err.name} ${err.message}`);
    throw new ApiError(
      isAbort
        ? 'Request timed out. Please check your connection and try again.'
        : 'Network request failed. Please check your connection and try again.',
      isAbort ? 408 : 0,
      null
    );
  } finally { clearTimeout(timeout); }
}
export const api = {
  get: <T = unknown>(path: string, options?: ApiRequestOptions) => apiRequest<T>(path, { ...options, method: 'GET' }),
  post: <T = unknown>(path: string, json?: unknown, options?: ApiRequestOptions) => apiRequest<T>(path, { ...options, method: 'POST', json }),
  patch: <T = unknown>(path: string, json?: unknown, options?: ApiRequestOptions) => apiRequest<T>(path, { ...options, method: 'PATCH', json }),
  put: <T = unknown>(path: string, json?: unknown, options?: ApiRequestOptions) => apiRequest<T>(path, { ...options, method: 'PUT', json }),
  del: <T = unknown>(path: string, options?: ApiRequestOptions) => apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
