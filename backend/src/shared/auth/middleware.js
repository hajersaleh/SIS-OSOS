/**
 * @file shared/auth/middleware.js
 * @description Authentication and RBAC authorization middleware.
 *
 *   authenticate            → verifies the JWT bearer token, attaches req.user.
 *   requirePermission(r, a) → guards a route by resource+action, checking the user's
 *                             effective permission set (Redis-cached, DB-backed).
 *   requireRole(...roles)   → coarse role gate (use requirePermission for fine control).
 *   requireCampusScope(p)   → row-level guard: user's campus scope must cover the
 *                             campus referenced by the request (empty scope = all).
 *   csrfProtection          → double-submit cookie/header CSRF check for state-changing
 *                             requests authenticated via cookies.
 *   requirePasswordChange   → blocks normal API access while a forced password change is
 *                             pending (only the change-password endpoint is reachable).
 *
 * Effective permissions are cached in Redis under `perm:user:<id>` as a JSON array of
 * `RESOURCE:ACTION` strings, with a short TTL. The DB fallback query is intentionally
 * left as a single parameterized statement over the RBAC tables.
 */

import { AppError, ErrorCodes } from '../errors.js';
import { verifyAccessToken, extractBearer } from './jwt.js';
import redis from '../../infra/redis.js';
import { query } from '../../infra/db.js';

const PERM_CACHE_PREFIX = 'perm:user:';
const PERM_CACHE_TTL = 300; // seconds

/**
 * Verify the bearer token and attach identity to the request.
 * @type {import('express').RequestHandler}
 */
export function authenticate(req, _res, next) {
  try {
    const token = extractBearer(req.headers.authorization);
    if (!token) {
      throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Missing bearer token');
    }
    const claims = verifyAccessToken(token);
    req.user = {
      id: claims.sub,
      username: claims.username ?? null,
      email: claims.email ?? null,
      userType: claims.userType,
      linkedEntityId: claims.linkedEntityId ?? null,
      roles: claims.roles ?? [],
      campusScope: claims.campusScope ?? [],
      forcePasswordChange: claims.forcePasswordChange === true,
      // Present only on an impersonation token: the real Super Admin acting as
      // this user. Every audit row records them, and requireNotImpersonating
      // blocks financial/irreversible actions while it is set (PRD 3.16).
      impersonatedBy: claims.impersonatedBy ?? null,
      impersonatedByUsername: claims.impersonatedByUsername ?? null,
    };
    // Actor context (req.audit.actorId/actorType) is derived from req.user by the
    // auditContext middleware's getters — no backfill needed here.
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Load a user's effective permission set (`RESOURCE:ACTION`), cache-first.
 * @param {number|string} userId
 * @returns {Promise<Set<string>>}
 */
export async function loadPermissions(userId) {
  const cacheKey = `${PERM_CACHE_PREFIX}${userId}`;
  const cached = await redis.getJSON(cacheKey);
  if (Array.isArray(cached)) return new Set(cached);

  const result = await query(
    `SELECT DISTINCT p.Resource, p.Action
       FROM UserRole ur
       JOIN RolePermission rp ON rp.RoleId = ur.RoleId AND rp.IsActive = 1
       JOIN Permission p      ON p.PermissionId = rp.PermissionId AND p.IsActive = 1
      WHERE ur.UserId = @userId AND ur.IsActive = 1`,
    { userId }
  );

  const perms = result.recordset.map((r) => `${r.Resource}:${r.Action}`);
  await redis.setJSON(cacheKey, perms, PERM_CACHE_TTL);
  return new Set(perms);
}

/**
 * Invalidate a user's cached permissions (call after role/permission changes).
 * @param {number|string} userId
 * @returns {Promise<void>}
 */
export async function invalidatePermissions(userId) {
  await redis.del(`${PERM_CACHE_PREFIX}${userId}`);
}

/**
 * Guard a route by a single resource+action permission.
 * Requires `authenticate` to have run first.
 * @param {string} resource - e.g. 'STUDENTS'
 * @param {string} action - e.g. 'READ' | 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'EXPORT'
 * @returns {import('express').RequestHandler}
 */
export function requirePermission(resource, action) {
  const needed = `${resource}:${action}`;
  return async (req, _res, next) => {
    try {
      if (!req.user) {
        throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Authentication required');
      }
      const perms = await loadPermissions(req.user.id);
      // A wildcard `*:*` (super admin) or resource wildcard grants access.
      if (perms.has(needed) || perms.has(`${resource}:*`) || perms.has('*:*')) {
        return next();
      }
      throw new AppError(403, ErrorCodes.FORBIDDEN, `Missing permission: ${needed}`);
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Coarse role gate. Passes if the user holds any of the listed roles.
 * @param {...string} roles
 * @returns {import('express').RequestHandler}
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Authentication required'));
    }
    const has = req.user.roles.some((r) => roles.includes(r));
    if (!has) {
      return next(new AppError(403, ErrorCodes.FORBIDDEN, 'Insufficient role'));
    }
    next();
  };
}

/**
 * Row-level campus scoping guard. Passes when the authenticated user's campus
 * scope is empty (interpreted as "all campuses") or explicitly includes the
 * campus id referenced by the request (params → body → query, in that order).
 * Requires `authenticate` to have run first.
 * @param {string} [campusIdParam='campusId'] - property name carrying the campus id
 * @returns {import('express').RequestHandler}
 */
export function requireCampusScope(campusIdParam = 'campusId') {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Authentication required'));
    }
    const scope = Array.isArray(req.user.campusScope) ? req.user.campusScope : [];
    // Empty scope = unrestricted (all campuses).
    if (scope.length === 0) return next();

    const raw =
      req.params?.[campusIdParam] ?? req.body?.[campusIdParam] ?? req.query?.[campusIdParam];
    // No campus referenced by the request → nothing to scope-check.
    if (raw === undefined || raw === null || raw === '') return next();

    const requested = Number(raw);
    if (Number.isNaN(requested)) {
      return next(new AppError(400, ErrorCodes.VALIDATION, `Invalid ${campusIdParam}`));
    }
    if (scope.map(Number).includes(requested)) return next();

    return next(
      new AppError(403, ErrorCodes.FORBIDDEN, 'Campus is outside your authorized scope')
    );
  };
}

