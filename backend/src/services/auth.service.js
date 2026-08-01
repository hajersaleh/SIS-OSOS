/**
 * @file services/auth.service.js
 * @description Authentication business logic: credential login with policy-driven
 * lockout, rotating refresh tokens (reuse detection revokes the whole session
 * family), logout, password change (policy + history enforced), and the
 * current-user profile used by the SPA.
 *
 * Controllers own the HTTP/cookie concerns; this service never touches req/res.
 * All security events are written to LoginAudit via the audit service.
 */

import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';

import { AppError, ErrorCodes } from '../shared/errors.js';
import {
  issueTokenPair,
  verifyRefreshToken,
  hashToken,
} from '../shared/auth/jwt.js';
import {
  verifyPassword,
  hashPassword,
  validatePasswordPolicy,
  checkPasswordHistory,
} from '../shared/auth/password.service.js';
import mfaService from '../shared/auth/mfa.service.js';
import { writeLoginEvent, emitAudit } from '../shared/audit/audit.service.js';
import { invalidatePermissions } from '../shared/auth/middleware.js';
import userRepo from '../repositories/user.repository.js';
import ssoAdapter from '../infra/sso.js';

const REFRESH_TTL = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

// ---------------------------------------------------------------------------
// MFA "pending" tokens
//
// Issued after a correct password when MFAEnabled=1, in place of a real
// access/refresh pair. Deliberately signed with a secret DERIVED from (but
// distinct from) JWT_SECRET and a dedicated issuer/audience so it can never
// verify successfully against the real access-token or refresh-token
// checks (shared/auth/jwt.js) even if it leaked or were replayed there — it
// carries no roles/permissions/campusScope, only `sub` + a type marker, and
// expires in minutes. Only POST /auth/mfa/login-verify accepts it, and only
// after an additional valid TOTP code is presented.
// ---------------------------------------------------------------------------

const MFA_PENDING_TTL = process.env.MFA_PENDING_EXPIRES_IN || '5m';
const MFA_PENDING_ISSUER = process.env.JWT_ISSUER || 'sis.api';
const MFA_PENDING_AUDIENCE = 'sis.mfa-pending';

function mfaPendingSecret() {
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error('JWT_SECRET must be set in the environment');
  return createHash('sha256').update(`${base}:mfa-pending`).digest('hex');
}

/**
 * Issue a short-lived, narrowly-scoped MFA challenge token. Grants no API
 * access on its own — it is only ever exchanged via verifyMfaLogin().
 * @param {object} user
 * @returns {string}
 */
function issueMfaPendingToken(user) {
  return jwt.sign({ typ: 'mfa_pending' }, mfaPendingSecret(), {
    subject: String(user.UserId),
    expiresIn: MFA_PENDING_TTL,
    issuer: MFA_PENDING_ISSUER,
    audience: MFA_PENDING_AUDIENCE,
  });
}

/**
 * Verify an MFA challenge token.
 * @param {string} token
 * @returns {{ sub: string, typ: string }}
 * @throws {AppError} 401 on invalid/expired/wrong-type token
 */
function verifyMfaPendingToken(token) {
  try {
    const claims = jwt.verify(token, mfaPendingSecret(), {
      issuer: MFA_PENDING_ISSUER,
      audience: MFA_PENDING_AUDIENCE,
    });
    if (claims.typ !== 'mfa_pending') throw new Error('unexpected token type');
    return claims;
  } catch {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'MFA session is invalid or has expired — please log in again');
  }
}

/**
 * Convert a JWT-style lifetime string ('15m', '7d', '12h', '3600') to milliseconds.
 * @param {string} ttl
 * @returns {number}
 */
function ttlToMs(ttl) {
  const match = /^(\d+)([smhd])?$/.exec(String(ttl).trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2] ?? 's';
  const factor = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
  return value * factor;
}

/**
 * Map internal `RESOURCE:ACTION` permission strings to the dotted
 * `RESOURCE.ACTION` form the frontend nav/permission config uses (and which
 * matches the DB's computed Permission.PermissionCode).
 * @param {string[]} perms
 * @returns {string[]}
 */
function toDottedPermissions(perms = []) {
  return perms.map((p) => p.replace(':', '.'));
}

/**
 * Shape the safe, client-facing user object (never includes hashes/secrets).
 * @param {object} user - repo row composed with roles/permissions/campusIds
 * @returns {object}
 */
function toClientUser(user) {
  return {
    id: user.UserId,
    username: user.Username,
    email: user.Email,
    userType: user.UserType,
    linkedEntityId: user.LinkedEntityId,
    linkedEntityType: user.LinkedEntityType,
    fullName: user.FullName ?? null,
    roles: user.roles ?? [],
    campusScope: user.campusIds ?? [],
    forcePasswordChange: Boolean(user.ForcePasswordChange),
    permissions: toDottedPermissions(user.permissions ?? []),
    // Boolean status flag only — the secret itself never leaves the server.
    mfaEnabled: Boolean(user.MFAEnabled),
  };
}

