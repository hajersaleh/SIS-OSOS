/**
 * @file services/finance.service.js
 * @description Finance & Billing business logic (PRD Phase 6): billing-on-
 * registration (tuition per credit hour + one-time registration fee), the
 * sponsorship split (Full/Percent/Amount, headroom-capped with spillover to
 * the student), payment receipting with allocation, and the periodic sponsor
 * invoice batch run. Discounts/scholarships are out of scope for this pass
 * (see 11_Finance_Billing.sql header note) — FeeCategory already carries the
 * IsDiscountable hook a discount engine would consume later.
 *
 * Invoices are treated as immutable once issued: this module only ever
 * appends lines and updates the running TotalAmount/PaidAmount — never
 * rewrites a posted line. Corrections belong to CreditNote (not built yet).
 */

import repo from '../repositories/finance.repository.js';
import refundRepo from '../repositories/refund.repository.js';
import studentRepo from '../repositories/student.repository.js';
import cashierService from './cashier.service.js';
import { financeHooks } from './finance.hooks.js';
import { assertPeriodOpen } from './financial-period.service.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';
import { query, sql } from '../infra/db.js';

const MODULE = 'Finance';
const INVOICE_DUE_DAYS = Number(process.env.INVOICE_DUE_DAYS) || 14;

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
 * Compute the sponsor's covered share of a gross amount, capped by remaining
 * contract headroom. Returns { covered, spillover } where spillover is the
 * portion pushed onto the student because headroom ran out.
 */
function computeSponsorShare(sponsorship, grossAmount, consumedSoFar) {
  if (!sponsorship) return { covered: 0, spillover: 0 };

  let requested;
  if (sponsorship.CoverageType === 'Full') requested = grossAmount;
  else if (sponsorship.CoverageType === 'Percent') requested = grossAmount * (Number(sponsorship.CoveragePercent) / 100);
  else if (sponsorship.CoverageType === 'Amount') requested = Math.min(grossAmount, Number(sponsorship.CoverageAmount ?? 0));
  else requested = 0; // CategoryMatrix: per-category rules not implemented in this pass

  requested = Math.round(requested * 100) / 100;

  const headroom = sponsorship.MaxAmount != null ? Math.max(0, Number(sponsorship.MaxAmount) - consumedSoFar) : Infinity;
  const covered = Math.min(requested, headroom);
  return { covered: Math.round(covered * 100) / 100, spillover: Math.round((requested - covered) * 100) / 100 };
}

/**
 * Bill a single course-section enrollment: resolves the fee structure,
 * applies the sponsorship split, appends the invoice line (creating the term
 * invoice on first line), and — on the very first line of the term — also
 * charges the one-time registration fee. Never throws into the caller's
 * registration flow; callers should treat this as best-effort and log on
 * rejection (mirrors the notification engine's failure-isolation pattern).
 *
 * @param {{ studentId: number, sectionId: number, semesterId: number, courseCredits: number, courseCode: string, courseName: string, sectionCode: string }} args
 * @param {string} actor
 * @returns {Promise<{ invoiceId: number, invoiceNumber: string, linesAdded: number }>}
 */
