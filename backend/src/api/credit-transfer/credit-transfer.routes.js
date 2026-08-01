/**
 * @file api/credit-transfer/credit-transfer.routes.js
 * @description Credit Transfer Management router (mounted at /api/v1/credit-transfer).
 *
 * Staff (CREDIT_TRANSFER.APPROVE): review queue, decide (approve maps the
 *   source course to an internal equivalent + credit value; reject requires
 *   a reason).
 * Student self-service (CREDIT_TRANSFER.CREATE/READ): submit + view own
 *   requests — studentId is always server-resolved.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import creditTransferService from '../../services/credit-transfer.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const submitSchema = z.object({
  studentId: z.coerce.number().int().positive().nullish(),
  sourceInstitution: z.string().trim().min(1).max(200),
  sourceCourseCode: z.string().trim().min(1).max(50),
  sourceCourseName: z.string().trim().min(1).max(200),
  sourceCredits: z.coerce.number().positive(),
  sourceGrade: z.string().trim().max(10).nullish(),
  targetCourseId: z.coerce.number().int().positive().nullish(),
  notes: z.string().trim().max(1000).nullish(),
}).strict();

const decideSchema = z.object({
  status: z.enum(['Approved', 'Rejected']),
  equivalentCredits: z.coerce.number().positive().nullish(),
  targetCourseId: z.coerce.number().int().positive().nullish(),
  rejectionReason: z.string().trim().max(500).nullish(),
}).strict();

const listQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Draft', 'Submitted', 'UnderReview', 'Approved', 'Rejected']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

const myQuery = z.object({
  status: z.enum(['Draft', 'Submitted', 'UnderReview', 'Approved', 'Rejected']).optional(),
}).passthrough();

const router = Router();
router.use(authenticate);

router.get(
  '/requests',
  requirePermission('CREDIT_TRANSFER', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await creditTransferService.listRequests({
      studentId: req.query.studentId,
      status: req.query.status,
      page: req.query.page,
      size: req.query.size,
    });
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/requests/:id',
  requirePermission('CREDIT_TRANSFER', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await creditTransferService.getRequest(req.params.id)))
);

router.post(
  '/requests',
  requirePermission('CREDIT_TRANSFER', 'CREATE'),
  validate(submitSchema),
  asyncHandler(async (req, res) => ok(res, await creditTransferService.submitRequest(req.body, actorContext(req)), null, 201))
);

router.post(
  '/requests/:id/decide',
  requirePermission('CREDIT_TRANSFER', 'APPROVE'),
  validateAll({ params: idParam, body: decideSchema }),
  asyncHandler(async (req, res) => ok(res, await creditTransferService.decideRequest(req.params.id, req.body, actorContext(req))))
);

router.get(
  '/my/requests',
  requirePermission('CREDIT_TRANSFER', 'READ'),
  validate(myQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await creditTransferService.getMyRequests(actorContext(req), req.query.status)))
);

export default router;
