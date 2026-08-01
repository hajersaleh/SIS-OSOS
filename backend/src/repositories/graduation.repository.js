/**
 * @file repositories/graduation.repository.js
 * @description Data-access layer for Graduation Management. All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLE (09_Graduation.sql): GraduationApplication.
 * EXTERNAL DEPENDENCIES (read-only here): dbo.Student, dbo.Program, dbo.Semester,
 * dbo.StudentHold (PreventGraduation flag).
 */

import { query, sql } from '../infra/db.js';

const APPLICATION_COLUMNS = `
  a.ApplicationId, a.ApplicationNumber, a.StudentId, a.ProgramId, a.SemesterId, a.Status,
  a.ApplicationDate, a.CumulativeGPASnapshot, a.CreditHoursSnapshot, a.EligibilityNotes,
  a.ReviewedBy, a.ReviewedDate, a.RejectionReason, a.ApprovedDate, a.ConferredDate,
  a.DegreeAwarded, a.Honors, a.CertificateNumber, a.WorkflowInstanceId,
  a.CreatedBy, a.CreatedDate, a.ModifiedBy, a.ModifiedDate`;

/** The student's currently active (non-terminal-rejected) application, if any. */
export async function findActiveApplication(studentId) {
  const r = await query(
    `SELECT ${APPLICATION_COLUMNS}
       FROM dbo.GraduationApplication a
      WHERE a.StudentId = @studentId AND a.IsActive = 1 AND a.Status <> N'Rejected'`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset[0] ?? null;
}

export async function findById(applicationId) {
  const r = await query(
    `SELECT ${APPLICATION_COLUMNS},
            st.StudentNumber, st.FullName, p.ProgramName, p.ProgramCode, sem.SemesterName
       FROM dbo.GraduationApplication a
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.Program p  ON p.ProgramId = a.ProgramId
       JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
      WHERE a.ApplicationId = @id AND a.IsActive = 1`,
    { id: { type: sql.Int, value: applicationId } }
  );
  return r.recordset[0] ?? null;
}

export async function findByStudentId(studentId) {
  const r = await query(
    `SELECT ${APPLICATION_COLUMNS}, p.ProgramName, p.ProgramCode, sem.SemesterName
       FROM dbo.GraduationApplication a
       JOIN dbo.Program p  ON p.ProgramId = a.ProgramId
       JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
      WHERE a.StudentId = @studentId AND a.IsActive = 1
      ORDER BY a.ApplicationDate DESC`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset;
}

/**
 * List applications for staff review (queue), optionally filtered by status/semester.
 */
export async function listApplications({ status, semesterId, page, size, offset }) {
  const clauses = ['a.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('a.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  if (semesterId) { clauses.push('a.SemesterId = @semesterId'); params.semesterId = { type: sql.Int, value: semesterId }; }
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.GraduationApplication a ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${APPLICATION_COLUMNS}, st.StudentNumber, st.FullName, p.ProgramName, p.ProgramCode, sem.SemesterName
         FROM dbo.GraduationApplication a
         JOIN dbo.Student st ON st.StudentId = a.StudentId
         JOIN dbo.Program p  ON p.ProgramId = a.ProgramId
         JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
        ${where}
        ORDER BY a.ApplicationDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function createApplication(data) {
  const r = await query(
    `INSERT INTO dbo.GraduationApplication
       (ApplicationNumber, StudentId, ProgramId, SemesterId, Status, ApplicationDate,
        CumulativeGPASnapshot, CreditHoursSnapshot, EligibilityNotes, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.ApplicationId
     VALUES
       (@applicationNumber, @studentId, @programId, @semesterId, N'Submitted', GETUTCDATE(),
        @gpa, @credits, @notes, @createdBy, GETUTCDATE(), 1)`,
    {
      applicationNumber: { type: sql.NVarChar(50), value: data.applicationNumber },
      studentId: { type: sql.Int, value: data.studentId },
      programId: { type: sql.Int, value: data.programId },
      semesterId: { type: sql.Int, value: data.semesterId },
      gpa: { type: sql.Decimal(4, 2), value: data.cumulativeGPASnapshot ?? null },
      credits: { type: sql.Int, value: data.creditHoursSnapshot ?? null },
      notes: { type: sql.NVarChar(1000), value: data.eligibilityNotes ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findById(r.recordset[0].ApplicationId);
}

/** Submitted/UnderReview -> Approved|Rejected. */
export async function reviewApplication(applicationId, status, by, rejectionReason) {
  await query(
    `UPDATE dbo.GraduationApplication
        SET Status = @status,
            ReviewedBy = @by, ReviewedDate = GETUTCDATE(),
            ApprovedDate = CASE WHEN @status = N'Approved' THEN GETUTCDATE() ELSE ApprovedDate END,
            RejectionReason = @reason,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE ApplicationId = @id AND IsActive = 1`,
    {
      id: { type: sql.Int, value: applicationId },
      status: { type: sql.NVarChar(20), value: status },
      by: { type: sql.NVarChar(100), value: by },
      reason: { type: sql.NVarChar(500), value: rejectionReason ?? null },
    }
  );
  return findById(applicationId);
}

/** Approved -> Conferred: stamps the degree/honors/certificate and marks the student Graduated. */
export async function conferApplication(applicationId, data, by) {
  await query(
    `UPDATE dbo.GraduationApplication
        SET Status = N'Conferred', ConferredDate = GETUTCDATE(),
            DegreeAwarded = @degreeAwarded, Honors = @honors, CertificateNumber = @certificateNumber,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE ApplicationId = @id AND IsActive = 1`,
    {
      id: { type: sql.Int, value: applicationId },
      degreeAwarded: { type: sql.NVarChar(200), value: data.degreeAwarded },
      honors: { type: sql.NVarChar(50), value: data.honors ?? null },
      certificateNumber: { type: sql.NVarChar(50), value: data.certificateNumber },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findById(applicationId);
}

/** Marks the underlying Student record Graduated (called on conferral). */
export async function markStudentGraduated(studentId, by) {
  await query(
    `UPDATE dbo.Student
        SET CurrentStatus = N'Graduated', ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE StudentId = @studentId`,
    { studentId: { type: sql.Int, value: studentId }, by: { type: sql.NVarChar(100), value: by } }
  );
}

/** Eligibility inputs: student profile fields + program thresholds + blocking holds. */
export async function getEligibilityInputs(studentId) {
  const studentRes = await query(
    `SELECT s.StudentId, s.ProgramId, s.CumulativeGPA, s.TotalCreditHoursEarned, s.CurrentStatus
       FROM dbo.Student s WHERE s.StudentId = @studentId AND s.IsActive = 1`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  const student = studentRes.recordset[0];
  if (!student) return null;

  const programRes = await query(
    `SELECT ProgramId, ProgramName, CreditHoursRequired, MinGPA FROM dbo.Program WHERE ProgramId = @programId`,
    { programId: { type: sql.Int, value: student.ProgramId } }
  );
  const holdsRes = await query(
    `SELECT HoldId, HoldType, HoldDescription FROM dbo.StudentHold
      WHERE StudentId = @studentId AND IsActive = 1 AND ReleasedDate IS NULL AND PreventGraduation = 1`,
    { studentId: { type: sql.Int, value: studentId } }
  );

  return { student, program: programRes.recordset[0] ?? null, blockingHolds: holdsRes.recordset };
}

/**
 * Unresolved 'Incomplete' grades (W8-3): FinalGrade = 'I' is the marker this
 * app already uses (Schema/35_GradeIncompleteDeadline.sql, WP-3.6's
 * auto-expiry job) — still 'I' here means it has neither been finished nor
 * auto-expired to a failing grade yet.
 */
export async function getOpenIncompletes(studentId) {
  const r = await query(
    `SELECT sce.EnrollmentId, sce.IncompleteDeadline, c.CourseCode, c.CourseName
       FROM dbo.StudentCourseEnrollment sce
       JOIN dbo.CourseSection cs ON cs.SectionId = sce.CourseSectionId
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      WHERE sce.StudentId = @studentId AND sce.IsActive = 1 AND sce.FinalGrade = N'I'`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset;
}

const CLEARANCE_TYPES = Object.freeze(['Library', 'Finance', 'Department', 'Hostel']);

/** Auto-create the fixed set of Pending clearance rows for a newly-submitted application (idempotent). */
export async function ensureClearances(applicationId, createdBy) {
  for (const clearanceType of CLEARANCE_TYPES) {
    // eslint-disable-next-line no-await-in-loop
    await query(
      `IF NOT EXISTS (SELECT 1 FROM dbo.GraduationClearance WHERE ApplicationId = @appId AND ClearanceType = @type)
         INSERT INTO dbo.GraduationClearance (ApplicationId, ClearanceType, Status, CreatedBy, CreatedDate, IsActive)
         VALUES (@appId, @type, N'Pending', @createdBy, GETUTCDATE(), 1)`,
      {
        appId: { type: sql.Int, value: applicationId },
        type: { type: sql.NVarChar(20), value: clearanceType },
        createdBy: { type: sql.NVarChar(100), value: createdBy },
      }
    );
  }
}

export async function listClearances(applicationId) {
  const r = await query(
    `SELECT ClearanceId, ApplicationId, ClearanceType, Status, Notes, ClearedBy, ClearedDate
       FROM dbo.GraduationClearance WHERE ApplicationId = @appId AND IsActive = 1
      ORDER BY ClearanceType`,
    { appId: { type: sql.Int, value: applicationId } }
  );
  return r.recordset;
}

export async function findClearanceById(clearanceId) {
  const r = await query(
    `SELECT ClearanceId, ApplicationId, ClearanceType, Status FROM dbo.GraduationClearance WHERE ClearanceId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: clearanceId } }
  );
  return r.recordset[0] ?? null;
}

export async function updateClearanceStatus(clearanceId, status, notes, by) {
  await query(
    `UPDATE dbo.GraduationClearance
        SET Status = @status, Notes = @notes,
            ClearedBy = CASE WHEN @status = N'Cleared' THEN @by ELSE ClearedBy END,
            ClearedDate = CASE WHEN @status = N'Cleared' THEN GETUTCDATE() ELSE ClearedDate END,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE ClearanceId = @id`,
    {
      id: { type: sql.Int, value: clearanceId },
      status: { type: sql.NVarChar(20), value: status },
      notes: { type: sql.NVarChar(500), value: notes ?? null },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
}

export async function allClearancesCleared(applicationId) {
  const r = await query(
    `SELECT COUNT(*) AS NotCleared FROM dbo.GraduationClearance
      WHERE ApplicationId = @appId AND IsActive = 1 AND Status <> N'Cleared'`,
    { appId: { type: sql.Int, value: applicationId } }
  );
  return r.recordset[0].NotCleared === 0;
}

export default {
  findActiveApplication,
  findById,
  findByStudentId,
  listApplications,
  createApplication,
  reviewApplication,
  conferApplication,
  markStudentGraduated,
  getEligibilityInputs,
  getOpenIncompletes,
  ensureClearances,
  listClearances,
  findClearanceById,
  updateClearanceStatus,
  allClearancesCleared,
};
