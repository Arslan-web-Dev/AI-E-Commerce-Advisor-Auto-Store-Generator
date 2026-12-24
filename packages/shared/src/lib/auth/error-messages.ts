/**
 * Auth callback redirects carry stable application codes instead of provider
 * error text. Unknown or legacy values never reach the UI verbatim.
 */
const AUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Sign-in was cancelled. You can try again whenever you are ready.',
  auth_exchange_failed: 'Sign-in could not be completed. Please try again.',
  oauth_failed: 'Sign-in could not be completed. Please try again.',
};

export function resolveAuthErrorMessage(code: string | null | undefined): string {
  const normalized = typeof code === 'string' ? code.trim().toLowerCase() : '';
  if (!normalized) return '';
  return AUTH_ERROR_MESSAGES[normalized] ?? 'Sign-in could not be completed. Please try again.';
}
