/**
 * @file repositories/preregistration.repository.js
 * @description Data-access layer for Registration Planning & Pre-registration
 * (PRD Phase 7 §4). All SQL is parameterized via `infra/db.js`. No business
 * logic lives here.
 *
 * OWNED TABLES (61_PreRegistration.sql): PreRegistrationIntent, plus the
 * Semester.PreRegistrationOpenDate/CloseDate columns this module owns
 * exclusively (mirrors Semester.RegistrationOpenDate/CloseDate, owned by
 * registration.repository.js).
 */

import { query, sql } from '../infra/db.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  dt: (v) => ({ type: sql.DateTime2, value: v ?? null }),
};
const nv100 = P.str(100);

/* ========================================================================= */
/* WINDOW                                                                    */
/* ========================================================================= */

export async function getWindow(semesterId) {
  const r = await query(
    `SELECT SemesterId, SemesterCode, SemesterName, PreRegistrationOpenDate, PreRegistrationCloseDate
       FROM dbo.Semester WHERE SemesterId = @semesterId`,
    { semesterId: P.int(semesterId) }
  );
  return r.recordset[0] ?? null;
}

export async function setWindow(semesterId, { openDate, closeDate }, actor) {
  await query(
    `UPDATE dbo.Semester
        SET PreRegistrationOpenDate = @openDate, PreRegistrationCloseDate = @closeDate,
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE SemesterId = @semesterId`,
    { semesterId: P.int(semesterId), openDate: P.dt(openDate), closeDate: P.dt(closeDate), actor: nv100(actor) }
  );
  return getWindow(semesterId);
}

/* ========================================================================= */
/* INTENTS                                                                   */
/* ========================================================================= */

export async function listIntents(studentId, semesterId) {
  const r = await query(
    `SELECT pi.IntentId, pi.StudentId, pi.SemesterId, pi.CourseId, pi.CreatedDate,
            c.CourseCode, c.CourseName, c.CreditHours
       FROM dbo.PreRegistrationIntent pi
       JOIN dbo.Course c ON c.CourseId = pi.CourseId
      WHERE pi.StudentId = @studentId AND pi.SemesterId = @semesterId AND pi.IsActive = 1
      ORDER BY c.CourseCode`,
    { studentId: P.int(studentId), semesterId: P.int(semesterId) }
  );
  return r.recordset;
}

export async function addIntent(studentId, semesterId, courseId, actor) {
  await query(
    `IF NOT EXISTS (SELECT 1 FROM dbo.PreRegistrationIntent WHERE StudentId=@studentId AND SemesterId=@semesterId AND CourseId=@courseId)
       INSERT INTO dbo.PreRegistrationIntent (StudentId, SemesterId, CourseId, CreatedBy)
       VALUES (@studentId, @semesterId, @courseId, @actor)`,
    { studentId: P.int(studentId), semesterId: P.int(semesterId), courseId: P.int(courseId), actor: nv100(actor) }
  );
}

// Hard-delete by design: an intent is a non-binding, non-audited planning
// signal (unlike ServiceRequest/CreditTransferRequest which are formal
// records) — soft-deleting would collide with the unique constraint on a
// later re-add of the same course, and there is no compliance reason to
// retain a withdrawn intent. Self-scoped by StudentId so a student can never
// remove another student's intent even if they guess an IntentId.
export async function removeIntent(studentId, intentId) {
  await query(
    `DELETE FROM dbo.PreRegistrationIntent WHERE IntentId = @intentId AND StudentId = @studentId`,
    { intentId: P.int(intentId), studentId: P.int(studentId) }
  );
}

/**
 * Courses a student can pre-register intent for: every active course in
 * their current StudyPlan they have not already passed, ordered by the
 * plan's SuggestedSemester (nearest-term first). Deliberately not limited to
 * courses with an existing CourseOffering — pre-registration is meant to run
 * *before* the supply-side offering plan is finalized.
 */
export async function getEligibleCourses(studentId) {
  const r = await query(
    `SELECT DISTINCT c.CourseId, c.CourseCode, c.CourseName, c.CreditHours, spc.SuggestedSemester, spc.IsCore
       FROM dbo.Student s
       JOIN dbo.StudyPlan sp ON sp.ProgramId = s.ProgramId AND (sp.MajorId IS NULL OR sp.MajorId = s.MajorId)
                             AND sp.IsCurrent = 1 AND sp.IsActive = 1
       JOIN dbo.StudyPlanCourse spc ON spc.StudyPlanId = sp.StudyPlanId AND spc.IsActive = 1
       JOIN dbo.Course c ON c.CourseId = spc.CourseId AND c.IsActive = 1
      WHERE s.StudentId = @studentId
        AND NOT EXISTS (
          SELECT 1 FROM dbo.StudentCourseEnrollment sce
            JOIN dbo.CourseSection cs ON cs.SectionId = sce.CourseSectionId
            JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
          WHERE sce.StudentId = s.StudentId AND co.CourseId = c.CourseId AND sce.IsPassed = 1
        )
      ORDER BY spc.SuggestedSemester, c.CourseCode`,
    { studentId: P.int(studentId) }
  );
  return r.recordset;
}

