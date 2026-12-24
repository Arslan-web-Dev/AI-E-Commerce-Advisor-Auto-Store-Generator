/**
 * Mock Supabase Auth + PostgREST endpoints (mocked test double).
 *
 * Implements only the surface the frontend needs during the mocked E2E journey:
 *   - POST /auth/v1/signup, POST /auth/v1/token, GET /auth/v1/user,
 *     POST /auth/v1/logout, PUT /auth/v1/user, GET /auth/v1/settings
 *   - GET /rest/v1/profiles (used by login + middleware role lookup)
 *
 * This file is test-only and never imported by application code.
 */
import { readJsonBody, sendJson, sendNoContent } from './mock-http.mjs';
import {
  bearerToken,
  createUser,
  findUserByEmail,
  issueSession,
  state,
  toAuthUser,
  toProfile,
} from './mock-state.mjs';

function authError(res, status, payload) {
  sendJson(res, status, {
    code: status,
    ...payload,
  });
}

function resolveTokenUser(req) {
  const token = bearerToken(req);
  if (!token) return { token: null, user: null };
  const userId = state.tokens.get(token);
  return { token, user: userId ? state.users.get(userId) || null : null };
}

function selectProjection(profile, select) {
  if (!select || select === '*') return profile;
  const fields = select
    .split(',')
    .map((field) => field.trim())
    .filter(Boolean);
  if (fields.length === 0 || fields.includes('*')) return profile;
  return Object.fromEntries(fields.map((field) => [field, profile[field] ?? null]));
}

export async function handleAuth(req, res, url) {
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/auth\/v1/, '') || '/';

  if (method === 'POST' && path === '/signup') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      authError(res, 400, {
        error_code: 'bad_request',
        msg: err instanceof Error ? err.message : 'Invalid request body.',
      });
      return;
    }

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !email.includes('@')) {
      authError(res, 422, { error_code: 'email_address_invalid', msg: 'Unable to validate email address: invalid format' });
      return;
    }
    if (password.length < 6) {
      authError(res, 422, { error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
      return;
    }
    if (findUserByEmail(email)) {
      authError(res, 422, { error_code: 'user_already_exists', msg: 'User already registered' });
      return;
    }

    const metadata = body.data && typeof body.data === 'object' ? body.data : {};
    const user = createUser({
      email,
      password,
      full_name: typeof metadata.full_name === 'string' ? metadata.full_name : '',
      role: 'owner',
    });
    sendJson(res, 200, issueSession(user));
    return;
  }

  if (method === 'POST' && path === '/token') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      authError(res, 400, {
        error_code: 'bad_request',
        msg: err instanceof Error ? err.message : 'Invalid request body.',
      });
      return;
    }

    const grantType = url.searchParams.get('grant_type') || '';
    if (grantType === 'password') {
      const user = findUserByEmail(body.email);
      if (!user || user.password !== String(body.password || '')) {
        authError(res, 400, {
          error: 'invalid_grant',
          error_code: 'invalid_credentials',
          error_description: 'Invalid login credentials',
          msg: 'Invalid login credentials',
        });
        return;
      }
      sendJson(res, 200, issueSession(user));
      return;
    }

    if (grantType === 'refresh_token') {
      const refreshToken = String(body.refresh_token || '');
      const userId = state.refreshTokens.get(refreshToken);
      const user = userId ? state.users.get(userId) : null;
      if (!user) {
        authError(res, 400, {
          error: 'invalid_grant',
          error_code: 'refresh_token_not_found',
          error_description: 'Invalid Refresh Token: Refresh Token Not Found',
          msg: 'Invalid Refresh Token: Refresh Token Not Found',
        });
        return;
      }
      state.refreshTokens.delete(refreshToken);
      sendJson(res, 200, issueSession(user));
      return;
    }

    authError(res, 400, {
      error: 'unsupported_grant_type',
      error_code: 'unsupported_grant_type',
      msg: `Unsupported grant_type: ${grantType || 'missing'}`,
    });
    return;
  }

  if (method === 'GET' && path === '/user') {
    const { user } = resolveTokenUser(req);
    if (!user) {
      authError(res, 401, {
        error_code: 'bad_jwt',
        msg: 'invalid JWT: unable to parse or verify signature, token is expired or malformed',
      });
      return;
    }
    sendJson(res, 200, toAuthUser(user));
    return;
  }

  if (method === 'PUT' && path === '/user') {
    const { user } = resolveTokenUser(req);
    if (!user) {
      authError(res, 401, { error_code: 'bad_jwt', msg: 'invalid JWT' });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    if (typeof body.password === 'string' && body.password.length >= 6) {
      user.password = body.password;
    }
    const metadata = body.data && typeof body.data === 'object' ? body.data : body.user_metadata;
    if (metadata && typeof metadata === 'object') {
      if (typeof metadata.full_name === 'string') user.full_name = metadata.full_name;
    }
    sendJson(res, 200, toAuthUser(user));
    return;
  }

  if (method === 'POST' && path === '/logout') {
    const token = bearerToken(req);
    if (token) state.tokens.delete(token);
    sendNoContent(res);
    return;
  }

  if (method === 'GET' && path === '/settings') {
    sendJson(res, 200, {
      external: {},
      disable_signup: false,
      mailer_autoconfirm: true,
      phone_autoconfirm: false,
      autoconfirm: true,
    });
    return;
  }

  if (method === 'POST' && (path === '/recover' || path === '/otp' || path === '/magiclink' || path === '/resend')) {
    sendJson(res, 200, {});
    return;
  }

  authError(res, 404, { error_code: 'not_found', msg: `Mock auth route not found: ${method} ${path}` });
}

