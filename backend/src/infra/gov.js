/**
 * @file infra/gov.js
 * @description Outbound Government/Ministry statistical-reporting adapter
 * behind a common interface, selected by environment:
 *
 *   GOV_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real government portal: it synthesizes a
 * GovSubmissionRef, optionally simulates failures via GOV_DEV_FAIL_RATE, and
 * records every attempt via infra/integrationLog.js regardless of outcome.
 * This file is scaffolding only (mirrors WP-1.2's ERP/Payment adapters): it
 * proves the adapter shape end-to-end. Unlike LMS/HR (which sync on a
 * per-record event), a national higher-ed authority census is normally an
 * on-demand or scheduled per-semester submission — triggered here via
 * POST /reports/gov/enrollment-census, gated by INTEGRATIONS:APPROVE since
 * submitting official statistics to an external authority is a deliberate,
 * auditable act, not a byproduct of an unrelated CRUD save.
 *
 * ---------------------------------------------------------------------------
 * What GOV_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real government-portal client — every jurisdiction's higher-ed
 *     statistics authority exposes a different submission format/API (batch
 *     file upload, SOAP, REST), TBD by the institution's country, lazy-
 *     imported exactly like nodemailer in infra/delivery.js.
 *   - Connection/auth details via env vars (e.g. GOV_BASE_URL, GOV_API_KEY,
 *     GOV_INSTITUTION_CODE) — never hardcoded, never logged.
 *   - The real census payload schema mandated by that authority (this
 *     scaffolding's payload — enrollment counts by program/status — is a
 *     reasonable placeholder shape, not any specific country's actual form).
 *   - Idempotency: the same semester's census must be safely re-submittable
 *     (amendment/correction flow) without creating duplicate official
 *     records on the government side.
 * ---------------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import { logIntegration } from './integrationLog.js';

/**
 * @typedef {{ ok: true, govSubmissionRef: string } | { ok: false, error: string }} GovSubmitResult
 */

/**
 * Submit a per-semester enrollment census to the national higher-ed
 * statistics authority.
 * @param {{ semesterId: number, statusBreakdown: any[], byProgram: any[], submittedByUser?: string }} params
 * @returns {Promise<GovSubmitResult>}
 */
export async function submitEnrollmentCensus({ semesterId, statusBreakdown, byProgram, submittedByUser }) {
  const mode = (process.env.GOV_MODE || 'dev').toLowerCase();
  const correlationId = crypto.randomUUID();
  const endpoint = 'dev://gov/enrollment-census';
  const externalRefNo = `CENSUS-SEM-${semesterId}`;

  if (mode === 'live') {
    throw new Error('GOV_MODE=live is not implemented yet (scaffolding only)');
  }

  const failRate = Math.min(1, Math.max(0, Number(process.env.GOV_DEV_FAIL_RATE) || 0));
  const shouldFail = failRate > 0 && Math.random() < failRate;
  const payload = { semesterId, statusBreakdown, byProgram, submittedByUser };

  if (shouldFail) {
    const errorMessage = `Simulated Government submission failure (GOV_DEV_FAIL_RATE=${failRate})`;
    await logIntegration({
      systemCode: 'GOV', direction: 'Outbound', endpoint, externalRefNo,
      requestPayload: payload, status: 'Failed', errorMessage, correlationId,
    });
    return { ok: false, error: errorMessage };
  }

  const govSubmissionRef = `GOV-DEV-${crypto.randomUUID()}`;
  await logIntegration({
    systemCode: 'GOV', direction: 'Outbound', endpoint, externalRefNo,
    requestPayload: payload,
    responsePayload: { govSubmissionRef },
    status: 'Success', correlationId,
  });
  return { ok: true, govSubmissionRef };
}

export default { submitEnrollmentCensus };
