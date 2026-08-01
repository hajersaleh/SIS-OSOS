/**
 * @file api/service-requests/service-request.routes.js
 * @description Student Services router (mounted at /api/v1/service-requests).
 *
 * Staff (SERVICE_REQUEST.APPROVE): review/fulfillment queue, update status
 *   (InProgress/Completed/Cancelled; Completed requires a document reference).
 * Student self-service (SERVICE_REQUEST.CREATE/READ): submit + view own
 *   requests — studentId is always server-resolved.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import serviceRequestService from '../../services/service-request.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const STATUSES = ['Open', 'InProgress', 'Completed', 'Cancelled'];

const submitSchema = z.object({
  studentId: z.coerce.number().int().positive().nullish(),
  serviceTypeId: z.coerce.number().int().positive(),
  requiredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  notes: z.string().trim().max(1000).nullish(),
}).strict();

const updateStatusSchema = z.object({
  status: z.enum(['InProgress', 'Completed', 'Cancelled']),
  fulfilledDocumentRef: z.string().trim().max(500).nullish(),
}).strict();

const listQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  status: z.enum(STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

const myQuery = z.object({
  status: z.enum(STATUSES).optional(),
}).passthrough();

const router = Router();
router.use(authenticate);

router.get(
  '/types',
  requirePermission('SERVICE_REQUEST', 'READ'),
  asyncHandler(async (req, res) => ok(res, await serviceRequestService.listServiceTypes()))
);

router.get(
  '/requests',
  requirePermission('SERVICE_REQUEST', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await serviceRequestService.listRequests({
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
  requirePermission('SERVICE_REQUEST', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await serviceRequestService.getRequest(req.params.id)))
);

router.post(
  '/requests',
  requirePermission('SERVICE_REQUEST', 'CREATE'),
  validate(submitSchema),
  asyncHandler(async (req, res) => ok(res, await serviceRequestService.submitRequest(req.body, actorContext(req)), null, 201))
);

router.post(
  '/requests/:id/status',
  requirePermission('SERVICE_REQUEST', 'APPROVE'),
  validateAll({ params: idParam, body: updateStatusSchema }),
  asyncHandler(async (req, res) => ok(res, await serviceRequestService.updateRequestStatus(req.params.id, req.body, actorContext(req))))
);

router.get(
  '/my/requests',
  requirePermission('SERVICE_REQUEST', 'READ'),
  validate(myQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await serviceRequestService.getMyRequests(actorContext(req), req.query.status)))
);

export default router;
