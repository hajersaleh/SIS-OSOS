/**
 * @file api/appointments/appointments.routes.js
 * @description Appointment Management router (mounted at /api/v1/appointments).
 *
 * Staff/Faculty (APPOINTMENTS.*): define recurring schedules, materialize
 *   slots, confirm/cancel/complete bookings. Faculty callers are self-scoped
 *   to their own StaffId via appointmentService.resolveStaffId.
 * Student self-service (APPOINTMENTS.CREATE/READ/UPDATE): browse a staff
 *   member's open slots, book, view own appointments, self-cancel.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import appointmentService from '../../services/appointment.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const scheduleSchema = z.object({
  staffId: z.coerce.number().int().positive().nullish(),
  semesterId: z.coerce.number().int().positive(),
  dayOfWeek: z.coerce.number().int().min(1).max(7),
  startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  slotDuration: z.coerce.number().int().positive(),
  location: z.string().trim().max(200).nullish(),
  mode: z.enum(['InPerson', 'Online']),
  isRecurring: z.coerce.boolean().default(true),
  effectiveFrom: z.coerce.date(),
  effectiveTo: z.coerce.date().nullish(),
}).strict();

const generateSlotsSchema = z.object({
  dateFrom: z.coerce.date(),
  dateTo: z.coerce.date(),
}).strict();

const availableSlotsQuery = z.object({
  staffId: z.coerce.number().int().positive(),
  dateFrom: z.coerce.date(),
  dateTo: z.coerce.date(),
}).passthrough();

const bookSchema = z.object({
  slotId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive().nullish(),
  mode: z.enum(['InPerson', 'Online']),
  purpose: z.string().trim().max(500).nullish(),
}).strict();

const listQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  staffId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Pending', 'Confirmed', 'Cancelled', 'Completed', 'NoShow']).optional(),
}).passthrough();

const cancelSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();
const completeSchema = z.object({ sessionId: z.coerce.number().int().positive().nullish() }).strict();

const holidayQuery = z.object({
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
}).passthrough();

const holidaySchema = z.object({
  holidayDate: z.coerce.date(),
  holidayName: z.string().trim().min(1).max(200),
  campusId: z.coerce.number().int().positive().nullish(),
}).strict();

const router = Router();
router.use(authenticate);

/* ------------------------------ Schedules ------------------------------ */

router.get(
  '/schedules',
  requirePermission('APPOINTMENTS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await appointmentService.listSchedules(actorContext(req), req.query.staffId)))
);

router.post(
  '/schedules',
  requirePermission('APPOINTMENTS', 'CREATE'),
  validate(scheduleSchema),
  asyncHandler(async (req, res) => ok(res, await appointmentService.createSchedule(req.body, actorContext(req)), null, 201))
);

router.post(
  '/schedules/:id/generate-slots',
  requirePermission('APPOINTMENTS', 'CREATE'),
  validateAll({ params: idParam, body: generateSlotsSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.generateSlots(req.params.id, req.body.dateFrom, req.body.dateTo, actorContext(req))))
);

/* ------------------------------ Slots ------------------------------ */

router.get(
  '/slots',
  requirePermission('APPOINTMENTS', 'READ'),
  validate(availableSlotsQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.getAvailableSlots(req.query.staffId, req.query.dateFrom, req.query.dateTo)))
);

/* ------------------------------ Booking & lifecycle ------------------------------ */

router.get(
  '/appointments',
  requirePermission('APPOINTMENTS', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.listAppointments({ studentId: req.query.studentId, staffId: req.query.staffId, status: req.query.status })))
);

router.get(
  '/my',
  requirePermission('APPOINTMENTS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await appointmentService.getMyAppointments(actorContext(req))))
);

router.post(
  '/appointments',
  requirePermission('APPOINTMENTS', 'CREATE'),
  validate(bookSchema),
  asyncHandler(async (req, res) => ok(res, await appointmentService.bookAppointment(req.body, actorContext(req)), null, 201))
);

router.post(
  '/appointments/:id/confirm',
  requirePermission('APPOINTMENTS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await appointmentService.confirmAppointment(req.params.id, actorContext(req))))
);

router.post(
  '/appointments/:id/cancel',
  requirePermission('APPOINTMENTS', 'UPDATE'),
  validateAll({ params: idParam, body: cancelSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.cancelAppointment(req.params.id, req.body.reason, actorContext(req))))
);

router.post(
  '/appointments/:id/complete',
  requirePermission('APPOINTMENTS', 'UPDATE'),
  validateAll({ params: idParam, body: completeSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.completeAppointment(req.params.id, req.body.sessionId, actorContext(req))))
);

router.post(
  '/appointments/:id/no-show',
  requirePermission('APPOINTMENTS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await appointmentService.markNoShow(req.params.id, actorContext(req))))
);

/* ------------------------------ Holiday calendar (W7-7) ------------------------------ */

router.get(
  '/holidays',
  requirePermission('APPOINTMENTS', 'READ'),
  validate(holidayQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await appointmentService.listHolidays({ dateFrom: req.query.dateFrom, dateTo: req.query.dateTo })))
);

router.post(
  '/holidays',
  requirePermission('APPOINTMENTS', 'CREATE'),
  validate(holidaySchema),
  asyncHandler(async (req, res) => ok(res, await appointmentService.createHoliday(req.body, actorContext(req)), null, 201))
);

router.delete(
  '/holidays/:id',
  requirePermission('APPOINTMENTS', 'DELETE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await appointmentService.deleteHoliday(req.params.id, actorContext(req))))
);

export default router;