export async function handlePostgrest(req, res, url) {
  const method = (req.method || 'GET').toUpperCase();
  const table = url.pathname.replace(/^\/rest\/v1\//, '').split('/')[0];

  if (table === 'profiles') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 201, {});
      return;
    }

    const idFilter = url.searchParams.get('id');
    const emailFilter = url.searchParams.get('email');
    const roleFilter = url.searchParams.get('role');
    const select = url.searchParams.get('select');

    let users = [...state.users.values()];
    if (idFilter && idFilter.startsWith('eq.')) {
      const wantedId = idFilter.slice(3);
      users = users.filter((user) => user.id === wantedId);
    }
    if (emailFilter && emailFilter.startsWith('eq.')) {
      const wantedEmail = emailFilter.slice(3).toLowerCase();
      users = users.filter((user) => user.email === wantedEmail);
    }
    if (roleFilter && roleFilter.startsWith('eq.')) {
      const wantedRole = roleFilter.slice(3);
      users = users.filter((user) => user.role === wantedRole);
    }

    const rows = users.map((user) => selectProjection(toProfile(user), select));
    const accept = String(req.headers.accept || '');
    if (accept.includes('application/vnd.pgrst.object+json')) {
      if (rows.length !== 1) {
        sendJson(res, 406, {
          code: 'PGRST116',
          details: `The result contains ${rows.length} rows`,
          hint: null,
          message: 'JSON object requested, multiple (or no) rows returned',
        });
        return;
      }
      sendJson(res, 200, rows[0], { 'Content-Range': `0-0/1` });
      return;
    }

    const contentRange = rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '0-0/0';
    sendJson(res, 200, rows, { 'Content-Range': contentRange });
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    sendJson(res, 200, [], { 'Content-Range': '0-0/0' });
    return;
  }
  if (method === 'POST') {
    sendJson(res, 201, []);
    return;
  }
  if (method === 'PATCH' || method === 'DELETE') {
    sendJson(res, 200, [], { 'Content-Range': '0-0/0' });
    return;
  }
  sendJson(res, 404, { code: 'PGRST205', message: `Mock table not found: ${table}` });
}
