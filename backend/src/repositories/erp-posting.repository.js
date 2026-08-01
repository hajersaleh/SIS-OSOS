/**
 * @file repositories/erp-posting.repository.js
 * @description Data access for ERP Posting + Period Close (WP-2.5): own
 * parameterized SQL directly against dbo.Invoice / dbo.Receipt for posting
 * state (PostingStatus / ERPIntegrationStatus / ERPReferenceNumber, added by
 * the WP-1.2 ERP scaffolding — see 11_Finance_Billing.sql), plus the
 * ERPPostingBatch / ERPPostingBatchLine audit trail (script 32).
 *
 * Deliberately does NOT import repositories/finance.repository.js — this
 * module is read/write against the same tables but through its own queries,
 * per the WP-2.5 isolation boundary (finance.repository.js is owned by a
 * sibling agent in this parallel build).
 */

import { query, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
};
const nv20 = P.str(20);
const nv100 = P.str(100);
const nv500 = P.str(500);

/* ========================================================================= */
/* Unposted document discovery (Invoice + Receipt)                          */
/* ========================================================================= */

/**
 * All Invoice/Receipt rows currently Unposted, oldest first (FIFO posting).
 * @returns {Promise<Array<{documentType:string, documentId:number, documentNumber:string, amount:number, documentDate:Date, studentId:number}>>}
 */
export async function getUnpostedDocuments() {
  const r = await query(
    `SELECT 'Invoice' AS DocumentType, InvoiceId AS DocumentId, InvoiceNumber AS DocumentNumber,
            TotalAmount AS Amount, IssueDate AS DocumentDate, StudentId
       FROM dbo.Invoice
      WHERE PostingStatus = N'Unposted' AND IsActive = 1
     UNION ALL
     SELECT 'Receipt' AS DocumentType, ReceiptId AS DocumentId, ReceiptNumber AS DocumentNumber,
            Amount AS Amount, CAST(ReceiptDate AS DATE) AS DocumentDate, StudentId
       FROM dbo.Receipt
      WHERE PostingStatus = N'Unposted' AND IsActive = 1
      ORDER BY DocumentDate ASC`
  );
  return r.recordset;
}

/**
 * Count Unposted documents dated on/before `endDate` — the period-close gate.
 * @param {Date|string} endDate
 * @returns {Promise<number>}
 */
export async function countUnpostedThroughDate(endDate) {
  const r = await query(
    `SELECT
       (SELECT COUNT(*) FROM dbo.Invoice WHERE PostingStatus = N'Unposted' AND IsActive = 1 AND IssueDate <= @endDate)
       +
       (SELECT COUNT(*) FROM dbo.Receipt WHERE PostingStatus = N'Unposted' AND IsActive = 1 AND CAST(ReceiptDate AS DATE) <= @endDate)
       AS BlockingCount`,
    { endDate: P.date(endDate) }
  );
  return Number(r.recordset[0].BlockingCount);
}

/**
 * Mark a document Posted with its ERP reference number.
 * @param {'Invoice'|'Receipt'} docType
 * @param {number} docId
 * @param {string} erpRef
 * @param {string} actor
 */
export async function markPosted(docType, docId, erpRef, actor) {
  const table = docType === 'Invoice' ? 'dbo.Invoice' : 'dbo.Receipt';
  const idCol = docType === 'Invoice' ? 'InvoiceId' : 'ReceiptId';
  await query(
    `UPDATE ${table}
        SET PostingStatus = N'Posted', ERPIntegrationStatus = N'Success',
            ERPReferenceNumber = @erpRef, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ${idCol} = @id`,
    { id: P.int(docId), erpRef: nv100(erpRef), actor: nv100(actor) }
  );
}

/**
 * Mark a document Failed with the ERP adapter's error message.
 * @param {'Invoice'|'Receipt'} docType
 * @param {number} docId
 * @param {string} errorMsg
 * @param {string} actor
 */
export async function markFailed(docType, docId, errorMsg, actor) {
  const table = docType === 'Invoice' ? 'dbo.Invoice' : 'dbo.Receipt';
  const idCol = docType === 'Invoice' ? 'InvoiceId' : 'ReceiptId';
  await query(
    `UPDATE ${table}
        SET PostingStatus = N'Failed', ERPIntegrationStatus = N'Failed',
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ${idCol} = @id`,
    { id: P.int(docId), actor: nv100(actor) }
  );
}

/**
 * Fetch a document's number (for posting to ERP) by type+id.
 * @param {'Invoice'|'Receipt'} docType
 * @param {number} docId
 */
