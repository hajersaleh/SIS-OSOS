/**
 * @file api/checkout/checkout.routes.js
 * @description Payment Gateway Checkout router (mounted at /api/v1/checkout, WP-2.4).
 *
 * /initiate and /dev-simulate/:transactionId are logged-in, self-service
 * endpoints (student pays their own invoice; staff may pay on behalf of a
 * student) guarded by the existing PAYMENTS:CREATE permission. /webhook is
 * deliberately NOT JWT-gated — it is called by the payment gateway itself,
 * not a logged-in user — and is instead protected by signature verification
 * inside checkout.service.js's handleWebhook().
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import checkoutService from '../../services/checkout.service.js';
import * as s from './checkout.schemas.js';

function checkoutCtx(req) {
  return { ...actorContext(req), userType: req.user.userType };
}

const router = Router();

/* ------------------------------ Self-service ------------------------------- */

router.post(
  '/initiate',
  authenticate,
  requirePermission('PAYMENTS', 'CREATE'),
  validate(s.checkoutInitiate),
  asyncHandler(async (req, res) => {
    const result = await checkoutService.initiateCheckout(req.body.invoiceId, checkoutCtx(req));
    ok(res, result, null, 201);
  })
);

// DEV-ONLY convenience: fabricates a successful webhook for the given
// transaction. checkoutService.devSimulate() itself refuses to run when
// PAYMENT_MODE=live, so this stays safe to leave mounted across environments.
router.post(
  '/dev-simulate/:transactionId',
  authenticate,
  requirePermission('PAYMENTS', 'CREATE'),
  validate(s.transactionIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const result = await checkoutService.devSimulate(req.params.transactionId);
    ok(res, result);
  })
);

/* -------------------------------- Webhook ----------------------------------- */

router.post(
  '/webhook',
  validate(s.webhookPayload),
  asyncHandler(async (req, res) => {
    const signatureHeader = req.get('X-Payment-Signature') ?? '';
    const result = await checkoutService.handleWebhook(req.body, signatureHeader);
    ok(res, result);
  })
);

export default router;
