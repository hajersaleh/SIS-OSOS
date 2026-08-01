/**
 * @file api/reports/reports.routes.js
 * @description Reporting & Analytics router (mounted at /api/v1/reports).
 * DASHBOARDS.READ gates the KPI summary card; REPORTS.READ gates
 * drill-down analytics; REPORTS.EXPORT gates the export-audit endpoint.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import reportsService from '../../services/reports.service.js';

const semesterQuery = z.object({ semesterId: z.coerce.number().int().positive() }).passthrough();
const optionalSemesterQuery = z.object({ semesterId: z.coerce.number().int().positive().optional() }).passthrough();
const programQuery = z.object({ programId: z.coerce.number().int().positive().optional() }).passthrough();

const financeQuery = z.object({
  semesterId: z.coerce.number().int().positive(),
  asOfDate: z.coerce.date().optional(),
}).passthrough();

const overdueQuery = z.object({
  semesterId: z.coerce.number().int().positive().optional(),
  asOfDate: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

const catalogQuery = z.object({
  module: z.string().trim().max(50).optional(),
  type: z.enum(['Operational', 'Management', 'Statistical', 'SSRS']).optional(),
}).passthrough();

const exportSchema = z.object({
  parameters: z.record(z.any()).nullish(),
  format: z.enum(['Excel', 'PDF', 'CSV', 'JSON']),
  recordCount: z.coerce.number().int().min(0).nullish(),
  fileSizeBytes: z.coerce.number().int().min(0).nullish(),
}).strict();

const reportCodeParam = z.object({ reportCode: z.string().trim().min(1) });
const censusBody = z.object({ semesterId: z.coerce.number().int().positive() }).strict();

const router = Router();
router.use(authenticate);

router.get(
  '/dashboard',
  requirePermission('DASHBOARDS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getDashboardSummary(req.user)))
);

router.get(
  '/analytics/enrollment',
  requirePermission('REPORTS', 'READ'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getEnrollmentAnalytics(req.query.semesterId, req.user)))
);

router.get(
  '/analytics/academic',
  requirePermission('REPORTS', 'READ'),
  validate(programQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getAcademicAnalytics(req.query.programId, req.user)))
);

router.get(
  '/analytics/attendance',
  requirePermission('REPORTS', 'READ'),
  validate(semesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getAttendanceAnalytics(req.query.semesterId, req.user)))
);

router.get(
  '/analytics/finance',
  requirePermission('REPORTS', 'READ'),
  validate(financeQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getFinanceAnalytics(req.query.semesterId, req.query.asOfDate, req.user)))
);

router.get(
  '/analytics/finance/overdue-invoices',
  requirePermission('REPORTS', 'READ'),
  validate(overdueQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await reportsService.getOverdueInvoices({
      semesterId: req.query.semesterId,
      asOfDate: req.query.asOfDate ?? new Date().toISOString().slice(0, 10),
      page: req.query.page,
      size: req.query.size,
    }, req.user);
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/analytics/admissions',
  requirePermission('REPORTS', 'READ'),
  validate(optionalSemesterQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getAdmissionsAnalytics(req.query.semesterId, req.user)))
);

router.get(
  '/analytics/workflow',
  requirePermission('REPORTS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getWorkflowAnalytics(actorContext(req))))
);

router.get(
  '/catalog',
  requirePermission('REPORTS', 'READ'),
  validate(catalogQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await reportsService.getReportCatalog(req.query.module, req.query.type)))
);

router.post(
  '/catalog/:reportCode/export',
  requirePermission('REPORTS', 'EXPORT'),
  validateAll({ params: reportCodeParam, body: exportSchema }),
  asyncHandler(async (req, res) => ok(res, await reportsService.exportReport(req.params.reportCode, req.body, actorContext(req)))),
);

/**
 * POST /reports/gov/enrollment-census — on-demand submission of the
 * semester's enrollment census to the national higher-ed statistics
 * authority (WP-9 scaffolding, see infra/gov.js). Gated by INTEGRATIONS
 * (not REPORTS) since submitting official statistics to an external
 * authority is a deliberate, auditable integration action.
 */
router.post(
  '/gov/enrollment-census',
  requirePermission('INTEGRATIONS', 'APPROVE'),
  validate(censusBody),
  asyncHandler(async (req, res) => ok(res, await reportsService.submitGovernmentCensus(req.body.semesterId, actorContext(req))))
);

export default router;
