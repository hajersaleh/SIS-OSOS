/**
 * @file infra/integrationLog.js
 * @description Single write path into `dbo.IntegrationLog` (script 21) — the
 * integration hub's message log for every inbound/outbound call to an
 * external system (payment gateway, ERP, SMS, email, SSO, LMS, HR, Gov).
 *
 * `IntegrationLog` stores a `PayloadHash`, not the raw request/response body
 * (no such column exists on the table — see 21_Audit.sql) — this keeps the
 * log lightweight and avoids persisting potentially sensitive payloads
 * (card data, PII) verbatim. Callers may still pass `requestPayload`/
 * `responsePayload`; they are hashed (SHA-256) for correlation/debugging,
 * never stored raw. If a caller needs the full payload for replay/audit,
 * that belongs in the module's own domain table (e.g. PaymentTransaction.RawPayload),
 * not here.
 *
 * Fire-and-forget, mirroring shared/audit/audit.service.js: a logging
 * failure must never fail the business/integration call that triggered it.
 *
 * Public API:
 *   logIntegration(entry) → Promise<void>  (never rejects)
 */

import crypto from 'node:crypto';
import { query, sql } from './db.js';

/** Direction values permitted by CK_IntegrationLog_Direction. */
const DIRECTIONS = new Set(['Outbound', 'Inbound']);

/** Status values permitted by CK_IntegrationLog_Status. */
const STATUSES = new Set(['Pending', 'Success', 'Failed', 'Retried', 'DeadLetter']);

/**
 * Deterministically hash a request/response payload pair for correlation
 * without persisting the raw content.
 * @param {any} requestPayload
 * @param {any} responsePayload
 * @returns {string|null}
 */
function hashPayload(requestPayload, responsePayload) {
  if (requestPayload == null && responsePayload == null) return null;
  try {
    const material = JSON.stringify({ requestPayload, responsePayload });
    return crypto.createHash('sha256').update(material).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Record one integration attempt into IntegrationLog.
 * @param {object} entry
 * @param {string} entry.systemCode - e.g. 'PAYMENT', 'ERP', 'SMS', 'EMAIL'.
 * @param {'Outbound'|'Inbound'} [entry.direction] - defaults to 'Outbound'.
 * @param {string} [entry.endpoint]
 * @param {string} [entry.externalRefNo] - idempotency key (gateway txn id, ERP doc no, ...).
 * @param {any} [entry.requestPayload] - hashed, never stored raw.
 * @param {any} [entry.responsePayload] - hashed, never stored raw.
 * @param {'Pending'|'Success'|'Failed'|'Retried'|'DeadLetter'} entry.status
 * @param {number} [entry.httpStatus]
 * @param {string} [entry.errorMessage]
 * @param {string} [entry.correlationId]
 * @returns {Promise<void>}
 */
export async function logIntegration(entry) {
  try {
    const direction = DIRECTIONS.has(entry.direction) ? entry.direction : 'Outbound';
    const status = STATUSES.has(entry.status) ? entry.status : 'Pending';
    const payloadHash = hashPayload(entry.requestPayload, entry.responsePayload);

    await query(
      `INSERT INTO IntegrationLog
         (SystemCode, Direction, Endpoint, ExternalRefNo, PayloadHash, Status,
          HttpStatus, ErrorMessage, CorrelationId, EventDate)
       VALUES
         (@systemCode, @direction, @endpoint, @externalRefNo, @payloadHash, @status,
          @httpStatus, @errorMessage, @correlationId, GETUTCDATE())`,
      {
        systemCode: { type: sql.NVarChar(50), value: entry.systemCode },
        direction: { type: sql.NVarChar(10), value: direction },
        endpoint: { type: sql.NVarChar(500), value: entry.endpoint ?? null },
        externalRefNo: { type: sql.NVarChar(200), value: entry.externalRefNo ?? null },
        payloadHash: { type: sql.NVarChar(128), value: payloadHash },
        status: { type: sql.NVarChar(20), value: status },
        httpStatus: { type: sql.Int, value: entry.httpStatus ?? null },
        errorMessage: { type: sql.NVarChar(sql.MAX), value: entry.errorMessage ?? null },
        correlationId: { type: sql.NVarChar(200), value: entry.correlationId ?? null },
      }
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[integrationLog] logIntegration failed:', err.message);
  }
}

export default { logIntegration };
