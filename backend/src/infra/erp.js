/**
 * @file infra/erp.js
 * @description Outbound ERP posting adapter behind a common interface,
 * selected by environment:
 *
 *   ERP_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real ERP: it synthesizes an ERPReferenceNumber,
 * optionally simulates failures via ERP_DEV_FAIL_RATE (for exercising a
 * consuming module's exception-queue/retry handling), and records every
 * attempt via infra/integrationLog.js regardless of outcome. This file is
 * scaffolding only (WP-1.2): it proves the adapter shape end-to-end. The
 * full posting business flow (which modules call it, exception-queue UI,
 * reconciliation) is built by a later work package on top of this.
 *
 * ---------------------------------------------------------------------------
 * What ERP_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real ERP client (SAP/Oracle/Dynamics/etc. — TBD by the institution's
 *     chosen ERP), lazy-imported exactly like nodemailer in infra/delivery.js,
 *     so 'dev' deployments never need the dependency installed.
 *   - Connection/auth details via env vars (e.g. ERP_BASE_URL, ERP_CLIENT_ID,
 *     ERP_CLIENT_SECRET) — never hardcoded, never logged.
 *   - postDocument(): map {documentType, documentId, documentNumber, amount,
 *     glLines} to the ERP's actual document-posting API/format (e.g. SAP
 *     IDoc/BAPI, OData batch), submit it, and surface the ERP's real document
 *     reference number instead of a synthetic one.
 *   - Idempotency: the ERP call must be safe to retry with the same
 *     documentId without double-posting (use documentId/documentNumber as
 *     the idempotency key on the ERP side, or check IntegrationLog first).
 *   - Retry/backoff and a real exception queue for failed postings, feeding
 *     IntegrationLog's Status='Retried'/'DeadLetter' states (columns already
 *     exist; not exercised by dev mode) and the caller's
 *     PostingStatus/ERPIntegrationStatus/ERPReferenceNumber columns.
 * ---------------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import { logIntegration } from './integrationLog.js';
import { query, sql } from './db.js';

/**
 * @typedef {{ ok: true, erpReferenceNumber: string } | { ok: false, error: string }} ErpPostResult
 */

/**
 * Cross-database write into ERP_Posted_Docs.dbo.ERPPostedTransaction (script
 * 58) — the mock ERP's own "received documents" table. Same connection/pool
 * as SIS_V1 (3-part name), no separate pool needed since both databases live
 * on the same server instance. The reference number is generated HERE, from
 * this table's own identity sequence, so it behaves like a real external
 * system assigning its own document number on receipt rather than echoing a
 * client-supplied value. Never throws — a failure to persist the mock-ERP
 * mirror must not fail the (already-succeeded, from the SIS's perspective)
 * posting call itself.
 * @returns {Promise<string|null>} the mock ERP's issued reference number, or null on failure.
 */
async function writeToMockErp({ documentType, documentId, documentNumber, amount, glLines, correlationId, postedByUser }) {
  try {
    const result = await query(
      `DECLARE @NewId BIGINT;
       DECLARE @RefNo NVARCHAR(100);

       INSERT INTO ERP_Posted_Docs.dbo.ERPPostedTransaction
         (SourceSystem, DocumentType, DocumentId, DocumentNumber, Amount, GLLines, RawPayload, CorrelationId, PostedByUser)
       VALUES
         (N'SIS', @documentType, @documentId, @documentNumber, @amount, @glLines, @rawPayload, @correlationId, @postedByUser);

       SET @NewId = SCOPE_IDENTITY();
       SET @RefNo = N'ERP-' + CAST(YEAR(GETUTCDATE()) AS NVARCHAR(4)) + N'-' + RIGHT(N'000000' + CAST(@NewId AS NVARCHAR(20)), 6);

       UPDATE ERP_Posted_Docs.dbo.ERPPostedTransaction SET ERPReferenceNumber = @RefNo WHERE ERPPostedTransactionId = @NewId;

       SELECT @RefNo AS erpReferenceNumber;`,
      {
        documentType: { type: sql.NVarChar(50), value: documentType },
        documentId: { type: sql.Int, value: documentId },
        documentNumber: { type: sql.NVarChar(100), value: documentNumber },
        amount: { type: sql.Decimal(18, 2), value: amount },
        glLines: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(glLines ?? []) },
        rawPayload: { type: sql.NVarChar(sql.MAX), value: JSON.stringify({ documentType, documentId, documentNumber, amount, glLines }) },
        correlationId: { type: sql.NVarChar(200), value: correlationId ?? null },
        postedByUser: { type: sql.NVarChar(100), value: postedByUser ?? null },
      }
    );
    return result.recordset?.[0]?.erpReferenceNumber ?? null;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[erp:dev] writeToMockErp failed (ERP_Posted_Docs unreachable?):', err.message);
    return null;
  }
}

