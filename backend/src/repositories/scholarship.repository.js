/**
 * @file repositories/scholarship.repository.js
 * @description Data-access layer for Scholarship Management. All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLES (10_Scholarship.sql): Scholarship, StudentScholarship.
 * EXTERNAL DEPENDENCIES (read-only here): dbo.Student, dbo.Program, dbo.Semester.
 */

import { query, sql } from '../infra/db.js';

const SCHOLARSHIP_COLUMNS = `
  s.ScholarshipId, s.ScholarshipCode, s.ScholarshipName, s.FundingSource, s.CoverageType,
  s.CoveragePercent, s.CoverageAmount, s.MaxRecipients, s.MinGPARequired, s.ProgramId,
  s.IsRecurring, s.Status, s.CreatedBy, s.CreatedDate, s.ModifiedBy, s.ModifiedDate`;

const AWARD_COLUMNS = `
  a.StudentScholarshipId, a.StudentId, a.ScholarshipId, a.SemesterId, a.Status,
  a.AwardedAmount, a.AwardedDate, a.TerminatedDate, a.TerminationReason,
  a.CreatedBy, a.CreatedDate, a.ModifiedBy, a.ModifiedDate`;

export async function listScholarships({ status, search, page, size, offset }) {
  const clauses = ['s.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('s.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  if (search) {
    clauses.push('(s.ScholarshipName LIKE @search OR s.ScholarshipCode LIKE @search)');
    params.search = { type: sql.NVarChar(200), value: `%${search}%` };
  }
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.Scholarship s ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${SCHOLARSHIP_COLUMNS}, p.ProgramName,
              (SELECT COUNT(*) FROM dbo.StudentScholarship ss
                 WHERE ss.ScholarshipId = s.ScholarshipId AND ss.Status IN (N'Awarded', N'Active') AND ss.IsActive = 1) AS ActiveAwardCount
         FROM dbo.Scholarship s
         LEFT JOIN dbo.Program p ON p.ProgramId = s.ProgramId
        ${where}
        ORDER BY s.ScholarshipName
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function findById(scholarshipId) {
  const r = await query(
    `SELECT ${SCHOLARSHIP_COLUMNS}, p.ProgramName,
            (SELECT COUNT(*) FROM dbo.StudentScholarship ss
               WHERE ss.ScholarshipId = s.ScholarshipId AND ss.Status IN (N'Awarded', N'Active') AND ss.IsActive = 1) AS ActiveAwardCount
       FROM dbo.Scholarship s
       LEFT JOIN dbo.Program p ON p.ProgramId = s.ProgramId
      WHERE s.ScholarshipId = @id AND s.IsActive = 1`,
    { id: { type: sql.Int, value: scholarshipId } }
  );
  return r.recordset[0] ?? null;
}

export async function createScholarship(data) {
  const r = await query(
    `INSERT INTO dbo.Scholarship
       (ScholarshipCode, ScholarshipName, FundingSource, CoverageType, CoveragePercent, CoverageAmount,
        MaxRecipients, MinGPARequired, ProgramId, IsRecurring, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.ScholarshipId
     VALUES
       (@code, @name, @fundingSource, @coverageType, @coveragePercent, @coverageAmount,
        @maxRecipients, @minGPARequired, @programId, @isRecurring, N'Active', @createdBy, GETUTCDATE(), 1)`,
    {
      code: { type: sql.NVarChar(20), value: data.scholarshipCode },
      name: { type: sql.NVarChar(200), value: data.scholarshipName },
      fundingSource: { type: sql.NVarChar(20), value: data.fundingSource },
      coverageType: { type: sql.NVarChar(20), value: data.coverageType },
      coveragePercent: { type: sql.Decimal(5, 2), value: data.coveragePercent ?? null },
      coverageAmount: { type: sql.Decimal(18, 2), value: data.coverageAmount ?? null },
      maxRecipients: { type: sql.Int, value: data.maxRecipients ?? null },
      minGPARequired: { type: sql.Decimal(4, 2), value: data.minGPARequired ?? null },
      programId: { type: sql.Int, value: data.programId ?? null },
      isRecurring: { type: sql.Bit, value: data.isRecurring ? 1 : 0 },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findById(r.recordset[0].ScholarshipId);
}

export async function updateScholarshipStatus(scholarshipId, status, by) {
  await query(
    `UPDATE dbo.Scholarship
        SET Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE ScholarshipId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: scholarshipId }, status: { type: sql.NVarChar(20), value: status }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findById(scholarshipId);
}

export async function getActiveAwardCount(scholarshipId) {
  const r = await query(
    `SELECT COUNT(*) AS Cnt FROM dbo.StudentScholarship
      WHERE ScholarshipId = @id AND Status IN (N'Awarded', N'Active') AND IsActive = 1`,
    { id: { type: sql.Int, value: scholarshipId } }
  );
  return r.recordset[0].Cnt;
}

export async function findExistingAward(studentId, scholarshipId, semesterId) {
  const r = await query(
    `SELECT ${AWARD_COLUMNS} FROM dbo.StudentScholarship a
      WHERE a.StudentId = @studentId AND a.ScholarshipId = @scholarshipId AND a.SemesterId = @semesterId AND a.IsActive = 1`,
    {
      studentId: { type: sql.Int, value: studentId },
      scholarshipId: { type: sql.Int, value: scholarshipId },
      semesterId: { type: sql.Int, value: semesterId },
    }
  );
  return r.recordset[0] ?? null;
}

export async function awardScholarship(data) {
  const r = await query(
    `INSERT INTO dbo.StudentScholarship
       (StudentId, ScholarshipId, SemesterId, Status, AwardedAmount, AwardedDate, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.StudentScholarshipId
     VALUES
       (@studentId, @scholarshipId, @semesterId, N'Awarded', @awardedAmount, GETUTCDATE(), @createdBy, GETUTCDATE(), 1)`,
    {
      studentId: { type: sql.Int, value: data.studentId },
      scholarshipId: { type: sql.Int, value: data.scholarshipId },
      semesterId: { type: sql.Int, value: data.semesterId },
      awardedAmount: { type: sql.Decimal(18, 2), value: data.awardedAmount ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findAwardById(r.recordset[0].StudentScholarshipId);
}

export async function findAwardById(studentScholarshipId) {
  const r = await query(
    `SELECT ${AWARD_COLUMNS}, sc.ScholarshipCode, sc.ScholarshipName, sc.CoverageType,
            sc.CoveragePercent, sc.CoverageAmount, st.StudentNumber, st.FullName, sem.SemesterName
       FROM dbo.StudentScholarship a
       JOIN dbo.Scholarship sc ON sc.ScholarshipId = a.ScholarshipId
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
      WHERE a.StudentScholarshipId = @id AND a.IsActive = 1`,
    { id: { type: sql.Int, value: studentScholarshipId } }
  );
  return r.recordset[0] ?? null;
}

export async function getStudentAwards(studentId) {
  const r = await query(
    `SELECT ${AWARD_COLUMNS}, sc.ScholarshipCode, sc.ScholarshipName, sc.CoverageType,
            sc.CoveragePercent, sc.CoverageAmount, sem.SemesterName
       FROM dbo.StudentScholarship a
       JOIN dbo.Scholarship sc ON sc.ScholarshipId = a.ScholarshipId
       JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
      WHERE a.StudentId = @studentId AND a.IsActive = 1
      ORDER BY a.AwardedDate DESC`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset;
}

export async function getScholarshipAwards(scholarshipId) {
  const r = await query(
    `SELECT ${AWARD_COLUMNS}, st.StudentNumber, st.FullName, sem.SemesterName
       FROM dbo.StudentScholarship a
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.Semester sem ON sem.SemesterId = a.SemesterId
      WHERE a.ScholarshipId = @scholarshipId AND a.IsActive = 1
      ORDER BY a.AwardedDate DESC`,
    { scholarshipId: { type: sql.Int, value: scholarshipId } }
  );
  return r.recordset;
}

export async function terminateAward(studentScholarshipId, reason, by) {
  await query(
    `UPDATE dbo.StudentScholarship
        SET Status = N'Terminated', TerminatedDate = GETUTCDATE(), TerminationReason = @reason,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE StudentScholarshipId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: studentScholarshipId }, reason: { type: sql.NVarChar(500), value: reason ?? null }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findAwardById(studentScholarshipId);
}

/** Student profile fields needed for scholarship eligibility (GPA gate). */
export async function getStudentEligibilityInputs(studentId) {
  const r = await query(
    `SELECT StudentId, ProgramId, CumulativeGPA FROM dbo.Student WHERE StudentId = @studentId AND IsActive = 1`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset[0] ?? null;
}

export default {
  listScholarships,
  findById,
  createScholarship,
  updateScholarshipStatus,
  getActiveAwardCount,
  findExistingAward,
  awardScholarship,
  findAwardById,
  getStudentAwards,
  getScholarshipAwards,
  terminateAward,
  getStudentEligibilityInputs,
};
