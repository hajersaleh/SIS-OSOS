/**
 * @file api/scholarship/scholarship.routes.js
 * @description Scholarship Management router (mounted at /api/v1/scholarship).
 *
 * Staff (SCHOLARSHIP.*): manage the scholarship catalog, check a student's
 *   eligibility, award/terminate.
 * Student self-service (SCHOLARSHIP.READ): view own awards — studentId is
 *   always server-resolved, same pattern as every other module.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import scholarshipService from '../../services/scholarship.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const createSchema = z.object({
  scholarshipCode: z.string().trim().min(1).max(20),
  scholarshipName: z.string().trim().min(1).max(200),
  fundingSource: z.enum(['Institutional', 'Government', 'Corporate', 'Endowment', 'Other']).default('Institutional'),
  coverageType: z.enum(['Full', 'Percent', 'Amount']),
  coveragePercent: z.coerce.number().min(0).max(100).nullish(),
  coverageAmount: z.coerce.number().positive().nullish(),
  maxRecipients: z.coerce.number().int().positive().nullish(),
  minGPARequired: z.coerce.number().min(0).max(4).nullish(),
  programId: z.coerce.number().int().positive().nullish(),
  isRecurring: z.coerce.boolean().default(true),
}).strict();

const listQuery = z.object({
  status: z.enum(['Active', 'Closed']).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

const awardSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  scholarshipId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
  awardedAmount: z.coerce.number().positive().nullish(),
}).strict();

const terminateSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();

const router = Router();
router.use(authenticate);

/* ------------------------------ Catalog (staff) ------------------------------ */

router.get(
  '/scholarships',
  requirePermission('SCHOLARSHIP', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await scholarshipService.listScholarships({
      status: req.query.status,
      search: req.query.search,
      page: req.query.page,
      size: req.query.size,
      offset: (req.query.page - 1) * req.query.size,
    });
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/scholarships/:id',
  requirePermission('SCHOLARSHIP', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.getScholarship(req.params.id)))
);

router.post(
  '/scholarships',
  requirePermission('SCHOLARSHIP', 'CREATE'),
  validate(createSchema),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.createScholarship(req.body, actorContext(req)), null, 201))
);

router.post(
  '/scholarships/:id/close',
  requirePermission('SCHOLARSHIP', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.closeScholarship(req.params.id, actorContext(req))))
);

router.get(
  '/scholarships/:id/eligibility/:studentId',
  requirePermission('SCHOLARSHIP', 'READ'),
  validate(z.object({ id: z.coerce.number().int().positive(), studentId: z.coerce.number().int().positive() }), 'params'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.checkEligibility(req.params.studentId, req.params.id)))
);

router.get(
  '/scholarships/:id/awards',
  requirePermission('SCHOLARSHIP', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.getScholarshipAwards(req.params.id)))
);

router.post(
  '/awards',
  requirePermission('SCHOLARSHIP', 'APPROVE'),
  validate(awardSchema),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.awardScholarship(req.body, actorContext(req)), null, 201))
);

router.post(
  '/awards/:id/terminate',
  requirePermission('SCHOLARSHIP', 'APPROVE'),
  validateAll({ params: idParam, body: terminateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await scholarshipService.terminateAward(req.params.id, req.body.reason, actorContext(req))))
);

router.get(
  '/students/:studentId/awards',
  requirePermission('SCHOLARSHIP', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.getStudentAwards(req.params.studentId)))
);

/* ------------------------------ Student self-service ------------------------------ */

router.get(
  '/my/awards',
  requirePermission('SCHOLARSHIP', 'READ'),
  asyncHandler(async (req, res) => ok(res, await scholarshipService.getMyAwards(actorContext(req))))
);

export default router;
