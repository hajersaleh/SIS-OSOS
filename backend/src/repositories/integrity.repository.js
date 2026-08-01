/**
 * @file repositories/integrity.repository.js
 * @description Data-access layer for the Nightly Integrity Checks job (WP-3.8)
 * and its admin viewer. The `find*` functions below are STRICTLY READ-ONLY
 * SELECTs against other modules' tables (Student, Advisory, Finance,
 * Registration, Admissions) — this repository never writes to any table
 * other than its own `dbo.IntegrityExceptionLog`.
 */

import { query, sql } from '../infra/db.js';

/**
 * Resolve the current semester the same way reports/academic repositories do
 * (`Semester.IsCurrent = 1 AND IsActive = 1`, latest StartDate wins).
 * @returns {Promise<number|null>} SemesterId, or null if none is marked current.
 */
export async function getCurrentSemesterId() {
  const r = await query(
    `SELECT TOP 1 SemesterId FROM dbo.Semester WHERE IsCurrent = 1 AND IsActive = 1 ORDER BY StartDate DESC`
  );
  return r.recordset[0]?.SemesterId ?? null;
}

/**
 * Check 1: Active students with zero active advisor assignments.
 * @returns {Promise<Array<{StudentId:number, StudentNumber:string, FullName:string}>>}
 */
export async function findActiveStudentsWithoutAdvisor() {
  const r = await query(
    `SELECT s.StudentId, s.StudentNumber, s.FullName
       FROM dbo.Student s
      WHERE s.IsActive = 1 AND s.CurrentStatus = N'Active'
        AND NOT EXISTS (
          SELECT 1 FROM dbo.StudentAdvisorAssignment saa
           WHERE saa.StudentId = s.StudentId AND saa.IsActive = 1
        )`
  );
  return r.recordset;
}

/**
 * Check 2: Invoices where PaidAmount exceeds TotalAmount (i.e. a negative
 * outstanding balance — TotalAmount - PaidAmount < 0). Invoice has no
 * standalone `Balance` column; it is derived as TotalAmount - PaidAmount.
 * @returns {Promise<Array<{InvoiceId:number, InvoiceNumber:string, TotalAmount:number, PaidAmount:number}>>}
 */
export async function findInvoiceBalanceAnomalies() {
  const r = await query(
    `SELECT InvoiceId, InvoiceNumber, TotalAmount, PaidAmount, (TotalAmount - PaidAmount) AS Balance
       FROM dbo.Invoice
      WHERE IsActive = 1 AND PaidAmount > TotalAmount`
  );
  return r.recordset;
}

/**
 * Check 3: Active students with zero 'Enrolled' StudentCourseEnrollment rows
 * for the given (current) semester.
 * @param {number} semesterId
 * @returns {Promise<Array<{StudentId:number, StudentNumber:string, FullName:string}>>}
 */
export async function findActiveStudentsWithoutCurrentEnrollment(semesterId) {
  const r = await query(
    `SELECT s.StudentId, s.StudentNumber, s.FullName
       FROM dbo.Student s
      WHERE s.IsActive = 1 AND s.CurrentStatus = N'Active'
        AND NOT EXISTS (
          SELECT 1 FROM dbo.StudentCourseEnrollment sce
           WHERE sce.StudentId = s.StudentId AND sce.SemesterId = @semesterId
             AND sce.Status = N'Enrolled' AND sce.IsActive = 1
        )`,
    { semesterId: { type: sql.Int, value: semesterId } }
  );
  return r.recordset;
}

/**
 * Check 4: CourseSection.EnrolledCount (denormalized counter) vs the actual
 * COUNT(*) of 'Enrolled' StudentCourseEnrollment rows for that section.
 * @returns {Promise<Array<{SectionId:number, SectionCode:string, EnrolledCount:number, ActualCount:number}>>}
 */
export async function findSectionEnrolledCountMismatches() {
  const r = await query(
    `SELECT cs.SectionId, cs.SectionCode, cs.EnrolledCount, COUNT(sce.EnrollmentId) AS ActualCount
       FROM dbo.CourseSection cs
       LEFT JOIN dbo.StudentCourseEnrollment sce
              ON sce.CourseSectionId = cs.SectionId AND sce.Status = N'Enrolled' AND sce.IsActive = 1
      WHERE cs.IsActive = 1
      GROUP BY cs.SectionId, cs.SectionCode, cs.EnrolledCount
     HAVING cs.EnrolledCount <> COUNT(sce.EnrollmentId)`
  );
  return r.recordset;
}

/**
 * Check 5: Accepted offer letters, past a grace period, with no corresponding
 * Student row. OfferLetter has no direct StudentId — it links to
 * AdmissionApplication via ApplicationId, and Student links back to the same
 * application via Student.ApplicationId.
 * @param {number} gracePeriodDays
 * @returns {Promise<Array<{OfferId:number, OfferNumber:string, ApplicationId:number, AcceptedDate:Date}>>}
 */
export async function findStaleAcceptedOffersWithoutStudent(gracePeriodDays) {
  const r = await query(
    `SELECT ol.OfferId, ol.OfferNumber, ol.ApplicationId, ol.AcceptedDate
       FROM dbo.OfferLetter ol
      WHERE ol.IsActive = 1 AND ol.Status = N'Accepted'
        AND ol.AcceptedDate IS NOT NULL
        AND ol.AcceptedDate <= DATEADD(DAY, -@gracePeriodDays, GETUTCDATE())
        AND NOT EXISTS (
          SELECT 1 FROM dbo.Student s WHERE s.ApplicationId = ol.ApplicationId
        )`,
    { gracePeriodDays: { type: sql.Int, value: gracePeriodDays } }
  );
  return r.recordset;
}

