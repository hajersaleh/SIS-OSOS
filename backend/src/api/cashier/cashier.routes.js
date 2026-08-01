/**
 * @file api/cashier/cashier.routes.js
 * @description Cashier module router (mounted at /api/v1/cashier) — shift
 * open/close + cash reconciliation report (PRD Phase 6 §6). Payment
 * recording itself stays on POST /finance/payments (unchanged); a receipt
 * taken while the caller has an open shift is attributed to it automatically
 * (finance.service.js#recordPayment via cashierService.resolveActiveShiftIdForReceipt).
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { actorContext, ok } from '../_helpers.js';
import cashierService from '../../services/cashier.service.js';
import * as s from './cashier.schemas.js';

function ctx(req) {
  return { ...actorContext(req), userType: req.user.userType };
}

const router = Router();
router.use(authenticate);

router.get(
  '/shifts/active',
  requirePermission('CASHIER_SHIFT', 'READ'),
  asyncHandler(async (req, res) => {
    const shift = await cashierService.getActiveShift(ctx(req));
    ok(res, shift);
  })
);

router.post(
  '/shifts',
  requirePermission('CASHIER_SHIFT', 'CREATE'),
  validate(s.shiftOpen),
  asyncHandler(async (req, res) => {
    const shift = await cashierService.openShift(req.body, ctx(req));
    ok(res, shift, null, 201);
  })
);

router.post(
  '/shifts/:id/close',
  requirePermission('CASHIER_SHIFT', 'UPDATE'),
  validate(s.shiftClose),
  asyncHandler(async (req, res) => {
    const report = await cashierService.closeShift(Number(req.params.id), req.body, ctx(req));
    ok(res, report);
  })
);

router.get(
  '/shifts/:id',
  requirePermission('CASHIER_SHIFT', 'READ'),
  asyncHandler(async (req, res) => {
    const report = await cashierService.getReconciliationReport(Number(req.params.id));
    ok(res, report);
  })
);

router.get(
  '/shifts',
  requirePermission('CASHIER_SHIFT', 'READ'),
  validate(s.shiftListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, total } = await cashierService.listShifts({
      cashierUserId: req.query.cashierUserId ? Number(req.query.cashierUserId) : undefined,
      campusId: req.query.campusId ? Number(req.query.campusId) : undefined,
      status: req.query.status,
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    });
    ok(res, rows, { page: pg.page, size: pg.size, total });
  })
);

export default router;
