/**
 * @file services/refund.service.js
 * @description Refund business logic (WP-2.3): request -> threshold-gated
 * approval -> processing (Invoice reversal + gateway refund for
 * gateway-paid receipts). Amounts at/under the configurable
 * `refund.managerThreshold` SystemPolicy (default $500) take a single
 * approval (Requested -> Processed); amounts above it require two
 * approvals (Requested -> ManagerApproved -> CFOApproved, the second of
 * which also processes the refund). Both approval steps are guarded by the
 * same REFUNDS:APPROVE permission — this project's RBAC catalogue does not
 * model a separate "manager" vs "CFO" role, so the two-stage gate is a
 * process control (two distinct actions/timestamps), not a role boundary.
 */

import repo from '../repositories/refund.repository.js';
import { assertPeriodOpen } from './financial-period.service.js';
import policyRepo from '../repositories/system-config.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { getNextNumber } from './numbering.service.js';
import { refund as gatewayRefund } from '../infra/paymentGateway.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';
import { startWorkflow, syncDecision, onEntityDecided } from '../shared/workflow-link.js';

const MODULE = 'Finance';
const DEFAULT_MANAGER_THRESHOLD = 500;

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

async function getManagerThreshold() {
  const map = await policyRepo.getPolicyMap(['refund.managerThreshold']);
  const v = Number(map['refund.managerThreshold']);
  return Number.isFinite(v) ? v : DEFAULT_MANAGER_THRESHOLD;
}

/**
 * Request a refund against a Receipt. Amount must not exceed the Receipt's
 * amount minus any already-approved/processed refunds against it.
 * @param {{ receiptId:number, invoiceId?:number, amount:number, refundReasonId?:number, refundMethod:string }} dto
 * @param {object} ctx
 */
export async function requestRefund(dto, ctx) {
  const receipt = await repo.findReceiptById(dto.receiptId);
  if (!receipt) throw AppError.notFound('Receipt', dto.receiptId);

  const alreadyRefunded = await repo.getRefundedTotalForReceipt(dto.receiptId);
  const remaining = Number(receipt.Amount) - alreadyRefunded;
  if (dto.amount > remaining + 0.01) {
    throw AppError.conflict(
      `Refund amount ${dto.amount} exceeds the refundable balance of ${remaining.toFixed(2)} on receipt ${receipt.ReceiptNumber}`
    );
  }

  // Best-effort auto-link to the invoice this receipt was allocated to, when
  // the caller didn't supply one and the receipt was allocated to exactly one
  // invoice — needed for the invoice-side reversal on processing.
  let invoiceId = dto.invoiceId ?? null;
  if (!invoiceId) {
    invoiceId = await repo.findSoleAllocatedInvoice(dto.receiptId);
  }
  if (invoiceId) {
    const invoice = await repo.findInvoiceById(invoiceId);
    if (!invoice) throw AppError.notFound('Invoice', invoiceId);
    if (invoice.StudentId !== receipt.StudentId) {
      throw AppError.badRequest('Invoice does not belong to the same student as the receipt');
    }
  }

  const { number: refundNumber } = await getNextNumber('REFUND');
  const refundId = await repo.createRefund(
    { refundNumber, receiptId: dto.receiptId, invoiceId, amount: dto.amount, refundReasonId: dto.refundReasonId ?? null, refundMethod: dto.refundMethod },
    ctx.actorName
  );

  await audit(ctx, 'Create', 'Refund', refundId, { after: { ...dto, invoiceId, refundNumber } });

  // The approval decision itself lives in the Workflow Engine (WF-FIN-REFUND):
  // this puts the request in the approvers' inbox and gives the decision an
  // authority check and an auditable chain. The amount-threshold staging below
  // stays module-side (see Seeds/23 for why).
  const instanceId = await startWorkflow('WF-FIN-REFUND', 'Refund', refundId, {
    initiatedByUserId: ctx.actorId ?? null,
    context: { refundNumber, receiptId: dto.receiptId, invoiceId, amount: dto.amount },
  });
  if (instanceId) await repo.setRefundWorkflowInstance(refundId, instanceId, ctx.actorName);

  return repo.findRefundById(refundId);
}

