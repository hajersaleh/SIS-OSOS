/**
 * @file services/cashier.service.js
 * @description Business logic for the Cashier module (PRD Phase 6 §6):
 * shift open/close lifecycle and cash reconciliation report. Payment
 * recording itself is unchanged — financeService.recordPayment() already
 * handles Cash/Card/Cheque/BankTransfer receipts; this module only attaches
 * an active shift to a receipt taken over the counter (see
 * attachActiveShift(), called from finance.service.js#recordPayment) and
 * reconciles counted cash against expected cash at shift close.
 */

import repo from '../repositories/cashier.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'Cashier';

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

export async function getActiveShift(ctx) {
  return repo.findOpenShiftForUser(ctx.actorId);
}

/**
 * Best-effort: resolves the CALLER's own open shift, for
 * finance.service.js#recordPayment to stamp onto a new Receipt. Returns null
 * (never throws) when the caller has no open shift — recording a payment
 * must never be blocked by the cashier-shift feature being unused/inactive
 * for that caller (e.g. a non-cashier staff member recording a payment with
 * no shift concept at all).
 */
export async function resolveActiveShiftIdForReceipt(ctx) {
  try {
    const shift = await repo.findOpenShiftForUser(ctx.actorId);
    return shift?.ShiftId ?? null;
  } catch {
    return null;
  }
}

export async function openShift({ campusId, openingFloat }, ctx) {
  if (openingFloat != null && openingFloat < 0) throw AppError.badRequest('Opening float cannot be negative');
  const shiftId = await repo.openShift({ cashierUserId: ctx.actorId, campusId, openingFloat: openingFloat ?? 0 }, ctx.actorName);
  await audit(ctx, 'Create', 'CashierShift', shiftId, { after: { campusId, openingFloat: openingFloat ?? 0 } });
  return repo.findShiftById(shiftId);
}

/**
 * Close a shift and produce the signed cash-reconciliation report (PRD §14:
 * "Cashier shift reports signed (user + timestamp) and retained"). Expected
 * cash = OpeningFloat + every Cash-method receipt recorded during the shift;
 * Variance = ClosingCashCounted - ExpectedCash (negative = short, positive =
 * over).
 */
export async function closeShift(shiftId, { closingCashCounted }, ctx) {
  const shift = await repo.findShiftById(shiftId);
  if (!shift) throw AppError.notFound('CashierShift', shiftId);
  if (shift.Status !== 'Open') throw AppError.conflict('This shift is already closed');
  if (shift.CashierUserId !== ctx.actorId && ctx.userType !== 'Admin') {
    throw AppError.forbidden('Only the cashier who opened this shift (or an administrator) may close it');
  }
  if (closingCashCounted == null || closingCashCounted < 0) {
    throw AppError.badRequest('closingCashCounted is required and cannot be negative');
  }

  const cashReceipts = await repo.sumCashReceiptsForShift(shiftId);
  const expectedCash = Math.round((Number(shift.OpeningFloat) + cashReceipts) * 100) / 100;
  const variance = Math.round((Number(closingCashCounted) - expectedCash) * 100) / 100;

  const closed = await repo.closeShift(shiftId, { closingCashCounted, expectedCash, variance }, ctx.actorName);
  if (!closed) throw AppError.conflict('Shift was already closed by another request');

  await audit(ctx, 'Update', 'CashierShift', shiftId, {
    before: { status: 'Open' },
    after: { status: 'Closed', closingCashCounted, expectedCash, variance },
  });

  return getReconciliationReport(shiftId);
}

/** The full signed reconciliation report: shift header + payment-method breakdown + receipt list. */
export async function getReconciliationReport(shiftId) {
  const shift = await repo.findShiftById(shiftId);
  if (!shift) throw AppError.notFound('CashierShift', shiftId);
  const [breakdown, receipts] = await Promise.all([
    repo.getShiftReceiptBreakdown(shiftId),
    repo.getShiftReceipts(shiftId),
  ]);
  return { ...shift, breakdown, receipts };
}

export async function listShifts(filters) {
  return repo.listShifts(filters);
}

export default {
  getActiveShift,
  resolveActiveShiftIdForReceipt,
  openShift,
  closeShift,
  getReconciliationReport,
  listShifts,
};
