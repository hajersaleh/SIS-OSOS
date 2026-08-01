/**
 * @file services/reports.service.js
 * @description Reporting & Analytics business logic — dashboard KPIs and
 * cross-module drill-down analytics, all read-only. "My pending approvals"
 * reuses the workflow engine's own myPending() rather than re-deriving role
 * membership here.
 */

import repo from '../repositories/reporting.repository.js';
import workflowService from '../engine/workflow/workflow.service.js';
import { AppError, ErrorCodes } from '../shared/errors.js';
import { getEffectiveCampusIds } from '../shared/rbac/campusScope.js';
import { getPolicyMap } from '../repositories/system-config.repository.js';
import govAdapter from '../infra/gov.js';

const KPI_TARGET_POLICIES = [
  'kpi.maxPendingApplications',
  'kpi.maxPendingWorkflowApprovals',
  'kpi.maxOutstandingReceivable',
  'kpi.maxPendingGraduationApplications',
  'kpi.maxPendingCreditTransferRequests',
];
const KPI_TARGET_DEFAULTS = {
  'kpi.maxPendingApplications': 50,
  'kpi.maxPendingWorkflowApprovals': 30,
  'kpi.maxOutstandingReceivable': 50000,
  'kpi.maxPendingGraduationApplications': 20,
  'kpi.maxPendingCreditTransferRequests': 15,
};

/** on-track / at-risk / off-track banding vs. a configured target ceiling. */
function bandAgainstTarget(value, target) {
  if (!target) return 'OnTrack';
  const ratio = Number(value) / Number(target);
  if (ratio <= 1) return 'OnTrack';
  if (ratio <= 1.2) return 'AtRisk';
  return 'OffTrack';
}

/**
 * Landing-dashboard KPI cards, row-level scoped to the caller's authorized
 * campuses (WP-1.3). The pending-workflow-approvals KPI stays global — a
 * WorkflowInstance has no campus dimension. Every backlog/receivable KPI is
 * now paired with its configured target ceiling (PRD 12 §3.5) and a computed
 * status band, instead of a bare count with no institutional context.
 * @param {object} [ctx] - authenticated caller, e.g. `req.user`
 *   (`{ id, campusScope }`); omitted/absent resolves to unscoped.
 */
export async function getDashboardSummary(ctx = null) {
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [summary, policies] = await Promise.all([
    repo.getDashboardSummary(effectiveCampusIds),
    getPolicyMap(KPI_TARGET_POLICIES),
  ]);
  const target = (key) => Number(policies[key] ?? KPI_TARGET_DEFAULTS[key]);

  const targets = {
    PendingApplications: target('kpi.maxPendingApplications'),
    PendingWorkflowApprovals: target('kpi.maxPendingWorkflowApprovals'),
    TotalOutstanding: target('kpi.maxOutstandingReceivable'),
    PendingGraduationApplications: target('kpi.maxPendingGraduationApplications'),
    PendingCreditTransferRequests: target('kpi.maxPendingCreditTransferRequests'),
  };
  const status = Object.fromEntries(
    Object.entries(targets).map(([key, t]) => [key, bandAgainstTarget(summary[key], t)])
  );

  return { ...summary, kpiTargets: targets, kpiStatus: status };
}

export async function getEnrollmentAnalytics(semesterId, ctx = null) {
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [statusBreakdown, byProgram] = await Promise.all([
    repo.getEnrollmentStatusBreakdown(semesterId, effectiveCampusIds),
    repo.getEnrollmentByProgram(semesterId, effectiveCampusIds),
  ]);
  return { statusBreakdown, byProgram };
}

/**
 * Academic analytics (GPA distribution, at-risk list, top performers, status
 * mix), row-level scoped to the caller's authorized campuses (WP-1.3) — all
 * four queries read `vw_StudentProfile`, which carries a live `CampusId`.
 * @param {number|null} programId
 * @param {object} [ctx] - authenticated caller, e.g. `req.user`
 *   (`{ id, campusScope }`); omitted/absent resolves to unscoped, so
 *   internal callers with no request context keep prior behavior.
 */