/**
 * Perform the actual money-movement side of a refund once its final approval
 * gate has cleared: reverse the linked Invoice's PaidAmount/Status (if any)
 * and, for a Gateway-method refund, call the payment gateway adapter.
 * @returns {Promise<object>} the updated Refund row
 */
async function processRefund(refundRow, ctx) {
  // Money moves here (not at request/intermediate-approval time) — posting
  // date = today; a Closed covering FinancialPeriod hard-blocks processing.
  await assertPeriodOpen();

  if (refundRow.InvoiceId) {
    const invoice = await repo.findInvoiceById(refundRow.InvoiceId);
    if (!invoice) throw AppError.notFound('Invoice', refundRow.InvoiceId);

    const newPaid = Math.max(0, Math.round((Number(invoice.PaidAmount) - Number(refundRow.Amount)) * 100) / 100);
    const newStatus =
      invoice.Status === 'Cancelled'
        ? invoice.Status
        : newPaid <= 0
          ? 'Issued'
          : newPaid >= Number(invoice.TotalAmount) - 0.01
            ? 'Paid'
            : 'PartiallyPaid';

    await repo.updateInvoiceAfterRefund(refundRow.InvoiceId, newPaid, newStatus, invoice.RowVersion);
  }

  let gatewayRefundReference = null;
  if (refundRow.RefundMethod === 'Gateway') {
    const gwResult = await gatewayRefund({
      providerReference: refundRow.ReceiptGatewayReference ?? refundRow.ReceiptNumber,
      amount: Number(refundRow.Amount),
    });
    gatewayRefundReference = gwResult?.ok ? gwResult.refundReference : null;
    if (!gwResult?.ok) {
      // eslint-disable-next-line no-console
      console.error(`[refund] gateway refund failed for Refund ${refundRow.RefundId}: ${gwResult?.error}`);
    }
  }

  const processedDate = new Date();
  await repo.markProcessed(refundRow.RefundId, { gatewayRefundReference, processedDate }, ctx.actorName);

  await audit(ctx, 'Approve', 'Refund', refundRow.RefundId, {
    before: { status: refundRow.Status },
    after: { status: 'Processed', gatewayRefundReference },
  });

  const student = await studentRepo.findById(refundRow.StudentId);
  await notify('FIN_REFUND_PROCESSED', {
    recipients: student ? [{ userId: student.UserId, email: student.Email, phone: student.Phone }] : [],
    data: { RefundNumber: refundRow.RefundNumber, Amount: Number(refundRow.Amount).toFixed(2) },
    entityType: 'Refund',
    entityId: refundRow.RefundId,
    correlationId: ctx.correlationId,
  });

  return repo.findRefundById(refundRow.RefundId);
}

/**
 * Advance a refund through its approval gate(s). Single-stage refunds
 * (Amount <= threshold) go Requested -> Processed in one call; two-stage
 * refunds go Requested -> ManagerApproved on the first call, then
 * ManagerApproved -> CFOApproved -> Processed on the second.
 */
