/**
 * @file api/finance/finance.routes.js
 * @description Finance & Sponsorship router (mounted at /api/v1/finance).
 *
 * Invoices/receipts follow the same self-service scoping pattern as
 * /registration: students omit studentId and are resolved to their own
 * record; staff pass it explicitly. Sponsor invoice batch runs and the
 * sponsor register are staff-only (SPONSORSHIP:*).
 */

import { Router } from 'express';
import { authenticate, requirePermission, requireNotImpersonating } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { idempotency } from '../../shared/idempotency.middleware.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import financeService from '../../services/finance.service.js';
import * as s from './finance.schemas.js';

function finCtx(req) {
  return { ...actorContext(req), userType: req.user.userType };
}

const router = Router();
router.use(authenticate);

/* ------------------------------- Invoices --------------------------------- */

router.get(
  '/invoices',
  requirePermission('INVOICES', 'READ'),
  validate(s.invoiceListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const ctx = finCtx(req);
    const pg = parsePagination(req.query, {});
    const studentId = await financeService.resolveStudentIdForCtx(ctx, toInt(req.query.studentId)).catch((err) => {
      if (ctx.userType === 'Student') throw err;
      return toInt(req.query.studentId); // staff may list across students (studentId optional)
    });
    const { rows, meta } = await financeService.listInvoices({
      studentId,
      semesterId: toInt(req.query.semesterId),
      status: req.query.status,
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    });
    ok(res, rows, meta);
  })
);

router.get(
  '/invoices/:id',
  requirePermission('INVOICES', 'READ'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await financeService.getInvoiceDetail(req.params.id)))
);

/* ------------------------------- Payments ---------------------------------- */

router.post(
  '/payments',
  requirePermission('PAYMENTS', 'CREATE'),
  requireNotImpersonating,
  validate(s.paymentCreate),
  idempotency(),
  asyncHandler(async (req, res) => {
    const ctx = finCtx(req);
    const studentId = await financeService.resolveStudentIdForCtx(ctx, req.body.studentId);
    const result = await financeService.recordPayment({ ...req.body, studentId }, ctx);
    ok(res, result, null, 201);
  })
);

router.get(
  '/receipts',
  requirePermission('PAYMENTS', 'READ'),
  validate(s.receiptListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const ctx = finCtx(req);
    const pg = parsePagination(req.query, {});
    const studentId = ctx.userType === 'Student' ? await financeService.resolveStudentIdForCtx(ctx, toInt(req.query.studentId)) : toInt(req.query.studentId);
    const { rows, meta } = await financeService.listReceipts({ studentId, page: pg.page, size: pg.size, offset: pg.offset });
    ok(res, rows, meta);
  })
);

/* ------------------------------- Sponsors ---------------------------------- */

router.get(
  '/sponsor-contracts',
  requirePermission('SPONSORSHIP', 'READ'),
  asyncHandler(async (_req, res) => ok(res, await financeService.listSponsorContracts()))
);

/* --------------------------- Sponsor invoice batch -------------------------- */

router.get(
  '/sponsor-invoices',
  requirePermission('SPONSORSHIP', 'READ'),
  validate(s.sponsorInvoiceListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await financeService.listSponsorInvoices({
      sponsorContractId: toInt(req.query.sponsorContractId),
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    });
    ok(res, rows, meta);
  })
);

router.post(
  '/sponsor-invoices/run/:contractId',
  requirePermission('SPONSORSHIP', 'APPROVE'),
  validate(s.sponsorRunParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await financeService.runSponsorInvoiceBatch(req.params.contractId, finCtx(req)), null, 201))
);

export default router;
