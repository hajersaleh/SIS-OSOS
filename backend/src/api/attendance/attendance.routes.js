/**
 * @file api/attendance/attendance.routes.js
 * @description Attendance router (mounted at /api/v1/attendance). Wires the existing
 * modules/attendance/{repository,service,schemas} layer to HTTP using this project's
 * standard auth/validation/response conventions.
 *
 * Faculty/Admin (ATTENDANCE:*): open/update sessions, rotate QR, manual bulk marking,
 *   post/batch-post, section summary/report/at-risk, analytics.
 * Student self-service: QR check-in, own summary/warnings — studentId is always resolved
 *   from the caller's identity via registrationService.resolveStudentId, never trusted
 *   from the request body/query, so a student can never act on another student's record.
 * Excuses (ATTENDANCE_EXCUSE): students submit/view their own; staff review the queue and
 *   approve/reject (APPROVE covers both — Reject is not a separate destructive action).
 * Denials (WP-3.4, ATTENDANCE:READ/UPDATE — no new APPROVE action): staff list a section's
 *   AttendanceDenial candidates and confirm (bars the exam) or overturn (dismisses) them.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import registrationService from '../../services/registration.service.js';
import attendanceService from '../../modules/attendance/attendance.service.js';
import {
  openSessionSchema,
  generateRosterSchema,
  updateSessionSchema,
  manualMarkSchema,
  qrCheckinSchema,
  submitExcuseSchema,
  reviewExcuseSchema,
  reviewDenialSchema,
} from '../../modules/attendance/attendance.schemas.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const sectionIdParam = z.object({ sectionId: z.coerce.number().int().positive() });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const listSessionsQuery = z.object({
  sectionId: z.coerce.number().int().positive(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
}).passthrough();

const sectionSemesterQuery = z.object({
  semesterId: z.coerce.number().int().positive(),
}).passthrough();

const atRiskQuery = sectionSemesterQuery.extend({
  threshold: z.coerce.number().min(0).max(100).default(75),
});

const analyticsQuery = z.object({
  semesterId: z.coerce.number().int().positive(),
  threshold: z.coerce.number().min(0).max(100).optional(),
  atRiskLimit: z.coerce.number().int().min(1).max(200).optional(),
  trendSectionId: z.coerce.number().int().positive().optional(),
  trendWeeks: z.coerce.number().int().min(1).max(52).optional(),
}).passthrough();

const listExcusesQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  sectionId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Pending', 'Approved', 'Rejected']).optional(),
}).passthrough();

// Denials are scoped per section+semester like warnings/summary/report above (a section
// can span multiple offerings across semesters); semesterId is required alongside sectionId.
const listDenialsQuery = z.object({
  sectionId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
}).passthrough();

/** Build the {userId, username, userType} shape attendance.service.js's audit/notify calls expect. */
function attendanceActor(req) {
  return { userId: req.user.id, username: req.user.username ?? String(req.user.id), userType: req.user.userType };
}

/** Resolve the effective studentId for a self-service call — never trust the client for this. */
function resolveOwnStudentId(req, requested) {
  return registrationService.resolveStudentId(actorContext(req), requested);
}

const router = Router();
router.use(authenticate);

/* ------------------------------ Sessions (staff) ------------------------------ */

router.post(
  '/sessions',
  requirePermission('ATTENDANCE', 'CREATE'),
  validate(openSessionSchema),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.openSession(req.body.sectionId, req.body, attendanceActor(req)), null, 201))
);

// Bulk-generate sessions for a section from its current published timetable (W6-4).
router.post(
  '/sections/:sectionId/sessions/generate-roster',
  requirePermission('ATTENDANCE', 'CREATE'),
  validateAll({ params: sectionIdParam, body: generateRosterSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.generateRosterSessions(
      req.params.sectionId, req.body.dateFrom, req.body.dateTo, attendanceActor(req)
    ), null, 201))
);

router.get(
  '/sessions',
  requirePermission('ATTENDANCE', 'READ'),
  validate(listSessionsQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.listSessions(req.query.sectionId, req.query.dateFrom ?? null, req.query.dateTo ?? null)))
);

router.get(
  '/sessions/:id',
  requirePermission('ATTENDANCE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await attendanceService.getSession(req.params.id)))
);

router.patch(
  '/sessions/:id',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validateAll({ params: idParam, body: updateSessionSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.updateSession(req.params.id, req.body, attendanceActor(req))))
);

router.post(
  '/sessions/:id/qr/refresh',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await attendanceService.refreshQRCode(req.params.id, attendanceActor(req))))
);

router.get(
  '/sessions/:id/records',
  requirePermission('ATTENDANCE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await attendanceService.getSessionRecords(req.params.id)))
);

router.post(
  '/sessions/:id/mark',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validateAll({ params: idParam, body: manualMarkSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.markAttendanceManual(req.params.id, req.body.records, attendanceActor(req))))
);

router.post(
  '/sessions/:id/post',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await attendanceService.postSession(req.params.id, attendanceActor(req))))
);

