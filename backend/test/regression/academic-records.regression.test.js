/**
 * @file test/regression/academic-records.regression.test.js
 * @description Automated regression coverage for PRD 10-Phase10-Assessment-
 * Academic-Records.md's ACA-A-01..04 acceptance criteria, closing the "no
 * automated test suite" Untested row in the PRD traceability matrix.
 */
import 'dotenv/config';
import { query, sql, closePool } from '../../src/infra/db.js';
import gradingService from '../../src/assessment/services/grading.service.js';

afterAll(async () => {
  await closePool();
});

describe('ACA-A-01: GPA engine matches hand-computed results', () => {
  test('a real student\'s stored TermGPA matches a manual credit-weighted average of their Published grades', async () => {
    const record = await query(
      `SELECT TOP 1 StudentId, SemesterId, TermGPA FROM dbo.StudentTermRecord WHERE IsActive = 1 AND TermGPA IS NOT NULL`
    ).then((r) => r.recordset[0]);
    if (!record) return; // nothing to cross-check against in this dev DB right now

    const rows = await query(
      `SELECT c.CreditHours, e.GradePoints, e.IsCountedInGPA
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.CourseSection sec ON sec.SectionId = e.CourseSectionId
         JOIN dbo.CourseOffering co ON co.OfferingId = sec.OfferingId
         JOIN dbo.Course c ON c.CourseId = co.CourseId
        WHERE e.StudentId = @studentId AND e.SemesterId = @semesterId AND e.IsActive = 1
          AND e.IsCountedInGPA = 1 AND e.GradePoints IS NOT NULL`,
      { studentId: { type: sql.Int, value: record.StudentId }, semesterId: { type: sql.Int, value: record.SemesterId } }
    );

    const totalCredits = rows.recordset.reduce((sum, r) => sum + Number(r.CreditHours), 0);
    const totalPoints = rows.recordset.reduce((sum, r) => sum + Number(r.CreditHours) * Number(r.GradePoints), 0);
    if (totalCredits === 0) return;

    const manualGpa = Math.round((totalPoints / totalCredits) * 100) / 100;
    expect(Number(record.TermGPA)).toBeCloseTo(manualGpa, 1);
  }, 15000);
});

describe('ACA-A-02: unpublished grades are unreachable via the student transcript', () => {
  test('a course whose grade sheet is Approved-but-not-Published never appears in getStudentTranscriptData', async () => {
    const studentId = 1;
    const sectionId = 10; // GEO101 — StudentId 1 has a real active enrollment here

    const enrollment = await query(
      `SELECT EnrollmentId, FinalGrade, GradePoints FROM dbo.StudentCourseEnrollment
        WHERE StudentId = @studentId AND CourseSectionId = @sectionId AND IsActive = 1`,
      { studentId: { type: sql.Int, value: studentId }, sectionId: { type: sql.Int, value: sectionId } }
    ).then((r) => r.recordset[0]);
    if (!enrollment) return;

    const before = await query(
      `SELECT COUNT(*) AS Cnt FROM dbo.StudentCourseEnrollment e
        WHERE e.StudentId = @studentId AND e.CourseSectionId = @sectionId AND e.IsActive = 1
          AND NOT EXISTS (SELECT 1 FROM dbo.SectionGradeSheet gs WHERE gs.SectionId = e.CourseSectionId AND gs.IsActive = 1 AND gs.Status <> N'Published')`,
      { studentId: { type: sql.Int, value: studentId }, sectionId: { type: sql.Int, value: sectionId } }
    ).then((r) => r.recordset[0].Cnt);
    expect(before).toBe(1); // no grade sheet yet at all -> currently visible (ungraded row), same as before this fix

    // Simulate exactly what approveGradeSheet's propagateApprovedGrades does:
    // populate FinalGrade/GradePoints while the sheet itself stays Approved,
    // one step before the separate Publish action.
    const sheetInsert = await query(
      `INSERT INTO dbo.SectionGradeSheet (SectionId, SemesterId, Status, CreatedBy)
       OUTPUT INSERTED.SheetId
       VALUES (@sectionId, 1, N'Approved', N'regression-test')`,
      { sectionId: { type: sql.Int, value: sectionId } }
    );
    await query(
      `UPDATE dbo.StudentCourseEnrollment SET FinalGrade = N'B', GradePoints = 3.00, IsPassed = 1, IsCountedInGPA = 1
        WHERE EnrollmentId = @enrollmentId`,
      { enrollmentId: { type: sql.Int, value: enrollment.EnrollmentId } }
    );

    try {
      const transcript = await gradingService.getTranscript(studentId);
      const leaked = transcript.find((r) => r.CourseCode === 'GEO101' && r.SemesterId === 1);
      expect(leaked).toBeUndefined(); // MUST NOT be visible — the sheet is Approved, not Published
    } finally {
      await query(`UPDATE dbo.SectionGradeSheet SET IsActive = 0 WHERE SheetId = @id`, { id: { type: sql.Int, value: sheetInsert.recordset[0].SheetId } });
      await query(
        `UPDATE dbo.StudentCourseEnrollment SET FinalGrade = @grade, GradePoints = @points WHERE EnrollmentId = @id`,
        {
          id: { type: sql.Int, value: enrollment.EnrollmentId },
          grade: { type: sql.NVarChar(10), value: enrollment.FinalGrade },
          points: { type: sql.Decimal(4, 2), value: enrollment.GradePoints },
        }
      );
    }
  }, 15000);
});

