/**
 * @file repositories/reporting.repository.js
 * @description Data-access layer for Reporting & Analytics. Rebuilt from
 * scratch (2026-07-11) — the prior version of this file targeted tables that
 * were never created (`dbo.Enrollment`, `dbo.Application`) and columns that
 * don't exist (`Student.StudentStatus`, `Student.CurrentGPA`), so its query
 * methods were entirely non-functional; only the ReportCatalog/ReportExportLog
 * methods (this file's own tables) were correct and are kept as-is.
 *
 * Every query here targets either a verified live view (`vw_StudentProfile`,
 * `vw_SectionAttendanceSummary`, `vw_WorkflowPendingApprovals` — confirmed
 * against `sys.views`) or a real OLTP table verified against its actual
 * `CREATE TABLE` in the owning module's schema file. Dashboards compute live
 * rather than reading the unpopulated `agg_*` aggregate tables, which would
 * need a scheduled refresh job this pass doesn't build.
 */

import { query, sql } from '../infra/db.js';
import { campusInClause } from '../shared/rbac/campusScope.js';

/* ====================================================================== */
/* DASHBOARD SUMMARY                                                       */
/* ====================================================================== */

/**
 * Cross-module KPI cards for the landing dashboard.
 *
 * Campus scoping (WP-1.3): `dbo.Student` and `dbo.AdmissionApplication` carry
 * `CampusId` directly; `Invoice` / `GraduationApplication` /
 * `CreditTransferRequest` reach it via their NOT NULL `StudentId` FK.
 * `WorkflowInstance` has no campus dimension (workflow rows span modules), so
 * the pending-approvals KPI intentionally stays global for scoped users.
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope from
 *   `shared/rbac/campusScope.js#getEffectiveCampusIds`; `null` = unscoped.
 */
