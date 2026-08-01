/**
 * @file modules/attendance/attendance.notify.js
 * @description Thin bridge to the shared, data-driven notification engine
 * (engine/notification/notification.engine.js) — the same one registration/finance use.
 * Attendance events are matched against NotificationRule rows by eventCode; channels and
 * templates are entirely data-driven (see Database/Seeds for the seeded ATT_* rules).
 *
 * This is fire-and-forget: a notification failure must never fail an attendance
 * transaction (PRD ATT-B-06) — the underlying engine already contains failures
 * per-rule/per-recipient and never throws.
 */

import { notify as engineNotify } from '../../engine/notification/notification.engine.js';

/**
 * Emit a business event to the notification engine.
 * @param {string} eventCode - e.g. 'ATT_WARNING', 'ATT_EXCUSE_SUBMITTED', 'ATT_EXCUSE_DECISION'
 * @param {object} payload
 * @param {Array<{userId?:number, email?:string, phone?:string}>} payload.recipients
 * @param {Record<string, any>} [payload.data] - placeholder values
 * @param {string} [payload.entityType]
 * @param {number} [payload.entityId]
 * @returns {Promise<void>}
 */
export async function notify(eventCode, payload) {
  try {
    await engineNotify(eventCode, payload);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[attendance.notify] '${eventCode}' failed:`, err.message);
  }
}

export default { notify };