/**
 * Build JWT access-token claims for a user.
 * @param {object} user
 * @returns {import('../shared/auth/jwt.js').AccessClaims}
 */
function toClaims(user) {
  return {
    sub: user.UserId,
    username: user.Username,
    email: user.Email,
    userType: user.UserType,
    linkedEntityId: user.LinkedEntityId,
    roles: user.roles ?? [],
    campusScope: user.campusIds ?? [],
    forcePasswordChange: Boolean(user.ForcePasswordChange),
  };
}

/**
 * Issue an access+refresh pair and persist the refresh token hash.
 * @param {object} user
 * @param {{ clientIp?: string, userAgent?: string }} meta
 * @returns {Promise<{ accessToken: string, refreshToken: string, user: object }>}
 */
async function issueSession(user, meta = {}) {
  const { accessToken, refreshToken } = issueTokenPair(toClaims(user));
  await userRepo.storeRefreshToken({
    userId: user.UserId,
    tokenHash: hashToken(refreshToken),
    expiryDate: new Date(Date.now() + ttlToMs(REFRESH_TTL)),
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
  });
  return { accessToken, refreshToken, user: toClientUser(user) };
}

/**
 * Credential login. When the account has MFA enabled, this does NOT issue a
 * real session — it returns `{ mfaRequired: true, mfaToken }` and the caller
 * must complete verifyMfaLogin() with a valid TOTP code before any
 * access/refresh token is produced.
 * @param {{ identifier: string, password: string }} dto - username OR email
 * @param {{ clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<
 *   | { mfaRequired: true, mfaToken: string, expiresIn: string }
 *   | { mfaRequired: false, accessToken: string, refreshToken: string, user: object }
 * >}
 * @throws {AppError} 401 invalid credentials, 403 locked
 */
export async function login({ identifier, password }, meta = {}) {
  const user = identifier.includes('@')
    ? await userRepo.findByEmail(identifier)
    : await userRepo.findByUsername(identifier);

  if (!user || !user.PasswordHash) {
    await writeLoginEvent({
      username: identifier,
      eventType: 'FailedLogin',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: 'Unknown identifier',
    });
    // Same message for unknown user vs wrong password — no account enumeration.
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid username or password');
  }

  // Lockout window handling: expired lockouts self-heal on next attempt.
  if (user.IsLocked) {
    if (user.LockoutUntil && new Date(user.LockoutUntil) <= new Date()) {
      await userRepo.unlockAccount(user.UserId);
      user.IsLocked = false;
    } else {
      throw new AppError(
        403,
        'ACCOUNT_LOCKED',
        'Account is locked due to repeated failed logins. Try again later or contact an administrator.'
      );
    }
  }

  const valid = await verifyPassword(password, user.PasswordHash);
  if (!valid) {
    const state = await userRepo.updateLoginFailure(user.UserId);
    await writeLoginEvent({
      userId: user.UserId,
      username: user.Username,
      eventType: state.JustLocked ? 'LockoutTriggered' : 'FailedLogin',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: `Failed attempt ${state.FailedLoginCount}`,
    });
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid username or password');
  }

  await userRepo.updateLoginSuccess(user.UserId);
  await invalidatePermissions(user.UserId); // token carries fresh role state

  // Password is correct, but that alone is not enough for an MFA-enrolled
  // account: withhold the real token pair and issue a short-lived challenge
  // token instead. The full session is only minted by verifyMfaLogin().
  if (user.MFAEnabled) {
    const mfaToken = issueMfaPendingToken(user);
    await writeLoginEvent({
      userId: user.UserId,
      username: user.Username,
      eventType: 'Login',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: 'Password verified — MFA challenge issued',
    });
    return { mfaRequired: true, mfaToken, expiresIn: MFA_PENDING_TTL };
  }

  await writeLoginEvent({
    userId: user.UserId,
    username: user.Username,
    eventType: 'Login',
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
  });

  return { mfaRequired: false, ...(await issueSession(user, meta)) };
}

/**
 * SSO login: exchange an external IdP assertion for a real SIS session.
 * Deliberately does NOT auto-provision — an assertion that verifies but
 * matches no local AppUser.Email is a 401, same message as an unrecognized
 * local identifier (no account enumeration). MFA is bypassed here: the IdP
 * is presumed to have already enforced its own strong-auth policy upstream,
 * mirroring how most real SSO integrations treat federated login as already
 * satisfying step-up requirements the local password path would otherwise
 * need MFA for.
 * @param {{ assertion: string }} dto
 * @param {{ clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<{ accessToken: string, refreshToken: string, user: object }>}
 * @throws {AppError} 401 invalid assertion or no linked local account
 */