export async function getDashboardSummary(effectiveCampusIds = null) {
  const params = {};
  const stu = campusInClause(effectiveCampusIds, params, { column: 'CampusId', paramPrefix: 'scStu' });
  const app = campusInClause(effectiveCampusIds, params, { column: 'CampusId', paramPrefix: 'scApp' });
  const inv = campusInClause(effectiveCampusIds, params, { column: 's.CampusId', paramPrefix: 'scInv' });
  const grad = campusInClause(effectiveCampusIds, params, { column: 's.CampusId', paramPrefix: 'scGrad' });
  const ct = campusInClause(effectiveCampusIds, params, { column: 's.CampusId', paramPrefix: 'scCt' });
  const r = await query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.Student WHERE IsActive = 1 AND CurrentStatus = N'Active'
         ${stu ? `AND ${stu}` : ''}) AS ActiveStudents,
      (SELECT COUNT(*) FROM dbo.AdmissionApplication WHERE IsActive = 1 AND Status IN (N'Submitted', N'UnderReview')
         ${app ? `AND ${app}` : ''}) AS PendingApplications,
      (SELECT COUNT(*) FROM dbo.WorkflowInstance WHERE IsActive = 1 AND InstanceStatus IN (N'Submitted', N'UnderReview')) AS PendingWorkflowApprovals,
      (SELECT ISNULL(SUM(i.TotalAmount - i.PaidAmount), 0)
         FROM dbo.Invoice i JOIN dbo.Student s ON s.StudentId = i.StudentId
        WHERE i.IsActive = 1 AND i.Status NOT IN (N'Paid', N'Cancelled')
         ${inv ? `AND ${inv}` : ''}) AS TotalOutstanding,
      (SELECT COUNT(*)
         FROM dbo.GraduationApplication ga JOIN dbo.Student s ON s.StudentId = ga.StudentId
        WHERE ga.IsActive = 1 AND ga.Status IN (N'Submitted', N'UnderReview')
         ${grad ? `AND ${grad}` : ''}) AS PendingGraduationApplications,
      (SELECT COUNT(*)
         FROM dbo.CreditTransferRequest ctr JOIN dbo.Student s ON s.StudentId = ctr.StudentId
        WHERE ctr.IsActive = 1 AND ctr.Status IN (N'Submitted', N'UnderReview')
         ${ct ? `AND ${ct}` : ''}) AS PendingCreditTransferRequests
  `, params);
  return r.recordset[0];
}

/* ====================================================================== */
/* ENROLLMENT ANALYTICS                                                    */
/* ====================================================================== */

/**
 * Enrollment counts by status for a semester.
 * `StudentCourseEnrollment` has no CampusId — scope via its NOT NULL
 * `StudentId` FK to `dbo.Student.CampusId`.
 * @param {number} semesterId
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getEnrollmentStatusBreakdown(semesterId, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 's.CampusId' });
  const r = await query(
    `SELECT e.Status, COUNT(*) AS Total
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.Student s ON s.StudentId = e.StudentId
      WHERE e.SemesterId = @semesterId AND e.IsActive = 1
        ${scopeClause ? `AND ${scopeClause}` : ''}
      GROUP BY e.Status
      ORDER BY Total DESC`,
    params
  );
  return r.recordset;
}

/**
 * Distinct enrolled-student counts by program for a semester.
 * @param {number} semesterId
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getEnrollmentByProgram(semesterId, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 's.CampusId' });
  const r = await query(
    `SELECT p.ProgramId, p.ProgramCode, p.ProgramName, COUNT(DISTINCT e.StudentId) AS StudentCount
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.Student s ON s.StudentId = e.StudentId
       JOIN dbo.Program p ON p.ProgramId = s.ProgramId
      WHERE e.SemesterId = @semesterId AND e.IsActive = 1 AND e.Status = N'Enrolled'
        ${scopeClause ? `AND ${scopeClause}` : ''}
      GROUP BY p.ProgramId, p.ProgramCode, p.ProgramName
      ORDER BY StudentCount DESC`,
    params
  );
  return r.recordset;
}

/* ====================================================================== */
/* ACADEMIC ANALYTICS (via vw_StudentProfile)                              */
/* ====================================================================== */

/**
 * CGPA bucket distribution across active students.
 * @param {number|null} [programId]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope from
 *   `shared/rbac/campusScope.js#getEffectiveCampusIds(req.user)`; `null` = unscoped.
 */
