/**
 * @file services/payment-plan.service.js
 * @description Payment Plans business logic (WP-2.2): installment-template
 * catalog CRUD, granting a plan to a specific Invoice (materializing concrete
 * installment rows), and paying down an installment.
 *
 * The pay-installment flow is the key integration point with Finance: it
 * calls financeService.recordPayment() UNCHANGED (read-only import) so every
 * receipt this module ever creates goes through the same receipting/
 * allocation/invoice-status logic as a normal direct payment — this module
 * never duplicates that logic, it only tracks the installment schedule and
 * marks rows Paid once a real Receipt exists for them.
 */

import repo from '../repositories/payment-plan.repository.js';
import financeService from '../services/finance.service.js';
import { loadPermissions } from '../shared/auth/middleware.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'PaymentPlan';
const ROUNDING_TOLERANCE = 0.01;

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

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/** Mirrors finance.service.js's resolveStudentIdForCtx / scholarship.service.js's resolveStudentId. */
export async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const { default: registrationService } = await import('./registration.service.js');
    return registrationService.resolveStudentId(ctx, requestedStudentId);
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

/**
 * True if the actor holds PAYMENT_PLAN:APPROVE (directly, via the resource
 * wildcard, or via the super-admin wildcard) — same expansion rule
 * requirePermission() applies at the route layer, checked here because
 * whether APPROVE is required depends on plan data (RequiresApproval), not
 * just the route being called.
 */
async function actorCanApprove(ctx) {
  const perms = await loadPermissions(ctx.actorId);
  return perms.has('PAYMENT_PLAN:APPROVE') || perms.has('PAYMENT_PLAN:*') || perms.has('*:*');
}

/* ========================================================================= */
/* Template catalog                                                          */
/* ========================================================================= */

export async function createPlan(dto, ctx) {
  const existing = await repo.findPlanByCode(dto.code);
  if (existing) throw AppError.conflict(`Payment plan code '${dto.code}' is already in use`);

  const installments = dto.installments;
  const percentRows = installments.filter((i) => i.isPercent !== false);
  if (percentRows.length > 0) {
    const sum = round2(percentRows.reduce((acc, i) => acc + Number(i.percentOrAmount), 0));
    if (Math.abs(sum - 100) > ROUNDING_TOLERANCE) {
      throw AppError.badRequest(`Installment percentages must sum to exactly 100 (got ${sum})`);
    }
  }

  const seqNos = installments.map((i) => i.seqNo);
  if (new Set(seqNos).size !== seqNos.length) {
    throw AppError.badRequest('Installment seqNo values must be unique within the plan');
  }

  const paymentPlanId = await repo.createPlanWithTemplates(
    {
      code: dto.code,
      nameEn: dto.nameEn,
      installmentCount: installments.length,
      downPaymentPercent: dto.downPaymentPercent ?? 0,
      requiresApproval: dto.requiresApproval ?? true,
      installments,
    },
    ctx.actorName
  );

  await audit(ctx, 'Create', 'PaymentPlan', paymentPlanId, { after: dto });

  const plan = await repo.findPlanById(paymentPlanId);
  const templates = await repo.getPlanTemplates(paymentPlanId);
  return { ...plan, installments: templates };
}

export async function listPlans(filters) {
  return repo.listPlans(filters);
}

export async function getPlan(paymentPlanId) {
  const plan = await repo.findPlanById(paymentPlanId);
  if (!plan) throw AppError.notFound('PaymentPlan', paymentPlanId);
  const templates = await repo.getPlanTemplates(paymentPlanId);
  return { ...plan, installments: templates };
}

/* ========================================================================= */
/* Grant                                                                     */
/* ========================================================================= */

/**
 * Grant a PaymentPlan template to a specific Invoice: rejects an Overdue
 * invoice, requires PAYMENT_PLAN:APPROVE when the plan's RequiresApproval
 * flag is set (auto-Active otherwise), and materializes concrete installment
 * rows split across the invoice's outstanding balance using the template's
 * percent/fixed splits and term-start-relative due dates.
 */
