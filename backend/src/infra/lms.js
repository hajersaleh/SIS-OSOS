/**
 * @file infra/lms.js
 * @description Outbound LMS roster-sync adapter behind a common interface,
 * selected by environment:
 *
 *   LMS_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real LMS: it synthesizes an LmsCourseRef,
 * optionally simulates failures via LMS_DEV_FAIL_RATE (for exercising a
 * caller's best-effort/fail-open handling), and records every attempt via
 * infra/integrationLog.js regardless of outcome. This file is scaffolding
 * only (mirrors WP-1.2's ERP/Payment adapters): it proves the adapter shape
 * end-to-end. Called best-effort from registration.service.js's enroll()/
 * drop() — an LMS outage must never block a registration commit that has
 * already succeeded in the SIS.
 *
 * ---------------------------------------------------------------------------
 * What LMS_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real LMS client (Moodle web services, Canvas REST API, Blackboard
 *     REST, etc. — TBD by the institution's chosen LMS), lazy-imported
 *     exactly like nodemailer in infra/delivery.js.
 *   - Connection/auth details via env vars (e.g. LMS_BASE_URL, LMS_API_TOKEN)
 *     — never hardcoded, never logged.
 *   - A course-code / section-code -> LMS course-shell mapping table (most
 *     LMSes key rosters by their own internal course id, not the SIS's).
 *   - syncEnrollment(): call the LMS's real enrol/unenrol API for the mapped
 *     course shell and student, and surface its real membership reference
 *     instead of a synthetic one.
 *   - Idempotency: re-syncing an already-enrolled student must be a no-op on
 *     the LMS side, not an error — most LMS enrol APIs are naturally
 *     idempotent, but this must be verified per-LMS.
 *   - Retry/backoff and a real exception queue for failed syncs (Integration-
 *     Log's Status='Retried'/'DeadLetter' states, not exercised by dev mode).
 * ---------------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import { logIntegration } from './integrationLog.js';

/**
 * @typedef {{ ok: true, lmsCourseRef: string } | { ok: false, error: string }} LmsSyncResult
 */

/**
 * Sync a single enrollment/drop event to the LMS roster.
 * @param {{ studentId: number, sectionId: number, courseCode?: string, sectionCode?: string, action: 'enroll'|'drop' }} params
 * @returns {Promise<LmsSyncResult>}
 */
export async function syncEnrollment({ studentId, sectionId, courseCode, sectionCode, action }) {
  const mode = (process.env.LMS_MODE || 'dev').toLowerCase();
  const correlationId = crypto.randomUUID();
  const endpoint = `dev://lms/${action}`;

  if (mode === 'live') {
    throw new Error('LMS_MODE=live is not implemented yet (scaffolding only)');
  }

  const failRate = Math.min(1, Math.max(0, Number(process.env.LMS_DEV_FAIL_RATE) || 0));
  const shouldFail = failRate > 0 && Math.random() < failRate;
  const externalRefNo = `${courseCode ?? 'CRS'}-${sectionCode ?? sectionId}-${studentId}`;

  if (shouldFail) {
    const errorMessage = `Simulated LMS ${action} failure (LMS_DEV_FAIL_RATE=${failRate})`;
    await logIntegration({
      systemCode: 'LMS', direction: 'Outbound', endpoint, externalRefNo,
      requestPayload: { studentId, sectionId, courseCode, sectionCode, action },
      status: 'Failed', errorMessage, correlationId,
    });
    return { ok: false, error: errorMessage };
  }

  const lmsCourseRef = `LMS-DEV-${crypto.randomUUID()}`;
  await logIntegration({
    systemCode: 'LMS', direction: 'Outbound', endpoint, externalRefNo,
    requestPayload: { studentId, sectionId, courseCode, sectionCode, action },
    responsePayload: { lmsCourseRef },
    status: 'Success', correlationId,
  });
  return { ok: true, lmsCourseRef };
}

export default { syncEnrollment };
