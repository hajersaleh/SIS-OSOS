/**
 * @file repositories/credit-transfer.repository.js
 * @description Data-access layer for Credit Transfer Management. All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLE (12_CreditTransfer.sql): CreditTransferRequest.
 */

import { query, sql } from '../infra/db.js';

const SELECT_COLUMNS = `
  r.RequestId, r.RequestNumber, r.StudentId, r.SourceInstitution, r.SourceCourseCode,
  r.SourceCourseName, r.SourceCredits, r.SourceGrade, r.TargetCourseId, r.EquivalentCredits,
  r.Status, r.SubmittedDate, r.ReviewedBy, r.ReviewedDate, r.RejectionReason, r.Notes,
  st.StudentNumber, st.FullName AS StudentName,
  c.CourseCode AS TargetCourseCode, c.CourseName AS TargetCourseName`;

const FROM_JOINS = `
   FROM dbo.CreditTransferRequest r
   JOIN dbo.Student st ON st.StudentId = r.StudentId
   LEFT JOIN dbo.Course c ON c.CourseId = r.TargetCourseId`;

export async function listRequests({ studentId, status, page = 1, size = 20 }) {
  const clauses = ['r.IsActive = 1'];
  const params = { offset: { type: sql.Int, value: (page - 1) * size }, size: { type: sql.Int, value: size } };
  if (studentId) { clauses.push('r.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (status) { clauses.push('r.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  const where = clauses.join(' AND ');

  const [rows, count] = await Promise.all([
    query(
      `SELECT ${SELECT_COLUMNS} ${FROM_JOINS}
        WHERE ${where}
        ORDER BY r.RequestId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total ${FROM_JOINS} WHERE ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total, page, size };
}

export async function findById(requestId) {
  const r = await query(
    `SELECT ${SELECT_COLUMNS} ${FROM_JOINS} WHERE r.RequestId = @id AND r.IsActive = 1`,
    { id: { type: sql.Int, value: requestId } }
  );
  return r.recordset[0] ?? null;
}

export async function createRequest(data) {
  const r = await query(
    `INSERT INTO dbo.CreditTransferRequest
       (RequestNumber, StudentId, SourceInstitution, SourceCourseCode, SourceCourseName,
        SourceCredits, SourceGrade, TargetCourseId, Status, SubmittedDate, Notes, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.RequestId
     VALUES
       (@requestNumber, @studentId, @sourceInstitution, @sourceCourseCode, @sourceCourseName,
        @sourceCredits, @sourceGrade, @targetCourseId, N'Submitted', GETUTCDATE(), @notes, @createdBy, GETUTCDATE(), 1)`,
    {
      requestNumber: { type: sql.NVarChar(50), value: data.requestNumber },
      studentId: { type: sql.Int, value: data.studentId },
      sourceInstitution: { type: sql.NVarChar(200), value: data.sourceInstitution },
      sourceCourseCode: { type: sql.NVarChar(50), value: data.sourceCourseCode },
      sourceCourseName: { type: sql.NVarChar(200), value: data.sourceCourseName },
      sourceCredits: { type: sql.Decimal(5, 2), value: data.sourceCredits },
      sourceGrade: { type: sql.NVarChar(10), value: data.sourceGrade ?? null },
      targetCourseId: { type: sql.Int, value: data.targetCourseId ?? null },
      notes: { type: sql.NVarChar(1000), value: data.notes ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findById(r.recordset[0].RequestId);
}

export async function decideRequest(requestId, { status, equivalentCredits, targetCourseId, rejectionReason, reviewedBy }) {
  await query(
    `UPDATE dbo.CreditTransferRequest
        SET Status = @status,
            EquivalentCredits = COALESCE(@equivalentCredits, EquivalentCredits),
            TargetCourseId = COALESCE(@targetCourseId, TargetCourseId),
            RejectionReason = @rejectionReason,
            ReviewedBy = @reviewedBy,
            ReviewedDate = GETUTCDATE(),
            ModifiedBy = @reviewedBy,
            ModifiedDate = GETUTCDATE()
      WHERE RequestId = @id AND IsActive = 1`,
    {
      id: { type: sql.Int, value: requestId },
      status: { type: sql.NVarChar(20), value: status },
      equivalentCredits: { type: sql.Decimal(5, 2), value: equivalentCredits ?? null },
      targetCourseId: { type: sql.Int, value: targetCourseId ?? null },
      rejectionReason: { type: sql.NVarChar(500), value: rejectionReason ?? null },
      reviewedBy: { type: sql.NVarChar(100), value: reviewedBy },
    }
  );
  return findById(requestId);
}

export async function addCreditsToStudent(studentId, credits) {
  await query(
    `UPDATE dbo.Student SET TotalCreditHoursEarned = TotalCreditHoursEarned + @credits WHERE StudentId = @studentId`,
    { studentId: { type: sql.Int, value: studentId }, credits: { type: sql.Decimal(5, 2), value: credits } }
  );
}

export default {
  listRequests,
  findById,
  createRequest,
  decideRequest,
  addCreditsToStudent,
};
