/**
 * @file api/exports/exports.routes.js
 * @description Async Download Center router (mounted at /api/v1/exports).
 * REPORTS:EXPORT (already the permission gating the existing synchronous
 * catalog export) gates every route; every job is additionally self-scoped
 * to its own requester inside exportJob.service.js — one caller can never
 * list or download another caller's export.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import exportJobService from '../../services/export/exportJob.service.js';
import reportSubscriptionService from '../../services/export/reportSubscription.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const requestSchema = z.object({
  datasetCode: z.string().trim().min(1),
  format: z.enum(['Excel', 'CSV']),
  parameters: z.record(z.string(), z.unknown()).optional(),
}).strict();

const subscriptionSchema = z.object({
  datasetCode: z.string().trim().min(1),
  format: z.enum(['Excel', 'CSV']),
  parameters: z.record(z.string(), z.unknown()).optional(),
  frequency: z.enum(['Daily', 'Weekly', 'Monthly']),
  dayOfWeek: z.coerce.number().int().min(1).max(7).nullish(),
  dayOfMonth: z.coerce.number().int().min(1).max(28).nullish(),
  timeOfDay: z.string().regex(/^\d{2}:\d{2}$/).default('06:00'),
}).strict();

const router = Router();
router.use(authenticate);
router.use(requirePermission('REPORTS', 'EXPORT'));

router.get(
  '/datasets',
  asyncHandler(async (_req, res) => ok(res, exportJobService.getAvailableDatasets()))
);

router.post(
  '/',
  validate(requestSchema),
  asyncHandler(async (req, res) => ok(res, await exportJobService.requestExport(req.body, actorContext(req)), null, 201))
);

router.get(
  '/my',
  asyncHandler(async (req, res) => ok(res, await exportJobService.listMyExports(actorContext(req))))
);

/* ------------------------------ Scheduled subscriptions (W8-2) ------------------------------ */
/* Registered BEFORE the generic /:id routes below — otherwise Express would
 * match GET /subscriptions/my against GET /:id first (":id" matches any
 * single path segment, including the literal "subscriptions"), and the
 * idParam zod validator would reject it as 400 before ever reaching here. */

router.post(
  '/subscriptions',
  validate(subscriptionSchema),
  asyncHandler(async (req, res) => ok(res, await reportSubscriptionService.createSubscription(req.body, actorContext(req)), null, 201))
);

router.get(
  '/subscriptions/my',
  asyncHandler(async (req, res) => ok(res, await reportSubscriptionService.listMySubscriptions(actorContext(req))))
);

router.delete(
  '/subscriptions/:id',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await reportSubscriptionService.deleteSubscription(req.params.id, actorContext(req))))
);

router.get(
  '/:id',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await exportJobService.getJobStatus(req.params.id, actorContext(req))))
);

router.get(
  '/:id/download',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    const { absPath, fileName } = await exportJobService.resolveDownload(req.params.id, actorContext(req));
    res.download(absPath, fileName);
  })
);

export default router;
