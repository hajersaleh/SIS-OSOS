/**
 * @file shared/rbac/campusScope.js
 * @description Row-level multi-campus scoping (WP-1.3). `UserCampusScope` rows
 * are already read at login time (`user.repository.js#getUserCampusScope`) and
 * carried on the JWT/`req.user` as `campusScope` (see
 * `shared/auth/middleware.js#authenticate`), but until now nothing downstream
 * ever read that claim back to constrain a *list* query — campus only ever
 * showed up as an optional, client-suppliable `campusId` query-string filter,
 * which is a UX convenience, not a security boundary (a caller could simply
 * omit it, or pass a different campus, and see every row).
 *
 * This module closes that gap for read paths that opt in: resolve the
 * caller's effective campus scope once via `getEffectiveCampusIds(ctx)`, then
 * have the repository AND it into the query with `campusInClause(...)`.
 *
 * Scope semantics (mirrors `getUserCampusScope`'s own "empty = all" contract):
 *   - `null`   → unscoped; caller may see every campus (empty `UserCampusScope`,
 *                a NULL-CampusId "all campuses" grant row, or a `*:*` wildcard
 *                permission that overrides an otherwise-restrictive scope).
 *   - `array`  → caller is restricted to exactly these CampusIds. An empty
 *                array is never returned here (that case collapses to `null`
 *                above) — `campusInClause` still defends against a stray `[]`
 *                by emitting an always-false predicate rather than an invalid
 *                empty `IN ()`.
 */

import { loadPermissions } from '../auth/middleware.js';
import { sql } from '../../infra/db.js';

/**
 * Resolve the effective set of CampusIds a caller is allowed to see.
 * @param {object} ctx - an object shaped like (or containing) `req.user`:
 *   `{ id, campusScope }` at minimum. Accepts `id`/`actorId`/`userId` for the
 *   caller's AppUser id, to fit whichever ctx shape the call site already has.
 * @returns {Promise<number[]|null>} `null` = unscoped (sees all campuses).
 */
export async function getEffectiveCampusIds(ctx) {
  const scope = Array.isArray(ctx?.campusScope) ? ctx.campusScope : [];

  // No UserCampusScope rows (or an explicit NULL-CampusId "all" row, already
  // collapsed to [] by getUserCampusScope) => unrestricted.
  if (scope.length === 0) return null;

  // A super-admin `*:*` wildcard always sees every campus, even if
  // UserCampusScope happens to carry restrictive rows for that account.
  const userId = ctx?.id ?? ctx?.actorId ?? ctx?.userId ?? null;
  if (userId != null) {
    const perms = await loadPermissions(userId);
    if (perms.has('*:*')) return null;
  }

  return scope.map(Number);
}

/**
 * Build a `<column> IN (@p0, @p1, ...)` predicate for an effective campus-id
 * list, merging the bound params into `params`. Matches this codebase's raw
 * parameterized-template-string query style (no query builder in use) — see
 * e.g. `student.repository.js#findAll`'s `where.push(...)` pattern.
 * @param {number[]|null} campusIds - result of getEffectiveCampusIds
 * @param {object} params - params object passed to `query()`; mutated in place
 * @param {object} [opts]
 * @param {string} [opts.column='CampusId'] - column (optionally alias-qualified, e.g. `s.CampusId`)
 * @param {string} [opts.paramPrefix='scopeCampus'] - bound-param name prefix (must be unique per query)
 * @returns {string|null} SQL predicate to AND into the WHERE clause, or `null` when unscoped (nothing to add)
 */
export function campusInClause(campusIds, params, { column = 'CampusId', paramPrefix = 'scopeCampus' } = {}) {
  if (campusIds === null) return null;
  if (campusIds.length === 0) {
    // A caller resolved to a non-null but empty scope has no authorized
    // campus at all — match nothing rather than emit an invalid `IN ()`.
    return '1 = 0';
  }
  const names = campusIds.map((id, i) => {
    const key = `${paramPrefix}${i}`;
    params[key] = { type: sql.Int, value: id };
    return `@${key}`;
  });
  return `${column} IN (${names.join(', ')})`;
}

export default { getEffectiveCampusIds, campusInClause };
