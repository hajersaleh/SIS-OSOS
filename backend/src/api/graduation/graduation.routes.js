/**
 * @file api/graduation/graduation.routes.js
 * @description Graduation Management router (mounted at /api/v1/graduation).
 *
 * Staff (GRADUATION.*): review queue, eligibility check, approve/reject, confer.
 * Student self-service (GRADUATION.CREATE/READ): submit own application, view
 *   own application(s), check own eligibility — studentId always server-resolved
 *   via graduationService.resolveStudentId, same pattern as every other module.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import graduationService from '../../services/graduation.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const submitSchema = z.object({
  studentId: z.coerce.number().int().positive().optional(), // omitted for student self-service
  semesterId: z.coerce.number().int().positive(),
}).strict();

const reviewSchema = z.object({
  action: z.enum(['Approve', 'Reject']),
  reason: z.string().trim().min(1).max(500).optional(),
}).strict();

const conferSchema = z.object({
  degreeAwarded: z.string().trim().min(1).max(200),
  honors: z.enum(['Cum Laude', 'Magna Cum Laude', 'Summa Cum Laude']).nullish(),
}).strict();

const clearanceIdParam = z.object({ id: z.coerce.number().int().positive(), clearanceId: z.coerce.number().int().positive() });

const updateClearanceSchema = z.object({
  status: z.enum(['Pending', 'Cleared', 'Denied']),
  notes: z.string().trim().max(500).nullish(),
}).strict();

const listQuery = z.object({
  status: z.enum(['Draft', 'Submitted', 'UnderReview', 'Approved', 'Rejected', 'Conferred']).optional(),
  semesterId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

const router = Router();
router.use(authenticate);

/* ------------------------------ Student self-service ------------------------------ */

router.get(
  '/my/eligibility',
  requirePermission('GRADUATION', 'READ'),
  asyncHandler(async (req, res) => {
    const studentId = await graduationService.resolveStudentId(actorContext(req), undefined);
    ok(res, await graduationService.checkEligibility(studentId));
  })
);

router.get(
  '/my/applications',
  requirePermission('GRADUATION', 'READ'),
  asyncHandler(async (req, res) => ok(res, await graduationService.getMyApplications(actorContext(req))))
);

router.post(
  '/applications',
  requirePermission('GRADUATION', 'CREATE'),
  validate(submitSchema),
  asyncHandler(async (req, res) => ok(res, await graduationService.submitApplication(req.body, actorContext(req)), null, 201))
);

/* ------------------------------ Staff ------------------------------ */

router.get(
  '/applications',
  requirePermission('GRADUATION', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await graduationService.listApplications({
      status: req.query.status,
      semesterId: toInt(req.query.semesterId),
      page: req.query.page,
      size: req.query.size,
      offset: (req.query.page - 1) * req.query.size,
    });
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/applications/:id',
  requirePermission('GRADUATION', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await graduationService.getApplication(actorContext(req), req.params.id)))
);

router.get(
  '/students/:studentId/eligibility',
  requirePermission('GRADUATION', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await graduationService.checkEligibility(req.params.studentId)))
);

router.post(
  '/applications/:id/review',
  requirePermission('GRADUATION', 'APPROVE'),
  validateAll({ params: idParam, body: reviewSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await graduationService.reviewApplication(req.params.id, req.body.action, req.body.reason, actorContext(req))))
);

router.post(
  '/applications/:id/confer',
  requirePermission('GRADUATION', 'APPROVE'),
  validateAll({ params: idParam, body: conferSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await graduationService.conferApplication(req.params.id, req.body, actorContext(req))))
);

/* ------------------------------ Clearances (W8-3) ------------------------------ */

router.get(
  '/applications/:id/clearances',
  requirePermission('GRADUATION', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await graduationService.listClearances(req.params.id, actorContext(req))))
);

router.patch(
  '/applications/:id/clearances/:clearanceId',
  requirePermission('GRADUATION', 'APPROVE'),
  validateAll({ params: clearanceIdParam, body: updateClearanceSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await graduationService.updateClearance(req.params.clearanceId, req.body.status, req.body.notes, actorContext(req))))
);

export default router;
