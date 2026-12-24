/**
 * Standalone E2E mock server (mocked test double).
 *
 * Serves the mock Supabase Auth/PostgREST endpoints and the mock application
 * `/api/**` endpoints on 127.0.0.1 so the Playwright journey can run without
 * external services. Test-only: never imported by application code.
 *
 * Routes:
 *   GET  /__mock/health  -> readiness probe
 *   POST /__mock/reset   -> clears all in-memory state
 *   *    /auth/v1/**     -> mock Supabase auth
 *   *    /rest/v1/**     -> mock PostgREST (profiles)
 *   *    /api/**         -> mock application API
 */
import http from 'node:http';
import { applyCors, sendJson, sendNoContent } from './mock-http.mjs';
import { MOCK_LABEL } from './mock-builders.mjs';
import { resetState } from './mock-state.mjs';
import { handleAuth, handlePostgrest } from './mock-supabase.mjs';
import { handleApi } from './mock-api.mjs';

const PORT = Number(process.env.E2E_MOCK_PORT || 3999);
const HOST = '127.0.0.1';

const server = http.createServer(async (req, res) => {
  applyCors(req, res);
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    sendNoContent(res);
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  try {
    if (url.pathname === '/__mock/health') {
      sendJson(res, 200, { ok: true, mock: true, mock_label: MOCK_LABEL });
      return;
    }

    if (url.pathname === '/__mock/reset' && method === 'POST') {
      resetState();
      sendJson(res, 200, { ok: true, reset: true, mock: true, mock_label: MOCK_LABEL });
      return;
    }

    if (url.pathname.startsWith('/auth/v1')) {
      await handleAuth(req, res, url);
      return;
    }

    if (url.pathname.startsWith('/rest/v1')) {
      await handlePostgrest(req, res, url);
      return;
    }

    if (url.pathname.startsWith('/api')) {
      await handleApi(req, res, url);
      return;
    }

    sendJson(res, 404, {
      error: 'Mock route not found.',
      method,
      path: url.pathname,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, {
        error: 'Mock server error.',
        detail: err instanceof Error ? err.message : String(err),
        mock: true,
      });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`E2E mock server listening on http://${HOST}:${PORT} (mocked test double)`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
