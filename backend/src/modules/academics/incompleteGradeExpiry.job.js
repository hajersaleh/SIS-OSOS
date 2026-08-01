/**
 * @file modules/academics/incompleteGradeExpiry.job.js
 * @description Scheduled job (WP-3.6): manages the lifecycle of an Incomplete
 * ('I') FinalGrade on dbo.StudentCourseEnrollment through three passes:
 *
 *   1. Backfill  — any 'I' enrollment with no IncompleteDeadline yet gets one,
 *      anchored on the row's last-modified date plus a configurable resolve
 *      window (dbo.SystemPolicy key `incomplete.resolveWeeks`, default 6
 *      weeks — read directly off SystemPolicy, the same table
 *      `assessment/services/grading.service.js`'s GPA/standing engine already
 *      reads via `assessmentRepository.getPolicies()`; this project's *other*,
 *      broken pattern reads a dbo.SystemSetting table instead and must not be
 *      used here).
 *   2. Warning   — enrollments within 7 days of their deadline get an
 *      ACA_INCOMPLETE_WARNING notification, deduped against NotificationLog
 *      (EntityType='StudentCourseEnrollment' + EntityId + CorrelationId
 *      ='INCOMPLETE_WARN') so a re-run never double-warns.
 *   3. Expiry    — enrollments past their deadline get FinalGrade flipped to
 *      'F' (GradePoints 0.00, IsPassed 0), the student's GPA recalculated via
 *      the existing `assessment/services/grading.service.js#recalculateStudentGPA`
 *      (unchanged), and an ACA_INCOMPLETE_EXPIRED notification sent. This pass
 *      is naturally idempotent — once FinalGrade is no longer 'I' the row no
 *      longer matches the WHERE clause on a re-run.
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not own
 * that file — see the work package's "MANUAL MERGE NEEDED" note). Can also be
 * invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/academics/incompleteGradeExpiry.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number, backfilled: number, warned: number, expired: number }>}
 */

import 'dotenv/config';
import { query, sql } from '../../infra/db.js';
import { gradingService } from '../../assessment/services/grading.service.js';
import { notify } from '../../engine/notification/notification.engine.js';

const ACTOR = 'job-scheduler';
const DEFAULT_RESOLVE_WEEKS = 6;
const WARNING_CORRELATION_ID = 'INCOMPLETE_WARN';
const EXPIRED_CORRELATION_ID = 'INCOMPLETE_EXPIRED';

/**
 * Read `incomplete.resolveWeeks` off dbo.SystemPolicy the same correct way
 * grading.service.js's own policy reads do — never the broken dbo.SystemSetting
 * pattern used elsewhere. Falls back to DEFAULT_RESOLVE_WEEKS if unset/invalid.
 */
async function getResolveWeeks() {
  const r = await query(
    `SELECT PolicyValue FROM dbo.SystemPolicy WHERE PolicyKey = @key AND IsActive = 1`,
    { key: { type: sql.NVarChar(100), value: 'incomplete.resolveWeeks' } }
  );
  const raw = r.recordset[0]?.PolicyValue;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RESOLVE_WEEKS;
}

/**
 * Pass 1: backfill IncompleteDeadline for 'I' rows that don't have one yet,
 * anchored on COALESCE(ModifiedDate, CreatedDate) + resolveWeeks. All SET
 * expressions in a single UPDATE evaluate against the pre-update row, so
 * referencing ModifiedDate while also setting it in the same statement is safe.
 */
async function backfillDeadlines(resolveWeeks) {
  const r = await query(
    `UPDATE dbo.StudentCourseEnrollment
        SET IncompleteDeadline = DATEADD(WEEK, @weeks, CAST(COALESCE(ModifiedDate, CreatedDate) AS DATE)),
            ModifiedBy = @actor,
            ModifiedDate = GETUTCDATE()
      OUTPUT INSERTED.EnrollmentId
      WHERE FinalGrade = N'I' AND IncompleteDeadline IS NULL AND IsActive = 1`,
    {
      weeks: { type: sql.Int, value: resolveWeeks },
      actor: { type: sql.NVarChar(100), value: ACTOR },
    }
  );
  return r.recordset.length;
}

const ENROLLMENT_JOIN = `
    FROM dbo.StudentCourseEnrollment sce
    JOIN dbo.Student s ON s.StudentId = sce.StudentId
    JOIN dbo.CourseSection cs ON cs.SectionId = sce.CourseSectionId
    JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
    JOIN dbo.Course c ON c.CourseId = co.CourseId`;

const ENROLLMENT_FIELDS = `
    sce.EnrollmentId, sce.StudentId, sce.SemesterId, sce.IncompleteDeadline,
    s.UserId, s.Email AS StudentEmail, s.FullName AS StudentName, s.StudentNumber,
    c.CourseCode, c.CourseName`;

