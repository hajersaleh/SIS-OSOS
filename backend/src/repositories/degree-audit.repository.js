/**
 * @file repositories/degree-audit.repository.js
 * @description Data access for the Degree Audit report (WP-3.1): a live,
 * computed-on-read "what's left to graduate" view. No owned tables — this is
 * a pure read composition over Academic Structure (03) + Student (05) data.
 *
 * EXTERNAL DEPENDENCIES (read-only): dbo.Student, dbo.StudyPlan,
 * dbo.StudyPlanCategory, dbo.StudyPlanCourse, dbo.Course, dbo.Program,
 * dbo.CoursePrerequisite, dbo.StudentCourseEnrollment, dbo.CourseSection,
 * dbo.CourseOffering, dbo.Semester, dbo.CreditTransferRequest,
 * dbo.GradingScale, dbo.GradingScaleGrade.
 *
 * Verified against the live schema/data before writing any query (per the
 * project's established "grep the real DDL first" discipline):
 *  - dbo.StudentCourseEnrollment has NO CourseId/CreditHours of its own —
 *    reached via CourseSectionId -> CourseSection.OfferingId ->
 *    CourseOffering.CourseId -> Course, same join chain
 *    registration.repository.js uses.
 *  - dbo.StudentCourseEnrollment.Status is NEVER transitioned to
 *    'Completed'/'Failed' by any code path in this codebase (confirmed by
 *    grep) — grading only ever sets FinalGrade/GradePoints/IsPassed on a row
 *    that stays Status='Enrolled'. A row that was later Dropped can still
 *    carry stale FinalGrade/IsPassed values from before the drop, so this
 *    repository filters to Status='Enrolled' explicitly rather than trusting
 *    FinalGrade/IsPassed alone (see live data: EnrollmentId 1, a Dropped
 *    CS101 row that still has FinalGrade='A-'/IsPassed=1 from before it was
 *    dropped — the service layer must not count that as earned).
 *  - Transfer credit does NOT live in StudentCourseEnrollment at all — it is
 *    a separate dbo.CreditTransferRequest row (Status='Approved',
 *    TargetCourseId + EquivalentCredits), per Database/Schema/12_CreditTransfer.sql.
 */

import { query, sql } from '../infra/db.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
};

/** Student + their assigned study plan/program context. */
export async function getStudentPlanContext(studentId) {
  const r = await query(
    `SELECT s.StudentId, s.StudentNumber, s.FullName, s.StudyPlanId, s.ProgramId, s.CurrentStatus,
            sp.PlanCode, sp.PlanName, sp.TotalCreditHours,
            p.ProgramName, p.ProgramCode, p.CreditHoursRequired, p.MinGPA
       FROM dbo.Student s
       JOIN dbo.StudyPlan sp ON sp.StudyPlanId = s.StudyPlanId
       JOIN dbo.Program p ON p.ProgramId = s.ProgramId
      WHERE s.StudentId = @studentId AND s.IsActive = 1`,
    { studentId: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

/** All active requirement categories for a study plan, in display order. */
export async function getCategories(studyPlanId) {
  const r = await query(
    `SELECT CategoryId, StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder
       FROM dbo.StudyPlanCategory
      WHERE StudyPlanId = @studyPlanId AND IsActive = 1
      ORDER BY DisplayOrder, CategoryId`,
    { studyPlanId: P.int(studyPlanId) }
  );
  return r.recordset;
}

/** Every course mapped into a category of the plan. */
export async function getPlanCourses(studyPlanId) {
  const r = await query(
    `SELECT spc.PlanCourseId, spc.CategoryId, spc.CourseId, spc.SuggestedSemester, spc.IsCore, spc.SubstitutableBy,
            c.CourseCode, c.CourseName, c.CreditHours, c.CourseLevel
       FROM dbo.StudyPlanCourse spc
       JOIN dbo.Course c ON c.CourseId = spc.CourseId
      WHERE spc.StudyPlanId = @studyPlanId AND spc.IsActive = 1
      ORDER BY spc.CategoryId, spc.SuggestedSemester, c.CourseCode`,
    { studyPlanId: P.int(studyPlanId) }
  );
  return r.recordset;
}

/**
 * A student's live, non-dropped enrollment attempts (one row per attempt —
 * a course can appear more than once across retakes/different sections).
 * Only Status='Enrolled' rows are returned: Dropped/Withdrawn/Auditing are
 * deliberately excluded here (not just filtered downstream) so no caller can
 * accidentally count a dropped course via its leftover grade columns.
 */
export async function getStudentCourseAttempts(studentId) {
  const r = await query(
    `SELECT e.EnrollmentId, co.CourseId, e.SemesterId, e.Status, e.FinalGrade, e.GradePoints, e.IsPassed,
            c.CreditHours, sem.SemesterName
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.CourseSection cs ON cs.SectionId = e.CourseSectionId
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
       JOIN dbo.Semester sem ON sem.SemesterId = e.SemesterId
      WHERE e.StudentId = @studentId AND e.IsActive = 1 AND e.Status = N'Enrolled'
      ORDER BY co.CourseId, e.SemesterId`,
    { studentId: P.int(studentId) }
  );
  return r.recordset;
}

/** Approved credit-transfer requests for the student (external credit, no StudentCourseEnrollment row). */
export async function getApprovedTransfers(studentId) {
  const r = await query(
    `SELECT RequestId, RequestNumber, SourceInstitution, SourceCourseCode, SourceCourseName,
            SourceCredits, TargetCourseId, EquivalentCredits
       FROM dbo.CreditTransferRequest
      WHERE StudentId = @studentId AND IsActive = 1 AND Status = N'Approved'`,
    { studentId: P.int(studentId) }
  );
  return r.recordset;
}

/** Prerequisite ('Prerequisite' type only) edges targeting any of the given course ids. */
export async function getPrerequisitesForCourses(courseIds) {
  const ids = [...new Set(courseIds)];
  if (!ids.length) return [];
  const params = {};
  const placeholders = ids.map((id, i) => {
    params[`c${i}`] = P.int(id);
    return `@c${i}`;
  });
  const r = await query(
    `SELECT cp.CourseId, cp.PrerequisiteCourseId, cp.MinGrade,
            pc.CourseCode AS PrereqCourseCode, pc.CourseName AS PrereqCourseName
       FROM dbo.CoursePrerequisite cp
       JOIN dbo.Course pc ON pc.CourseId = cp.PrerequisiteCourseId
      WHERE cp.IsActive = 1 AND cp.PrerequisiteType = N'Prerequisite'
        AND cp.CourseId IN (${placeholders.join(',')})`,
    params
  );
  return r.recordset;
}

/** Default grading scale's letter->points map, used to evaluate a prerequisite's MinGrade. */
export async function getDefaultGradeScaleMap() {
  const r = await query(
    `SELECT g.LetterGrade, g.GradePoints
       FROM dbo.GradingScaleGrade g
       JOIN dbo.GradingScale s ON s.ScaleId = g.ScaleId
      WHERE s.IsDefault = 1 AND s.IsActive = 1 AND g.IsActive = 1`
  );
  return r.recordset;
}

export default {
  getStudentPlanContext,
  getCategories,
  getPlanCourses,
  getStudentCourseAttempts,
  getApprovedTransfers,
  getPrerequisitesForCourses,
  getDefaultGradeScaleMap,
};
