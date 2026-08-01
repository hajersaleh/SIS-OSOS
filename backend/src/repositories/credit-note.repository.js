/**
 * @file repositories/credit-note.repository.js
 * @description Data access for CreditNote (WP-4.2): auto-generated corrections
 * against an issued Invoice when a refundable-fee course section is dropped.
 * CreditNote is header-level only (InvoiceId, no InvoiceLineId — see
 * 11_Finance_Billing.sql's table comment), so idempotency against a repeat
 * drop is enforced by soft-deactivating the reversed InvoiceLine rather than
 * tracking a line-to-note link. Own copy of finance.repository.js's
 * RowVersion optimistic-concurrency UPDATE pattern — replicated here rather
 * than imported, since finance.repository.js is owned by a parallel work
 * package (see refund.repository.js for the precedent of this convention).
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';
import { AppError } from '../shared/errors.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
};

/** Resolve a student's id from their portal user account (self-service listing scope). */
export async function findStudentIdByUserId(userId) {
  const r = await query(
    `SELECT StudentId FROM dbo.Student WHERE UserId = @userId AND IsActive = 1`,
    { userId: P.int(userId) }
  );
  return r.recordset[0]?.StudentId ?? null;
}

/* ========================================================================= */
/* INVOICE LINE LOOKUP (dropped-enrollment resolution)                       */
/* ========================================================================= */

/**
 * Resolve the still-active tuition InvoiceLine billed against a course
 * section for a student (the line billForEnrollment created via
 * SourceSectionId), joined to its FeeCategory refundability. Used when the
 * caller (registration.service.js#drop) has no InvoiceLineId of its own.
 */
