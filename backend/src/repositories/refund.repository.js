/**
 * @file repositories/refund.repository.js
 * @description Data access for the Refunds + Dunning module (WP-2.3): Refund
 * request/approval/processing (against dbo.Receipt/dbo.Invoice), the Invoice
 * reversal on a processed refund (own copy of the RowVersion optimistic-
 * concurrency pattern used by finance.repository.js's
 * updateInvoiceAfterPayment — replicated here rather than imported, since
 * finance.repository.js is owned by a parallel work package), and the
 * Dunning escalation tables (DunningLevel/DunningAction) the scheduled job
 * reads/writes.
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';
import { AppError } from '../shared/errors.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  dt: (v) => ({ type: sql.DateTime2, value: v ?? null }),
};
const nv20 = P.str(20);
const nv30 = P.str(30);
const nv100 = P.str(100);
const nv500 = P.str(500);

/* ========================================================================= */
/* REFUNDS                                                                   */
/* ========================================================================= */

export async function findReceiptById(receiptId) {
  const r = await query(
    `SELECT r.ReceiptId, r.ReceiptNumber, r.StudentId, r.PaymentMethod, r.Amount, r.GatewayReference,
            s.FullName AS StudentName, s.Email, s.Phone, s.UserId
       FROM dbo.Receipt r
       JOIN dbo.Student s ON s.StudentId = r.StudentId
      WHERE r.ReceiptId = @id AND r.IsActive = 1`,
    { id: P.int(receiptId) }
  );
  return r.recordset[0] ?? null;
}

/** Sum of all non-rejected refund amounts already recorded against a receipt (headroom check). */
export async function getRefundedTotalForReceipt(receiptId) {
  const r = await query(
    `SELECT COALESCE(SUM(Amount), 0) AS Total
       FROM dbo.Refund
      WHERE ReceiptId = @id AND Status <> N'Rejected' AND IsActive = 1`,
    { id: P.int(receiptId) }
  );
  return Number(r.recordset[0].Total);
}

/** Single ReceiptAllocation row for a receipt, when it was allocated to exactly one invoice (best-effort auto-link). */
export async function findSoleAllocatedInvoice(receiptId) {
  const r = await query(
    `SELECT InvoiceId FROM dbo.ReceiptAllocation WHERE ReceiptId = @id AND IsActive = 1`,
    { id: P.int(receiptId) }
  );
  return r.recordset.length === 1 ? r.recordset[0].InvoiceId : null;
}

export async function findInvoiceById(invoiceId) {
  const r = await query(
    `SELECT InvoiceId, StudentId, TotalAmount, PaidAmount, Status, RowVersion
       FROM dbo.Invoice WHERE InvoiceId = @id AND IsActive = 1`,
    { id: P.int(invoiceId) }
  );
  return r.recordset[0] ?? null;
}

