/**
 * @file shared/audit/audit.service.js
 * @description Central audit writers for the SIS. `emitAudit` records
 * create/update/delete/approve/export actions (with before/after JSON snapshots)
 * into the partitioned AuditLog table; `writeLoginEvent` records authentication
 * events into LoginAudit. Both are fire-and-forget: they never throw into the
 * request path — a logging failure must not fail a business operation — and
 * instead log internally on error. All writes are parameterised.
 *
 * Public API:
 *   emitAudit(entry)      → Promise<void>  (never rejects)
 *   writeLoginEvent(entry)→ Promise<void>  (never rejects)
 */

import { query, sql } from '../../infra/db.js';

/** Actions permitted by the AuditLog CHECK constraint (script 21). */
const AUDIT_ACTIONS = new Set([
  'Create',
  'Update',
  'Delete',
  'Approve',
  'Reject',
  'Return',
  'Submit',
  'Cancel',
  'Login',
  'Logout',
  'Export',
  'Override',
  'Escalate',
  // Security-critical and must stay individually searchable: anything not in
  // this set is silently recorded as 'Update', which would bury impersonation
  // among ordinary edits (Database/Schema/44 widened the CHECK to match).
  'Impersonate',
  'StopImpersonation',
]);

/** LoginAudit EventType domain. */
const LOGIN_EVENTS = new Set([
  'Login',
  'Logout',
  'FailedLogin',
  'PasswordChange',
  'LockoutTriggered',
]);

/**
 * Safely serialise a before/after snapshot to JSON, or null.
 * @param {any} obj
 * @returns {string|null}
 */
function toJson(obj) {
  if (obj === undefined || obj === null) return null;
  try {
    return JSON.stringify(obj);
  } catch {
    return null;
  }
}

/**
 * Write a business audit record. Fire-and-forget: resolves even on failure.
 * @param {object} entry
 * @param {string} [entry.correlationId]
 * @param {number} [entry.userId]
 * @param {string} [entry.username]
 * @param {string} [entry.userType]
 * @param {string} entry.entityType
 * @param {number|string} [entry.entityId]
 * @param {'Create'|'Update'|'Delete'|'Approve'|'Reject'|'Login'|'Logout'|'Export'} entry.action
 * @param {string} [entry.module]
 * @param {any} [entry.before]
 * @param {any} [entry.after]
 * @param {string} [entry.clientIp]
 * @param {string} [entry.userAgent]
 * @returns {Promise<void>}
 */
export async function emitAudit(entry) {
  try {
    const action = AUDIT_ACTIONS.has(entry.action) ? entry.action : 'Update';
    await query(
      `INSERT INTO AuditLog
         (CorrelationId, UserId, Username, UserType, EntityType, EntityId,
          Action, Module, BeforeJson, AfterJson, ClientIp, UserAgent, EventDate)
       VALUES
         (@correlationId, @userId, @username, @userType, @entityType, @entityId,
          @action, @module, @beforeJson, @afterJson, @clientIp, @userAgent, GETUTCDATE())`,
      {
        correlationId: { type: sql.NVarChar(200), value: entry.correlationId ?? null },
        userId: { type: sql.Int, value: entry.userId ?? null },
        username: { type: sql.NVarChar(100), value: entry.username ?? null },
        userType: { type: sql.NVarChar(50), value: entry.userType ?? null },
        entityType: { type: sql.NVarChar(100), value: entry.entityType ?? null },
        // AuditLog.EntityId is NVARCHAR(64) — non-numeric keys (e.g. SystemPolicy's
        // string PolicyKey) need a matching param type, not sql.Int, which would
        // throw at the driver level before the query ever reaches SQL Server.
        entityId: { type: sql.NVarChar(64), value: entry.entityId != null ? String(entry.entityId) : null },
        action: { type: sql.NVarChar(20), value: action },
        module: { type: sql.NVarChar(50), value: entry.module ?? null },
        beforeJson: { type: sql.NVarChar(sql.MAX), value: toJson(entry.before) },
        afterJson: { type: sql.NVarChar(sql.MAX), value: toJson(entry.after) },
        clientIp: { type: sql.NVarChar(50), value: entry.clientIp ?? null },
        userAgent: { type: sql.NVarChar(500), value: entry.userAgent ?? null },
      }
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[audit] emitAudit failed:', err.message);
  }
}

/**
 * Write an authentication event record. Fire-and-forget.
 * @param {object} entry
 * @param {number} [entry.userId]
 * @param {string} [entry.username]
 * @param {'Login'|'Logout'|'FailedLogin'|'PasswordChange'|'LockoutTriggered'} entry.eventType
 * @param {string} [entry.clientIp]
 * @param {string} [entry.userAgent]
 * @param {string} [entry.sessionId]
 * @param {string} [entry.details]
 * @returns {Promise<void>}
 */
export async function writeLoginEvent(entry) {
  try {
    const eventType = LOGIN_EVENTS.has(entry.eventType) ? entry.eventType : 'FailedLogin';
    await query(
      `INSERT INTO LoginAudit
         (UserId, Username, EventType, ClientIp, UserAgent, SessionId, Details, EventDate)
       VALUES
         (@userId, @username, @eventType, @clientIp, @userAgent, @sessionId, @details, GETUTCDATE())`,
      {
        userId: { type: sql.Int, value: entry.userId ?? null },
        username: { type: sql.NVarChar(100), value: entry.username ?? null },
        eventType: { type: sql.NVarChar(30), value: eventType },
        clientIp: { type: sql.NVarChar(50), value: entry.clientIp ?? null },
        userAgent: { type: sql.NVarChar(500), value: entry.userAgent ?? null },
        sessionId: { type: sql.NVarChar(200), value: entry.sessionId ?? null },
        details: { type: sql.NVarChar(sql.MAX), value: entry.details ?? null },
      }
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[audit] writeLoginEvent failed:', err.message);
  }
}

export default { emitAudit, writeLoginEvent };
