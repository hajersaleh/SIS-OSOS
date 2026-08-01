/**
 * @file infra/hr.js
 * @description Outbound HR staff-record sync adapter behind a common
 * interface, selected by environment:
 *
 *   HR_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real HR system: it synthesizes an
 * HrEmployeeRef, optionally simulates failures via HR_DEV_FAIL_RATE, and
 * records every attempt via infra/integrationLog.js regardless of outcome.
 * This file is scaffolding only (mirrors WP-1.2's ERP/Payment adapters): it
 * proves the adapter shape end-to-end. Called best-effort from
 * masters.service.js's staffService.create()/update() — an HR outage must
 * never block a StaffMember record that has already been saved in the SIS.
 *
 * ---------------------------------------------------------------------------
 * What HR_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real HR client (Workday, SAP SuccessFactors, Oracle HCM, etc. — TBD
 *     by the institution's chosen HRIS), lazy-imported exactly like
 *     nodemailer in infra/delivery.js.
 *   - Connection/auth details via env vars (e.g. HR_BASE_URL, HR_API_TOKEN)
 *     — never hardcoded, never logged.
 *   - A decision on system of record: most institutions treat HR as the
 *     source of truth for employment data (hire date, employment status,
 *     job title) and the SIS as the source of truth for academic role
 *     (teaching load, advisee assignment) — syncStaffRecord() below is a
 *     one-way SIS -> HR push of the academic-facing subset; a live rollout
 *     may additionally need an inbound pull for HR-owned fields, which is a
 *     separate adapter direction, not implemented here.
 *   - Idempotency: keyed on StaffMember.StaffNumber, which must map to a
 *     stable HR employee identifier the HR system already recognizes.
 *   - Retry/backoff and a real exception queue for failed syncs (Integration-
 *     Log's Status='Retried'/'DeadLetter' states, not exercised by dev mode).
 * ---------------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import { logIntegration } from './integrationLog.js';

/**
 * @typedef {{ ok: true, hrEmployeeRef: string } | { ok: false, error: string }} HrSyncResult
 */

/**
 * Push a StaffMember's academic-facing record to the HR system.
 * @param {{ staffId: number, staffNumber: string, fullName?: string, departmentId?: number, jobTitle?: string, action: 'create'|'update' }} params
 * @returns {Promise<HrSyncResult>}
 */
export async function syncStaffRecord({ staffId, staffNumber, fullName, departmentId, jobTitle, action }) {
  const mode = (process.env.HR_MODE || 'dev').toLowerCase();
  const correlationId = crypto.randomUUID();
  const endpoint = `dev://hr/${action}`;

  if (mode === 'live') {
    throw new Error('HR_MODE=live is not implemented yet (scaffolding only)');
  }

  const failRate = Math.min(1, Math.max(0, Number(process.env.HR_DEV_FAIL_RATE) || 0));
  const shouldFail = failRate > 0 && Math.random() < failRate;

  if (shouldFail) {
    const errorMessage = `Simulated HR ${action} failure (HR_DEV_FAIL_RATE=${failRate})`;
    await logIntegration({
      systemCode: 'HR', direction: 'Outbound', endpoint, externalRefNo: staffNumber,
      requestPayload: { staffId, staffNumber, fullName, departmentId, jobTitle, action },
      status: 'Failed', errorMessage, correlationId,
    });
    return { ok: false, error: errorMessage };
  }

  const hrEmployeeRef = `HR-DEV-${crypto.randomUUID()}`;
  await logIntegration({
    systemCode: 'HR', direction: 'Outbound', endpoint, externalRefNo: staffNumber,
    requestPayload: { staffId, staffNumber, fullName, departmentId, jobTitle, action },
    responsePayload: { hrEmployeeRef },
    status: 'Success', correlationId,
  });
  return { ok: true, hrEmployeeRef };
}

export default { syncStaffRecord };
