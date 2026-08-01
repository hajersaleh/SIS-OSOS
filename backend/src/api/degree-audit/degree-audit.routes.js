/**
 * @file api/degree-audit/degree-audit.routes.js
 * @description Degree Audit router (WP-3.1, mounted at /api/v1/degree-audit).
 * Read-only — no owned tables, computed live from Academic Structure + the
 * student's real enrollment/transfer-credit data on every call.
 *
 * `/my` — student self-service, studentId resolved server-side (never trusts
 *   a client-supplied id for a Student caller).
 * `/:studentId` — staff/advisor lookup of any student, gated the same as
 *   self-service on ACADEMIC_RECORDS.READ (matches AcademicRecordsPage's
 *   existing staff-vs-student split for the same resource).
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import degreeAuditService from '../../services/degree-audit.service.js';

const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const router = Router();
router.use(authenticate);
router.use(requirePermission('ACADEMIC_RECORDS', 'READ'));

router.get(
  '/my',
  asyncHandler(async (req, res) => {
    const studentId = await degreeAuditService.resolveStudentId(actorContext(req), undefined);
    ok(res, await degreeAuditService.getDegreeAudit(studentId));
  })
);

router.get(
  '/:studentId',
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const studentId = await degreeAuditService.resolveStudentId(actorContext(req), req.params.studentId);
    ok(res, await degreeAuditService.getDegreeAudit(studentId));
  })
);

export default router;