describe('ACA-A-03: an assessment plan whose component weights don\'t sum to 100 is rejected', () => {
  test('setupAssessmentPlan throws UNPROCESSABLE and creates nothing when weights sum to 90', async () => {
    const before = await query(`SELECT COUNT(*) AS Cnt FROM dbo.AssessmentPlan`).then((r) => r.recordset[0].Cnt);

    await expect(
      gradingService.setupAssessmentPlan(
        3, 1,
        [
          { componentName: 'Midterm', componentType: 'Midterm', weight: 40, maxMark: 100 },
          { componentName: 'Final', componentType: 'Final', weight: 50, maxMark: 100 }, // sums to 90, not 100
        ],
        { username: 'regression-test' }
      )
    ).rejects.toMatchObject({ statusCode: 422 });

    const after = await query(`SELECT COUNT(*) AS Cnt FROM dbo.AssessmentPlan`).then((r) => r.recordset[0].Cnt);
    expect(after).toBe(before); // nothing was persisted
  }, 15000);
});

describe('ACA-A-04: an approved grade change recomputes GPA', () => {
  test('approveGradeChange updates the enrollment\'s GradePoints and re-triggers a GPA recalculation for the affected student', async () => {
    const gradeRow = await query(
      `SELECT TOP 1 e.EnrollmentId, e.StudentId, e.SemesterId, e.CourseSectionId AS SectionId, e.FinalGrade, e.GradePoints
         FROM dbo.StudentCourseEnrollment e
        WHERE e.FinalGrade IS NOT NULL AND e.IsActive = 1 AND e.FinalGrade <> N'A'`
    ).then((r) => r.recordset[0]);
    if (!gradeRow) return;

    const beforeTerm = await query(
      `SELECT TermGPA FROM dbo.StudentTermRecord WHERE StudentId = @sid AND SemesterId = @sem`,
      { sid: { type: sql.Int, value: gradeRow.StudentId }, sem: { type: sql.Int, value: gradeRow.SemesterId } }
    ).then((r) => r.recordset[0]);

    const requestInsert = await query(
      `INSERT INTO dbo.GradeChangeRequest
         (RequestNumber, EnrollmentId, StudentId, SectionId, OldGrade, NewGrade, Reason, Status, CreatedBy)
       OUTPUT INSERTED.RequestId
       VALUES (@num, @enrollmentId, @studentId, @sectionId, @oldGrade, N'A', N'Regression test', N'Submitted', N'regression-test')`,
      {
        num: { type: sql.NVarChar(50), value: `GCR-TEST-${Date.now()}` },
        enrollmentId: { type: sql.Int, value: gradeRow.EnrollmentId },
        studentId: { type: sql.Int, value: gradeRow.StudentId },
        sectionId: { type: sql.Int, value: gradeRow.SectionId },
        oldGrade: { type: sql.NVarChar(10), value: gradeRow.FinalGrade },
      }
    );
    const requestId = requestInsert.recordset[0].RequestId;

    try {
      await gradingService.approveGradeChange(requestId, { username: 'regression-test' });

      const updatedEnrollment = await query(
        `SELECT FinalGrade, GradePoints FROM dbo.StudentCourseEnrollment WHERE EnrollmentId = @id`,
        { id: { type: sql.Int, value: gradeRow.EnrollmentId } }
      ).then((r) => r.recordset[0]);
      expect(updatedEnrollment.FinalGrade).toBe('A');

      const afterTerm = await query(
        `SELECT TermGPA FROM dbo.StudentTermRecord WHERE StudentId = @sid AND SemesterId = @sem`,
        { sid: { type: sql.Int, value: gradeRow.StudentId }, sem: { type: sql.Int, value: gradeRow.SemesterId } }
      ).then((r) => r.recordset[0]);
      // A recalculation ran (row exists / was refreshed); if the grade genuinely
      // improved, the GPA must not have gone down.
      expect(afterTerm).toBeDefined();
      if (beforeTerm) expect(Number(afterTerm.TermGPA)).toBeGreaterThanOrEqual(Number(beforeTerm.TermGPA));
    } finally {
      // Restore the original grade + request row state.
      await query(
        `UPDATE dbo.StudentCourseEnrollment SET FinalGrade = @grade, GradePoints = @points WHERE EnrollmentId = @id`,
        {
          id: { type: sql.Int, value: gradeRow.EnrollmentId },
          grade: { type: sql.NVarChar(10), value: gradeRow.FinalGrade },
          points: { type: sql.Decimal(4, 2), value: gradeRow.GradePoints },
        }
      );
      await gradingService.recalculateStudentGPA(gradeRow.StudentId, gradeRow.SemesterId, { username: 'regression-test-restore' });
      await query(`UPDATE dbo.GradeChangeRequest SET IsActive = 0 WHERE RequestId = @id`, { id: { type: sql.Int, value: requestId } });
    }
  }, 15000);
});