export async function grantPlanToInvoice({ invoiceId, paymentPlanId }, ctx) {
  const invoice = await repo.findInvoiceForPlan(invoiceId);
  if (!invoice) throw AppError.notFound('Invoice', invoiceId);
  if (invoice.Status === 'Overdue') {
    throw AppError.conflict('Cannot grant a payment plan to an invoice that is already Overdue');
  }
  if (invoice.Status === 'Cancelled') {
    throw AppError.conflict('Cannot grant a payment plan to a cancelled invoice');
  }

  const existingPlan = await repo.findExistingStudentPlanForInvoice(invoiceId);
  if (existingPlan) {
    throw AppError.conflict(`This invoice already has a payment plan (status ${existingPlan.Status})`);
  }

  const plan = await repo.findPlanById(paymentPlanId);
  if (!plan || !plan.IsActive) throw AppError.notFound('PaymentPlan', paymentPlanId);

  const templates = await repo.getPlanTemplates(paymentPlanId);
  if (!templates.length) throw AppError.unprocessable('This payment plan has no installment template rows');

  if (plan.RequiresApproval && !(await actorCanApprove(ctx))) {
    throw AppError.forbidden('Granting a plan that requires approval needs PAYMENT_PLAN:APPROVE');
  }

  const outstanding = round2(Number(invoice.TotalAmount) - Number(invoice.PaidAmount));
  if (outstanding <= 0) {
    throw AppError.conflict('Invoice has no outstanding balance to place on a payment plan');
  }

  const semesterStart = (await repo.findSemesterStartDate(invoice.SemesterId)) ?? invoice.IssueDate;
  const allPercent = templates.every((t) => t.IsPercent);

  const installments = templates.map((t) => {
    const amount = t.IsPercent
      ? round2(outstanding * (Number(t.PercentOrAmount) / 100))
      : round2(Number(t.PercentOrAmount));
    const dueDate = new Date(semesterStart);
    dueDate.setUTCDate(dueDate.getUTCDate() + Number(t.OffsetDaysFromTermStart ?? 0));
    return { seqNo: t.SeqNo, amount, dueDate };
  });

  // Reconcile penny-level rounding drift only when the whole schedule is
  // percent-driven of the invoice balance (fixed-amount rows are literal —
  // they should never be silently rewritten to force a match).
  if (allPercent) {
    const sum = round2(installments.reduce((acc, i) => acc + i.amount, 0));
    const drift = round2(outstanding - sum);
    if (Math.abs(drift) > 0) {
      installments[installments.length - 1].amount = round2(installments[installments.length - 1].amount + drift);
    }
  }

  const status = 'Active';
  const { studentPaymentPlanId, installmentIds } = await repo.grantPlanTx(
    { studentId: invoice.StudentId, invoiceId, paymentPlanId, status, installments },
    ctx.actorName
  );

  await audit(ctx, 'Create', 'StudentPaymentPlan', studentPaymentPlanId, {
    after: { invoiceId, paymentPlanId, status, installmentCount: installments.length, outstanding },
  });

  // Recipients must be populated for an EntityOwner-resolved rule — an empty
  // array delivers to nobody and the engine reports no error (bug-038 class).
  const planStudent = await repo.findStudentById(invoice.StudentId);
  await notify('PAYMENT_PLAN_GRANTED', {
    data: { InvoiceNumber: invoice.InvoiceNumber, PlanName: plan.NameEn, InstallmentCount: String(installments.length) },
    recipients: planStudent ? [{ userId: planStudent.UserId, email: planStudent.Email, phone: planStudent.Phone }] : [],
    entityType: 'StudentPaymentPlan',
    entityId: studentPaymentPlanId,
    correlationId: ctx.correlationId,
  });

  return {
    studentPaymentPlanId,
    invoiceId,
    paymentPlanId,
    status,
    installments: installments.map((inst, idx) => ({
      studentPaymentPlanInstallmentId: installmentIds[idx],
      seqNo: inst.seqNo,
      dueDate: inst.dueDate,
      amount: inst.amount,
      status: 'Pending',
    })),
  };
}