export async function createRefund(data, actor) {
  const r = await query(
    `INSERT INTO dbo.Refund
       (RefundNumber, ReceiptId, InvoiceId, Amount, RefundReasonId, RefundMethod, CreatedBy)
     OUTPUT INSERTED.RefundId
     VALUES (@number, @receiptId, @invoiceId, @amount, @reasonId, @method, @actor)`,
    {
      number: nv30(data.refundNumber),
      receiptId: P.int(data.receiptId),
      invoiceId: P.int(data.invoiceId),
      amount: P.dec(data.amount),
      reasonId: P.int(data.refundReasonId),
      method: nv20(data.refundMethod),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].RefundId;
}

export async function findRefundById(refundId) {
  const r = await query(
    `SELECT f.RefundId, f.RefundNumber, f.ReceiptId, f.InvoiceId, f.Amount, f.RefundReasonId,
            f.Status, f.RefundMethod, f.GatewayRefundReference, f.ProcessedDate, f.DecisionNotes,
            f.WorkflowInstanceId,
            f.CreatedBy, f.CreatedDate, f.ModifiedBy, f.ModifiedDate,
            rc.ReceiptNumber, rc.StudentId, rc.PaymentMethod AS ReceiptPaymentMethod, rc.GatewayReference AS ReceiptGatewayReference
       FROM dbo.Refund f
       JOIN dbo.Receipt rc ON rc.ReceiptId = f.ReceiptId
      WHERE f.RefundId = @id AND f.IsActive = 1`,
    { id: P.int(refundId) }
  );
  return r.recordset[0] ?? null;
}

/** Link a refund to its mirrored Workflow Engine instance (FIX-7). */
export async function setRefundWorkflowInstance(refundId, instanceId, actor) {
  await query(
    `UPDATE dbo.Refund
        SET WorkflowInstanceId = @instanceId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE RefundId = @id`,
    { id: P.int(refundId), instanceId: P.int(instanceId), actor: { type: sql.NVarChar(100), value: actor } }
  );
}

export async function updateRefundStatus(refundId, status, decisionNotes, actor) {
  const r = await query(
    `UPDATE dbo.Refund
        SET Status = @status,
            DecisionNotes = COALESCE(@notes, DecisionNotes),
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE RefundId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    {
      id: P.int(refundId),
      status: nv20(status),
      notes: nv500(decisionNotes),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].Affected > 0;
}

export async function markProcessed(refundId, { gatewayRefundReference, processedDate }, actor) {
  await query(
    `UPDATE dbo.Refund
        SET Status = N'Processed',
            GatewayRefundReference = @gwRef,
            ProcessedDate = @processedDate,
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE RefundId = @id AND IsActive = 1`,
    {
      id: P.int(refundId),
      gwRef: nv100(gatewayRefundReference),
      processedDate: P.dt(processedDate ?? new Date()),
      actor: nv100(actor),
    }
  );
}

/**
 * Reverse a processed refund's amount off an Invoice, guarded by optimistic
 * concurrency on RowVersion (own copy of finance.repository.js's
 * updateInvoiceAfterPayment pattern — see that file's doc comment for the
 * rationale). Throws a 409 AppError.conflict when the RowVersion no longer
 * matches (invoice mutated by another transaction since it was last read).
 * @param {number} invoiceId
 * @param {number} newPaidAmount
 * @param {string} newStatus
 * @param {Buffer} expectedRowVersion
 */
export async function updateInvoiceAfterRefund(invoiceId, newPaidAmount, newStatus, expectedRowVersion) {
  const r = await query(
    `UPDATE dbo.Invoice SET PaidAmount = @paid, Status = @status, ModifiedDate = GETUTCDATE()
      WHERE InvoiceId = @id AND RowVersion = @expectedRowVersion`,
    {
      id: P.int(invoiceId),
      paid: P.dec(newPaidAmount),
      status: nv20(newStatus),
      expectedRowVersion: { type: sql.VarBinary(8), value: expectedRowVersion },
    }
  );
  if (r.rowsAffected[0] === 0) {
    throw AppError.conflict(
      'Invoice was modified by another transaction since it was last read. Reload the invoice and retry the refund.'
    );
  }
  return r;
}

export async function listRefunds({ status, receiptId, invoiceId, page, size, offset }) {
  const clauses = ['f.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('f.Status = @status'); params.status = nv20(status); }
  if (receiptId) { clauses.push('f.ReceiptId = @receiptId'); params.receiptId = P.int(receiptId); }
  if (invoiceId) { clauses.push('f.InvoiceId = @invoiceId'); params.invoiceId = P.int(invoiceId); }

  const baseFrom = `
    FROM dbo.Refund f
    JOIN dbo.Receipt rc ON rc.ReceiptId = f.ReceiptId
    JOIN dbo.Student s ON s.StudentId = rc.StudentId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT f.RefundId, f.RefundNumber, f.ReceiptId, rc.ReceiptNumber, f.InvoiceId, f.Amount,
              f.Status, f.RefundMethod, f.GatewayRefundReference, f.ProcessedDate,
              f.CreatedDate, s.StudentId, s.StudentNumber, s.FullName AS StudentName
         ${baseFrom} ${where}
        ORDER BY f.CreatedDate DESC, f.RefundId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/* ========================================================================= */
/* DUNNING                                                                   */
/* ========================================================================= */

export async function listDunningLevels() {
  const r = await query(
    `SELECT DunningLevelId, Code, DaysOverdueFrom, Channel, HoldTrigger
       FROM dbo.DunningLevel WHERE IsActive = 1 ORDER BY DaysOverdueFrom DESC`
  );
  return r.recordset;
}

/**
 * Overdue invoices eligible for dunning: a positive outstanding balance past
 * its due date (a superset of any invoice already flagged Status='Overdue',
 * since nothing else in this codebase transitions Status to 'Overdue'
 * automatically), joined to the owning student's contact/UserId for the
 * notification recipient.
 */
export async function getOverdueInvoices() {
  const r = await query(
    `SELECT i.InvoiceId, i.InvoiceNumber, i.DueDate, i.Status,
            (i.TotalAmount - i.PaidAmount) AS Balance,
            DATEDIFF(DAY, i.DueDate, CAST(GETUTCDATE() AS DATE)) AS DaysOverdue,
            s.StudentId, s.UserId, s.Email, s.Phone, s.FullName AS StudentName
       FROM dbo.Invoice i
       JOIN dbo.Student s ON s.StudentId = i.StudentId
      WHERE i.IsActive = 1 AND i.Status <> N'Cancelled'
        AND (i.TotalAmount - i.PaidAmount) > 0
        AND i.DueDate < CAST(GETUTCDATE() AS DATE)`
  );
  return r.recordset;
}

/**
 * Active (unreleased) Financial holds placed by the dunning job for a given
 * invoice — matched on the invoice number the job records in HoldDescription
 * at placement time (see jobs/handlers/dunning.job.js). Backs both the
 * job's idempotency check (never stack a second active hold for the same
 * invoice) and finance.service.js's auto-release on settlement.
 * @returns {Promise<Array<{HoldId:number, HoldDescription:string}>>}
 */
export async function findActiveDunningHolds(studentId, invoiceNumber) {
  const r = await query(
    `SELECT HoldId, HoldDescription
       FROM dbo.StudentHold
      WHERE StudentId = @studentId AND HoldType = N'Financial'
        AND IsActive = 1 AND ReleasedDate IS NULL
        AND PlacedBy = N'dunning-job'
        AND HoldDescription LIKE N'%' + @invoiceNumber + N'%'`,
    { studentId: P.int(studentId), invoiceNumber: P.str(50)(invoiceNumber) }
  );
  return r.recordset;
}

export async function existsDunningAction(invoiceId, dunningLevelId) {
  const r = await query(
    `SELECT TOP 1 DunningActionId FROM dbo.DunningAction
      WHERE InvoiceId = @invoiceId AND DunningLevelId = @levelId AND IsActive = 1`,
    { invoiceId: P.int(invoiceId), levelId: P.int(dunningLevelId) }
  );
  return Boolean(r.recordset[0]);
}

export async function createDunningAction({ invoiceId, dunningLevelId, channel, status }, actor) {
  const r = await query(
    `INSERT INTO dbo.DunningAction (InvoiceId, DunningLevelId, Channel, Status, CreatedBy)
     OUTPUT INSERTED.DunningActionId
     VALUES (@invoiceId, @levelId, @channel, @status, @actor)`,
    {
      invoiceId: P.int(invoiceId),
      levelId: P.int(dunningLevelId),
      channel: nv20(channel),
      status: nv20(status ?? 'Sent'),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].DunningActionId;
}

/** Dunning queue: overdue invoices with days-overdue and the highest dunning level reached so far. */
export async function listDunningQueue({ page, size, offset }) {
  const baseFrom = `
    FROM dbo.Invoice i
    JOIN dbo.Student s ON s.StudentId = i.StudentId
    OUTER APPLY (
      SELECT TOP 1 da.DunningLevelId, dl.Code AS LevelCode, dl.Channel, da.ActionDate
        FROM dbo.DunningAction da
        JOIN dbo.DunningLevel dl ON dl.DunningLevelId = da.DunningLevelId
       WHERE da.InvoiceId = i.InvoiceId AND da.IsActive = 1
       ORDER BY dl.DaysOverdueFrom DESC
    ) lastAction`;
  const where = `WHERE i.IsActive = 1 AND i.Status <> N'Cancelled'
        AND (i.TotalAmount - i.PaidAmount) > 0 AND i.DueDate < CAST(GETUTCDATE() AS DATE)`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`).then((r) => r.recordset[0].Total),
    query(
      `SELECT i.InvoiceId, i.InvoiceNumber, i.DueDate, i.Status,
              (i.TotalAmount - i.PaidAmount) AS Balance,
              DATEDIFF(DAY, i.DueDate, CAST(GETUTCDATE() AS DATE)) AS DaysOverdue,
              s.StudentId, s.StudentNumber, s.FullName AS StudentName,
              lastAction.LevelCode AS LastDunningLevel, lastAction.Channel AS LastDunningChannel, lastAction.ActionDate AS LastDunningDate
         ${baseFrom} ${where}
        ORDER BY DaysOverdue DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export { transaction };

export default {
  findReceiptById,
  getRefundedTotalForReceipt,
  findSoleAllocatedInvoice,
  findInvoiceById,
  createRefund,
  findRefundById,
  setRefundWorkflowInstance,
  updateRefundStatus,
  markProcessed,
  updateInvoiceAfterRefund,
  listRefunds,
  listDunningLevels,
  getOverdueInvoices,
  findActiveDunningHolds,
  existsDunningAction,
  createDunningAction,
  listDunningQueue,
  transaction,
};
