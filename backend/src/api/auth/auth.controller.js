/**
 * @file api/auth/auth.controller.js
 * @description HTTP layer for authentication. Owns the cookie contract:
 *
 *   sis_refresh  → HttpOnly, SameSite=Strict, Secure(prod), path=/api/v1/auth.
 *                  Raw refresh token; only its SHA-256 hash is persisted server-side.
 *   XSRF-TOKEN   → readable by JS (double-submit CSRF), SameSite=Strict, path=/.
 *                  Frontend api/client.js mirrors it into the X-XSRF-TOKEN header.
 *
 * Response envelope everywhere: { data, error: null, meta: null }.
 *
 * MFA (TOTP): /login returns { mfaRequired: true, mfaToken } instead of a
 * session when the account has MFA enabled; /mfa/login-verify exchanges that
 * token + a TOTP code for the real session. /mfa/setup, /mfa/verify and
 * /mfa/disable manage enrollment for the already-authenticated caller.
 */

import { randomUUID } from 'node:crypto';
import { asyncHandler } from '../../shared/errors.js';
import authService from '../../services/auth.service.js';

const REFRESH_COOKIE = 'sis_refresh';
const CSRF_COOKIE = 'XSRF-TOKEN';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

const isProd = () => process.env.NODE_ENV === 'production';

/**
 * Set the refresh + CSRF cookies for a fresh session.
 * @param {import('express').Response} res
 * @param {string} refreshToken
 */
function setSessionCookies(res, refreshToken) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
  res.cookie(CSRF_COOKIE, randomUUID(), {
    httpOnly: false, // double-submit: the SPA must read it back
    secure: isProd(),
    sameSite: 'strict',
    path: '/',
  });
}

/**
 * Clear session cookies (logout / hard failures).
 * @param {import('express').Response} res
 */
function clearSessionCookies(res) {
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

/** Extract client metadata for security auditing. */
function requestMeta(req) {
  return {
    clientIp: req.audit?.clientIp ?? req.ip,
    userAgent: req.audit?.userAgent ?? req.headers['user-agent'] ?? null,
  };
}

/**
 * POST /auth/login
 * When the account has MFA enabled, no session cookie/token is issued yet —
 * the response carries `{ mfaRequired: true, mfaToken }` and the SPA must
 * follow up with POST /auth/mfa/login-verify.
 */
export const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body, requestMeta(req));

  if (result.mfaRequired) {
    res.json({
      data: { mfaRequired: true, mfaToken: result.mfaToken, expiresIn: result.expiresIn },
      error: null,
      meta: null,
    });
    return;
  }

  setSessionCookies(res, result.refreshToken);
  res.json({ data: { mfaRequired: false, accessToken: result.accessToken, user: result.user }, error: null, meta: null });
});

/**
 * POST /auth/sso/exchange — exchanges an external IdP assertion for a real
 * SIS session (SSO_MODE=dev by default; see infra/sso.js). No MFA step here
 * — the IdP is presumed to have already enforced its own strong auth.
 */
export const ssoExchange = asyncHandler(async (req, res) => {
  const result = await authService.ssoLogin(req.body, requestMeta(req));
  setSessionCookies(res, result.refreshToken);
  res.json({ data: { accessToken: result.accessToken, user: result.user }, error: null, meta: null });
});

/** POST /auth/mfa/login-verify — exchanges a pending MFA token + TOTP code for a real session. */
export const mfaLoginVerify = asyncHandler(async (req, res) => {
  const { accessToken, refreshToken, user } = await authService.verifyMfaLogin(req.body, requestMeta(req));
  setSessionCookies(res, refreshToken);
  res.json({ data: { accessToken, user }, error: null, meta: null });
});

/** POST /auth/mfa/setup — authenticated; (re)starts enrollment, returns the otpauth URI for a QR code. */
export const mfaSetup = asyncHandler(async (req, res) => {
  const result = await authService.setupMfa(Number(req.user.id));
  res.json({ data: result, error: null, meta: null });
});

/** POST /auth/mfa/verify — authenticated; confirms enrollment and flips MFAEnabled=1. */
export const mfaVerify = asyncHandler(async (req, res) => {
  const result = await authService.confirmMfa(Number(req.user.id), req.body.code);
  res.json({ data: result, error: null, meta: null });
});

/** POST /auth/mfa/disable — authenticated; requires a currently-valid TOTP code. */
export const mfaDisable = asyncHandler(async (req, res) => {
  const result = await authService.disableMfaForUser(Number(req.user.id), req.body.code);
  res.json({ data: result, error: null, meta: null });
});

/** POST /auth/refresh — reads the HttpOnly cookie, rotates it. */
export const refresh = asyncHandler(async (req, res) => {
  try {
    const { accessToken, refreshToken, user } = await authService.refresh(
      req.cookies?.[REFRESH_COOKIE] ?? null,
      requestMeta(req)
    );
    setSessionCookies(res, refreshToken);
    res.json({ data: { accessToken, user }, error: null, meta: null });
  } catch (err) {
    // A dead refresh session should not leave stale cookies behind.
    clearSessionCookies(res);
    throw err;
  }
});

/** POST /auth/logout — best-effort revocation; always clears cookies. */
export const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.cookies?.[REFRESH_COOKIE] ?? null, {
    userId: req.user?.id ? Number(req.user.id) : undefined,
    username: req.user?.username,
    ...requestMeta(req),
  });
  clearSessionCookies(res);
  res.json({ data: { loggedOut: true }, error: null, meta: null });
});

/** GET /auth/me — fresh profile with effective permissions. */
export const me = asyncHandler(async (req, res) => {
  const user = await authService.me(Number(req.user.id));
  res.json({ data: user, error: null, meta: null });
});

/** POST /auth/change-password */
export const changePassword = asyncHandler(async (req, res) => {
  await authService.changePassword(Number(req.user.id), req.body, requestMeta(req));
  clearSessionCookies(res); // all refresh tokens were revoked; force re-login elsewhere
  res.json({ data: { changed: true }, error: null, meta: null });
});

export default { login, ssoExchange, refresh, logout, me, changePassword, mfaLoginVerify, mfaSetup, mfaVerify, mfaDisable };
