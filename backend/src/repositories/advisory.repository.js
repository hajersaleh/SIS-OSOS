/**
 * @file repositories/advisory.repository.js
 * @description Data-access layer for Advisory Management. All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLES (18_Notifications_Advisory_Appointments.sql, section 2):
 *   AdvisoryCommittee, AdvisoryCommitteeMember, StudentAdvisorAssignment,
 *   AdvisingSession, AdvisorRecommendation.
 * OWNED TABLES (33_AdvisoryCommitteeCase.sql — WP-3.2):
 *   CommitteeCase, CommitteeDecision.
 * EXTERNAL DEPENDENCIES (read-only here): dbo.Student, dbo.StaffMember.
 */

import { query, sql } from '../infra/db.js';

/* ------------------------------ Advisor assignment ------------------------------ */

export async function getStudentAdvisors(studentId) {
  const r = await query(
    `SELECT a.AssignmentId, a.StudentId, a.StaffId, a.Role, a.AssignedDate,
            st.StaffNumber, st.FullName, st.Email
       FROM dbo.StudentAdvisorAssignment a
       JOIN dbo.StaffMember st ON st.StaffId = a.StaffId
      WHERE a.StudentId = @studentId AND a.IsActive = 1
      ORDER BY a.Role, a.AssignedDate DESC`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset;
}

export async function findActiveAssignment(studentId, role) {
  const r = await query(
    `SELECT AssignmentId, StudentId, StaffId, Role FROM dbo.StudentAdvisorAssignment
      WHERE StudentId = @studentId AND Role = @role AND IsActive = 1`,
    { studentId: { type: sql.Int, value: studentId }, role: { type: sql.NVarChar(30), value: role } }
  );
  return r.recordset[0] ?? null;
}

export async function endAssignment(assignmentId, by) {
  await query(
    `UPDATE dbo.StudentAdvisorAssignment SET IsActive = 0, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE AssignmentId = @id`,
    { id: { type: sql.Int, value: assignmentId }, by: { type: sql.NVarChar(100), value: by } }
  );
}

export async function assignAdvisor(data) {
  const r = await query(
    `INSERT INTO dbo.StudentAdvisorAssignment (StudentId, StaffId, Role, AssignedDate, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.AssignmentId
     VALUES (@studentId, @staffId, @role, CAST(GETUTCDATE() AS DATE), @createdBy, GETUTCDATE(), 1)`,
    {
      studentId: { type: sql.Int, value: data.studentId },
      staffId: { type: sql.Int, value: data.staffId },
      role: { type: sql.NVarChar(30), value: data.role },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].AssignmentId;
}

/**
 * Active-academic-staff advisor pool with their CURRENT active-advisee count
 * (any role), for load-balanced bulk auto-assignment (W7-4). Sorted
 * ascending by load so the caller can walk the list least-loaded-first.
 */
export async function getAdvisorLoadCounts(departmentId) {
  const r = await query(
    `SELECT st.StaffId, st.FullName, st.DepartmentId,
            COUNT(a.AssignmentId) AS CurrentLoad
       FROM dbo.StaffMember st
       LEFT JOIN dbo.StudentAdvisorAssignment a ON a.StaffId = st.StaffId AND a.IsActive = 1
      WHERE st.IsActive = 1 AND st.StaffType = N'Academic'
        AND (@departmentId IS NULL OR st.DepartmentId = @departmentId)
      GROUP BY st.StaffId, st.FullName, st.DepartmentId
      ORDER BY COUNT(a.AssignmentId) ASC, st.StaffId ASC`,
    { departmentId: { type: sql.Int, value: departmentId ?? null } }
  );
  return r.recordset;
}

export async function getAdvisees(staffId) {
  const r = await query(
    `SELECT a.AssignmentId, a.StudentId, a.Role, a.AssignedDate, s.StudentNumber, s.FullName, s.CumulativeGPA
       FROM dbo.StudentAdvisorAssignment a
       JOIN dbo.Student s ON s.StudentId = a.StudentId
      WHERE a.StaffId = @staffId AND a.IsActive = 1
      ORDER BY s.FullName`,
    { staffId: { type: sql.Int, value: staffId } }
  );
  return r.recordset;
}

/**
 * One row per advisee with the latest value of every existing risk signal in
 * the system (W7-6) — deliberately reads other modules' own tables read-only
 * (AttendanceWarning, StudentStandingHistory, CommitteeCase) rather than
 * inventing a parallel "risk" concept; the advisor sees the same facts those
 * modules already track, just consolidated in one place per advisee.
 */
export async function getRiskDashboard(staffId) {
  const r = await query(
    `SELECT s.StudentId, s.StudentNumber, s.FullName, s.CumulativeGPA, s.CurrentStatus,
            a.Role,
            aw.WarningLevel AS ActiveWarningLevel, aw.AttendancePercent AS ActiveWarningPercent,
            ssh.AcademicStanding AS LatestStanding,
            cc.CaseType AS OpenCaseType, cc.CaseNumber AS OpenCaseNumber,
            ISNULL(rec.UnacknowledgedCount, 0) AS UnacknowledgedCount
       FROM dbo.StudentAdvisorAssignment a
       JOIN dbo.Student s ON s.StudentId = a.StudentId
       OUTER APPLY (
           SELECT TOP 1 w.WarningLevel, w.AttendancePercent
             FROM dbo.AttendanceWarning w
            WHERE w.StudentId = s.StudentId AND w.Status = N'Active' AND w.IsActive = 1
            ORDER BY w.IssuedDate DESC
       ) aw
       OUTER APPLY (
           SELECT TOP 1 h.AcademicStanding
             FROM dbo.StudentStandingHistory h
            WHERE h.StudentId = s.StudentId AND h.IsActive = 1
            ORDER BY h.EvaluationDate DESC
       ) ssh
       OUTER APPLY (
           SELECT TOP 1 c.CaseType, c.CaseNumber
             FROM dbo.CommitteeCase c
            WHERE c.StudentId = s.StudentId AND c.IsActive = 1 AND c.Status IN (N'Open', N'UnderReview')
            ORDER BY c.OpenedDate DESC
       ) cc
       OUTER APPLY (
           SELECT COUNT(*) AS UnacknowledgedCount
             FROM dbo.AdvisorRecommendation r
            WHERE r.StudentId = s.StudentId AND r.IsActive = 1 AND r.AcknowledgedDate IS NULL
       ) rec
      WHERE a.StaffId = @staffId AND a.IsActive = 1
      ORDER BY s.FullName`,
    { staffId: { type: sql.Int, value: staffId } }
  );
  return r.recordset;
}

/* ------------------------------ Advising sessions ------------------------------ */

export async function listSessions({ studentId, staffId }, { includePrivate = false } = {}) {
  const clauses = ['sess.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('sess.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (staffId) { clauses.push('sess.StaffId = @staffId'); params.staffId = { type: sql.Int, value: staffId }; }

  // PrivateNotes is advisor-only (PRD ADV-B-02) — never projected on student self-service reads.
  const privateCol = includePrivate ? ', sess.PrivateNotes' : '';
  const r = await query(
    `SELECT sess.SessionId, sess.StudentId, sess.StaffId, sess.SessionDate, sess.Duration,
            sess.SessionType, sess.Mode, sess.Notes, sess.Recommendations, sess.NextSessionDate,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS AdvisorName${privateCol}
       FROM dbo.AdvisingSession sess
       JOIN dbo.Student st ON st.StudentId = sess.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = sess.StaffId
      WHERE ${clauses.join(' AND ')}
      ORDER BY sess.SessionDate DESC`,
    params
  );
  return r.recordset;
}

export async function findSessionById(sessionId) {
  const r = await query(
    `SELECT sess.SessionId, sess.StudentId, sess.StaffId, sess.SessionDate, sess.Duration,
            sess.SessionType, sess.Mode, sess.Notes, sess.Recommendations, sess.NextSessionDate,
            sess.PrivateNotes,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS AdvisorName
       FROM dbo.AdvisingSession sess
       JOIN dbo.Student st ON st.StudentId = sess.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = sess.StaffId
      WHERE sess.SessionId = @id AND sess.IsActive = 1`,
    { id: { type: sql.Int, value: sessionId } }
  );
  return r.recordset[0] ?? null;
}

export async function createSession(data) {
  const r = await query(
    `INSERT INTO dbo.AdvisingSession
       (StudentId, StaffId, SessionDate, Duration, SessionType, Mode, Notes, Recommendations, PrivateNotes, NextSessionDate, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.SessionId
     VALUES
       (@studentId, @staffId, @sessionDate, @duration, @sessionType, @mode, @notes, @recommendations, @privateNotes, @nextSessionDate, @createdBy, GETUTCDATE(), 1)`,
    {
      studentId: { type: sql.Int, value: data.studentId },
      staffId: { type: sql.Int, value: data.staffId },
      sessionDate: { type: sql.DateTime2, value: data.sessionDate },
      duration: { type: sql.Int, value: data.duration ?? null },
      sessionType: { type: sql.NVarChar(30), value: data.sessionType },
      mode: { type: sql.NVarChar(20), value: data.mode },
      notes: { type: sql.NVarChar(sql.MAX), value: data.notes ?? null },
      recommendations: { type: sql.NVarChar(sql.MAX), value: data.recommendations ?? null },
      privateNotes: { type: sql.NVarChar(sql.MAX), value: data.privateNotes ?? null },
      nextSessionDate: { type: sql.Date, value: data.nextSessionDate ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findSessionById(r.recordset[0].SessionId);
}

/* ------------------------------ Recommendations ------------------------------ */

export async function listRecommendations({ studentId, status }) {
  const clauses = ['r.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('r.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (status) { clauses.push('r.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }

  const r = await query(
    `SELECT r.RecommendationId, r.SessionId, r.StudentId, r.StaffId, r.RecommendationType,
            r.Details, r.Status, r.DueDate, r.AcknowledgedDate,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS AdvisorName
       FROM dbo.AdvisorRecommendation r
       JOIN dbo.Student st ON st.StudentId = r.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = r.StaffId
      WHERE ${clauses.join(' AND ')}
      ORDER BY r.DueDate ASC, r.RecommendationId DESC`,
    params
  );
  return r.recordset;
}

export async function createRecommendation(data) {
  const r = await query(
    `INSERT INTO dbo.AdvisorRecommendation
       (SessionId, StudentId, StaffId, RecommendationType, Details, Status, DueDate, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.RecommendationId
     VALUES
       (@sessionId, @studentId, @staffId, @recommendationType, @details, N'Open', @dueDate, @createdBy, GETUTCDATE(), 1)`,
    {
      sessionId: { type: sql.Int, value: data.sessionId ?? null },
      studentId: { type: sql.Int, value: data.studentId },
      staffId: { type: sql.Int, value: data.staffId },
      recommendationType: { type: sql.NVarChar(50), value: data.recommendationType },
      details: { type: sql.NVarChar(sql.MAX), value: data.details },
      dueDate: { type: sql.Date, value: data.dueDate ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].RecommendationId;
}

export async function updateRecommendationStatus(recommendationId, status, by) {
  const r = await query(
    `UPDATE dbo.AdvisorRecommendation
        SET Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE RecommendationId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: recommendationId }, status: { type: sql.NVarChar(20), value: status }, by: { type: sql.NVarChar(100), value: by } }
  );
  return r.recordset[0].Affected > 0;
}

export async function findRecommendationById(recommendationId) {
  const r = await query(
    `SELECT r.RecommendationId, r.StudentId, r.StaffId, r.RecommendationType, r.Details,
            r.Status, r.DueDate, r.AcknowledgedDate,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS AdvisorName
       FROM dbo.AdvisorRecommendation r
       JOIN dbo.Student st ON st.StudentId = r.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = r.StaffId
      WHERE r.RecommendationId = @id AND r.IsActive = 1`,
    { id: { type: sql.Int, value: recommendationId } }
  );
  return r.recordset[0] ?? null;
}

/** Idempotent: only the first acknowledgement stamps AcknowledgedDate. */
export async function acknowledgeRecommendation(recommendationId, studentId, by) {
  await query(
    `UPDATE dbo.AdvisorRecommendation
        SET AcknowledgedDate = GETUTCDATE(), ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE RecommendationId = @id AND StudentId = @studentId AND IsActive = 1 AND AcknowledgedDate IS NULL`,
    {
      id: { type: sql.Int, value: recommendationId },
      studentId: { type: sql.Int, value: studentId },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findRecommendationById(recommendationId);
}

/* ------------------------------ Identity resolution ------------------------------ */

export async function findStaffIdByUserId(userId) {
  const r = await query(
    `SELECT StaffId FROM dbo.StaffMember WHERE UserId = @userId AND IsActive = 1`,
    { userId: { type: sql.Int, value: userId } }
  );
  return r.recordset[0]?.StaffId ?? null;
}

/* ------------------------------ Advisory committees ------------------------------ */

export async function createCommittee(data) {
  const r = await query(
    `INSERT INTO dbo.AdvisoryCommittee (CommitteeCode, CommitteeName, ProgramId, FacultyId, Type, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.CommitteeId
     VALUES (@code, @name, @programId, @facultyId, @type, @createdBy, GETUTCDATE(), 1)`,
    {
      code: { type: sql.NVarChar(50), value: data.committeeCode },
      name: { type: sql.NVarChar(200), value: data.committeeName },
      programId: { type: sql.Int, value: data.programId ?? null },
      facultyId: { type: sql.Int, value: data.facultyId ?? null },
      type: { type: sql.NVarChar(30), value: data.type },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findCommitteeById(r.recordset[0].CommitteeId);
}

export async function findCommitteeById(committeeId) {
  const r = await query(
    `SELECT CommitteeId, CommitteeCode, CommitteeName, ProgramId, FacultyId, Type, IsActive
       FROM dbo.AdvisoryCommittee WHERE CommitteeId = @id`,
    { id: { type: sql.Int, value: committeeId } }
  );
  return r.recordset[0] ?? null;
}

export async function listCommittees({ type, isActive } = {}) {
  const clauses = ['1 = 1'];
  const params = {};
  if (type) { clauses.push('c.Type = @type'); params.type = { type: sql.NVarChar(30), value: type }; }
  if (isActive !== undefined) { clauses.push('c.IsActive = @isActive'); params.isActive = { type: sql.Bit, value: isActive }; }

  const r = await query(
    `SELECT c.CommitteeId, c.CommitteeCode, c.CommitteeName, c.ProgramId, c.FacultyId, c.Type, c.IsActive,
            (SELECT COUNT(*) FROM dbo.AdvisoryCommitteeMember m WHERE m.CommitteeId = c.CommitteeId AND m.EffectiveTo IS NULL) AS ActiveMemberCount,
            (SELECT COUNT(*) FROM dbo.CommitteeCase cc WHERE cc.CommitteeId = c.CommitteeId AND cc.IsActive = 1) AS CaseCount
       FROM dbo.AdvisoryCommittee c
      WHERE ${clauses.join(' AND ')}
      ORDER BY c.CommitteeName`,
    params
  );
  return r.recordset;
}

export async function listCommitteeMembers(committeeId) {
  const r = await query(
    `SELECT m.MemberId, m.CommitteeId, m.StaffId, m.Role, m.EffectiveFrom, m.EffectiveTo,
            st.StaffNumber, st.FullName, st.Email
       FROM dbo.AdvisoryCommitteeMember m
       JOIN dbo.StaffMember st ON st.StaffId = m.StaffId
      WHERE m.CommitteeId = @committeeId
      ORDER BY CASE WHEN m.EffectiveTo IS NULL THEN 0 ELSE 1 END, m.Role, st.FullName`,
    { committeeId: { type: sql.Int, value: committeeId } }
  );
  return r.recordset;
}

export async function addCommitteeMember(data) {
  const r = await query(
    `INSERT INTO dbo.AdvisoryCommitteeMember (CommitteeId, StaffId, Role, EffectiveFrom, EffectiveTo)
     OUTPUT INSERTED.MemberId
     VALUES (@committeeId, @staffId, @role, @effectiveFrom, NULL)`,
    {
      committeeId: { type: sql.Int, value: data.committeeId },
      staffId: { type: sql.Int, value: data.staffId },
      role: { type: sql.NVarChar(30), value: data.role },
      effectiveFrom: { type: sql.Date, value: data.effectiveFrom ?? new Date() },
    }
  );
  return r.recordset[0].MemberId;
}

export async function findActiveMember(committeeId, staffId) {
  const r = await query(
    `SELECT MemberId FROM dbo.AdvisoryCommitteeMember
      WHERE CommitteeId = @committeeId AND StaffId = @staffId AND EffectiveTo IS NULL`,
    { committeeId: { type: sql.Int, value: committeeId }, staffId: { type: sql.Int, value: staffId } }
  );
  return r.recordset[0] ?? null;
}

export async function removeCommitteeMember(memberId) {
  const r = await query(
    `UPDATE dbo.AdvisoryCommitteeMember SET EffectiveTo = CAST(GETUTCDATE() AS DATE)
      WHERE MemberId = @id AND EffectiveTo IS NULL;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: memberId } }
  );
  return r.recordset[0].Affected > 0;
}

/* ------------------------------ Committee cases ------------------------------ */

export async function openCase(data) {
  const r = await query(
    `INSERT INTO dbo.CommitteeCase
       (CaseNumber, CommitteeId, StudentId, CaseType, OpenedBy, OpenedDate, Status, Summary, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.CaseId
     VALUES
       (@caseNumber, @committeeId, @studentId, @caseType, @openedBy, GETUTCDATE(), N'Open', @summary, @createdBy, GETUTCDATE(), 1)`,
    {
      caseNumber: { type: sql.NVarChar(30), value: data.caseNumber },
      committeeId: { type: sql.Int, value: data.committeeId },
      studentId: { type: sql.Int, value: data.studentId },
      caseType: { type: sql.NVarChar(30), value: data.caseType },
      openedBy: { type: sql.NVarChar(100), value: data.openedBy },
      summary: { type: sql.NVarChar(sql.MAX), value: data.summary ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findCaseById(r.recordset[0].CaseId);
}

export async function findCaseById(caseId) {
  const r = await query(
    `SELECT cc.CaseId, cc.CaseNumber, cc.CommitteeId, cc.StudentId, cc.CaseType, cc.OpenedBy, cc.OpenedDate,
            cc.Status, cc.Summary, cc.IsActive,
            c.CommitteeName, s.StudentNumber, s.FullName AS StudentName
       FROM dbo.CommitteeCase cc
       JOIN dbo.AdvisoryCommittee c ON c.CommitteeId = cc.CommitteeId
       JOIN dbo.Student s ON s.StudentId = cc.StudentId
      WHERE cc.CaseId = @id`,
    { id: { type: sql.Int, value: caseId } }
  );
  return r.recordset[0] ?? null;
}

export async function listCases({ studentId, committeeId, status } = {}) {
  const clauses = ['cc.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('cc.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (committeeId) { clauses.push('cc.CommitteeId = @committeeId'); params.committeeId = { type: sql.Int, value: committeeId }; }
  if (status) { clauses.push('cc.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }

  const r = await query(
    `SELECT cc.CaseId, cc.CaseNumber, cc.CommitteeId, cc.StudentId, cc.CaseType, cc.OpenedBy, cc.OpenedDate,
            cc.Status, cc.Summary,
            c.CommitteeName, s.StudentNumber, s.FullName AS StudentName
       FROM dbo.CommitteeCase cc
       JOIN dbo.AdvisoryCommittee c ON c.CommitteeId = cc.CommitteeId
       JOIN dbo.Student s ON s.StudentId = cc.StudentId
      WHERE ${clauses.join(' AND ')}
      ORDER BY cc.OpenedDate DESC`,
    params
  );
  return r.recordset;
}

export async function updateCaseStatus(caseId, status, by) {
  const r = await query(
    `UPDATE dbo.CommitteeCase SET Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE CaseId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: caseId }, status: { type: sql.NVarChar(20), value: status }, by: { type: sql.NVarChar(100), value: by } }
  );
  return r.recordset[0].Affected > 0;
}

/* ------------------------------ Committee decisions ------------------------------ */

export async function listDecisions(caseId) {
  const r = await query(
    `SELECT DecisionId, CaseId, DecisionText, DecidedBy, DecidedDate, StatusChangeRequired, NewStatus, StatusChangeReason
       FROM dbo.CommitteeDecision
      WHERE CaseId = @caseId AND IsActive = 1
      ORDER BY DecidedDate DESC, DecisionId DESC`,
    { caseId: { type: sql.Int, value: caseId } }
  );
  return r.recordset;
}

export async function recordDecision(data) {
  const r = await query(
    `INSERT INTO dbo.CommitteeDecision
       (CaseId, DecisionText, DecidedBy, DecidedDate, StatusChangeRequired, NewStatus, StatusChangeReason, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.DecisionId
     VALUES
       (@caseId, @decisionText, @decidedBy, GETUTCDATE(), @statusChangeRequired, @newStatus, @statusChangeReason, @createdBy, GETUTCDATE(), 1)`,
    {
      caseId: { type: sql.Int, value: data.caseId },
      decisionText: { type: sql.NVarChar(sql.MAX), value: data.decisionText },
      decidedBy: { type: sql.NVarChar(100), value: data.decidedBy },
      statusChangeRequired: { type: sql.Bit, value: data.statusChangeRequired ?? false },
      newStatus: { type: sql.NVarChar(20), value: data.newStatus ?? null },
      statusChangeReason: { type: sql.NVarChar(500), value: data.statusChangeReason ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  const decisionId = r.recordset[0].DecisionId;
  const d = await query(
    `SELECT DecisionId, CaseId, DecisionText, DecidedBy, DecidedDate, StatusChangeRequired, NewStatus, StatusChangeReason
       FROM dbo.CommitteeDecision WHERE DecisionId = @id`,
    { id: { type: sql.Int, value: decisionId } }
  );
  return d.recordset[0];
}

export default {
  getStudentAdvisors,
  findActiveAssignment,
  endAssignment,
  assignAdvisor,
  getAdvisorLoadCounts,
  getAdvisees,
  getRiskDashboard,
  listSessions,
  findSessionById,
  createSession,
  listRecommendations,
  createRecommendation,
  updateRecommendationStatus,
  findRecommendationById,
  acknowledgeRecommendation,
  findStaffIdByUserId,
  createCommittee,
  findCommitteeById,
  listCommittees,
  listCommitteeMembers,
  addCommitteeMember,
  findActiveMember,
  removeCommitteeMember,
  openCase,
  findCaseById,
  listCases,
  updateCaseStatus,
  listDecisions,
  recordDecision,
};
