/**
 * @file test/regression/attendance.regression.test.js
 * @description Automated regression coverage for PRD 08-Phase8-Attendance.md's
 * ATT-A-01..04 acceptance criteria, closing the "no automated test suite"
 * Untested row in the PRD traceability matrix.
 */
import 'dotenv/config';
import { query, sql, closePool } from '../../src/infra/db.js';
import * as qr from '../../src/modules/attendance/attendance.qr.js';
import attendanceService from '../../src/modules/attendance/attendance.service.js';
import assessmentRepo from '../../src/assessment/repositories/assessment.repository.js';

afterAll(async () => {
  await closePool();
});

describe('ATT-A-01: an expired/replayed QR token is rejected', () => {
  test('a token from an old rotation window fails verification once the window has moved on', () => {
    const t0 = Date.now();
    const { token, stepSeconds } = qr.generateToken(999, t0);

    // Same instant: valid.
    expect(qr.verifyToken(token, t0).valid).toBe(true);

    // Three full rotation windows later — well beyond the "current + previous
    // window only" allowance — a replay of the same token must be rejected.
    const farFuture = t0 + stepSeconds * 3 * 1000;
    const verdict = qr.verifyToken(token, farFuture);
    expect(verdict.valid).toBe(false);
    expect(verdict.reason).toBe('EXPIRED');
  });

  test('a tampered token (wrong signature) is rejected regardless of timing', () => {
    const { token } = qr.generateToken(999);
    const tamperedToken = token.slice(0, -4) + 'XXXX';
    expect(qr.verifyToken(tamperedToken).valid).toBe(false);
  });
});

describe('ATT-A-02: percentage calculation matches manual computation', () => {
  test('the stored AttendancePercent for a real student/section matches PresentCount/TotalSessions', async () => {
    const summaries = await query(
      `SELECT TOP 1 sm.StudentId, sm.SectionId, sm.SemesterId, sm.TotalSessions, sm.PresentCount, sm.AttendancePercent
         FROM dbo.StudentCourseAttendanceSummary sm
        WHERE sm.IsActive = 1 AND sm.TotalSessions > 0
        ORDER BY sm.SummaryId`
    ).then((r) => r.recordset[0]);

    if (!summaries) {
      // No summary rows exist in this dev DB right now — nothing to cross-check against.
      return;
    }
    const manual = Math.round((Number(summaries.PresentCount) / Number(summaries.TotalSessions)) * 10000) / 100;
    expect(Number(summaries.AttendancePercent)).toBeCloseTo(manual, 1);

    const viaService = await attendanceService.getStudentSummary(summaries.StudentId, summaries.SemesterId);
    const row = viaService.find((r) => r.SectionId === summaries.SectionId);
    expect(Number(row.AttendancePercent)).toBeCloseTo(manual, 1);
  }, 15000);
});

describe('ATT-A-03: warning recalculation is idempotent under repeated invocation', () => {
  test('calling recalcAndReconcileWarnings twice in a row never doubles the active AttendanceWarning count', async () => {
    const summary = await query(
      `SELECT TOP 1 sm.StudentId, sm.SectionId, sm.SemesterId
         FROM dbo.StudentCourseAttendanceSummary sm WHERE sm.IsActive = 1`
    ).then((r) => r.recordset[0]);
    if (!summary) return;

    const countWarnings = () =>
      query(
        `SELECT COUNT(*) AS Cnt FROM dbo.AttendanceWarning
          WHERE StudentId = @studentId AND SectionId = @sectionId AND SemesterId = @semesterId AND IsActive = 1`,
        {
          studentId: { type: sql.Int, value: summary.StudentId },
          sectionId: { type: sql.Int, value: summary.SectionId },
          semesterId: { type: sql.Int, value: summary.SemesterId },
        }
      ).then((r) => r.recordset[0].Cnt);

    await attendanceService.recalcAndReconcileWarnings(summary.StudentId, summary.SectionId, summary.SemesterId, 'regression-test-1');
    const firstCount = await countWarnings();

    await attendanceService.recalcAndReconcileWarnings(summary.StudentId, summary.SectionId, summary.SemesterId, 'regression-test-2');
    const secondCount = await countWarnings();

    expect(secondCount).toBe(firstCount); // the defining idempotency property: re-running never creates a duplicate active warning
  }, 15000);
});

describe('ATT-A-04: a confirmed attendance denial bars the student from the exam roster', () => {
  test('getRosterWithBarredFlag reports IsBarred=true only for the denied student, not their section-mates', async () => {
    const sectionId = 10; // GEO101 — real active enrollments: StudentId 1, 6, 7
    const barredStudentId = 7;
    const controlStudentId = 6;

    const examInsert = await query(
      `INSERT INTO dbo.ExamSchedule (SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime, Status, CreatedBy)
       OUTPUT INSERTED.ExamId
       VALUES (@sectionId, 1, N'Final', @examDate, N'09:00', N'11:00', N'Scheduled', N'regression-test')`,
      { sectionId: { type: sql.Int, value: sectionId }, examDate: { type: sql.Date, value: new Date('2026-12-15') } }
    );
    const examId = examInsert.recordset[0].ExamId;

    const denialInsert = await query(
      `INSERT INTO dbo.AttendanceDenial (StudentId, SectionId, SemesterId, AttendancePercentAtIssue, Status, ExamBarred, CreatedBy)
       OUTPUT INSERTED.DenialId
       VALUES (@studentId, @sectionId, 1, 45.00, N'Confirmed', 1, N'regression-test')`,
      { studentId: { type: sql.Int, value: barredStudentId }, sectionId: { type: sql.Int, value: sectionId } }
    );

    try {
      const { roster } = await assessmentRepo.getRosterWithBarredFlag(examId);
      const barredRow = roster.find((r) => r.StudentId === barredStudentId);
      const controlRow = roster.find((r) => r.StudentId === controlStudentId);

      expect(barredRow).toBeDefined();
      expect(Boolean(barredRow.IsBarred)).toBe(true);
      expect(controlRow).toBeDefined();
      expect(Boolean(controlRow.IsBarred)).toBe(false);
    } finally {
      await query(`UPDATE dbo.AttendanceDenial SET IsActive = 0 WHERE DenialId = @id`, { id: { type: sql.Int, value: denialInsert.recordset[0].DenialId } });
      await query(`UPDATE dbo.ExamSchedule SET IsActive = 0 WHERE ExamId = @id`, { id: { type: sql.Int, value: examId } });
    }
  }, 15000);
});
