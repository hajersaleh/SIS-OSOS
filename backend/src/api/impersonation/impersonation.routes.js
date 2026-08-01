/**
 * @file api/impersonation/impersonation.routes.js
 * @description Super Admin impersonation endpoints (PRD 3.16), mounted at
 * /api/v1/admin/impersonation.
 *
 * Start is gated on the SUPER_ADMIN role itself rather than a permission code:
 * impersonation is not a resource operation, and it must not become grantable
 * to a lesser role by editing a permission matrix.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole, requireNotImpersonating } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import impersonationService from '../../services/impersonation.service.js';

const startSchema = z.object({
  targetUserId: z.coerce.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
}).strict();

/** actorContext plus the impersonation claims the service needs. */
function impCtx(req) {
  return {
    ...actorContext(req),
    impersonatedBy: req.user?.impersonatedBy ?? null,
    impersonatedByUsername: req.user?.impersonatedByUsername ?? null,
  };
}

const router = Router();
router.use(authenticate);

// requireNotImpersonating prevents chaining: you cannot hop from one identity
// to the next and lose the trail back to the real actor.
router.post(
  '/start',
  requireRole('SUPER_ADMIN'),
  requireNotImpersonating,
  validate(startSchema),
  asyncHandler(async (req, res) =>
    ok(res, await impersonationService.startImpersonation(req.body.targetUserId, req.body.reason, impCtx(req))))
);

router.post(
  '/stop',
  asyncHandler(async (req, res) => ok(res, await impersonationService.stopImpersonation(impCtx(req))))
);

/** Who am I really? Lets the frontend render the impersonation banner. */
router.get(
  '/status',
  asyncHandler(async (req, res) => ok(res, {
    impersonating: !!req.user?.impersonatedBy,
    actingAs: req.user?.impersonatedBy ? { userId: req.user.id, username: req.user.username } : null,
    realUser: req.user?.impersonatedBy
      ? { userId: req.user.impersonatedBy, username: req.user.impersonatedByUsername }
      : null,
  }))
);

export default router;
