/**
 * @file api/payment-plans/payment-plan.routes.js
 * @description Payment Plans router (mounted at /api/v1/payment-plans, see
 * api/index.js's MODULE_ROUTES).
 *
 * Staff (PAYMENT_PLAN.*): manage the installment-template catalog, grant a
 *   plan to an invoice, record installment payments.
 * Student self-service (PAYMENT_PLAN.READ): view own granted plans —
 *   studentId is always server-resolved, same pattern as every other module.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import paymentPlanService from '../../services/payment-plan.service.js';
import {
  idParam,
  studentIdParam,
  createPlanSchema,
  listQuery,
  grantSchema,
  payInstallmentSchema,
} from './payment-plan.schemas.js';

const router = Router();
router.use(authenticate);

/* ------------------------------ Template catalog (staff) ------------------------------ */

router.post(
  '/',
  requirePermission('PAYMENT_PLAN', 'CREATE'),
  validate(createPlanSchema),
  asyncHandler(async (req, res) => ok(res, await paymentPlanService.createPlan(req.body, actorContext(req)), null, 201))
);

router.get(
  '/',
  requirePermission('PAYMENT_PLAN', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, meta } = await paymentPlanService.listPlans({
      isActive: req.query.isActive,
      page: req.query.page,
      size: req.query.size,
      offset: (req.query.page - 1) * req.query.size,
    });
    ok(res, rows, meta);
  })
);

router.get(
  '/:id',
  requirePermission('PAYMENT_PLAN', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await paymentPlanService.getPlan(req.params.id)))
);

/* ------------------------------ Grant / pay (staff) ------------------------------ */

router.post(
  '/grant',
  requirePermission('PAYMENT_PLAN', 'CREATE'),
  validate(grantSchema),
  asyncHandler(async (req, res) => ok(res, await paymentPlanService.grantPlanToInvoice(req.body, actorContext(req)), null, 201))
);

router.post(
  '/installments/:id/pay',
  requirePermission('PAYMENT_PLAN', 'UPDATE'),
  validateAll({ params: idParam, body: payInstallmentSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await paymentPlanService.payInstallment(req.params.id, req.body, actorContext(req))))
);

/* ------------------------------ Student self-service ------------------------------ */

router.get(
  '/students/:studentId',
  requirePermission('PAYMENT_PLAN', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await paymentPlanService.getStudentPlans(actorContext(req), req.params.studentId)))
);

// Concrete installments of one granted plan — the only place
// StudentPaymentPlanInstallmentId is exposed, which the pay endpoint needs.
router.get(
  '/student-plans/:id/installments',
  requirePermission('PAYMENT_PLAN', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await paymentPlanService.getStudentPlanInstallments(actorContext(req), req.params.id)))
);

export default router;