export async function getGPADistribution(programId = null, effectiveCampusIds = null) {
  const params = { programId: { type: sql.Int, value: programId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT Bucket, COUNT(*) AS Total FROM (
        SELECT CASE
                 WHEN CumulativeGPA >= 3.5 THEN N'3.5-4.0'
                 WHEN CumulativeGPA >= 3.0 THEN N'3.0-3.49'
                 WHEN CumulativeGPA >= 2.5 THEN N'2.5-2.99'
                 WHEN CumulativeGPA >= 2.0 THEN N'2.0-2.49'
                 ELSE N'Below 2.0'
               END AS Bucket
          FROM vw_StudentProfile
         WHERE StudentStatus = N'Active'
           AND (@programId IS NULL OR ProgramId = @programId)
           ${scopeClause ? `AND ${scopeClause}` : ''}
     ) x
    GROUP BY Bucket
    ORDER BY Bucket DESC`,
    params
  );
  return r.recordset;
}

/**
 * Active students below a CGPA threshold (academic-standing risk list).
 * @param {number} [threshold=2.0]
 * @param {number} [limit=100]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getAtRiskStudents(threshold = 2.0, limit = 100, effectiveCampusIds = null) {
  const params = { threshold: { type: sql.Decimal(4, 2), value: threshold }, limit: { type: sql.Int, value: limit } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT TOP (@limit) StudentId, StudentNumber, FullName, ProgramName, CampusName, CumulativeGPA
       FROM vw_StudentProfile
      WHERE StudentStatus = N'Active' AND CumulativeGPA < @threshold
        ${scopeClause ? `AND ${scopeClause}` : ''}
      ORDER BY CumulativeGPA ASC`,
    params
  );
  return r.recordset;
}

/**
 * Top-N students by CGPA.
 * @param {number} [limit=10]
 * @param {number|null} [programId]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getTopPerformers(limit = 10, programId = null, effectiveCampusIds = null) {
  const params = { limit: { type: sql.Int, value: limit }, programId: { type: sql.Int, value: programId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT TOP (@limit) StudentId, StudentNumber, FullName, ProgramName, CumulativeGPA
       FROM vw_StudentProfile
      WHERE StudentStatus = N'Active'
        AND (@programId IS NULL OR ProgramId = @programId)
        ${scopeClause ? `AND ${scopeClause}` : ''}
      ORDER BY CumulativeGPA DESC`,
    params
  );
  return r.recordset;
}

/**
 * Student status distribution (Active/Suspended/Withdrawn/Graduated/...).
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getStudentStatusDistribution(effectiveCampusIds = null) {
  const params = {};
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT StudentStatus AS Status, COUNT(*) AS Total
       FROM vw_StudentProfile
      ${scopeClause ? `WHERE ${scopeClause}` : ''}
      GROUP BY StudentStatus
      ORDER BY Total DESC`,
    params
  );
  return r.recordset;
}

/* ====================================================================== */
/* ATTENDANCE ANALYTICS (via vw_SectionAttendanceSummary)                  */
/* ====================================================================== */

/**
 * Section-level attendance summary for a semester.
 * `vw_SectionAttendanceSummary` projects `co.CampusId` (CourseOffering) directly.
 * @param {number} semesterId
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getAttendanceBySection(semesterId, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT SectionId, SectionCode, CourseId, SessionCount, TotalMarks, PresentCount, AbsentCount, LateCount, AttendancePercent
       FROM vw_SectionAttendanceSummary
      WHERE SemesterId = @semesterId
        ${scopeClause ? `AND ${scopeClause}` : ''}
      ORDER BY AttendancePercent ASC`,
    params
  );
  return r.recordset;
}

/**
 * Average attendance by department for a semester.
 * @param {number} semesterId
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getAttendanceByDepartment(semesterId, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'v.CampusId' });
  const r = await query(
    `SELECT d.DepartmentId, d.DepartmentName,
            CAST(AVG(v.AttendancePercent) AS DECIMAL(5,2)) AS AvgAttendancePercent,
            COUNT(DISTINCT v.SectionId) AS SectionCount
       FROM vw_SectionAttendanceSummary v
       JOIN dbo.Course cr ON cr.CourseId = v.CourseId
       JOIN dbo.Department d ON d.DepartmentId = cr.DepartmentId
      WHERE v.SemesterId = @semesterId
        ${scopeClause ? `AND ${scopeClause}` : ''}
      GROUP BY d.DepartmentId, d.DepartmentName
      ORDER BY AvgAttendancePercent ASC`,
    params
  );
  return r.recordset;
}

/* ====================================================================== */
/* FINANCE ANALYTICS (via dbo.Invoice)                                     */
/* ====================================================================== */

/**
 * Billed / collected / outstanding summary for a semester.
 * `Invoice` has no CampusId — scope via its NOT NULL `StudentId` FK to
 * `dbo.Student.CampusId`.
 * @param {number} semesterId
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getCollectionSummary(semesterId, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 's.CampusId' });
  const r = await query(
    `SELECT
        ISNULL(SUM(i.TotalAmount), 0) AS TotalBilled,
        ISNULL(SUM(i.PaidAmount), 0) AS TotalCollected,
        ISNULL(SUM(i.TotalAmount - i.PaidAmount), 0) AS TotalOutstanding,
        CAST(CASE WHEN SUM(i.TotalAmount) = 0 OR SUM(i.TotalAmount) IS NULL THEN 0
             ELSE 100.0 * SUM(i.PaidAmount) / SUM(i.TotalAmount) END AS DECIMAL(5,2)) AS CollectionRate
       FROM dbo.Invoice i
       JOIN dbo.Student s ON s.StudentId = i.StudentId
      WHERE i.SemesterId = @semesterId AND i.IsActive = 1
        ${scopeClause ? `AND ${scopeClause}` : ''}`,
    params
  );
  return r.recordset[0];
}

/**
 * Outstanding receivables aged into 0-30 / 31-60 / 61-90 / 90+ day buckets.
 * @param {string} asOfDate - ISO date
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getOutstandingAging(asOfDate, effectiveCampusIds = null) {
  const params = { asOf: { type: sql.Date, value: asOfDate } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 's.CampusId' });
  const r = await query(
    `SELECT
        SUM(CASE WHEN DATEDIFF(DAY, i.DueDate, @asOf) BETWEEN 0 AND 30 THEN (i.TotalAmount - i.PaidAmount) ELSE 0 END) AS Bucket_0_30,
        SUM(CASE WHEN DATEDIFF(DAY, i.DueDate, @asOf) BETWEEN 31 AND 60 THEN (i.TotalAmount - i.PaidAmount) ELSE 0 END) AS Bucket_31_60,
        SUM(CASE WHEN DATEDIFF(DAY, i.DueDate, @asOf) BETWEEN 61 AND 90 THEN (i.TotalAmount - i.PaidAmount) ELSE 0 END) AS Bucket_61_90,
        SUM(CASE WHEN DATEDIFF(DAY, i.DueDate, @asOf) > 90 THEN (i.TotalAmount - i.PaidAmount) ELSE 0 END) AS Bucket_90_Plus,
        ISNULL(SUM(i.TotalAmount - i.PaidAmount), 0) AS TotalOutstanding
       FROM dbo.Invoice i
       JOIN dbo.Student s ON s.StudentId = i.StudentId
      WHERE i.IsActive = 1 AND (i.TotalAmount - i.PaidAmount) > 0 AND i.DueDate <= @asOf
        ${scopeClause ? `AND ${scopeClause}` : ''}`,
    params
  );
  return r.recordset[0];
}

/**
 * Paginated overdue-invoice list.
 * @param {object} filters
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getOverdueInvoices(filters, effectiveCampusIds = null) {
  const { semesterId = null, asOfDate, page = 1, size = 20 } = filters;
  const params = {
    semesterId: { type: sql.Int, value: semesterId },
    asOf: { type: sql.Date, value: asOfDate },
    offset: { type: sql.Int, value: (page - 1) * size },
    size: { type: sql.Int, value: size },
  };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 's.CampusId' });
  const where = `WHERE i.IsActive = 1 AND (i.TotalAmount - i.PaidAmount) > 0 AND i.DueDate < @asOf
                   AND (@semesterId IS NULL OR i.SemesterId = @semesterId)
                   ${scopeClause ? `AND ${scopeClause}` : ''}`;

  const [rows, count] = await Promise.all([
    query(
      `SELECT i.InvoiceId, i.InvoiceNumber, i.StudentId, s.StudentNumber,
              (s.FirstName + N' ' + s.LastName) AS StudentName,
              i.TotalAmount, i.PaidAmount, (i.TotalAmount - i.PaidAmount) AS Balance, i.DueDate,
              DATEDIFF(DAY, i.DueDate, @asOf) AS DaysOverdue
         FROM dbo.Invoice i
         JOIN dbo.Student s ON s.StudentId = i.StudentId
         ${where}
        ORDER BY DaysOverdue DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total FROM dbo.Invoice i JOIN dbo.Student s ON s.StudentId = i.StudentId ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total, page, size };
}

/* ====================================================================== */
/* ADMISSIONS ANALYTICS                                                    */
/* ====================================================================== */

/**
 * Application funnel (submitted → approved → enrolled) for a semester.
 * `AdmissionApplication.CampusId` is NOT NULL (04_Admission.sql) — scoped directly.
 * @param {number|null} [semesterId]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getApplicationFunnel(semesterId = null, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT
        COUNT(*) AS Total,
        SUM(CASE WHEN Status IN (N'Submitted', N'UnderReview', N'Approved', N'Rejected', N'Waitlisted', N'Enrolled') THEN 1 ELSE 0 END) AS Submitted,
        SUM(CASE WHEN Status = N'Approved' THEN 1 ELSE 0 END) AS Approved,
        SUM(CASE WHEN Status = N'Rejected' THEN 1 ELSE 0 END) AS Rejected,
        SUM(CASE WHEN Status = N'Enrolled' THEN 1 ELSE 0 END) AS Enrolled,
        CAST(CASE WHEN COUNT(*) = 0 THEN 0
             ELSE 100.0 * SUM(CASE WHEN Status = N'Enrolled' THEN 1 ELSE 0 END) / COUNT(*) END AS DECIMAL(5,2)) AS ConversionRate
       FROM dbo.AdmissionApplication
      WHERE IsActive = 1 AND (@semesterId IS NULL OR SemesterId = @semesterId)
        ${scopeClause ? `AND ${scopeClause}` : ''}`,
    params
  );
  return r.recordset[0];
}

/**
 * Applicant distribution by nationality for a semester.
 * @param {number|null} [semesterId]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getAdmissionByNationality(semesterId = null, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'a.CampusId' });
  const r = await query(
    `SELECT n.NationalityName, COUNT(*) AS Total
       FROM dbo.AdmissionApplication a
       JOIN dbo.Applicant ap ON ap.ApplicantId = a.ApplicantId
       LEFT JOIN dbo.Nationality n ON n.NationalityId = ap.NationalityId
      WHERE a.IsActive = 1 AND (@semesterId IS NULL OR a.SemesterId = @semesterId)
        ${scopeClause ? `AND ${scopeClause}` : ''}
      GROUP BY n.NationalityName
      ORDER BY Total DESC`,
    params
  );
  return r.recordset;
}

/**
 * Application counts by status for a semester.
 * @param {number|null} [semesterId]
 * @param {number[]|null} [effectiveCampusIds] - row-level security scope; `null` = unscoped.
 */
export async function getAdmissionStatusBreakdown(semesterId = null, effectiveCampusIds = null) {
  const params = { semesterId: { type: sql.Int, value: semesterId } };
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
  const r = await query(
    `SELECT Status, COUNT(*) AS Total
       FROM dbo.AdmissionApplication
      WHERE IsActive = 1 AND (@semesterId IS NULL OR SemesterId = @semesterId)
        ${scopeClause ? `AND ${scopeClause}` : ''}
      GROUP BY Status
      ORDER BY Total DESC`,
    params
  );
  return r.recordset;
}

/* ====================================================================== */
/* WORKFLOW ANALYTICS (via vw_WorkflowPendingApprovals)                    */
/* ====================================================================== */
/* Per-user pending-approval lookup already exists as workflow.service.js's
   myPending() (backed by workflow.repository.listPendingForUser, which
   correctly resolves role membership via getUserRoleIds) — reused directly
   by reports.service.js rather than duplicated here. Only the aggregate,
   not-user-scoped views specific to reporting live in this file. */

/** SLA-breached pending approvals, grouped by workflow. */
export async function getSLABreaches() {
  const r = await query(
    `SELECT Module, WorkflowCode, WorkflowName, COUNT(*) AS BreachCount, MAX(PendingHours) AS MaxPendingHours
       FROM vw_WorkflowPendingApprovals
      WHERE IsSLABreached = 1
      GROUP BY Module, WorkflowCode, WorkflowName
      ORDER BY BreachCount DESC`
  );
  return r.recordset;
}

/**
 * Average days-to-completion for a workflow code.
 * @param {string} workflowCode
 */
export async function getWorkflowCycleTime(workflowCode) {
  const r = await query(
    `SELECT WorkflowCode,
            COUNT(*) AS CompletedCount,
            CAST(AVG(CAST(DATEDIFF(HOUR, SubmittedDate, CompletedDate) AS DECIMAL(10,2))) / 24.0 AS DECIMAL(8,2)) AS AvgDays
       FROM dbo.WorkflowInstance
      WHERE WorkflowCode = @workflowCode AND InstanceStatus = N'Approved' AND CompletedDate IS NOT NULL
      GROUP BY WorkflowCode`,
    { workflowCode: { type: sql.NVarChar(50), value: workflowCode } }
  );
  return r.recordset[0] ?? null;
}

/* ====================================================================== */
/* REPORT CATALOG (this module's own tables — unaffected by the rewrite)   */
/* ====================================================================== */

/**
 * List active catalog reports, optionally filtered by module / type.
 * @param {string|null} [reportModule]
 * @param {string|null} [type]
 */
export async function getReportCatalog(reportModule = null, type = null) {
  const r = await query(
    `SELECT ReportId, ReportCode, ReportName, Description, Module, ReportType,
            RequiredPermission, Parameters, IsSSRS, SSRSPath
       FROM dbo.ReportCatalog
      WHERE IsActive = 1
        AND (@module IS NULL OR Module = @module)
        AND (@type IS NULL OR ReportType = @type)
      ORDER BY Module, ReportName`,
    { module: { type: sql.NVarChar(50), value: reportModule }, type: { type: sql.NVarChar(20), value: type } }
  );
  return r.recordset;
}

/**
 * Fetch a single report configuration by its code.
 * @param {string} reportCode
 */
export async function getReportByCode(reportCode) {
  const r = await query(
    `SELECT ReportId, ReportCode, ReportName, Description, Module, ReportType,
            RequiredPermission, Parameters, IsSSRS, SSRSPath
       FROM dbo.ReportCatalog
      WHERE ReportCode = @reportCode AND IsActive = 1`,
    { reportCode: { type: sql.NVarChar(100), value: reportCode } }
  );
  return r.recordset[0] ?? null;
}

/**
 * Write a report-export audit row.
 * @param {object} data
 */
export async function logExport(data) {
  await query(
    `INSERT INTO dbo.ReportExportLog
        (ReportCode, ExportedBy, ExportedByName, Parameters, Format, RecordCount, FileSizeBytes, ClientIp, CorrelationId, CreatedBy)
     VALUES
        (@reportCode, @exportedBy, @exportedByName, @parameters, @format, @recordCount, @fileSizeBytes, @clientIp, @correlationId, @createdBy)`,
    {
      reportCode: { type: sql.NVarChar(100), value: data.reportCode },
      exportedBy: { type: sql.Int, value: data.exportedBy ?? null },
      exportedByName: { type: sql.NVarChar(100), value: data.exportedByName ?? null },
      parameters: { type: sql.NVarChar(sql.MAX), value: data.parameters ? JSON.stringify(data.parameters) : null },
      format: { type: sql.NVarChar(20), value: data.format },
      recordCount: { type: sql.Int, value: data.recordCount ?? null },
      fileSizeBytes: { type: sql.Int, value: data.fileSizeBytes ?? null },
      clientIp: { type: sql.NVarChar(50), value: data.clientIp ?? null },
      correlationId: { type: sql.NVarChar(200), value: data.correlationId ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.exportedByName ?? 'system' },
    }
  );
}

export default {
  getDashboardSummary,
  getEnrollmentStatusBreakdown,
  getEnrollmentByProgram,
  getGPADistribution,
  getAtRiskStudents,
  getTopPerformers,
  getStudentStatusDistribution,
  getAttendanceBySection,
  getAttendanceByDepartment,
  getCollectionSummary,
  getOutstandingAging,
  getOverdueInvoices,
  getApplicationFunnel,
  getAdmissionByNationality,
  getAdmissionStatusBreakdown,
  getSLABreaches,
  getWorkflowCycleTime,
  getReportCatalog,
  getReportByCode,
  logExport,
};
