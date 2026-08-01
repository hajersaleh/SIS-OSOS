/**
 * @file api/_helpers.js
 * @description Thin, cross-controller helpers: actor-context extraction (for CreatedBy /
 * audit), the standard success-envelope responder, and query-value coercion. Kept in the
 * api layer (not shared/) since it is HTTP-shaped and only controllers use it.
 */

/**
 * Build the actor/audit context passed into service mutations.
 * @param {import('express').Request} req
 * @returns {{ actorId:number, actorName:string, userType:string, correlationId:?string, clientIp:?string, userAgent:?string }}
 */
export function actorContext(req) {
  const user = req.user ?? {};
  const a = req.audit ?? {};
  return {
    actorId: user.id ?? null,
    actorName: user.username ?? (user.id != null ? String(user.id) : 'system'),
    userType: user.userType ?? 'System',
    correlationId: a.correlationId ?? null,
    clientIp: a.clientIp ?? null,
    userAgent: a.userAgent ?? null,
  };
}

/**
 * Send the standard success envelope `{ data, error: null, meta }`.
 * @param {import('express').Response} res
 * @param {any} data
 * @param {object|null} [meta]
 * @param {number} [status=200]
 */
export function ok(res, data, meta = null, status = 200) {
  return res.status(status).json({ data, error: null, meta });
}

/**
 * Coerce a filter value to an integer, or undefined when absent/invalid.
 * @param {any} v
 * @returns {number|undefined}
 */
export function toInt(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Coerce a filter value to a boolean, or undefined when absent.
 * @param {any} v
 * @returns {boolean|undefined}
 */
export function toBool(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return undefined;
}

export default { actorContext, ok, toInt, toBool };