/**
 * Dedup guard: has an exception with this (CheckCode, EntityType, EntityId)
 * already been recorded in the last 24 hours? Re-runs of the nightly job
 * must not flood the log with the same still-unresolved finding.
 * @param {string} checkCode
 * @param {string} entityType
 * @param {number|null} entityId
 * @returns {Promise<boolean>}
 */
export async function existsRecentException(checkCode, entityType, entityId) {
  const r = await query(
    `SELECT TOP 1 ExceptionId
       FROM dbo.IntegrityExceptionLog
      WHERE CheckCode = @checkCode
        AND EntityType = @entityType
        AND ${entityId === null ? 'EntityId IS NULL' : 'EntityId = @entityId'}
        AND DetectedDate >= DATEADD(HOUR, -24, GETUTCDATE())`,
    {
      checkCode: { type: sql.NVarChar(50), value: checkCode },
      entityType: { type: sql.NVarChar(100), value: entityType },
      ...(entityId === null ? {} : { entityId: { type: sql.Int, value: entityId } }),
    }
  );
  return r.recordset.length > 0;
}

/**
 * Insert one IntegrityExceptionLog row.
 * @param {{checkCode:string, severity:'Low'|'Medium'|'High', entityType:string, entityId:number|null, description:string, jobRunLogId:number|null}} finding
 * @param {string} actor
 * @returns {Promise<number>} the new ExceptionId
 */
export async function insertException(finding, actor) {
  const r = await query(
    `INSERT INTO dbo.IntegrityExceptionLog
       (CheckCode, Severity, EntityType, EntityId, Description, DetectedDate, Status, JobRunLogId, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.ExceptionId
     VALUES (@checkCode, @severity, @entityType, @entityId, @description, GETUTCDATE(), N'Open', @jobRunLogId, @actor, GETUTCDATE(), 1)`,
    {
      checkCode: { type: sql.NVarChar(50), value: finding.checkCode },
      severity: { type: sql.NVarChar(10), value: finding.severity },
      entityType: { type: sql.NVarChar(100), value: finding.entityType },
      entityId: { type: sql.Int, value: finding.entityId ?? null },
      description: { type: sql.NVarChar(500), value: finding.description },
      jobRunLogId: { type: sql.Int, value: finding.jobRunLogId ?? null },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
  return r.recordset[0].ExceptionId;
}

/**
 * Best-effort lookup of the JobRunLog row the scheduler-queue worker started
 * for this run (worker.js does not pass JobRunLogId into the handler's job
 * data, so the handler resolves it itself). Returns null when run outside the
 * worker (e.g. a manual verification script) — JobRunLogId is nullable.
 * @param {string} jobCode
 * @returns {Promise<number|null>}
 */
export async function findRunningJobRunLogId(jobCode) {
  const r = await query(
    `SELECT TOP 1 JobRunLogId FROM dbo.JobRunLog
      WHERE JobCode = @jobCode AND Status = N'Running'
      ORDER BY StartedDate DESC`,
    { jobCode: { type: sql.NVarChar(50), value: jobCode } }
  );
  return r.recordset[0]?.JobRunLogId ?? null;
}

/**
 * Paginated list of exceptions for the admin viewer, filterable by
 * Status / Severity / CheckCode.
 * @param {{status?:string, severity?:string, checkCode?:string, page:number, size:number, offset:number}} filters
 * @returns {Promise<{rows:object[], total:number}>}
 */
export async function listExceptions(filters) {
  const { status, severity, checkCode, offset, size } = filters;
  const clauses = ['1 = 1'];
  const params = { offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } };

  if (status) { clauses.push('Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  if (severity) { clauses.push('Severity = @severity'); params.severity = { type: sql.NVarChar(10), value: severity }; }
  if (checkCode) { clauses.push('CheckCode = @checkCode'); params.checkCode = { type: sql.NVarChar(50), value: checkCode }; }
  const where = clauses.join(' AND ');

  const [rows, count] = await Promise.all([
    query(
      `SELECT ExceptionId, CheckCode, Severity, EntityType, EntityId, Description, DetectedDate,
              Status, ResolvedBy, ResolvedDate, JobRunLogId
         FROM dbo.IntegrityExceptionLog
        WHERE ${where}
        ORDER BY DetectedDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total FROM dbo.IntegrityExceptionLog WHERE ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total };
}

/**
 * Fetch a single exception by id.
 * @param {number} id
 */
export async function findException(id) {
  const r = await query(
    `SELECT ExceptionId, CheckCode, Severity, EntityType, EntityId, Description, DetectedDate,
            Status, ResolvedBy, ResolvedDate, JobRunLogId
       FROM dbo.IntegrityExceptionLog WHERE ExceptionId = @id`,
    { id: { type: sql.Int, value: id } }
  );
  return r.recordset[0] ?? null;
}

/**
 * Mark an exception Resolved.
 * @param {number} id
 * @param {string} actor
 */
export async function resolveException(id, actor) {
  await query(
    `UPDATE dbo.IntegrityExceptionLog
        SET Status = N'Resolved', ResolvedBy = @actor, ResolvedDate = GETUTCDATE(),
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ExceptionId = @id`,
    { id: { type: sql.Int, value: id }, actor: { type: sql.NVarChar(100), value: actor } }
  );
}

export default {
  getCurrentSemesterId,
  findActiveStudentsWithoutAdvisor,
  findInvoiceBalanceAnomalies,
  findActiveStudentsWithoutCurrentEnrollment,
  findSectionEnrolledCountMismatches,
  findStaleAcceptedOffersWithoutStudent,
  existsRecentException,
  insertException,
  findRunningJobRunLogId,
  listExceptions,
  findException,
  resolveException,
};