export async function ssoLogin({ assertion }, meta = {}) {
  const exchange = await ssoAdapter.exchangeAssertion(assertion);
  if (!exchange.ok) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, exchange.error);
  }

  const user = await userRepo.findByEmail(exchange.email);
  if (!user) {
    await writeLoginEvent({
      username: exchange.email,
      eventType: 'FailedLogin',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: `SSO identity verified (externalSubject=${exchange.externalSubject}) but no local account is linked to this email`,
    });
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'This identity is not linked to a local account — contact an administrator');
  }

  if (user.IsLocked) {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Account is locked due to repeated failed logins. Contact an administrator.');
  }

  await writeLoginEvent({
    userId: user.UserId,
    username: user.Username,
    eventType: 'Login',
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
    details: `SSO login (externalSubject=${exchange.externalSubject})`,
  });

  return issueSession(user, meta);
}

/**
 * Complete an MFA-challenged login: verify the pending token, verify the TOTP
 * code against the account's stored secret, and only then issue a real
 * access/refresh session. A wrong code neither consumes nor extends the
 * pending token's lifetime — the caller may retry until it expires.
 * @param {{ mfaToken: string, code: string }} dto
 * @param {{ clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<{ accessToken: string, refreshToken: string, user: object }>}
 * @throws {AppError} 401 invalid/expired challenge token, invalid code, or MFA no longer enabled
 */
export async function verifyMfaLogin({ mfaToken, code }, meta = {}) {
  const claims = verifyMfaPendingToken(mfaToken);
  const userId = Number(claims.sub);

  const user = await userRepo.findById(userId);
  if (!user) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'User account is no longer active');
  }

  // MFA may have been disabled (e.g. by an admin) between the password step
  // and this call — the challenge token alone must never be sufficient.
  if (!user.MFAEnabled || !user.MFASecret) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'MFA is no longer enabled for this account — please log in again');
  }

  if (!mfaService.verifyToken(user.MFASecret, code)) {
    await writeLoginEvent({
      userId: user.UserId,
      username: user.Username,
      eventType: 'FailedLogin',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: 'Invalid MFA code',
    });
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid authentication code');
  }

  await writeLoginEvent({
    userId: user.UserId,
    username: user.Username,
    eventType: 'Login',
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
    details: 'MFA verified',
  });

  return issueSession(user, meta);
}

/**
 * Begin (or restart) MFA enrollment for an authenticated user: generates a
 * fresh TOTP secret and persists it as "pending" (MFAEnabled stays 0 until
 * confirmMfa() proves possession). Calling this again before confirming
 * simply replaces the pending secret — safe to retry.
 * @param {number} userId
 * @returns {Promise<{ secret: string, otpauthUrl: string }>}
 */
export async function setupMfa(userId) {
  const user = await userRepo.findById(userId);
  if (!user) throw AppError.notFound('User', userId);

  const { secret, otpauthUrl } = mfaService.generateSecret(user.Email || user.Username);
  await mfaService.setPendingSecret(userId, secret);
  return { secret, otpauthUrl };
}

/**
 * Confirm MFA enrollment: verify a TOTP code against the pending secret and,
 * on success, flip MFAEnabled=1.
 * @param {number} userId
 * @param {string} code
 * @returns {Promise<{ mfaEnabled: true }>}
 * @throws {AppError} 400 no pending secret, 401 invalid code
 */
export async function confirmMfa(userId, code) {
  const user = await userRepo.findById(userId);
  if (!user) throw AppError.notFound('User', userId);

  if (!user.MFASecret) {
    throw AppError.badRequest('No pending MFA enrollment found — call POST /auth/mfa/setup first');
  }
  if (!mfaService.verifyToken(user.MFASecret, code)) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid authentication code');
  }

  await mfaService.enableMfa(userId);
  await emitAudit({
    userId,
    username: user.Username,
    userType: user.UserType,
    entityType: 'AppUser.MFA',
    entityId: userId,
    action: 'Update',
    module: 'Security',
    before: { mfaEnabled: false },
    after: { mfaEnabled: true },
  });

  return { mfaEnabled: true };
}

/**
 * Disable MFA for an authenticated user. Requires a currently-valid TOTP code
 * so a hijacked session token alone cannot silently turn protection off.
 * @param {number} userId
 * @param {string} code
 * @returns {Promise<{ mfaEnabled: false }>}
 * @throws {AppError} 400 MFA not enabled, 401 invalid code
 */
