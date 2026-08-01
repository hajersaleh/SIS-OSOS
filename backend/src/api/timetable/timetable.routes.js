/**
 * @file api/timetable/timetable.routes.js
 * @description Timetable Management router (mounted at /api/v1/timetable).
 *
 * Section-slot CRUD already lives at /registration (a section's slots are
 * entered alongside the section itself) — reused here via timetable.service
 * rather than duplicated. The genuinely new piece is version publication.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission, loadPermissions } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import timetableService from '../../services/timetable.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const semesterQuery = z.object({ semesterId: z.coerce.number().int().positive() }).passthrough();
const capacitySchema = z.object({ maxCapacity: z.coerce.number().int().min(0) }).strict();

const timeToMinutes = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

// A single class meeting: generous enough for a long lab/practical, but rejects
// implausible entries (e.g. a fat-fingered ~13h slot — see bug-112 / task #204,
// where endTime WAS numerically after startTime, so ordering alone didn't catch it).
const SLOT_MAX_MINUTES = 360; // 6h
// A lecturer's open-availability block can reasonably span a full working day.
const AVAILABILITY_MAX_MINUTES = 720; // 12h

const slotSchema = z.object({
  dayOfWeek: z.coerce.number().int().min(1).max(7),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  roomId: z.coerce.number().int().positive().nullish(),
}).strict()
  .refine((v) => timeToMinutes(v.endTime) > timeToMinutes(v.startTime), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })
  .refine((v) => timeToMinutes(v.endTime) - timeToMinutes(v.startTime) <= SLOT_MAX_MINUTES, {
    message: `A timetable slot cannot be longer than ${SLOT_MAX_MINUTES / 60} hours`,
    path: ['endTime'],
  });

const staffIdParam = z.object({ staffId: z.coerce.number().int().positive() });
const availabilityParam = z.object({
  staffId: z.coerce.number().int().positive(),
  availabilityId: z.coerce.number().int().positive(),
});
const availabilityBody = z.object({
  semesterId: z.coerce.number().int().positive().nullish(),
  dayOfWeek: z.coerce.number().int().min(1).max(7),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  reason: z.string().max(200).nullish(),
}).strict()
  .refine((v) => timeToMinutes(v.endTime) > timeToMinutes(v.startTime), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })
  .refine((v) => timeToMinutes(v.endTime) - timeToMinutes(v.startTime) <= AVAILABILITY_MAX_MINUTES, {
    message: `An availability block cannot be longer than ${AVAILABILITY_MAX_MINUTES / 60} hours`,
    path: ['endTime'],
  });

const assignLecturerParam = z.object({ id: z.coerce.number().int().positive() });
const assignLecturerBody = z.object({
  staffId: z.coerce.number().int().positive(),
  approveOverload: z.coerce.boolean().optional(),
}).strict();
const removeLecturerParam = z.object({
  id: z.coerce.number().int().positive(),
  staffId: z.coerce.number().int().positive(),
});

/**
 * WP-3.3: approveOverload is a body flag, not a route-level permission — a
 * TIMETABLE:UPDATE holder may always assign within the cap, but only a
 * TIMETABLE:APPROVE holder may clear the overload cap. Checked per-request
 * (not via requirePermission middleware) since it's conditional on the body.
 */
async function canApproveOverload(userId) {
  const perms = await loadPermissions(userId);
  return perms.has('TIMETABLE:APPROVE') || perms.has('TIMETABLE:*') || perms.has('*:*');
}

const router = Router();
router.use(authenticate);

router.get(
  '/versions',
  requirePermission('TIMETABLE', 'READ'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await timetableService.listVersions(req.query.semesterId)))
);

router.post(
  '/versions/:id/publish',
  requirePermission('TIMETABLE', 'APPROVE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await timetableService.publishVersion(req.params.id, actorContext(req))))
);

router.get(
  '/sections/:id/slots',
  requirePermission('TIMETABLE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await timetableService.getSectionSlots(req.params.id)))
);

router.post(
  '/sections/:id/slots',
  requirePermission('TIMETABLE', 'CREATE'),
  validateAll({ params: idParam, body: slotSchema }),
  asyncHandler(async (req, res) => ok(res, await timetableService.addSlot(req.params.id, req.body, actorContext(req)), null, 201))
);

router.patch(
  '/sections/:id/capacity',
  requirePermission('TIMETABLE', 'UPDATE'),
  validateAll({ params: idParam, body: capacitySchema }),
  asyncHandler(async (req, res) => ok(res, await timetableService.updateSectionCapacity(req.params.id, req.body, actorContext(req))))
);

router.post(
  '/sections/:id/auto-place',
  requirePermission('TIMETABLE', 'CREATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await timetableService.autoPlaceSection(req.params.id, actorContext(req))))
);

router.post(
  '/sections/:id/lecturers',
  requirePermission('TIMETABLE', 'UPDATE'),
  validateAll({ params: assignLecturerParam, body: assignLecturerBody }),
  asyncHandler(async (req, res) => {
    const canApprove = await canApproveOverload(req.user.id);
    const ctx = { ...actorContext(req), canApprove };
    const result = await timetableService.assignLecturer(req.params.id, req.body, ctx);
    ok(res, result, null, 201);
  })
);

router.delete(
  '/sections/:id/lecturers/:staffId',
  requirePermission('TIMETABLE', 'UPDATE'),
  validate(removeLecturerParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await timetableService.removeLecturer(req.params.id, req.params.staffId, actorContext(req)))
  )
);

// Lecturer availability blocks (PRD Phase 7 hard constraint: availability
// block violation). A block is a weekly window the staff member CANNOT teach.
router.get(
  '/staff/:staffId/availability',
  requirePermission('TIMETABLE', 'READ'),
  validate(staffIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await timetableService.getStaffAvailability(req.params.staffId)))
);

router.post(
  '/staff/:staffId/availability',
  requirePermission('TIMETABLE', 'UPDATE'),
  validateAll({ params: staffIdParam, body: availabilityBody }),
  asyncHandler(async (req, res) =>
    ok(res, await timetableService.addStaffAvailability(req.params.staffId, req.body, actorContext(req)), null, 201)
  )
);

router.delete(
  '/staff/:staffId/availability/:availabilityId',
  requirePermission('TIMETABLE', 'UPDATE'),
  validate(availabilityParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await timetableService.removeStaffAvailability(req.params.staffId, req.params.availabilityId, actorContext(req)))
  )
);

router.get(
  '/load-report',
  requirePermission('TIMETABLE', 'READ'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await timetableService.getLoadReport(req.query.semesterId)))
);

export default router;