/* ========================================================================= */
/* DEMAND FORECAST                                                           */
/* ========================================================================= */

/**
 * Per-course demand forecast for a term, following the PRD §4 formula:
 *   expected = cohort-on-plan(level/semester template)
 *            + repeaters(failed/withdrawn last attempts)
 *            + historical elective uptake % (fallback when a course has no
 *              mandatory cohort tie in any current study plan)
 * `campusIds` is the caller's WP-1.3-resolved effective scope (`null` =
 * unscoped); applied to both the student pool and existing offerings.
 */
export async function getDemandForecast(semesterId, campusIds) {
  const params = { semesterId: P.int(semesterId) };
  let studentCampusPredicate = '';
  let offeringCampusPredicate = '';
  if (Array.isArray(campusIds)) {
    if (campusIds.length === 0) {
      studentCampusPredicate = 'AND 1 = 0';
      offeringCampusPredicate = 'AND 1 = 0';
    } else {
      const names = campusIds.map((id, i) => {
        const key = `campus${i}`;
        params[key] = P.int(id);
        return `@${key}`;
      });
      studentCampusPredicate = `AND st.CampusId IN (${names.join(', ')})`;
      offeringCampusPredicate = `AND co.CampusId IN (${names.join(', ')})`;
    }
  }

  const r = await query(
    `;WITH TargetSemester AS (
       SELECT SemesterId, StartDate FROM dbo.Semester WHERE SemesterId = @semesterId
     ),
     StudentTerm AS (
       SELECT s.StudentId, s.ProgramId, s.MajorId, s.CampusId,
         (SELECT COUNT(DISTINCT sce.SemesterId)
            FROM dbo.StudentCourseEnrollment sce
            JOIN dbo.Semester sem2 ON sem2.SemesterId = sce.SemesterId
            CROSS JOIN TargetSemester ts
           WHERE sce.StudentId = s.StudentId AND sem2.StartDate < ts.StartDate) + 1 AS NextTermNumber
       FROM dbo.Student s
       WHERE s.IsActive = 1 AND s.CurrentStatus = N'Active'
     ),
     CohortCandidates AS (
       SELECT spc.CourseId, st.StudentId
         FROM dbo.StudyPlan sp
         JOIN dbo.StudyPlanCourse spc ON spc.StudyPlanId = sp.StudyPlanId AND spc.IsCore = 1 AND spc.IsActive = 1
         JOIN StudentTerm st ON st.ProgramId = sp.ProgramId AND (sp.MajorId IS NULL OR sp.MajorId = st.MajorId)
        WHERE sp.IsCurrent = 1 AND sp.IsActive = 1
          AND spc.SuggestedSemester = st.NextTermNumber
          AND NOT EXISTS (
            SELECT 1 FROM dbo.StudentCourseEnrollment sce2
              JOIN dbo.CourseSection cs2 ON cs2.SectionId = sce2.CourseSectionId
              JOIN dbo.CourseOffering co2 ON co2.OfferingId = cs2.OfferingId
            WHERE sce2.StudentId = st.StudentId AND co2.CourseId = spc.CourseId AND sce2.IsPassed = 1
          )
          AND NOT EXISTS (
            SELECT 1 FROM dbo.StudentCourseEnrollment sce3
              JOIN dbo.CourseSection cs3 ON cs3.SectionId = sce3.CourseSectionId
              JOIN dbo.CourseOffering co3 ON co3.OfferingId = cs3.OfferingId
            WHERE sce3.StudentId = st.StudentId AND co3.CourseId = spc.CourseId
              AND sce3.SemesterId = @semesterId AND sce3.Status <> N'Dropped'
          )
     ),
     Repeaters AS (
       SELECT co.CourseId, sce.StudentId
         FROM dbo.StudentCourseEnrollment sce
         JOIN dbo.CourseSection cs ON cs.SectionId = sce.CourseSectionId
         JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
        WHERE sce.Status IN (N'Failed', N'Withdrawn') AND ISNULL(sce.IsPassed, 0) = 0
          AND NOT EXISTS (
            SELECT 1 FROM dbo.StudentCourseEnrollment sce2
              JOIN dbo.CourseSection cs2 ON cs2.SectionId = sce2.CourseSectionId
              JOIN dbo.CourseOffering co2 ON co2.OfferingId = cs2.OfferingId
            WHERE sce2.StudentId = sce.StudentId AND co2.CourseId = co.CourseId AND sce2.IsPassed = 1
          )
          AND NOT EXISTS (
            SELECT 1 FROM dbo.StudentCourseEnrollment sce3
              JOIN dbo.CourseSection cs3 ON cs3.SectionId = sce3.CourseSectionId
              JOIN dbo.CourseOffering co3 ON co3.OfferingId = cs3.OfferingId
            WHERE sce3.StudentId = sce.StudentId AND co3.CourseId = co.CourseId
              AND sce3.SemesterId = @semesterId AND sce3.Status <> N'Dropped'
          )
        GROUP BY co.CourseId, sce.StudentId
     ),
     CourseUniverse AS (
       SELECT DISTINCT CourseId FROM CohortCandidates
       UNION
       SELECT DISTINCT co.CourseId FROM dbo.CourseOffering co WHERE co.SemesterId = @semesterId
     ),
     CohortCounts AS (
       SELECT cc.CourseId, COUNT(DISTINCT cc.StudentId) AS CohortOnPlan
         FROM CohortCandidates cc
         JOIN dbo.Student st ON st.StudentId = cc.StudentId
        WHERE 1 = 1 ${studentCampusPredicate}
        GROUP BY cc.CourseId
     ),
     RepeaterCounts AS (
       SELECT rp.CourseId, COUNT(DISTINCT rp.StudentId) AS Repeaters
         FROM Repeaters rp
         JOIN dbo.Student st ON st.StudentId = rp.StudentId
        WHERE 1 = 1 ${studentCampusPredicate}
        GROUP BY rp.CourseId
     ),
     HistoricalAvg AS (
       SELECT co.CourseId, AVG(CAST(ISNULL(x.SecEnrolled, 0) AS DECIMAL(10, 2))) AS AvgPastEnrollment
         FROM dbo.CourseOffering co
         CROSS APPLY (
           SELECT SUM(cs.EnrolledCount) AS SecEnrolled FROM dbo.CourseSection cs WHERE cs.OfferingId = co.OfferingId
         ) x
        WHERE co.SemesterId <> @semesterId
        GROUP BY co.CourseId
     ),
     PlannedCapacity AS (
       SELECT co.CourseId, co.OfferingId, SUM(cs.MaxCapacity) AS PlannedCapacity, SUM(cs.EnrolledCount) AS CurrentEnrolled
         FROM dbo.CourseOffering co
         JOIN dbo.CourseSection cs ON cs.OfferingId = co.OfferingId
        WHERE co.SemesterId = @semesterId ${offeringCampusPredicate}
        GROUP BY co.CourseId, co.OfferingId
     )
     SELECT c.CourseId, c.CourseCode, c.CourseName, c.CreditHours,
            ISNULL(cc.CohortOnPlan, 0) AS CohortOnPlan,
            ISNULL(rc.Repeaters, 0) AS Repeaters,
            CASE WHEN ISNULL(cc.CohortOnPlan, 0) = 0 THEN ROUND(ISNULL(ha.AvgPastEnrollment, 0), 0) ELSE 0 END AS ElectiveHistoricalAvg,
            ISNULL(cc.CohortOnPlan, 0) + ISNULL(rc.Repeaters, 0)
              + CASE WHEN ISNULL(cc.CohortOnPlan, 0) = 0 THEN ROUND(ISNULL(ha.AvgPastEnrollment, 0), 0) ELSE 0 END AS ExpectedDemand,
            pc.PlannedCapacity, pc.CurrentEnrolled, pc.OfferingId
       FROM CourseUniverse cu
       JOIN dbo.Course c ON c.CourseId = cu.CourseId
       LEFT JOIN CohortCounts cc ON cc.CourseId = cu.CourseId
       LEFT JOIN RepeaterCounts rc ON rc.CourseId = cu.CourseId
       LEFT JOIN HistoricalAvg ha ON ha.CourseId = cu.CourseId
       LEFT JOIN PlannedCapacity pc ON pc.CourseId = cu.CourseId
      ORDER BY c.CourseCode`,
    params
  );
  return r.recordset;
}

export default {
  getWindow,
  setWindow,
  listIntents,
  addIntent,
  removeIntent,
  getEligibleCourses,
  getDemandForecast,
};