/** Pass 2 candidates: 'I' rows whose deadline falls within the next 7 days (inclusive). */
async function findWarningCandidates() {
  const r = await query(
    `SELECT ${ENROLLMENT_FIELDS} ${ENROLLMENT_JOIN}
      WHERE sce.FinalGrade = N'I'
        AND sce.IncompleteDeadline IS NOT NULL
        AND sce.IncompleteDeadline BETWEEN CAST(GETUTCDATE() AS DATE) AND DATEADD(DAY, 7, CAST(GETUTCDATE() AS DATE))
        AND sce.IsActive = 1`,
    {}
  );
  return r.recordset;
}

/** Pass 3 candidates: 'I' rows whose deadline has passed. */
async function findExpiryCandidates() {
  const r = await query(
    `SELECT ${ENROLLMENT_FIELDS} ${ENROLLMENT_JOIN}
      WHERE sce.FinalGrade = N'I'
        AND sce.IncompleteDeadline IS NOT NULL
        AND sce.IncompleteDeadline < CAST(GETUTCDATE() AS DATE)
        AND sce.IsActive = 1`,
    {}
  );
  return r.recordset;
}

/** Dedupe guard for the warning pass: has this exact warning already been logged? */
async function warningAlreadySent(enrollmentId) {
  const r = await query(
    `SELECT TOP 1 1 AS Found
       FROM dbo.NotificationLog
      WHERE EntityType = N'StudentCourseEnrollment'
        AND EntityId = @enrollmentId
        AND CorrelationId = @correlationId
        AND IsActive = 1`,
    {
      enrollmentId: { type: sql.Int, value: enrollmentId },
      correlationId: { type: sql.NVarChar(200), value: WARNING_CORRELATION_ID },
    }
  );
  return r.recordset.length > 0;
}

function fmtDate(d) {
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d);
}

async function runWarningPass() {
  const candidates = await findWarningCandidates();
  let warned = 0;
  for (const row of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const already = await warningAlreadySent(row.EnrollmentId);
    if (already) continue;

    // eslint-disable-next-line no-await-in-loop
    await notify('ACA_INCOMPLETE_WARNING', {
      recipients: row.UserId || row.StudentEmail ? [{ userId: row.UserId, email: row.StudentEmail }] : [],
      data: {
        StudentName: row.StudentName,
        StudentNumber: row.StudentNumber,
        CourseCode: row.CourseCode,
        CourseName: row.CourseName,
        IncompleteDeadline: fmtDate(row.IncompleteDeadline),
      },
      entityType: 'StudentCourseEnrollment',
      entityId: row.EnrollmentId,
      correlationId: WARNING_CORRELATION_ID,
    });
    warned += 1;
  }
  return warned;
}

async function expireEnrollment(enrollmentId) {
  await query(
    `UPDATE dbo.StudentCourseEnrollment
        SET FinalGrade = N'F', GradePoints = 0.00, IsPassed = 0,
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE EnrollmentId = @id`,
    {
      id: { type: sql.Int, value: enrollmentId },
      actor: { type: sql.NVarChar(100), value: ACTOR },
    }
  );
}

async function runExpiryPass() {
  const candidates = await findExpiryCandidates();
  let expired = 0;
  for (const row of candidates) {
    // eslint-disable-next-line no-await-in-loop
    await expireEnrollment(row.EnrollmentId);

    // eslint-disable-next-line no-await-in-loop
    await gradingService.recalculateStudentGPA(row.StudentId, row.SemesterId, { username: ACTOR });

    // eslint-disable-next-line no-await-in-loop
    await notify('ACA_INCOMPLETE_EXPIRED', {
      recipients: row.UserId || row.StudentEmail ? [{ userId: row.UserId, email: row.StudentEmail }] : [],
      data: {
        StudentName: row.StudentName,
        StudentNumber: row.StudentNumber,
        CourseCode: row.CourseCode,
        CourseName: row.CourseName,
        IncompleteDeadline: fmtDate(row.IncompleteDeadline),
      },
      entityType: 'StudentCourseEnrollment',
      entityId: row.EnrollmentId,
      correlationId: EXPIRED_CORRELATION_ID,
    });
    expired += 1;
  }
  return expired;
}

export default async function incompleteGradeExpiryJob(_job) {
  const resolveWeeks = await getResolveWeeks();

  const backfilled = await backfillDeadlines(resolveWeeks);
  const warned = await runWarningPass();
  const expired = await runExpiryPass();

  const itemsProcessed = backfilled + warned + expired;
  return { itemsProcessed, backfilled, warned, expired };
}