export async function disableMfaForUser(userId, code) {
  const user = await userRepo.findById(userId);
  if (!user) throw AppError.notFound('User', userId);

  if (!user.MFAEnabled) {
    throw AppError.badRequest('MFA is not enabled for this account');
  }
  if (!mfaService.verifyToken(user.MFASecret, code)) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid authentication code');
  }

  await mfaService.disableMfa(userId);
  await emitAudit({
    userId,
    username: user.Username,
    userType: user.UserType,
    entityType: 'AppUser.MFA',
    entityId: userId,
    action: 'Update',
    module: 'Security',
    before: { mfaEnabled: true },
    after: { mfaEnabled: false },
  });

  return { mfaEnabled: false };
}

/**
 * Rotate a refresh token: verify JWT, check the persisted hash, revoke it, and
 * issue a fresh pair. Replay of an already-revoked token is treated as theft —
 * every session for that user is revoked.
 * @param {string} rawToken - refresh token from the HttpOnly cookie
 * @param {{ clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<{ accessToken: string, refreshToken: string, user: object }>}
 */
export async function refresh(rawToken, meta = {}) {
  if (!rawToken) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Missing refresh token');
  }

  const claims = verifyRefreshToken(rawToken); // throws 401 on invalid/expired
  const tokenHash = hashToken(rawToken);
  const record = await userRepo.findRefreshToken(tokenHash);

  if (!record) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Refresh token is not recognised');
  }
  if (record.IsRevoked) {
    // Reuse of a rotated token → assume compromise, kill the whole family.
    await userRepo.revokeAllUserRefreshTokens(record.UserId);
    await writeLoginEvent({
      userId: record.UserId,
      eventType: 'FailedLogin',
      clientIp: meta.clientIp,
      userAgent: meta.userAgent,
      details: 'Refresh token reuse detected — all sessions revoked',
    });
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Session is no longer valid');
  }
  if (new Date(record.ExpiryDate) <= new Date()) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Refresh token has expired');
  }

  const user = await userRepo.findById(Number(claims.sub));
  if (!user) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'User account is no longer active');
  }

  await userRepo.revokeRefreshToken(tokenHash); // rotation: old token single-use
  return issueSession(user, meta);
}

/**
 * Logout: best-effort revocation of the presented refresh token.
 * @param {string|null} rawToken
 * @param {{ userId?: number, username?: string, clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<void>}
 */
export async function logout(rawToken, meta = {}) {
  if (rawToken) {
    await userRepo.revokeRefreshToken(hashToken(rawToken));
  }
  await writeLoginEvent({
    userId: meta.userId,
    username: meta.username,
    eventType: 'Logout',
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
  });
}

/**
 * Change the authenticated user's password (policy + history enforced).
 * Revokes all refresh tokens so other sessions must re-authenticate.
 * @param {number} userId
 * @param {{ currentPassword: string, newPassword: string }} dto
 * @param {{ clientIp?: string, userAgent?: string }} [meta]
 * @returns {Promise<void>}
 */
export async function changePassword(userId, { currentPassword, newPassword }, meta = {}) {
  const user = await userRepo.findById(userId);
  if (!user) throw AppError.notFound('User', userId);

  const valid = await verifyPassword(currentPassword, user.PasswordHash);
  if (!valid) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Current password is incorrect');
  }

  const policy = (await userRepo.getSecurityPolicy()) ?? {};
  const { valid: policyOk, errors } = validatePasswordPolicy(newPassword, policy);
  if (!policyOk) {
    throw AppError.badRequest('New password does not meet the password policy', errors.map((message) => ({ field: 'newPassword', message })));
  }

  const historyCount = policy.PasswordHistoryCount ?? 5;
  if (await checkPasswordHistory(userId, newPassword, historyCount)) {
    throw AppError.badRequest(`New password must differ from your last ${historyCount} passwords`);
  }

  const newHash = await hashPassword(newPassword);
  await userRepo.updatePassword(userId, newHash, { forcePasswordChange: false, modifiedBy: userId });
  await userRepo.addPasswordHistory(userId, newHash);
  await userRepo.revokeAllUserRefreshTokens(userId);

  await writeLoginEvent({
    userId,
    username: user.Username,
    eventType: 'PasswordChange',
    clientIp: meta.clientIp,
    userAgent: meta.userAgent,
  });
}

/**
 * Current-user profile (fresh roles/permissions, not the token snapshot).
 * @param {number} userId
 * @returns {Promise<object>}
 */
export async function me(userId) {
  const user = await userRepo.findById(userId);
  if (!user) throw AppError.notFound('User', userId);
  return toClientUser(user);
}

export default {
  login,
  ssoLogin,
  refresh,
  logout,
  changePassword,
  me,
  verifyMfaLogin,
  setupMfa,
  confirmMfa,
  disableMfaForUser,
};
