/**
 * @file api/assessments/assessments.routes.js
 * @description Assessment plans/components/marks + exam scheduling/attendance
 * router (mounted at /api/v1/assessments). Wires the pre-existing
 * assessment/{repositories,services} layer to HTTP using this project's
 * standard auth/validation/response conventions.
 *
 * Staff (ASSESSMENTS:*, EXAMS:*): set up a section's assessment plan, publish
 *   it, enter/view marks, schedule exams, mark exam attendance.
 * No student-facing endpoints here — students see their computed results via
 *   /grades (grade sheets, transcript), not raw component marks.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import gradingService from '../../assessment/services/grading.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const componentSchema = z.object({
  componentName: z.string().trim().min(1).max(100),
  componentType: z.enum(['Quiz', 'Assignment', 'Midterm', 'Final', 'Project', 'Participation', 'Presentation', 'Lab', 'Other']),
  weight: z.coerce.number().min(0).max(100),
  maxMark: z.coerce.number().positive(),
  isMandatory: z.coerce.boolean().default(true),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  description: z.string().max(500).nullish(),
});

const setupPlanSchema = z.object({
  sectionId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
  components: z.array(componentSchema).min(1),
}).strict();

const planQuery = z.object({ sectionId: z.coerce.number().int().positive() });

const markSchema = z.object({
  componentId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive(),
  enrollmentId: z.coerce.number().int().positive(),
  mark: z.coerce.number().min(0).nullish(),
  isExcused: z.coerce.boolean().default(false),
  notes: z.string().max(500).nullish(),
});

const enterMarksSchema = z.object({ marks: z.array(markSchema).min(1) }).strict();

const examListQuery = z.object({
  sectionId: z.coerce.number().int().positive().optional(),
  semesterId: z.coerce.number().int().positive().optional(),
}).passthrough();

const examCreateSchema = z.object({
  sectionId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
  examType: z.enum(['Midterm', 'Final', 'Quiz', 'Makeup']),
  examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  roomId: z.coerce.number().int().positive().nullish(),
  invigilatorIds: z.string().max(4000).nullish(),
  notes: z.string().max(500).nullish(),
}).strict();

const examUpdateSchema = examCreateSchema
  .omit({ sectionId: true, semesterId: true })
  .extend({ status: z.enum(['Scheduled', 'Completed', 'Cancelled', 'Postponed']).default('Scheduled') })
  .partial();

const examAttendanceSchema = z.object({
  records: z.array(z.object({
    studentId: z.coerce.number().int().positive(),
    status: z.enum(['Present', 'Absent', 'Excused']),
  })).min(1),
}).strict();

/* ------------------------------ Exam depth (WP-3.5) ------------------------------ */

const makeupExamSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm'),
  roomId: z.coerce.number().int().positive().nullish(),
  notes: z.string().max(500).nullish(),
}).strict();

const seatAssignSchema = z.object({
  assignments: z.array(z.object({
    studentId: z.coerce.number().int().positive(),
    roomId: z.coerce.number().int().positive().nullish(),
    seatNumber: z.string().max(20).nullish(),
  })).min(1),
}).strict();

const invigilatorAssignSchema = z.object({
  invigilators: z.array(z.object({
    staffId: z.coerce.number().int().positive(),
    role: z.enum(['Chief', 'Assistant']).default('Assistant'),
  })).min(1),
}).strict();

const incidentReportSchema = z.object({
  studentId: z.coerce.number().int().positive().nullish(),
  incidentType: z.string().trim().min(1).max(50),
  description: z.string().max(500).nullish(),
  gradeHold: z.coerce.boolean().default(false),
}).strict();

/** Build the {userId, username, userType, correlationId, clientIp, userAgent} actor grading.service.js expects. */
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

const router = Router();
router.use(authenticate);

/* ------------------------------ Assessment plans ------------------------------ */

router.post(
  '/plans',
  requirePermission('ASSESSMENTS', 'CREATE'),
  validate(setupPlanSchema),
  asyncHandler(async (req, res) => {
    const { sectionId, semesterId, components } = req.body;
    ok(res, await gradingService.setupAssessmentPlan(sectionId, semesterId, components, gradingActor(req)), null, 201);
  })
);

router.get(
  '/plans',
  requirePermission('ASSESSMENTS', 'READ'),
  validate(planQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getAssessmentPlan(req.query.sectionId)))
);

router.post(
  '/plans/:id/publish',
  requirePermission('ASSESSMENTS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.publishAssessmentPlan(req.params.id, gradingActor(req))))
);

router.post(
  '/plans/:id/marks',
  requirePermission('ASSESSMENTS', 'UPDATE'),
  validateAll({ params: idParam, body: enterMarksSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.enterMarks(req.params.id, req.body.marks, gradingActor(req))))
);

router.get(
  '/plans/:id/marks',
  requirePermission('ASSESSMENTS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getSectionMarks(req.params.id)))
);

/* ------------------------------ Exams ------------------------------ */

router.get(
  '/exams',
  requirePermission('EXAMS', 'READ'),
  validate(examListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const result = req.query.sectionId
      ? await gradingService.getExamSchedules(req.query.sectionId)
      : await gradingService.listExams({ semesterId: toInt(req.query.semesterId) });
    ok(res, result);
  })
);

router.post(
  '/exams',
  requirePermission('EXAMS', 'CREATE'),
  validate(examCreateSchema),
  asyncHandler(async (req, res) => ok(res, await gradingService.createExam(req.body, gradingActor(req)), null, 201))
);

router.patch(
  '/exams/:id',
  requirePermission('EXAMS', 'UPDATE'),
  validateAll({ params: idParam, body: examUpdateSchema }),
  asyncHandler(async (req, res) => ok(res, await gradingService.updateExam(req.params.id, req.body, gradingActor(req))))
);

router.post(
  '/exams/:id/attendance',
  requirePermission('EXAMS', 'UPDATE'),
  validateAll({ params: idParam, body: examAttendanceSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.markExamAttendance(req.params.id, req.body.records, gradingActor(req))))
);

/* ------------------------------ Exam depth (WP-3.5) ------------------------------ */

router.post(
  '/exams/:id/makeup',
  requirePermission('EXAMS', 'CREATE'),
  validateAll({ params: idParam, body: makeupExamSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.createMakeupExam(req.params.id, req.body, gradingActor(req)), null, 201))
);

router.post(
  '/exams/:id/seats',
  requirePermission('EXAMS', 'UPDATE'),
  validateAll({ params: idParam, body: seatAssignSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.assignSeats(req.params.id, req.body.assignments, gradingActor(req))))
);

router.post(
  '/exams/:id/invigilators',
  requirePermission('EXAMS', 'UPDATE'),
  validateAll({ params: idParam, body: invigilatorAssignSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.assignInvigilators(req.params.id, req.body.invigilators, gradingActor(req))))
);

router.get(
  '/exams/:id/roster',
  requirePermission('EXAMS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await gradingService.getExamRoster(req.params.id)))
);

router.post(
  '/exams/:id/incidents',
  requirePermission('EXAMS', 'CREATE'),
  validateAll({ params: idParam, body: incidentReportSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await gradingService.reportIncident(req.params.id, req.body, gradingActor(req)), null, 201))
);

export default router;
