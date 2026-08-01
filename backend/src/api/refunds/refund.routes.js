/**
 * @file api/refunds/refund.routes.js
 * @description Refunds + Dunning router (mounted at /api/v1/refunds by api/index.js).
 *
 * REFUNDS.CREATE  → request a refund against a receipt.
 * REFUNDS.APPROVE → approve (advances the threshold-gated approval gate;
 *                    the final approval also processes the refund) or reject.
 * REFUNDS.READ    → list/view refunds.
 * DUNNING.READ    → the overdue-invoice dunning queue.
 */

import { Router } from 'express';
import { authenticate, requirePermission, requireNotImpersonating } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import refundService from '../../services/refund.service.js';
import { idParam, requestRefundSchema, rejectSchema, listQuery, dunningQueueQuery } from './refund.schemas.js';

const router = Router();
router.use(authenticate);

router.get(
  '/dunning/queue',
  requirePermission('DUNNING', 'READ'),
  validate(dunningQueueQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { page, size } = req.query;
    const { rows, meta } = await refundService.listDunningQueue({ page, size, offset: (page - 1) * size });
    ok(res, rows, meta);
  })
);

router.get(
  '/',
  requirePermission('REFUNDS', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { status, receiptId, invoiceId, page, size } = req.query;
    const { rows, meta } = await refundService.listRefunds({ status, receiptId, invoiceId, page, size, offset: (page - 1) * size });
    ok(res, rows, meta);
  })
);

router.get(
  '/:id',
  requirePermission('REFUNDS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await refundService.getRefund(req.params.id)))
);

router.post(
  '/',
  requirePermission('REFUNDS', 'CREATE'),
  validate(requestRefundSchema),
  asyncHandler(async (req, res) => ok(res, await refundService.requestRefund(req.body, actorContext(req)), null, 201))
);

router.post(
  '/:id/approve',
  requirePermission('REFUNDS', 'APPROVE'),
  requireNotImpersonating,
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await refundService.approveRefund(req.params.id, actorContext(req))))
);

router.post(
  '/:id/reject',
  requirePermission('REFUNDS', 'APPROVE'),
  requireNotImpersonating,
  validateAll({ params: idParam, body: rejectSchema }),
  asyncHandler(async (req, res) => ok(res, await refundService.rejectRefund(req.params.id, req.body.reason, actorContext(req))))
);

export default router;