export async function getAcademicAnalytics(programId, ctx = null) {
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [gpaDistribution, atRiskStudents, topPerformers, statusDistribution] = await Promise.all([
    repo.getGPADistribution(programId, effectiveCampusIds),
    repo.getAtRiskStudents(2.0, 50, effectiveCampusIds),
    repo.getTopPerformers(10, programId, effectiveCampusIds),
    repo.getStudentStatusDistribution(effectiveCampusIds),
  ]);
  return { gpaDistribution, atRiskStudents, topPerformers, statusDistribution };
}

export async function getAttendanceAnalytics(semesterId, ctx = null) {
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [bySection, byDepartment] = await Promise.all([
    repo.getAttendanceBySection(semesterId, effectiveCampusIds),
    repo.getAttendanceByDepartment(semesterId, effectiveCampusIds),
  ]);
  return { bySection, byDepartment };
}

export async function getFinanceAnalytics(semesterId, asOfDate, ctx = null) {
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  const effectiveAsOf = asOfDate ?? new Date().toISOString().slice(0, 10);
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [collectionSummary, agingBuckets] = await Promise.all([
    repo.getCollectionSummary(semesterId, effectiveCampusIds),
    repo.getOutstandingAging(effectiveAsOf, effectiveCampusIds),
  ]);
  return { collectionSummary, agingBuckets };
}

export async function getOverdueInvoices(filters, ctx = null) {
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  return repo.getOverdueInvoices(filters, effectiveCampusIds);
}

export async function getAdmissionsAnalytics(semesterId, ctx = null) {
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [funnel, byNationality, byStatus] = await Promise.all([
    repo.getApplicationFunnel(semesterId, effectiveCampusIds),
    repo.getAdmissionByNationality(semesterId, effectiveCampusIds),
    repo.getAdmissionStatusBreakdown(semesterId, effectiveCampusIds),
  ]);
  return { funnel, byNationality, byStatus };
}

export async function getWorkflowAnalytics(ctx) {
  const [myPending, slaBreaches] = await Promise.all([
    workflowService.myPending(ctx.actorId, { offset: 0, size: 100 }),
    repo.getSLABreaches(),
  ]);
  return { myPending, slaBreaches };
}

/**
 * Submit the per-semester enrollment census to the national higher-ed
 * statistics authority (WP-9 scaffolding — see infra/gov.js). Unlike the
 * LMS/HR adapters, this is a deliberate on-demand admin action, not a
 * byproduct of an unrelated save, so it is NOT best-effort/fire-and-forget:
 * a failed submission must surface to the caller so a real submission
 * deadline isn't silently missed.
 * @param {number} semesterId
 * @param {object} ctx - authenticated caller (`req.user` + actorName)
 */
export async function submitGovernmentCensus(semesterId, ctx) {
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  const [statusBreakdown, byProgram] = await Promise.all([
    repo.getEnrollmentStatusBreakdown(semesterId, effectiveCampusIds),
    repo.getEnrollmentByProgram(semesterId, effectiveCampusIds),
  ]);
  const result = await govAdapter.submitEnrollmentCensus({
    semesterId, statusBreakdown, byProgram, submittedByUser: ctx?.actorName,
  });
  if (!result.ok) throw new AppError(502, ErrorCodes.DEPENDENCY_FAILURE, result.error);
  return { semesterId, govSubmissionRef: result.govSubmissionRef, statusBreakdown, byProgram };
}

export async function getReportCatalog(module, type) {
  return repo.getReportCatalog(module, type);
}

export async function exportReport(reportCode, dto, ctx) {
  const report = await repo.getReportByCode(reportCode);
  if (!report) throw AppError.notFound('Report', reportCode);
  await repo.logExport({
    reportCode,
    exportedBy: ctx.actorId,
    exportedByName: ctx.actorName,
    parameters: dto.parameters,
    format: dto.format,
    recordCount: dto.recordCount,
    fileSizeBytes: dto.fileSizeBytes,
    clientIp: ctx.clientIp,
    correlationId: ctx.correlationId,
  });
  return { reportCode, logged: true };
}

export default {
  getDashboardSummary,
  getEnrollmentAnalytics,
  getAcademicAnalytics,
  getAttendanceAnalytics,
  getFinanceAnalytics,
  getOverdueInvoices,
  getAdmissionsAnalytics,
  getWorkflowAnalytics,
  getReportCatalog,
  exportReport,
  submitGovernmentCensus,
};
