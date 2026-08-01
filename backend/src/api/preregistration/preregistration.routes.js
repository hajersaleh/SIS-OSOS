/**
 * @file api/preregistration/preregistration.routes.js
 * @description Registration Planning & Pre-registration router (mounted at
 * /api/v1/preregistration), PRD Phase 7 §4.
 *
 * Staff (PRE_REGISTRATION.APPROVE): open/close the intent-capture window per
 *   semester, read the demand-forecast grid.
 * Student self-service (PRE_REGISTRATION.CREATE/READ): eligible-course list,
 *   submit/withdraw intent, own intents — studentId is always server-resolved.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import service from '../../services/preregistration.service.js';

const semesterIdParam = z.object({ semesterId: z.coerce.number().int().positive() });
const semesterIdQuery = z.object({ semesterId: z.coerce.number().int().positive() }).passthrough();

const windowSchema = z.object({
  openDate: z.coerce.date().nullish(),
  closeDate: z.coerce.date().nullish(),
}).strict();

const intentSchema = z.object({
  studentId: z.coerce.number().int().positive().nullish(),
  semesterId: z.coerce.number().int().positive(),
  courseId: z.coerce.number().int().positive(),
}).strict();

const intentIdParam = z.object({ intentId: z.coerce.number().int().positive() });

const router = Router();
router.use(authenticate);

router.get(
  '/window/:semesterId',
  requirePermission('PRE_REGISTRATION', 'READ'),
  validate(semesterIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await service.getWindow(req.params.semesterId)))
);

router.put(
  '/window/:semesterId',
  requirePermission('PRE_REGISTRATION', 'APPROVE'),
  validateAll({ params: semesterIdParam, body: windowSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await service.setWindow(req.params.semesterId, req.body, actorContext(req)))
  )
);

router.get(
  '/forecast',
  requirePermission('PRE_REGISTRATION', 'APPROVE'),
  validate(semesterIdQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await service.getDemandForecast(req.query.semesterId, actorContext(req))))
);

router.get(
  '/my/eligible-courses',
  requirePermission('PRE_REGISTRATION', 'READ'),
  asyncHandler(async (req, res) => ok(res, await service.getEligibleCourses(actorContext(req))))
);

router.get(
  '/my/intents',
  requirePermission('PRE_REGISTRATION', 'READ'),
  validate(semesterIdQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await service.getMyIntents(actorContext(req), req.query.semesterId)))
);

router.post(
  '/my/intents',
  requirePermission('PRE_REGISTRATION', 'CREATE'),
  validate(intentSchema),
  asyncHandler(async (req, res) => ok(res, await service.submitIntent(req.body, actorContext(req)), null, 201))
);

router.delete(
  '/my/intents/:intentId',
  requirePermission('PRE_REGISTRATION', 'CREATE'),
  validateAll({ params: intentIdParam, query: semesterIdQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await service.withdrawIntent(req.params.intentId, req.query.semesterId, actorContext(req)))
  )
);

export default router;
