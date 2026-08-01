/**
 * @file api/advisory/advisory.routes.js
 * @description Advisory Management router (mounted at /api/v1/advisory).
 *
 * Staff (ADVISORY.*): assign advisors, log advising sessions, track
 *   recommendations. Faculty callers are self-scoped to their own StaffId
 *   via advisoryService.resolveStaffId (mirrors resolveStudentId elsewhere).
 * Student self-service (ADVISORY.READ): view own advisors/sessions.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import advisoryService from '../../services/advisory.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const assignSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  staffId: z.coerce.number().int().positive(),
  role: z.enum(['PrimaryAdvisor', 'Secondary', 'Counselor']),
}).strict();

const sessionSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  staffId: z.coerce.number().int().positive().nullish(),
  sessionDate: z.coerce.date(),
  duration: z.coerce.number().int().positive().nullish(),
  sessionType: z.enum(['Academic', 'Financial', 'Personal', 'Career']),
  mode: z.enum(['InPerson', 'Online', 'Phone']),
  notes: z.string().trim().max(4000).nullish(),
  recommendations: z.string().trim().max(4000).nullish(),
  privateNotes: z.string().trim().max(4000).nullish(),
  nextSessionDate: z.coerce.date().nullish(),
}).strict();

const sessionListQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  staffId: z.coerce.number().int().positive().optional(),
}).passthrough();

const recommendationSchema = z.object({
  sessionId: z.coerce.number().int().positive().nullish(),
  studentId: z.coerce.number().int().positive(),
  staffId: z.coerce.number().int().positive().nullish(),
  recommendationType: z.string().trim().min(1).max(50),
  details: z.string().trim().min(1).max(4000),
  dueDate: z.coerce.date().nullish(),
}).strict();

const recommendationListQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Open', 'InProgress', 'Completed', 'Dismissed']).optional(),
}).passthrough();

const statusSchema = z.object({ status: z.enum(['Open', 'InProgress', 'Completed', 'Dismissed']) }).strict();

/* ------------------------------ Advisory committees / cases ------------------------------ */

const STUDENT_STATUSES = [
  'Active', 'OnLeave', 'Suspended', 'Withdrawn', 'Dismissed',
  'GraduationPending', 'Graduated', 'Alumni',
];

const committeeSchema = z.object({
  committeeCode: z.string().trim().min(1).max(50),
  committeeName: z.string().trim().min(1).max(200),
  programId: z.coerce.number().int().positive().nullish(),
  facultyId: z.coerce.number().int().positive().nullish(),
  type: z.enum(['Academic', 'Career', 'Disciplinary']),
}).strict();

const committeeListQuery = z.object({
  type: z.enum(['Academic', 'Career', 'Disciplinary']).optional(),
}).passthrough();

const committeeMemberSchema = z.object({
  staffId: z.coerce.number().int().positive(),
  role: z.enum(['Chair', 'Member']),
  effectiveFrom: z.coerce.date().nullish(),
}).strict();

const committeeIdParam = z.object({ id: z.coerce.number().int().positive() });
const memberIdParam = z.object({ id: z.coerce.number().int().positive(), memberId: z.coerce.number().int().positive() });

const caseSchema = z.object({
  committeeId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive(),
  caseType: z.enum(['AcademicProbation', 'DismissalRisk', 'AppealReview', 'Other']),
  summary: z.string().trim().max(4000).nullish(),
}).strict();

const caseListQuery = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  committeeId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Open', 'UnderReview', 'Decided', 'Closed']).optional(),
}).passthrough();

const decisionSchema = z.object({
  decisionText: z.string().trim().min(1).max(4000),
  statusChangeRequired: z.coerce.boolean().default(false),
  newStatus: z.enum(STUDENT_STATUSES).nullish(),
  statusChangeReason: z.string().trim().max(500).nullish(),
}).strict();

const bulkAssignSchema = z.object({
  studentIds: z.array(z.coerce.number().int().positive()).min(1).max(500),
  role: z.enum(['PrimaryAdvisor', 'Secondary', 'Counselor']),
  departmentId: z.coerce.number().int().positive().nullish(),
}).strict();

const router = Router();
router.use(authenticate);

/* ------------------------------ Advisor assignment ------------------------------ */

router.get(
  '/students/:studentId/advisors',
  requirePermission('ADVISORY', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getStudentAdvisors(req.params.studentId)))
);

router.get(
  '/my/advisors',
  requirePermission('ADVISORY', 'READ'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getMyAdvisors(actorContext(req))))
);

router.get(
  '/my/advisees',
  requirePermission('ADVISORY', 'READ'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getAdvisees(actorContext(req), req.query.staffId)))
);

// W7-6: consolidates existing risk signals (standing, attendance warnings,
// open dismissal-risk cases, unacknowledged recommendations) per advisee.
router.get(
  '/my/risk-dashboard',
  requirePermission('ADVISORY', 'READ'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getRiskDashboard(actorContext(req))))
);