/**
 * Post a financial document (invoice, receipt, credit note, ...) to the ERP.
 * @param {{ documentType: string, documentId: number|string, documentNumber: string, amount: number, glLines?: any[], postedByUser?: string }} params
 * @returns {Promise<ErpPostResult>}
 */
export async function postDocument({ documentType, documentId, documentNumber, amount, glLines = [], postedByUser } = {}) {
  const mode = (process.env.ERP_MODE || 'dev').toLowerCase();
  const correlationId = crypto.randomUUID();

  if (mode === 'live') {
    // Real ERP client lazy-import + document-posting call lands with a
    // future work package. See the doc comment above for the exact shape.
    throw new Error('ERP_MODE=live is not implemented yet (WP-1.2 scaffolding only)');
  }

  // dev adapter: optionally simulate a failure so consumers can test their
  // exception-queue handling without a real ERP outage.
  const failRate = Math.min(1, Math.max(0, Number(process.env.ERP_DEV_FAIL_RATE) || 0));
  const shouldFail = failRate > 0 && Math.random() < failRate;

  if (shouldFail) {
    const errorMessage = `Simulated ERP posting failure (ERP_DEV_FAIL_RATE=${failRate})`;

    await logIntegration({
      systemCode: 'ERP',
      direction: 'Outbound',
      endpoint: 'dev://erp/postDocument',
      externalRefNo: documentNumber,
      requestPayload: { documentType, documentId, documentNumber, amount, glLines },
      responsePayload: null,
      status: 'Failed',
      errorMessage,
      correlationId,
    });

    // eslint-disable-next-line no-console
    console.log(`[erp:dev] postDocument FAILED (simulated) documentNumber=${documentNumber}`);

    return { ok: false, error: errorMessage };
  }

  // A failed simulated post above never reaches this point — matching a real
  // ERP, only documents that actually arrive get persisted in its inbox.
  const erpReferenceNumber = await writeToMockErp({
    documentType, documentId, documentNumber, amount, glLines, correlationId, postedByUser,
  });
  // Fallback if the mock-ERP database is unreachable, so a local dev DB
  // outage on the SECOND database doesn't break the posting flow the caller
  // is actually testing.
  const finalReferenceNumber = erpReferenceNumber ?? `ERP-DEV-${crypto.randomUUID()}`;

  await logIntegration({
    systemCode: 'ERP',
    direction: 'Outbound',
    endpoint: 'dev://erp/postDocument',
    externalRefNo: documentNumber,
    requestPayload: { documentType, documentId, documentNumber, amount, glLines },
    responsePayload: { erpReferenceNumber: finalReferenceNumber },
    status: 'Success',
    correlationId,
  });

  // eslint-disable-next-line no-console
  console.log(`[erp:dev] postDocument OK documentNumber=${documentNumber} -> ${finalReferenceNumber}`);

  return { ok: true, erpReferenceNumber: finalReferenceNumber };
}

export default { postDocument };
