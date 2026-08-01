/**
 * @file api/grades/grades.routes.js
 * @description Grade sheets, GPA/standing, transcript, and grade-change-request
 * router (mounted at /api/v1/grades). Wires the pre-existing
 * assessment/{repositories,services} layer to HTTP.
 *
 * Staff (GRADES:*): compute + submit/approve/return/publish grade sheets,
 *   batch GPA recalculation, review grade-change requests.
 * Student self-service (GRADES:READ, ACADEMIC_RECORDS:READ, TRANSCRIPTS:READ):
 *   own GPA history / standing / transcript only — studentId is always
 *   server-resolved via registrationService.resolveStudentId, never trusted
 *   from the client, same pattern as the Attendance and Registration modules.
 * Grade-change requests are staff-initiated only (GRADE_CHANGE:CREATE is not
 *   granted to STUDENT) — a student disputes a grade through their advisor,
 *   who files the request.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { AppError, asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import registrationService from '../../services/registration.service.js';
import gradingService from '../../assessment/services/grading.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const sectionIdParam = z.object({ sectionId: z.coerce.number().int().positive() });
const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const semesterQuery = z.object({ semesterId: z.coerce.number().int().positive() });

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

const requestChangeSchema = z.object({
  sectionId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive(),
  enrollmentId: z.coerce.number().int().positive(),
  oldGrade: z.string().trim().min(1).max(5),
  newGrade: z.string().trim().min(1).max(5),
  reason: z.string().trim().min(1).max(4000),
  supportingDoc: z.string().max(500).nullish(),
}).strict();

const listChangeRequestsQuery = z.object({
  status: z.enum(['Submitted', 'UnderReview', 'Approved', 'Rejected']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
}).passthrough();

/** Build the actor shape grading.service.js expects (userId/username, not actorId/actorName). */
function gradingActor(req) {
  const ctx = actorContext(req);
  return {
    userId: ctx.actorId,
    username: ctx.actorName,
    userType: ctx.userType,
    correlationId: ctx.correlationId,
    clientIp: ctx.clientIp,
    userAgent: ctx.userAgent,
  };
}

/** Resolve the effective studentId for a self-service read — never trust the client for this. */
function resolveOwnStudentId(req, requested) {
  return registrationService.resolveStudentId(actorContext(req), requested);
}

/**
 * Staff-only gate for the grade-sheet workflow reads. STUDENT holds GRADES:READ
 * (needed for /my/gpa-history), so permission alone does not fence the raw sheet —
 * which includes unpublished, in-progress grades for every enrolled student.
 * Students read their own published results via /my/transcript and /my/gpa-history.
 */
function requireStaff(req, _res, next) {
  if ((req.user?.userType ?? 'System') === 'Student') {
    return next(AppError.forbidden('Grade sheets are staff-only. Use your transcript and GPA history views.'));
  }
  next();
}

const router = Router();
router.use(authenticate);

/* ------------------------------ Grade sheet workflow (staff) ------------------------------ */

router.post(
  '/sections/:sectionId/compute',
  requirePermission('GRADES', 'UPDATE'),
  validate(sectionIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.computeAndSaveFinalGrades(req.params.sectionId, gradingActor(req))))
);

router.get(
  '/sections/:sectionId/sheet',
  requirePermission('GRADES', 'READ'),
  requireStaff,
  validate(sectionIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getGradeSheet(req.params.sectionId)))
);

router.post(
  '/sheets/:id/submit',
  requirePermission('GRADES', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.submitGradeSheet(req.params.id, gradingActor(req))))
);

router.post(
  '/sheets/:id/approve',
  requirePermission('GRADES', 'APPROVE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.approveGradeSheet(req.params.id, gradingActor(req))))
);

router.post(
  '/sheets/:id/return',
  requirePermission('GRADES', 'APPROVE'),
  validateAll({ params: idParam, body: reasonSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.returnGradeSheet(req.params.id, req.body.reason, gradingActor(req))))
);

router.post(
  '/sheets/:id/publish',
  requirePermission('GRADES', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.publishGradeSheet(req.params.id, gradingActor(req))))
);

router.post(
  '/gpa/batch-recalculate',
  requirePermission('GRADES', 'UPDATE'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.batchGPARecalculation(req.query.semesterId, gradingActor(req))))
);

/* ------------------------------ Grade change requests (staff) ------------------------------ */

router.post(
  '/change-requests',
  requirePermission('GRADE_CHANGE', 'CREATE'),
  validate(requestChangeSchema),
  asyncHandler(async (req, res) => ok(res, await gradingService.requestGradeChange(req.body, gradingActor(req)), null, 201))
);

router.get(
  '/change-requests',
  requirePermission('GRADE_CHANGE', 'READ'),
  validate(listChangeRequestsQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.listGradeChangeRequests({
      status: req.query.status,
      page: toInt(req.query.page),
      pageSize: toInt(req.query.pageSize),
    })))
);

router.post(
  '/change-requests/:id/approve',
  requirePermission('GRADE_CHANGE', 'APPROVE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.approveGradeChange(req.params.id, gradingActor(req))))
);

router.post(
  '/change-requests/:id/reject',
  requirePermission('GRADE_CHANGE', 'APPROVE'),
  validateAll({ params: idParam, body: reasonSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.rejectGradeChange(req.params.id, req.body.reason, gradingActor(req))))
);

/* ------------------------------ GPA / standing / transcript ------------------------------ */

// Staff-facing Honors List: every student whose latest standing for the given
// semester is Honors or Reinstated. Gated the same as the other standing reads
// (ACADEMIC_RECORDS:READ) — reuses the existing RBAC resource, no new one added.
router.get(
  '/honors-list',
  requirePermission('ACADEMIC_RECORDS', 'READ'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getHonorsList(req.query.semesterId)))
);

router.get(
  '/my/gpa-history',
  requirePermission('GRADES', 'READ'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getGpaHistory(await resolveOwnStudentId(req, undefined))))
);

router.get(
  '/my/standing',
  requirePermission('ACADEMIC_RECORDS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getStandingHistory(await resolveOwnStudentId(req, undefined))))
);

router.get(
  '/my/transcript',
  requirePermission('TRANSCRIPTS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getTranscript(await resolveOwnStudentId(req, undefined))))
);

// Note: even on the staff-facing "/students/:studentId/..." shape, studentId is routed
// through resolveOwnStudentId rather than trusted directly — a STUDENT caller holding
// GRADES:READ could otherwise pass an arbitrary studentId in the URL and read another
// student's GPA/standing/transcript. Staff pass a real studentId; students get 403 unless
// it matches their own (mirrors the /my/* shortcuts above, same underlying resolver).
router.get(
  '/students/:studentId/gpa-history',
  requirePermission('GRADES', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.getGpaHistory(await resolveOwnStudentId(req, req.params.studentId))))
);

router.get(
  '/students/:studentId/standing',
  requirePermission('ACADEMIC_RECORDS', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.getStandingHistory(await resolveOwnStudentId(req, req.params.studentId))))
);

router.get(
  '/students/:studentId/transcript',
  requirePermission('TRANSCRIPTS', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.getTranscript(await resolveOwnStudentId(req, req.params.studentId))))
);

export default router;