export async function billForEnrollment(args, actor) {
  const { studentId, sectionId, semesterId, courseCredits, courseCode, courseName, sectionCode } = args;

  await assertPeriodOpen(); // posting date = today; a Closed covering FinancialPeriod hard-blocks new charges

  const structure = await repo.findFeeStructureForStudent(studentId);
  if (!structure) {
    throw AppError.unprocessable(`No fee structure configured for this student's program/year/campus`);
  }
  const tuitionItem = await repo.getFeeItem(structure.FeeStructureId, 'TUITION', 'PerCreditHour');
  if (!tuitionItem) {
    throw AppError.unprocessable('Fee structure has no per-credit-hour tuition item');
  }

  const sponsorship = await repo.findActiveSponsorship(studentId, semesterId);
  const consumed = sponsorship ? await repo.getContractConsumedAmount(sponsorship.SponsorContractId) : 0;

  const grossTuition = Math.round(Number(tuitionItem.Amount) * courseCredits * 100) / 100;

  // Extension point (WP-2.0): a discount package (WP-2.1) can register a
  // resolver here without this file ever being touched again. Until one is
  // registered, financeHooks.discountResolver is null and this is a no-op —
  // discountAmount stays 0 and every downstream number is unchanged.
  const discount = financeHooks.discountResolver
    ? await financeHooks.discountResolver({
        studentId,
        feeCategoryId: tuitionItem.FeeCategoryId,
        semesterId,
        grossAmount: grossTuition,
      })
    : { discountAmount: 0, studentDiscountId: null };
  const discountedTuition = Math.round((grossTuition - discount.discountAmount) * 100) / 100;

  const { covered: sponsorCovered, spillover } = tuitionItem.IsSponsorCoverable
    ? computeSponsorShare(sponsorship, discountedTuition, consumed)
    : { covered: 0, spillover: 0 };
  const netTuition = Math.round((discountedTuition - sponsorCovered) * 100) / 100;

  let invoiceId, invoiceNumber, linesAdded = 0;

  await repo.transaction(async (_tx, makeRequest) => {
    const existing = await repo.findOpenInvoiceForTerm(studentId, semesterId);
    if (existing) {
      invoiceId = existing.InvoiceId;
      invoiceNumber = existing.InvoiceNumber;
    } else {
      const numbering = await getNextNumber('INVOICE');
      invoiceNumber = numbering.number;
      const dueDate = new Date(Date.now() + INVOICE_DUE_DAYS * 86_400_000);
      invoiceId = await repo.createInvoiceTx(makeRequest, { invoiceNumber, studentId, semesterId, dueDate }, actor);
    }

    const tuitionLineId = await repo.addInvoiceLineTx(
      makeRequest,
      {
        invoiceId,
        feeCategoryId: tuitionItem.FeeCategoryId,
        description: `Tuition — ${courseCode} ${courseName} (${sectionCode})`,
        sourceSectionId: sectionId,
        quantity: courseCredits,
        unitAmount: tuitionItem.Amount,
        grossAmount: grossTuition,
        discountAmount: discount.discountAmount,
        sponsorCoveredAmount: sponsorCovered,
        netAmount: netTuition,
      },
      actor
    );
    linesAdded += 1;

    if (sponsorship && sponsorCovered > 0) {
      await repo.createSponsorBillingItemTx(
        makeRequest,
        { studentSponsorshipId: sponsorship.StudentSponsorshipId, invoiceLineId: tuitionLineId, amount: sponsorCovered },
        actor
      );
    }

    // One-time registration fee, charged once per term (first line of the invoice).
    const alreadyCharged = existing && (await repo.hasLineForCategory(invoiceId, 'REGFEE'));
    if (!alreadyCharged) {
      const regItem = await repo.getFeeItem(structure.FeeStructureId, 'REGFEE', 'PerTerm');
      if (regItem) {
        await repo.addInvoiceLineTx(
          makeRequest,
          {
            invoiceId,
            feeCategoryId: regItem.FeeCategoryId,
            description: 'Registration Fee',
            quantity: 1,
            unitAmount: regItem.Amount,
            grossAmount: regItem.Amount,
            netAmount: regItem.Amount,
          },
          actor
        );
        linesAdded += 1;
      }
    }
  });

  await audit(
    { actorId: null, actorName: actor, userType: 'System' },
    'Create',
    'InvoiceLine',
    invoiceId,
    { after: { studentId, sectionId, grossTuition, sponsorCovered, netTuition, spillover } }
  );

  if (spillover > 0) {
    // eslint-disable-next-line no-console
    console.warn(`[finance] sponsor headroom exhausted for student ${studentId}: $${spillover} spilled to student liability`);
  }

  const studentEmail = await repo.findStudentEmail(studentId);
  await notify('FIN_INVOICE_LINE_ADDED', {
    data: { CourseCode: courseCode, InvoiceNumber: invoiceNumber, NetAmount: netTuition.toFixed(2) },
    recipients: studentEmail ? [{ email: studentEmail }] : [],
    entityType: 'Invoice',
    entityId: invoiceId,
  });

  return { invoiceId, invoiceNumber, linesAdded };
}

/**
 * Activate a StudentSponsorship from an admission-time funding declaration
 * (Phase 4 ApplicationSponsorship). Best-effort: sponsor matching requires an
 * exact-ish name match against an active Sponsor with a currently active
 * contract; if none is found the caller keeps the student self-liable and an
 * officer links sponsorship manually later.
 * @returns {Promise<{ activated: boolean, studentSponsorshipId?: number, reason?: string }>}
 */