/* ========================================================================= */
/* Pay installment — the Finance integration point                          */
/* ========================================================================= */

/**
 * Pay a single installment. Delegates the actual receipting/allocation to
 * financeService.recordPayment (unmodified) — this function only validates
 * the installment is payable, forwards the call, and then reflects the
 * result back onto the installment/plan rows.
 */
export async function payInstallment(installmentId, { paymentMethod, amount }, ctx) {
  const installment = await repo.findInstallmentById(installmentId);
  if (!installment) throw AppError.notFound('StudentPaymentPlanInstallment', installmentId);
  if (installment.Status === 'Paid') throw AppError.conflict('This installment has already been paid');
  if (installment.Status === 'Waived') throw AppError.conflict('This installment has been waived and cannot be paid');

  const expected = Number(installment.Amount);
  if (Math.abs(Number(amount) - expected) > ROUNDING_TOLERANCE) {
    throw AppError.badRequest(`Payment amount must equal the installment amount of ${expected.toFixed(2)}`);
  }

  const result = await financeService.recordPayment(
    { studentId: installment.StudentId, invoiceId: installment.InvoiceId, paymentMethod, amount },
    ctx
  );

  await repo.markInstallmentPaid(installmentId, result.receiptId, ctx.actorName);
  await audit(ctx, 'Update', 'StudentPaymentPlanInstallment', installmentId, {
    before: { status: installment.Status },
    after: { status: 'Paid', receiptId: result.receiptId },
  });

  let planStatus = installment.PlanStatus;
  const unpaid = await repo.countUnpaidInstallments(installment.StudentPaymentPlanId);
  if (unpaid === 0) {
    await repo.updateStudentPlanStatus(installment.StudentPaymentPlanId, 'Completed', ctx.actorName);
    planStatus = 'Completed';
    await audit(ctx, 'Update', 'StudentPaymentPlan', installment.StudentPaymentPlanId, {
      before: { status: installment.PlanStatus },
      after: { status: 'Completed' },
    });
  }

  const paidStudent = await repo.findStudentById(installment.StudentId);
  await notify('PAYMENT_PLAN_INSTALLMENT_PAID', {
    data: { SeqNo: String(installment.SeqNo), ReceiptNumber: result.receiptNumber, Amount: expected.toFixed(2) },
    recipients: paidStudent ? [{ userId: paidStudent.UserId, email: paidStudent.Email, phone: paidStudent.Phone }] : [],
    entityType: 'StudentPaymentPlanInstallment',
    entityId: installmentId,
    correlationId: ctx.correlationId,
  });

  return {
    installmentId,
    studentPaymentPlanId: installment.StudentPaymentPlanId,
    receiptId: result.receiptId,
    receiptNumber: result.receiptNumber,
    invoiceStatus: result.invoiceStatus,
    planStatus,
  };
}

/* ========================================================================= */
/* Self-service reads                                                       */
/* ========================================================================= */

export async function getStudentPlans(ctx, requestedStudentId) {
  const studentId = await resolveStudentId(ctx, requestedStudentId);
  return repo.getStudentPlans(studentId);
}

/**
 * Concrete installments of a granted student plan. Self-scoped the same way as
 * getStudentPlans: a STUDENT caller only ever sees their own plan's rows.
 * @param {object} ctx
 * @param {number} studentPaymentPlanId
 */
export async function getStudentPlanInstallments(ctx, studentPaymentPlanId) {
  const plan = await repo.findStudentPlanById(studentPaymentPlanId);
  if (!plan) throw AppError.notFound('StudentPaymentPlan', studentPaymentPlanId);
  await resolveStudentId(ctx, plan.StudentId);
  return repo.getStudentPlanInstallments(studentPaymentPlanId);
}

export default {
  resolveStudentId,
  createPlan,
  listPlans,
  getPlan,
  grantPlanToInvoice,
  payInstallment,
  getStudentPlans,
  getStudentPlanInstallments,
};