/* ------------------------------ Check-in (student self-service) ------------------------------ */

router.post(
  '/checkin',
  requirePermission('ATTENDANCE', 'READ'), // students hold ATTENDANCE:READ only; checking in is a read-adjacent self action
  validate(qrCheckinSchema),
  asyncHandler(async (req, res) => {
    const studentId = await resolveOwnStudentId(req, undefined);
    ok(res, await attendanceService.markPresentByQR(req.body.qrToken, studentId));
  })
);

/* ------------------------------ Section-level views (staff) ------------------------------ */

router.get(
  '/sections/:sectionId/summary',
  requirePermission('ATTENDANCE', 'READ'),
  validateAll({ params: sectionIdParam, query: sectionSemesterQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.getSectionSummary(req.params.sectionId, req.query.semesterId)))
);

router.get(
  '/sections/:sectionId/report',
  requirePermission('ATTENDANCE', 'READ'),
  validateAll({ params: sectionIdParam, query: sectionSemesterQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.getAttendanceReport(req.params.sectionId, req.query.semesterId)))
);

router.get(
  '/sections/:sectionId/at-risk',
  requirePermission('ATTENDANCE', 'READ'),
  validateAll({ params: sectionIdParam, query: atRiskQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.getAtRiskStudents(req.params.sectionId, req.query.semesterId, req.query.threshold)))
);

router.get(
  '/sections/:sectionId/warnings',
  requirePermission('ATTENDANCE', 'READ'),
  validateAll({ params: sectionIdParam, query: sectionSemesterQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.getSectionWarnings(req.params.sectionId, req.query.semesterId)))
);

router.post(
  '/sections/:sectionId/batch-post',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validateAll({ params: sectionIdParam, query: sectionSemesterQuery }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.batchPostAttendance(req.params.sectionId, req.query.semesterId, attendanceActor(req))))
);

router.get(
  '/analytics',
  requirePermission('ATTENDANCE', 'READ'),
  validate(analyticsQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { semesterId, ...opts } = req.query;
    ok(res, await attendanceService.getAnalytics(semesterId, opts));
  })
);

/* ------------------------------ My attendance (student self-service) ------------------------------ */

router.get(
  '/my/summary',
  requirePermission('ATTENDANCE', 'READ'),
  validate(sectionSemesterQuery, 'query'),
  asyncHandler(async (req, res) => {
    const studentId = await resolveOwnStudentId(req, undefined);
    ok(res, await attendanceService.getStudentSummary(studentId, req.query.semesterId));
  })
);

router.get(
  '/my/warnings',
  requirePermission('ATTENDANCE', 'READ'),
  asyncHandler(async (req, res) => {
    const studentId = await resolveOwnStudentId(req, undefined);
    ok(res, await attendanceService.getStudentWarnings(studentId));
  })
);

/* ------------------------------ Excuses ------------------------------ */

router.post(
  '/excuses',
  requirePermission('ATTENDANCE_EXCUSE', 'CREATE'),
  validate(submitExcuseSchema),
  asyncHandler(async (req, res) => {
    const studentId = await resolveOwnStudentId(req, req.body.studentId);
    ok(res, await attendanceService.submitExcuse({ ...req.body, studentId }, attendanceActor(req)), null, 201);
  })
);

router.get(
  '/excuses',
  requirePermission('ATTENDANCE_EXCUSE', 'READ'),
  validate(listExcusesQuery, 'query'),
  asyncHandler(async (req, res) => {
    const isStudent = req.user.userType === 'Student';
    const studentId = isStudent
      ? await resolveOwnStudentId(req, req.query.studentId)
      : toInt(req.query.studentId);
    ok(res, await attendanceService.listExcuses({ studentId, sectionId: req.query.sectionId, status: req.query.status }));
  })
);

router.post(
  '/excuses/:id/review',
  requirePermission('ATTENDANCE_EXCUSE', 'APPROVE'),
  validateAll({ params: idParam, body: reviewExcuseSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.reviewExcuse(req.params.id, req.body.action, attendanceActor(req))))
);

/* ------------------------------ Denials (WP-3.4, staff) ------------------------------ */
/* Reuses the existing ATTENDANCE resource's READ/UPDATE actions — no new APPROVE action
   is added; confirm/overturn are both plain updates to the AttendanceDenial row. */

router.get(
  '/denials',
  requirePermission('ATTENDANCE', 'READ'),
  validate(listDenialsQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.getSectionDenials(req.query.sectionId, req.query.semesterId)))
);

router.post(
  '/denials/:id/confirm',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validateAll({ params: idParam, body: reviewDenialSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.confirmDenial(req.params.id, attendanceActor(req), req.body.reviewNotes ?? null)))
);

router.post(
  '/denials/:id/overturn',
  requirePermission('ATTENDANCE', 'UPDATE'),
  validateAll({ params: idParam, body: reviewDenialSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await attendanceService.overturnDenial(req.params.id, attendanceActor(req), req.body.reviewNotes ?? null)))
);

export default router;
