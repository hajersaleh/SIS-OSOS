/**
 * @file api/privacy/privacy.routes.js
 * @description Consent capture and right-to-erasure endpoints (W5-2), mounted
 * at /api/v1/privacy.
 *
 * Execution is additionally gated on requireNotImpersonating: erasure is
 * irreversible, so a Super Admin must not be able to trigger it while wearing
 * someone else's identity (the erased record would name the wrong actor).
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission, requireNotImpersonating } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import privacyService from '../../services/privacy.service.js';

const subjectType = z.enum(['Student', 'Applicant']);

const consentSchema = z.object({
  subjectType,
  subjectId: z.coerce.number().int().positive(),
  consentType: z.string().trim().min(1).max(50),
  isGranted: z.coerce.boolean(),
  policyVersion: z.string().trim().min(1).max(20),
  recordedVia: z.enum(['Portal', 'Staff', 'Import']).optional(),
}).strict();

const subjectQuery = z.object({
  subjectType,
  subjectId: z.coerce.number().int().positive(),
}).strict();

const erasureRequestSchema = z.object({
  subjectType,
  subjectId: z.coerce.number().int().positive(),
  reason: z.string().trim().min(1).max(1000),
}).strict();

const reviewSchema = z.object({
  decision: z.enum(['Approve', 'Reject']),
  notes: z.string().trim().max(1000).optional(),
}).strict();

const idParam = z.object({ id: z.coerce.number().int().positive() });

const listQuery = z.object({
  status: z.enum(['Requested', 'Approved', 'Rejected', 'Executed', 'Blocked']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  size: z.coerce.number().int().min(1).max(100).optional(),
}).passthrough();

const router = Router();
router.use(authenticate);

/* ------------------------------- Consent -------------------------------- */

router.post(
  '/consents',
  requirePermission('PRIVACY', 'UPDATE'),
  validate(consentSchema),
  asyncHandler(async (req, res) => ok(res, await privacyService.recordConsent(req.body, actorContext(req)), null, 201))
);

router.get(
  '/consents',
  requirePermission('PRIVACY', 'READ'),
  validate(subjectQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await privacyService.getConsents(req.query.subjectType, req.query.subjectId)))
);

/* ------------------------------- Erasure -------------------------------- */

router.get(
  '/erasure-requests',
  requirePermission('PRIVACY', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const page = toInt(req.query.page) ?? 1;
    const size = toInt(req.query.size) ?? 20;
    const { rows, meta } = await privacyService.listErasureRequests({
      status: req.query.status,
      page,
      size,
      offset: (page - 1) * size,
    });
    ok(res, rows, meta);
  })
);

router.get(
  '/erasure-requests/:id',
  requirePermission('PRIVACY', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await privacyService.getErasureRequest(req.params.id)))
);

// Anyone who may administer privacy can raise a request; approval is separate.
router.post(
  '/erasure-requests',
  requirePermission('PRIVACY', 'CREATE'),
  validate(erasureRequestSchema),
  asyncHandler(async (req, res) => ok(res, await privacyService.requestErasure(req.body, actorContext(req)), null, 201))
);

router.post(
  '/erasure-requests/:id/review',
  requirePermission('PRIVACY', 'APPROVE'),
  validateAll({ params: idParam, body: reviewSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await privacyService.reviewErasure(req.params.id, req.body.decision, req.body.notes, actorContext(req))))
);

router.post(
  '/erasure-requests/:id/execute',
  requirePermission('PRIVACY', 'APPROVE'),
  requireNotImpersonating,
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await privacyService.executeErasure(req.params.id, actorContext(req))))
);

export default router;
