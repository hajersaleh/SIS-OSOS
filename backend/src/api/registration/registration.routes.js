/**
 * @file api/registration/registration.routes.js
 * @description Course registration router (mounted at /api/v1/registration).
 *
 * Supply (staff): POST /offerings, POST /offerings/:id/sections,
 *                 POST /sections/:id/slots, GET /sections/:id
 * Demand:         GET /catalog, POST /enroll, POST /drop, GET /schedule
 *
 * Students hold REGISTRATION:CREATE/READ and are hard-scoped to their own
 * record by registration.service.resolveStudentId; staff pass studentId
 * explicitly. Enrollment/drop honor Idempotency semantics at the DB layer
 * (duplicate enroll → REG-E-005 conflict, not a double seat); POST /enroll
 * additionally accepts an Idempotency-Key header so a retried request replays
 * the original response rather than surfacing that conflict.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { idempotency } from '../../shared/idempotency.middleware.js';
import { parsePagination } from '../../shared/pagination.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import registrationService from '../../services/registration.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const offeringCreate = z.object({
  courseId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
  campusId: z.coerce.number().int().positive(),
}).strict();

const sectionCreate = z.object({
  sectionCode: z.string().trim().min(1).max(20),
  sectionName: z.string().trim().max(100).nullish(),
  maxCapacity: z.coerce.number().int().min(1).max(1000),
  sectionType: z.enum(['Lecture', 'Lab', 'Tutorial', 'Online', 'Hybrid']).default('Lecture'),
  roomId: z.coerce.number().int().positive().nullish(),
}).strict();

const slotCreate = z.object({
  dayOfWeek: z.coerce.number().int().min(1).max(7),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  roomId: z.coerce.number().int().positive().nullish(),
}).strict();

const enrollBody = z.object({
  studentId: z.coerce.number().int().positive().optional(), // omitted for student self-service
  sectionId: z.coerce.number().int().positive(),
}).strict();

const catalogQuery = z.object({
  semesterId: z.coerce.number().int().positive(),
  campusId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(50),
}).passthrough();

const scheduleQuery = z.object({
  semesterId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive().optional(),
}).passthrough();

/** Build the actor context enriched with userType for self-service scoping. */
function regCtx(req) {
  return { ...actorContext(req), userType: req.user.userType };
}

const router = Router();
router.use(authenticate);

/* ------------------------------ Supply side ------------------------------ */

router.post(
  '/offerings',
  requirePermission('OFFERINGS', 'CREATE'),
  validate(offeringCreate),
  asyncHandler(async (req, res) => ok(res, await registrationService.createOffering(req.body, regCtx(req)), null, 201))
);

/** Idempotent "make sure this course is offered here" for admin UIs. */
router.post(
  '/offerings/ensure',
  requirePermission('OFFERINGS', 'CREATE'),
  validate(offeringCreate),
  asyncHandler(async (req, res) => {
    const result = await registrationService.ensureOffering(req.body, regCtx(req));
    ok(res, result, null, result.created ? 201 : 200);
  })
);

router.post(
  '/offerings/:id/sections',
  requirePermission('SECTIONS', 'CREATE'),
  validateAll({ params: idParam, body: sectionCreate }),
  asyncHandler(async (req, res) => ok(res, await registrationService.addSection(req.params.id, req.body, regCtx(req)), null, 201))
);

router.post(
  '/sections/:id/slots',
  requirePermission('TIMETABLE', 'UPDATE'),
  validateAll({ params: idParam, body: slotCreate }),
  asyncHandler(async (req, res) => ok(res, await registrationService.addSlot(req.params.id, req.body, regCtx(req)), null, 201))
);

router.get(
  '/sections/:id',
  requirePermission('SECTIONS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await registrationService.getSectionDetail(req.params.id)))
);

/* ------------------------------ Demand side ------------------------------ */

router.get(
  '/catalog',
  requirePermission('REGISTRATION', 'READ'),
  validate(catalogQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await registrationService.getCatalog({
      semesterId: toInt(req.query.semesterId),
      campusId: toInt(req.query.campusId),
      search: req.query.search,
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    }, req.user);
    ok(res, rows, meta);
  })
);

router.post(
  '/enroll',
  requirePermission('REGISTRATION', 'CREATE'),
  validate(enrollBody),
  // Defence in depth over the proc's own REG-E-005 duplicate gate: a retried
  // request (flaky network during peak registration) replays the original
  // response instead of surfacing a spurious conflict. Fails open when Redis
  // is down, and is a no-op when the caller sends no Idempotency-Key.
  idempotency(),
  asyncHandler(async (req, res) => ok(res, await registrationService.enroll(req.body, regCtx(req)), null, 201))
);

router.post(
  '/drop',
  requirePermission('REGISTRATION', 'CREATE'),
  validate(enrollBody),
  asyncHandler(async (req, res) => ok(res, await registrationService.drop(req.body, regCtx(req))))
);

router.get(
  '/schedule',
  requirePermission('REGISTRATION', 'READ'),
  validate(scheduleQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await registrationService.getSchedule(regCtx(req), toInt(req.query.studentId), toInt(req.query.semesterId))))
);

export default router;
