/**
 * @file repositories/debit-note.repository.js
 * @description Data access for DebitNote (WP-4.2): manual staff-issued
 * charges against a student, optionally linked to an existing Invoice (in
 * which case the charge is folded into the Invoice's running TotalAmount,
 * mirroring how finance.repository.js#addInvoiceLineTx bumps TotalAmount for
 * an ordinary invoice line). Own copy of the RowVersion optimistic-
 * concurrency UPDATE pattern (see credit-note.repository.js / refund.repository.js
 * for the same convention) — not imported from finance.repository.js, which
 * is owned by a parallel work package.
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';
import { AppError } from '../shared/errors.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv20 = P.str(20);

/** Resolve a student's id from their portal user account (self-service listing scope). */
export async function findStudentIdByUserId(userId) {
  const r = await query(
    `SELECT StudentId FROM dbo.Student WHERE UserId = @userId AND IsActive = 1`,
    { userId: P.int(userId) }
  );
  return r.recordset[0]?.StudentId ?? null;
}

export async function findStudentById(studentId) {
  const r = await query(
    `SELECT StudentId, StudentNumber, FullName, UserId, Email, Phone
       FROM dbo.Student WHERE StudentId = @id AND IsActive = 1`,
    { id: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

/** Invoice row for a debit-charge target, scoped to the owning student. */
export async function findInvoiceForDebit(invoiceId, studentId) {
  const r = await query(
    `SELECT InvoiceId, StudentId, TotalAmount, PaidAmount, Status, RowVersion
       FROM dbo.Invoice WHERE InvoiceId = @id AND StudentId = @studentId AND IsActive = 1`,
    { id: P.int(invoiceId), studentId: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

/* ========================================================================= */
/* WRITE                                                                     */
/* ========================================================================= */

export async function createDebitNoteTx(makeRequest, { debitNoteNumber, studentId, invoiceId, amount, reason, description }, actor) {
  const r = await makeRequest()
    .input('number', sql.NVarChar(50), debitNoteNumber)
    .input('studentId', sql.Int, studentId)
    .input('invoiceId', sql.Int, invoiceId ?? null)
    .input('amount', sql.Decimal(18, 2), amount)
    .input('reason', sql.NVarChar(200), reason)
    .input('description', sql.NVarChar(500), description ?? null)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.DebitNote (DebitNoteNumber, StudentId, InvoiceId, Amount, Reason, Description, Status, CreatedBy)
       OUTPUT INSERTED.DebitNoteId
       VALUES (@number, @studentId, @invoiceId, @amount, @reason, @description, N'Issued', @actor)`
    );
  return r.recordset[0].DebitNoteId;
}

/** Fold a debit charge into an Invoice's running TotalAmount (own copy of the append-a-charge pattern). */
export async function updateInvoiceAfterDebitTx(makeRequest, invoiceId, newTotalAmount, newStatus, expectedRowVersion) {
  const r = await makeRequest()
    .input('id', sql.Int, invoiceId)
    .input('total', sql.Decimal(18, 2), newTotalAmount)
    .input('status', sql.NVarChar(20), newStatus)
    .input('expectedRowVersion', sql.VarBinary(8), expectedRowVersion)
    .query(
      `UPDATE dbo.Invoice SET TotalAmount = @total, Status = @status, ModifiedDate = GETUTCDATE()
        WHERE InvoiceId = @id AND RowVersion = @expectedRowVersion`
    );
  if (r.rowsAffected[0] === 0) {
    throw AppError.conflict(
      'Invoice was modified by another transaction since it was last read. Reload the invoice and retry.'
    );
  }
}

export async function updateDebitNoteStatusTx(makeRequest, debitNoteId, status, actor) {
  const r = await makeRequest()
    .input('id', sql.Int, debitNoteId)
    .input('status', sql.NVarChar(20), status)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `UPDATE dbo.DebitNote SET Status = @status, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE DebitNoteId = @id AND IsActive = 1;
       SELECT @@ROWCOUNT AS Affected;`
    );
  return r.recordset[0].Affected > 0;
}

/* ========================================================================= */
/* READ                                                                      */
/* ========================================================================= */

export async function findDebitNoteById(debitNoteId) {
  const r = await query(
    `SELECT dn.DebitNoteId, dn.DebitNoteNumber, dn.StudentId, dn.InvoiceId, dn.Amount, dn.Reason,
            dn.Description, dn.Status, dn.PostingStatus, dn.CreatedBy, dn.CreatedDate,
            dn.ModifiedBy, dn.ModifiedDate, s.StudentNumber, s.FullName AS StudentName
       FROM dbo.DebitNote dn
       JOIN dbo.Student s ON s.StudentId = dn.StudentId
      WHERE dn.DebitNoteId = @id AND dn.IsActive = 1`,
    { id: P.int(debitNoteId) }
  );
  return r.recordset[0] ?? null;
}

export async function listDebitNotes({ studentId, status, page, size, offset }) {
  const clauses = ['dn.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('dn.StudentId = @studentId'); params.studentId = P.int(studentId); }
  if (status) { clauses.push('dn.Status = @status'); params.status = nv20(status); }

  const baseFrom = `FROM dbo.DebitNote dn JOIN dbo.Student s ON s.StudentId = dn.StudentId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT dn.DebitNoteId, dn.DebitNoteNumber, dn.StudentId, dn.InvoiceId, dn.Amount, dn.Reason,
              dn.Description, dn.Status, dn.PostingStatus, dn.CreatedDate,
              s.StudentNumber, s.FullName AS StudentName
         ${baseFrom} ${where}
        ORDER BY dn.CreatedDate DESC, dn.DebitNoteId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export { transaction };

export default {
  findStudentIdByUserId,
  findStudentById,
  findInvoiceForDebit,
  createDebitNoteTx,
  updateInvoiceAfterDebitTx,
  updateDebitNoteStatusTx,
  findDebitNoteById,
  listDebitNotes,
  transaction,
};