export async function approveRefund(refundId, ctx) {
  const refund = await repo.findRefundById(refundId);
  if (!refund) throw AppError.notFound('Refund', refundId);
  if (refund.Status === 'Processed') throw AppError.conflict('Refund has already been processed');
  if (refund.Status === 'Rejected') throw AppError.conflict('Refund has already been rejected');

  const threshold = await getManagerThreshold();
  const singleStage = Number(refund.Amount) <= threshold;

  if (singleStage) {
    if (refund.Status !== 'Requested') {
      throw AppError.conflict(`Refund is in status '${refund.Status}' and cannot be approved from here`);
    }
    const processed = await processRefund(refund, ctx);
    await syncDecision(refund.WorkflowInstanceId, 'Approve', { userId: ctx.actorId, by: ctx.actorName });
    return processed;
  }

  // Two-stage (above threshold): Requested -> ManagerApproved -> CFOApproved -> Processed.
  if (refund.Status === 'Requested') {
    await repo.updateRefundStatus(refundId, 'ManagerApproved', null, ctx.actorName);
    await audit(ctx, 'Approve', 'Refund', refundId, { before: { status: 'Requested' }, after: { status: 'ManagerApproved' } });
    return repo.findRefundById(refundId);
  }

  if (refund.Status === 'ManagerApproved') {
    await repo.updateRefundStatus(refundId, 'CFOApproved', null, ctx.actorName);
    await audit(ctx, 'Approve', 'Refund', refundId, { before: { status: 'ManagerApproved' }, after: { status: 'CFOApproved' } });
    const cfoApproved = await repo.findRefundById(refundId);
    const processed = await processRefund(cfoApproved, ctx);
    // Only the final gate closes the mirrored instance — the intermediate
    // ManagerApproved hop leaves it open so the request stays in the inbox.
    await syncDecision(refund.WorkflowInstanceId, 'Approve', { userId: ctx.actorId, by: ctx.actorName });
    return processed;
  }

  throw AppError.conflict(`Refund is in status '${refund.Status}' and cannot be approved from here`);
}

export async function rejectRefund(refundId, reason, ctx) {
  const refund = await repo.findRefundById(refundId);
  if (!refund) throw AppError.notFound('Refund', refundId);
  if (refund.Status === 'Processed') throw AppError.conflict('A processed refund cannot be rejected');
  if (refund.Status === 'Rejected') throw AppError.conflict('Refund has already been rejected');

  await repo.updateRefundStatus(refundId, 'Rejected', reason, ctx.actorName);
  await audit(ctx, 'Reject', 'Refund', refundId, { before: { status: refund.Status }, after: { status: 'Rejected', reason } });
  await syncDecision(refund.WorkflowInstanceId, 'Reject', { userId: ctx.actorId, by: ctx.actorName, reason });

  const student = await studentRepo.findById(refund.StudentId);
  await notify('FIN_REFUND_REJECTED', {
    recipients: student ? [{ userId: student.UserId, email: student.Email, phone: student.Phone }] : [],
    data: { RefundNumber: refund.RefundNumber, Reason: reason ?? null },
    entityType: 'Refund',
    entityId: refundId,
    correlationId: ctx.correlationId,
  });

  return repo.findRefundById(refundId);
}

export async function getRefund(refundId) {
  const refund = await repo.findRefundById(refundId);
  if (!refund) throw AppError.notFound('Refund', refundId);
  return refund;
}

export async function listRefunds(filters) {
  return repo.listRefunds(filters);
}

export async function listDunningQueue(filters) {
  return repo.listDunningQueue(filters);
}

/* ---------------------------------------------------------------------------
 * Engine -> module: an approver acted from the /admin/workflows inbox rather
 * than through the finance endpoints. Apply the same business effect, guarding
 * against double-application when the module path already ran (that path syncs
 * the instance, which re-enters here).
 * ------------------------------------------------------------------------- */
onEntityDecided('Refund', async ({ entityId, status }) => {
  const refund = await repo.findRefundById(entityId);
  if (!refund) return;
  if (refund.Status === 'Processed' || refund.Status === 'Rejected') return; // already terminal

  const ctx = { actorId: null, actorName: 'workflow-engine', correlationId: null };
  if (status === 'Approved') {
    await processRefund(refund, ctx);
  } else if (status === 'Rejected' || status === 'Cancelled') {
    await repo.updateRefundStatus(entityId, 'Rejected', `Workflow ${status.toLowerCase()}`, ctx.actorName);
    const student = await studentRepo.findById(refund.StudentId);
    await notify('FIN_REFUND_REJECTED', {
      recipients: student ? [{ userId: student.UserId, email: student.Email, phone: student.Phone }] : [],
      data: { RefundNumber: refund.RefundNumber, Reason: `Workflow ${status.toLowerCase()}` },
      entityType: 'Refund',
      entityId,
    });
  }
});

export default {
  requestRefund,
  approveRefund,
  rejectRefund,
  getRefund,
  listRefunds,
  listDunningQueue,
  getManagerThreshold,
};