router.post(
  '/assignments',
  requirePermission('ADVISORY', 'CREATE'),
  validate(assignSchema),
  asyncHandler(async (req, res) => ok(res, await advisoryService.assignAdvisor(req.body, actorContext(req)), null, 201))
);

// W7-4: onboard many students with NO advisor yet, spread across the
// eligible academic-staff pool least-loaded-first, capped at
// advisory.maxAdviseesPerAdvisor. A student who already has an active
// advisor for the role is left alone (not reassigned).
router.post(
  '/assignments/bulk-auto',
  requirePermission('ADVISORY', 'CREATE'),
  validate(bulkAssignSchema),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.bulkAutoAssignAdvisors(
      req.body.studentIds, req.body.role, actorContext(req), { departmentId: req.body.departmentId }
    ), null, 201))
);

/* ------------------------------ Advising sessions ------------------------------ */

router.get(
  '/sessions',
  requirePermission('ADVISORY', 'READ'),
  validate(sessionListQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.listSessions(
      { studentId: req.query.studentId, staffId: req.query.staffId },
      actorContext(req))))
);

router.get(
  '/my/sessions',
  requirePermission('ADVISORY', 'READ'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getMySessions(actorContext(req))))
);

router.post(
  '/sessions',
  requirePermission('ADVISORY', 'CREATE'),
  validate(sessionSchema),
  asyncHandler(async (req, res) => ok(res, await advisoryService.createSession(req.body, actorContext(req)), null, 201))
);

/* ------------------------------ Recommendations ------------------------------ */

router.get(
  '/my/recommendations',
  requirePermission('ADVISORY', 'READ'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getMyRecommendations(actorContext(req))))
);

router.get(
  '/recommendations',
  requirePermission('ADVISORY', 'READ'),
  validate(recommendationListQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.listRecommendations({ studentId: req.query.studentId, status: req.query.status }, actorContext(req))))
);

router.post(
  '/recommendations',
  requirePermission('ADVISORY', 'CREATE'),
  validate(recommendationSchema),
  asyncHandler(async (req, res) => ok(res, await advisoryService.createRecommendation(req.body, actorContext(req)), null, 201))
);

// W7-5: the student's own "I've seen this" attestation — separate from the
// advisor-driven Status workflow above. No RBAC resource gate (same as the
// notification module's own mark-read route) — self-scoping inside the
// service is the actual guard, and ONLY a Student ctx is accepted at all.
router.post(
  '/recommendations/:id/acknowledge',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.acknowledgeRecommendation(req.params.id, actorContext(req))))
);

router.post(
  '/recommendations/:id/status',
  requirePermission('ADVISORY', 'UPDATE'),
  validateAll({ params: idParam, body: statusSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.updateRecommendationStatus(req.params.id, req.body.status, actorContext(req))))
);

/* ------------------------------ Advisory committees ------------------------------ */

router.post(
  '/committees',
  requirePermission('ADVISORY', 'CREATE'),
  validate(committeeSchema),
  asyncHandler(async (req, res) => ok(res, await advisoryService.createCommittee(req.body, actorContext(req)), null, 201))
);

router.get(
  '/committees',
  requirePermission('ADVISORY', 'READ'),
  validate(committeeListQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.listCommittees({ type: req.query.type })))
);

router.get(
  '/committees/:id',
  requirePermission('ADVISORY', 'READ'),
  validate(committeeIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getCommittee(req.params.id)))
);

router.post(
  '/committees/:id/members',
  requirePermission('ADVISORY', 'CREATE'),
  validateAll({ params: committeeIdParam, body: committeeMemberSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.addCommitteeMember(req.params.id, req.body, actorContext(req)), null, 201))
);

router.delete(
  '/committees/:id/members/:memberId',
  requirePermission('ADVISORY', 'UPDATE'),
  validate(memberIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.removeCommitteeMember(req.params.id, req.params.memberId, actorContext(req))))
);

/* ------------------------------ Committee cases ------------------------------ */

router.post(
  '/cases',
  requirePermission('ADVISORY', 'CREATE'),
  validate(caseSchema),
  asyncHandler(async (req, res) => ok(res, await advisoryService.openCase(req.body, actorContext(req)), null, 201))
);

router.get(
  '/cases',
  requirePermission('ADVISORY', 'READ'),
  validate(caseListQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.listCases({
      studentId: req.query.studentId,
      committeeId: req.query.committeeId,
      status: req.query.status,
    })))
);

router.get(
  '/cases/:id',
  requirePermission('ADVISORY', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await advisoryService.getCaseById(req.params.id)))
);

router.post(
  '/cases/:id/decisions',
  requirePermission('ADVISORY', 'UPDATE'),
  validateAll({ params: idParam, body: decisionSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await advisoryService.recordDecision(req.params.id, req.body, actorContext(req)), null, 201))
);

export default router;
