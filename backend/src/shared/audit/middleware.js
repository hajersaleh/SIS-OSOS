/**
 * @file shared/audit/middleware.js
 * @description Audit context propagation and the audit-emit helper.
 *
 *   auditContext  → middleware that stamps req with correlationId, actor identity, and
 *                   client IP, and mirrors the correlation id onto the response header.
 *   auditEmit     → persists an audit record (create/update/delete/approve/…) capturing
 *                   before/after snapshots. Writes via the `usp_Audit_Write` procedure so
 *                   the audit table is append-only from the app's perspective.
 *
 * The emit helper never throws into the request path — audit failures are logged, not
 * surfaced to the user, so a logging outage cannot block a business transaction.
 */

import { randomUUID } from 'node:crypto';
import { execute, sql } from '../../infra/db.js';

const CORRELATION_HEADER = 'X-Correlation-Id';

/**
 * Attach correlation id and actor context to the request.
 * Honors an inbound correlation id (for cross-service tracing) or generates one.
 * @type {import('express').RequestHandler}
 */
export function auditContext(req, res, next) {
  const incoming = req.headers['x-correlation-id'];
  const correlationId = typeof incoming === 'string' && incoming.length <= 64 ? incoming : randomUUID();

  req.correlationId = correlationId;
  res.setHeader(CORRELATION_HEADER, correlationId);

  // actorId/actorType are writable and default to anonymous; `authenticate` (which runs
  // after this middleware) backfills them from the verified token when a user is present.
  req.audit = {
    correlationId,
    actorId: null,
    actorType: 'Anonymous',
    clientIp: (req.headers['x-forwarded-for']?.toString().split(',')[0].trim()) || req.ip,
    userAgent: req.headers['user-agent'] || null,
  };

  next();
}

/**
 * @typedef {object} AuditContext
 * @property {string} correlationId
 * @property {number|string|null} actorId
 * @property {string} actorType
 * @property {string|null} clientIp
 * @property {string|null} [userAgent]
 */

/**
 * Persist an audit entry. Safe to await or fire-and-forget; it swallows its own errors.
 *
 * @param {AuditContext} ctx - typically `req.audit`
 * @param {object} entry
 * @param {string} entry.action - CREATE | UPDATE | DELETE | APPROVE | REJECT | LOGIN | LOGOUT | EXPORT | ...
 * @param {string} entry.entityType - e.g. 'Student'
 * @param {string|number|null} [entry.entityId]
 * @param {object|null} [entry.before] - prior state (for UPDATE/DELETE)
 * @param {object|null} [entry.after] - new state (for CREATE/UPDATE)
 * @param {object|null} [entry.metadata] - extra structured context
 * @returns {Promise<void>}
 */
export async function auditEmit(ctx, { action, entityType, entityId = null, before = null, after = null, metadata = null }) {
  try {
    await execute('usp_Audit_Write', {
      CorrelationId: { type: sql.NVarChar(64), value: ctx?.correlationId ?? null },
      ActorId: { type: sql.BigInt, value: ctx?.actorId ?? null },
      ActorType: { type: sql.NVarChar(32), value: ctx?.actorType ?? 'System' },
      ClientIp: { type: sql.NVarChar(64), value: ctx?.clientIp ?? null },
      ActionCode: { type: sql.NVarChar(32), value: action },
      EntityType: { type: sql.NVarChar(128), value: entityType },
      EntityId: { type: sql.NVarChar(64), value: entityId != null ? String(entityId) : null },
      BeforeJson: { type: sql.NVarChar(sql.MAX), value: before ? JSON.stringify(before) : null },
      AfterJson: { type: sql.NVarChar(sql.MAX), value: after ? JSON.stringify(after) : null },
      MetadataJson: { type: sql.NVarChar(sql.MAX), value: metadata ? JSON.stringify(metadata) : null },
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[audit] failed to write ${action} ${entityType}#${entityId}: ${err.message}`);
  }
}

export default { auditContext, auditEmit };