export async function activateSponsorshipFromDeclaration({ studentId, sponsorName, coverageType, coveragePercent, coverageAmount, semesterId }, actor) {
  if (!sponsorName) return { activated: false, reason: 'No sponsor name on the declaration' };

  const sponsor = await repo.findSponsorByNameLike(sponsorName);
  if (!sponsor) return { activated: false, reason: `No active sponsor matching '${sponsorName}'` };

  const contract = await repo.findActiveContractForSponsor(sponsor.SponsorId);
  if (!contract) return { activated: false, reason: `Sponsor '${sponsor.SponsorName}' has no active contract` };

  const studentSponsorshipId = await repo.createStudentSponsorship(
    { studentId, sponsorContractId: contract.SponsorContractId, coverageType, coveragePercent, coverageAmount, startSemesterId: semesterId },
    actor
  );
  await audit({ actorId: null, actorName: actor, userType: 'System' }, 'Create', 'StudentSponsorship', studentSponsorshipId, {
    after: { studentId, sponsorId: sponsor.SponsorId, coverageType, coveragePercent, coverageAmount },
  });
  return { activated: true, studentSponsorshipId };
}

/* ------------------------------- Invoices --------------------------------- */

export async function getInvoiceDetail(invoiceId) {
  const invoice = await repo.findInvoiceById(invoiceId);
  if (!invoice) throw AppError.notFound('Invoice', invoiceId);
  const lines = await repo.getInvoiceLines(invoiceId);
  return { ...invoice, lines };
}

export async function listInvoices(filters) {
  return repo.listInvoices(filters);
}

/* ------------------------------- Payments ---------------------------------- */

