/**
 * @file services/debit-note.service.js
 * @description DebitNote business logic (WP-4.2): manual staff-issued charge
 * against a student — create / list / cancel. Mirrors refund.service.js's
 * shape for the CRUD + Invoice-side reversal pattern.
 */

import repo from '../repositories/debit-note.repository.js';
import { assertPeriodOpen } from './financial-period.service.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'Finance';

function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

/** Recompute Invoice.Status after TotalAmount changes (own copy of the shared CASE logic). */
function recomputeInvoiceStatus(status, newTotal, paid) {
  if (status === 'Cancelled') return status;
  if (newTotal <= 0) return paid > 0 ? 'Paid' : 'Issued';
  if (paid >= newTotal - 0.01) return 'Paid';
  if (paid > 0) return 'PartiallyPaid';
  return 'Issued';
}

/**
 * Resolve the target student for a mutating action: staff must supply an
 * explicit studentId; a student caller (should this ever be reachable —
 * DEBIT_NOTE:CREATE is a staff-only grant today) is confined to their own
 * record (mirrors registration.service.js#resolveStudentId).
 */
async function resolveTargetStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const own = await repo.findStudentIdByUserId(ctx.actorId);
    if (!own) throw AppError.notFound('Student record for the current user');
    if (requestedStudentId && requestedStudentId !== own) {
      throw AppError.forbidden('Students may only act on their own record');
    }
    return own;
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

/**
 * Issue a manual charge against a student, optionally folded into an
 * existing Invoice's TotalAmount.
 * @param {{ studentId:number, amount:number, reason:string, description?:string, invoiceId?:number }} dto
 * @param {object} ctx
 */
export async function createDebitNote(dto, ctx) {
  const studentId = await resolveTargetStudentId(ctx, dto.studentId);
  const student = await repo.findStudentById(studentId);
  if (!student) throw AppError.notFound('Student', studentId);
  dto = { ...dto, studentId };

  let invoice = null;
  if (dto.invoiceId) {
    invoice = await repo.findInvoiceForDebit(dto.invoiceId, dto.studentId);
    if (!invoice) throw AppError.notFound('Invoice', dto.invoiceId);
    if (invoice.Status === 'Cancelled') throw AppError.conflict('Cannot charge a cancelled invoice');
  }

  await assertPeriodOpen(); // posting date = today; a Closed covering FinancialPeriod hard-blocks manual charges

  const amount = Math.round(Number(dto.amount) * 100) / 100;
  const { number: debitNoteNumber } = await getNextNumber('DEBITNOTE');

  let debitNoteId;
  await repo.transaction(async (_tx, makeRequest) => {
    debitNoteId = await repo.createDebitNoteTx(
      makeRequest,
      { debitNoteNumber, studentId: dto.studentId, invoiceId: dto.invoiceId ?? null, amount, reason: dto.reason, description: dto.description ?? null },
      ctx.actorName
    );
    if (invoice) {
      const newTotal = Math.round((Number(invoice.TotalAmount) + amount) * 100) / 100;
      const newStatus = recomputeInvoiceStatus(invoice.Status, newTotal, Number(invoice.PaidAmount));
      await repo.updateInvoiceAfterDebitTx(makeRequest, invoice.InvoiceId, newTotal, newStatus, invoice.RowVersion);
    }
  });

  await audit(ctx, 'Create', 'DebitNote', debitNoteId, { after: { ...dto, debitNoteNumber, amount } });

  return repo.findDebitNoteById(debitNoteId);
}

/**
 * Self-service listing scope: students may only ever see their own debit
 * notes; staff may optionally filter by studentId or see all.
 * @param {object} ctx
 * @param {number|undefined} requestedStudentId
 * @returns {Promise<number|undefined>}
 */
export async function resolveListScope(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const own = await repo.findStudentIdByUserId(ctx.actorId);
    return own ?? -1; // no student record → force an empty result set, never a 500
  }
  return requestedStudentId;
}

export async function listDebitNotes(filters) {
  return repo.listDebitNotes(filters);
}

export async function getDebitNote(debitNoteId) {
  const note = await repo.findDebitNoteById(debitNoteId);
  if (!note) throw AppError.notFound('DebitNote', debitNoteId);
  return note;
}

/**
 * Cancel an Issued DebitNote. If it was linked to an Invoice, reverses the
 * charge back off the Invoice's TotalAmount (own inverse of the create-time
 * fold-in).
 */
export async function cancelDebitNote(debitNoteId, ctx) {
  const note = await repo.findDebitNoteById(debitNoteId);
  if (!note) throw AppError.notFound('DebitNote', debitNoteId);
  if (note.Status === 'Cancelled') throw AppError.conflict('Debit note has already been cancelled');

  await assertPeriodOpen(); // cancellation reverses money off the invoice — same posting-date rule as create

  let invoice = null;
  if (note.InvoiceId) {
    invoice = await repo.findInvoiceForDebit(note.InvoiceId, note.StudentId);
  }

  await repo.transaction(async (_tx, makeRequest) => {
    const updated = await repo.updateDebitNoteStatusTx(makeRequest, debitNoteId, 'Cancelled', ctx.actorName);
    if (!updated) throw AppError.notFound('DebitNote', debitNoteId);
    if (invoice) {
      const newTotal = Math.max(0, Math.round((Number(invoice.TotalAmount) - Number(note.Amount)) * 100) / 100);
      const newStatus = recomputeInvoiceStatus(invoice.Status, newTotal, Number(invoice.PaidAmount));
      await repo.updateInvoiceAfterDebitTx(makeRequest, invoice.InvoiceId, newTotal, newStatus, invoice.RowVersion);
    }
  });

  await audit(ctx, 'Update', 'DebitNote', debitNoteId, { before: { status: note.Status }, after: { status: 'Cancelled' } });

  const student = await repo.findStudentById(note.StudentId);
  await notify('FIN_DEBIT_NOTE_CANCELLED', {
    recipients: student ? [{ userId: student.UserId, email: student.Email, phone: student.Phone }] : [],
    data: { DebitNoteNumber: note.DebitNoteNumber, Amount: Number(note.Amount).toFixed(2) },
    entityType: 'DebitNote',
    entityId: debitNoteId,
    correlationId: ctx.correlationId,
  });

  return repo.findDebitNoteById(debitNoteId);
}

export default {
  createDebitNote,
  listDebitNotes,
  getDebitNote,
  cancelDebitNote,
  resolveListScope,
};