export async function findDocumentNumber(docType, docId) {
  if (docType === 'Invoice') {
    const r = await query(`SELECT InvoiceNumber AS DocumentNumber FROM dbo.Invoice WHERE InvoiceId = @id`, {
      id: P.int(docId),
    });
    return r.recordset[0]?.DocumentNumber ?? null;
  }
  const r = await query(`SELECT ReceiptNumber AS DocumentNumber FROM dbo.Receipt WHERE ReceiptId = @id`, {
    id: P.int(docId),
  });
  return r.recordset[0]?.DocumentNumber ?? null;
}

/* ========================================================================= */
/* ERPPostingBatch / ERPPostingBatchLine                                    */
/* ========================================================================= */

/**
 * Create the batch header row (Status='Running') before iterating documents.
 * @param {number} documentCount
 * @param {string} actor
 * @returns {Promise<number>} ERPPostingBatchId
 */
export async function createBatch(documentCount, actor) {
  const r = await query(
    `INSERT INTO dbo.ERPPostingBatch (RunDate, DocumentCount, SuccessCount, FailedCount, Status, CreatedBy)
     OUTPUT INSERTED.ERPPostingBatchId
     VALUES (GETUTCDATE(), @documentCount, 0, 0, N'Running', @actor)`,
    { documentCount: P.int(documentCount), actor: nv100(actor) }
  );
  return r.recordset[0].ERPPostingBatchId;
}

/**
 * Finalize the batch header with success/failure counts and terminal status.
 * @param {number} batchId
 * @param {number} successCount
 * @param {number} failedCount
 * @param {string} actor
 */
export async function finalizeBatch(batchId, successCount, failedCount, actor) {
  const status = failedCount > 0 ? 'CompletedWithErrors' : 'Completed';
  await query(
    `UPDATE dbo.ERPPostingBatch
        SET SuccessCount = @successCount, FailedCount = @failedCount, Status = @status,
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ERPPostingBatchId = @id`,
    { id: P.int(batchId), successCount: P.int(successCount), failedCount: P.int(failedCount), status: nv20(status), actor: nv100(actor) }
  );
  return status;
}

/**
 * Append one document-attempt line to a batch.
 * @param {number} batchId
 * @param {'Invoice'|'Receipt'} docType
 * @param {number} docId
 * @param {'Posted'|'Failed'} status
 * @param {string|null} errorMessage
 * @param {string} actor
 */
export async function addBatchLine(batchId, docType, docId, status, errorMessage, actor) {
  await query(
    `INSERT INTO dbo.ERPPostingBatchLine (ERPPostingBatchId, DocumentType, DocumentId, Status, ErrorMessage, CreatedBy)
     VALUES (@batchId, @docType, @docId, @status, @errorMessage, @actor)`,
    {
      batchId: P.int(batchId),
      docType: nv20(docType),
      docId: P.int(docId),
      status: nv20(status),
      errorMessage: nv500(errorMessage),
      actor: nv100(actor),
    }
  );
}

/**
 * Paginated list of posting batches, newest first.
 * @param {{page:number, size:number, offset:number}} p
 */
export async function listBatches({ page, size, offset }) {
  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.ERPPostingBatch`).then((r) => r.recordset[0].Total),
    query(
      `SELECT ERPPostingBatchId, RunDate, DocumentCount, SuccessCount, FailedCount, Status, CreatedBy, CreatedDate
         FROM dbo.ERPPostingBatch
        ORDER BY ERPPostingBatchId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/**
 * Fetch a single batch header plus its lines (for detail views).
 * @param {number} batchId
 */
export async function getBatchWithLines(batchId) {
  const header = await query(
    `SELECT ERPPostingBatchId, RunDate, DocumentCount, SuccessCount, FailedCount, Status, CreatedBy, CreatedDate
       FROM dbo.ERPPostingBatch WHERE ERPPostingBatchId = @id`,
    { id: P.int(batchId) }
  );
  if (!header.recordset[0]) return null;
  const lines = await query(
    `SELECT ERPPostingBatchLineId, DocumentType, DocumentId, Status, ErrorMessage
       FROM dbo.ERPPostingBatchLine WHERE ERPPostingBatchId = @id ORDER BY ERPPostingBatchLineId`,
    { id: P.int(batchId) }
  );
  return { ...header.recordset[0], lines: lines.recordset };
}

export default {
  getUnpostedDocuments,
  countUnpostedThroughDate,
  markPosted,
  markFailed,
  findDocumentNumber,
  createBatch,
  finalizeBatch,
  addBatchLine,
  listBatches,
  getBatchWithLines,
};