export async function recordPayment({ studentId, invoiceId, paymentMethod, amount, gatewayReference }, ctx) {
  const invoice = await repo.findInvoiceById(invoiceId);
  if (!invoice) throw AppError.notFound('Invoice', invoiceId);
  if (invoice.StudentId !== studentId) throw AppError.badRequest('Invoice does not belong to the specified student');
  if (invoice.Status === 'Cancelled') throw AppError.conflict('Cannot pay a cancelled invoice');

  const outstanding = Number(invoice.TotalAmount) - Number(invoice.PaidAmount);
  if (amount <= 0) throw AppError.badRequest('Payment amount must be positive');
  if (amount > outstanding + 0.01) {
    throw AppError.conflict(`Payment of ${amount} exceeds the outstanding balance of ${outstanding.toFixed(2)}`);
  }

  await assertPeriodOpen(); // posting date = today; a Closed covering FinancialPeriod hard-blocks payments

  const { number: receiptNumber } = await getNextNumber('RECEIPT');
  // Cashier module (PRD Phase 6 §6): a payment recorded while the caller has
  // an open cash-drawer shift is attributed to it, so shift close can
  // reconcile exactly the Cash-method receipts it covers. Best-effort — a
  // lookup failure must never block recording an otherwise-valid payment.
  const cashierShiftId = await cashierService.resolveActiveShiftIdForReceipt(ctx);
  let receiptId;
  const newPaid = Math.round((Number(invoice.PaidAmount) + amount) * 100) / 100;
  const newStatus = newPaid >= Number(invoice.TotalAmount) - 0.01 ? 'Paid' : 'PartiallyPaid';

  await repo.transaction(async (_tx, makeRequest) => {
    receiptId = await repo.createReceiptTx(makeRequest, { receiptNumber, studentId, paymentMethod, amount, gatewayReference, cashierShiftId }, ctx.actorName);
    await repo.createReceiptAllocationTx(makeRequest, { receiptId, invoiceId, amount }, ctx.actorName);
    const invoiceUpdate = await makeRequest()
      .input('id', sql.Int, invoiceId)
      .input('paid', sql.Decimal(18, 2), newPaid)
      .input('status', sql.NVarChar(20), newStatus)
      .input('rowVersion', sql.VarBinary(8), invoice.RowVersion)
      .query(`UPDATE dbo.Invoice SET PaidAmount = @paid, Status = @status, ModifiedDate = GETUTCDATE() WHERE InvoiceId = @id AND RowVersion = @rowVersion`);
    if (invoiceUpdate.rowsAffected[0] === 0) {
      throw AppError.conflict('Invoice was modified by another transaction since it was last read. Reload the invoice and retry the payment.');
    }
  });

  await audit(ctx, 'Create', 'Receipt', receiptId, { after: { invoiceId, amount, paymentMethod, newStatus } });

  // Settlement hook: once the invoice is fully paid, auto-release any
  // dunning-placed Financial hold that references it. Best-effort — a
  // hold-release failure must never surface into an already-committed payment.
  if (newStatus === 'Paid') {
    try {
      await releaseDunningHoldsForInvoice(studentId, invoice.InvoiceNumber, ctx);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[finance] failed to auto-release dunning hold(s) for invoice ${invoice.InvoiceNumber}: ${err.message}`);
    }
  }

  const studentEmail = await repo.findStudentEmail(studentId);
  await notify('FIN_PAYMENT_RECEIVED', {
    data: { ReceiptNumber: receiptNumber, InvoiceNumber: invoice.InvoiceNumber, Amount: amount.toFixed(2) },
    recipients: studentEmail ? [{ email: studentEmail }] : [],
    entityType: 'Receipt',
    entityId: receiptId,
    correlationId: ctx.correlationId,
  });

  return { receiptId, receiptNumber, invoiceStatus: newStatus, outstanding: Math.round((outstanding - amount) * 100) / 100 };
}

export async function listReceipts(filters) {
  return repo.listReceipts(filters);
}

/**
 * Release every active dunning-placed Financial hold that references the
 * given invoice (matched on the invoice number the dunning job records in
 * HoldDescription). Soft release only — sets ReleasedDate/ReleasedBy via the
 * same student-repository releaseHold path the manual hold-release route
 * uses; never deletes. Called on settlement (invoice fully Paid, or settled
 * to Paid by a credit-note reversal).
 * @returns {Promise<number>} number of holds released
 */
export async function releaseDunningHoldsForInvoice(studentId, invoiceNumber, ctx) {
  const holds = await refundRepo.findActiveDunningHolds(studentId, invoiceNumber);
  let released = 0;
  for (const hold of holds) {
    // eslint-disable-next-line no-await-in-loop
    const row = await studentRepo.releaseHold(hold.HoldId, ctx?.actorName ?? 'system');
    if (row) {
      released += 1;
      // eslint-disable-next-line no-await-in-loop
      await audit(ctx ?? { actorId: null, actorName: 'system', userType: 'System' }, 'Update', 'StudentHold', hold.HoldId, {
        before: { released: false, holdDescription: hold.HoldDescription },
        after: { released: true, reason: `Invoice ${invoiceNumber} settled — dunning hold auto-released` },
      });
    }
  }
  return released;
}

/* --------------------------- Sponsor invoice batch run --------------------- */

export async function runSponsorInvoiceBatch(sponsorContractId, ctx) {
  await assertPeriodOpen(); // sponsor invoices are financial documents posted today

  const items = await repo.getPendingSponsorBillingItems(sponsorContractId);
  if (items.length === 0) {
    return { created: false, reason: 'No pending sponsor billing items for this contract' };
  }
  const totalAmount = Math.round(items.reduce((sum, i) => sum + Number(i.Amount), 0) * 100) / 100;
  const { number: sponsorInvoiceNumber } = await getNextNumber('SPONSORINV');

  const now = new Date();
  const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodEnd = now;

  let sponsorInvoiceId;
  await repo.transaction(async (_tx, makeRequest) => {
    sponsorInvoiceId = await repo.createSponsorInvoiceTx(
      makeRequest,
      { sponsorInvoiceNumber, sponsorContractId, periodStart, periodEnd, totalAmount },
      ctx.actorName
    );
    await repo.markBillingItemsInvoicedTx(makeRequest, items.map((i) => i.SponsorBillingItemId), sponsorInvoiceId, ctx.actorName);
  });

  await audit(ctx, 'Create', 'SponsorInvoice', sponsorInvoiceId, { after: { sponsorContractId, totalAmount, itemCount: items.length } });
  return { created: true, sponsorInvoiceId, sponsorInvoiceNumber, totalAmount, itemCount: items.length };
}

export async function listSponsorInvoices(filters) {
  return repo.listSponsorInvoices(filters);
}

/** Sponsor contract register with headroom, for the batch-run picker and admin dashboards. */
export async function listSponsorContracts() {
  const rows = await repo.listSponsorContracts();
  return rows.map((r) => ({
    ...r,
    Headroom: r.MaxAmount != null ? Math.max(0, Number(r.MaxAmount) - Number(r.ConsumedAmount)) : null,
  }));
}

/** Resolve a student's id from their portal user account (self-service statement view). */
export async function resolveStudentIdForCtx(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const r = await query(`SELECT StudentId FROM dbo.Student WHERE UserId = @userId AND IsActive = 1`, {
      userId: { type: sql.Int, value: ctx.actorId },
    });
    const own = r.recordset[0]?.StudentId;
    if (!own) throw AppError.notFound('Student record for the current user');
    if (requestedStudentId && requestedStudentId !== own) {
      throw AppError.forbidden('Students may only view their own financial records');
    }
    return own;
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

export default {
  billForEnrollment,
  activateSponsorshipFromDeclaration,
  getInvoiceDetail,
  listInvoices,
  recordPayment,
  listReceipts,
  releaseDunningHoldsForInvoice,
  runSponsorInvoiceBatch,
  listSponsorInvoices,
  listSponsorContracts,
  resolveStudentIdForCtx,
};
