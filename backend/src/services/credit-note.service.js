/**
 * @file services/credit-note.service.js
 * @description CreditNote business logic (WP-4.2): automatic correction
 * generation when a refundable-fee course-section enrollment is dropped.
 * Called best-effort from registration.service.js#drop() — a billing-side
 * failure here must never block a drop that has already committed (mirrors
 * the fail-open pattern registration.service.js already uses for
 * billForEnrollment on the enroll() side).
 */

import repo from '../repositories/credit-note.repository.js';
import { assertPeriodOpen } from './financial-period.service.js';
import { releaseDunningHoldsForInvoice } from './finance.service.js';
import { getNextNumber } from './numbering.service.js';
import { emitAudit } from '../shared/audit/audit.service.js';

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

/**
 * Reverse the billed tuition charge for a dropped course-section enrollment.
 * Resolves the InvoiceLine that billForEnrollment created for this
 * student+section (via `invoiceLineId` when the caller already knows it,
 * otherwise by StudentId+SourceSectionId lookup), checks its FeeCategory's
 * IsRefundable flag, and — when refundable — creates a CreditNote for the
 * line's NetAmount and reverses that amount off the Invoice's running total.
 *
 * Idempotent against a repeated call for the same drop: the reversed
 * InvoiceLine is deactivated as part of the same transaction, so a second
 * call finds no active line and returns a no-op.
 *
 * @param {number} studentId
 * @param {number} sectionId
 * @param {number|null} [invoiceLineId] - known InvoiceLineId, or null to resolve by section
 * @param {object} ctx - actorContext
 * @returns {Promise<{ created:boolean, reason?:string, creditNoteId?:number, creditNoteNumber?:string, amount?:number, invoiceId?:number }>}
 */
export async function generateCreditNoteForDrop(studentId, sectionId, invoiceLineId, ctx) {
  const actor = ctx?.actorName ?? 'system';

  const line = invoiceLineId
    ? await repo.findInvoiceLineById(invoiceLineId, studentId)
    : await repo.findInvoiceLineBySection(studentId, sectionId);

  if (!line) {
    return { created: false, reason: 'NoBilledLine' };
  }
  if (!line.IsRefundable) {
    return { created: false, reason: 'NotRefundable' };
  }

  const invoice = await repo.findInvoiceForCredit(line.InvoiceId);
  if (!invoice) {
    return { created: false, reason: 'InvoiceNotFound' };
  }

  // Posting date = today; a Closed covering FinancialPeriod hard-blocks the
  // correction (callers treat this best-effort — the drop itself still stands).
  await assertPeriodOpen();

  const amount = Math.round(Number(line.NetAmount) * 100) / 100;
  const newTotal = Math.max(0, Math.round((Number(invoice.TotalAmount) - amount) * 100) / 100);
  const paid = Number(invoice.PaidAmount);
  const newStatus =
    invoice.Status === 'Cancelled'
      ? invoice.Status
      : newTotal <= 0
        ? paid > 0
          ? 'Paid'
          : 'Issued'
        : paid >= newTotal - 0.01
          ? 'Paid'
          : paid > 0
            ? 'PartiallyPaid'
            : 'Issued';

  const { number: creditNoteNumber } = await getNextNumber('CREDITNOTE');

  let creditNoteId;
  await repo.transaction(async (_tx, makeRequest) => {
    creditNoteId = await repo.createCreditNoteTx(
      makeRequest,
      {
        creditNoteNumber,
        invoiceId: line.InvoiceId,
        reason: `Course drop reversal — ${line.FeeCategoryCode}: ${line.Description}`,
        amount,
      },
      actor
    );
    await repo.deactivateInvoiceLineTx(makeRequest, line.InvoiceLineId, actor);
    await repo.updateInvoiceAfterCreditTx(makeRequest, line.InvoiceId, newTotal, newStatus, invoice.RowVersion);
  });

  await audit(ctx, 'Create', 'CreditNote', creditNoteId, {
    after: { studentId, sectionId, invoiceId: line.InvoiceId, invoiceLineId: line.InvoiceLineId, amount, creditNoteNumber },
  });

  // Settlement hook: if the credit reversal settled the invoice in full,
  // auto-release any dunning-placed Financial hold referencing it (best-effort).
  if (newStatus === 'Paid' && invoice.Status !== 'Paid' && invoice.InvoiceNumber) {
    try {
      await releaseDunningHoldsForInvoice(studentId, invoice.InvoiceNumber, ctx);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[credit-note] failed to auto-release dunning hold(s) for invoice ${invoice.InvoiceNumber}: ${err.message}`);
    }
  }

  return { created: true, creditNoteId, creditNoteNumber, amount, invoiceId: line.InvoiceId };
}

/**
 * Self-service listing scope: students may only ever see their own credit
 * notes (their own StudentId, ignoring/overriding any requested filter);
 * staff may optionally filter by studentId or see all.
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

export async function listCreditNotes(filters) {
  return repo.listCreditNotes(filters);
}

export default {
  generateCreditNoteForDrop,
  listCreditNotes,
  resolveListScope,
};