export async function findInvoiceLineBySection(studentId, sectionId) {
  const r = await query(
    `SELECT TOP 1 il.InvoiceLineId, il.InvoiceId, il.NetAmount, il.FeeCategoryId, il.Description,
            fc.IsRefundable, fc.FeeCategoryCode, fc.FeeCategoryName
       FROM dbo.InvoiceLine il
       JOIN dbo.Invoice i ON i.InvoiceId = il.InvoiceId
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = il.FeeCategoryId
      WHERE il.SourceSectionId = @sectionId AND i.StudentId = @studentId
        AND il.IsActive = 1 AND i.IsActive = 1 AND i.Status <> N'Cancelled'
      ORDER BY il.InvoiceLineId DESC`,
    { sectionId: P.int(sectionId), studentId: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

/** Same lookup by explicit InvoiceLineId, scoped to the owning student for safety. */
export async function findInvoiceLineById(invoiceLineId, studentId) {
  const r = await query(
    `SELECT il.InvoiceLineId, il.InvoiceId, il.NetAmount, il.FeeCategoryId, il.Description,
            fc.IsRefundable, fc.FeeCategoryCode, fc.FeeCategoryName
       FROM dbo.InvoiceLine il
       JOIN dbo.Invoice i ON i.InvoiceId = il.InvoiceId
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = il.FeeCategoryId
      WHERE il.InvoiceLineId = @id AND i.StudentId = @studentId AND il.IsActive = 1 AND i.IsActive = 1`,
    { id: P.int(invoiceLineId), studentId: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

export async function findInvoiceForCredit(invoiceId) {
  const r = await query(
    `SELECT InvoiceId, InvoiceNumber, StudentId, TotalAmount, PaidAmount, Status, RowVersion
       FROM dbo.Invoice WHERE InvoiceId = @id AND IsActive = 1`,
    { id: P.int(invoiceId) }
  );
  return r.recordset[0] ?? null;
}

/* ========================================================================= */
/* CREDIT NOTE WRITE (transactional)                                        */
/* ========================================================================= */

export async function createCreditNoteTx(makeRequest, { creditNoteNumber, invoiceId, reason, amount }, actor) {
  const r = await makeRequest()
    .input('number', sql.NVarChar(50), creditNoteNumber)
    .input('invoiceId', sql.Int, invoiceId)
    .input('reason', sql.NVarChar(500), reason)
    .input('amount', sql.Decimal(18, 2), amount)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.CreditNote (CreditNoteNumber, InvoiceId, Reason, Amount, CreatedBy)
       OUTPUT INSERTED.CreditNoteId
       VALUES (@number, @invoiceId, @reason, @amount, @actor)`
    );
  return r.recordset[0].CreditNoteId;
}

/**
 * Soft-deactivate the reversed InvoiceLine so a repeat drop of the same
 * enrollment can never double-credit it (findInvoiceLineBySection only ever
 * sees IsActive = 1 lines).
 */
export async function deactivateInvoiceLineTx(makeRequest, invoiceLineId, actor) {
  await makeRequest()
    .input('id', sql.Int, invoiceLineId)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `UPDATE dbo.InvoiceLine SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE InvoiceLineId = @id`
    );
}

/**
 * Reverse a credited amount off an Invoice's running TotalAmount and
 * recompute Status, guarded by optimistic concurrency on RowVersion (own
 * copy of finance.repository.js's updateInvoiceAfterPayment /
 * refund.repository.js's updateInvoiceAfterRefund pattern). Throws a 409
 * AppError.conflict when RowVersion no longer matches.
 */
export async function updateInvoiceAfterCreditTx(makeRequest, invoiceId, newTotalAmount, newStatus, expectedRowVersion) {
  const r = await makeRequest()
    .input('id', sql.Int, invoiceId)
    .input('total', sql.Decimal(18, 2), newTotalAmount)
    .input('status', sql.NVarChar(20), newStatus)
    .input('expectedRowVersion', sql.VarBinary(8), expectedRowVersion)
    .query(
      // Symmetric to finance.repository.js#addInvoiceLineTx's bug-115 fix: a
      // credit note changes TotalAmount just as much as appending a line
      // does, so an already-Posted invoice must be re-queued for the ERP the
      // same way — otherwise the ERP silently keeps the pre-credit total
      // forever (found during regression testing, 2026-07-30).
      `UPDATE dbo.Invoice SET
          TotalAmount = @total, Status = @status, ModifiedDate = GETUTCDATE(),
          PostingStatus = CASE WHEN PostingStatus = N'Posted' THEN N'Unposted' ELSE PostingStatus END,
          ERPIntegrationStatus = CASE WHEN PostingStatus = N'Posted' THEN N'Pending' ELSE ERPIntegrationStatus END,
          ERPReferenceNumber = CASE WHEN PostingStatus = N'Posted' THEN NULL ELSE ERPReferenceNumber END
        WHERE InvoiceId = @id AND RowVersion = @expectedRowVersion`
    );
  if (r.rowsAffected[0] === 0) {
    throw AppError.conflict(
      'Invoice was modified by another transaction since it was last read. Reload the invoice and retry the credit.'
    );
  }
}

/* ========================================================================= */
/* CREDIT NOTE READ                                                          */
/* ========================================================================= */

export async function listCreditNotes({ studentId, invoiceId, page, size, offset }) {
  const clauses = ['cn.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('i.StudentId = @studentId'); params.studentId = P.int(studentId); }
  if (invoiceId) { clauses.push('cn.InvoiceId = @invoiceId'); params.invoiceId = P.int(invoiceId); }

  const baseFrom = `
    FROM dbo.CreditNote cn
    JOIN dbo.Invoice i ON i.InvoiceId = cn.InvoiceId
    JOIN dbo.Student s ON s.StudentId = i.StudentId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT cn.CreditNoteId, cn.CreditNoteNumber, cn.InvoiceId, i.InvoiceNumber, cn.Reason, cn.Amount,
              cn.PostingStatus, cn.CreatedDate, s.StudentId, s.StudentNumber, s.FullName AS StudentName
         ${baseFrom} ${where}
        ORDER BY cn.CreatedDate DESC, cn.CreditNoteId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export { transaction };

export default {
  findStudentIdByUserId,
  findInvoiceLineBySection,
  findInvoiceLineById,
  findInvoiceForCredit,
  createCreditNoteTx,
  deactivateInvoiceLineTx,
  updateInvoiceAfterCreditTx,
  listCreditNotes,
  transaction,
};