/**
 * Double-submit-cookie CSRF protection. For state-changing verbs, requires the
 * `X-CSRF-Token` header to match the `csrfToken` cookie. Safe (read-only) methods
 * are skipped. Bearer-only (no cookie) requests are also skipped, since CSRF only
 * applies when the browser auto-attaches credentials (the refresh cookie).
 * @type {import('express').RequestHandler}
 */
export function csrfProtection(req, _res, next) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

  // Cookie/header names per docs/INTERFACE_CONTRACTS.md §11 (matched by frontend api/client.js).
  const cookieToken = req.cookies?.['XSRF-TOKEN'];
  // No CSRF cookie present → not a cookie-authenticated (browser) flow; nothing to forge.
  if (!cookieToken) return next();

  const headerToken = req.headers['x-xsrf-token'];
  if (!headerToken || headerToken !== cookieToken) {
    return next(new AppError(403, ErrorCodes.FORBIDDEN, 'Invalid or missing CSRF token'));
  }
  return next();
}

/**
 * Blocks access while the user must change their password. Apply after
 * `authenticate` on protected routes (but NOT on the change-password route).
 * @type {import('express').RequestHandler}
 */
export function requirePasswordChange(req, _res, next) {
  if (req.user?.forcePasswordChange) {
    return next(
      new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must change your password before continuing')
    );
  }
  return next();
}

/**
 * Refuses the request when the caller is inside an impersonation session.
 *
 * PRD 3.16: a Super Admin may impersonate a user to reproduce what they see,
 * but must never be able to move money or take an irreversible action while
 * wearing someone else's identity — the impersonated user would carry the
 * blame in every downstream record. Apply to financial mutations and any other
 * action that cannot be undone.
 * @type {import('express').RequestHandler}
 */
export function requireNotImpersonating(req, _res, next) {
  if (req.user?.impersonatedBy) {
    return next(
      new AppError(
        403,
        'IMPERSONATION_FORBIDDEN',
        'This action is not permitted during an impersonation session. Stop impersonating and retry as yourself.'
      )
    );
  }
  return next();
}

export default {
  authenticate,
  requirePermission,
  requireRole,
  requireCampusScope,
  csrfProtection,
  requirePasswordChange,
  requireNotImpersonating,
  loadPermissions,
  invalidatePermissions,
};
