/**
 * @file modules/attendance/attendance.repository.js
 * @description Data-access layer for the Attendance module. All SQL is parameterised
 * via `db.query` / `db.transaction`. No business logic lives here.
 *
 * OWNED TABLES (created by DB script 08_Attendance.sql):
 *   AttendanceSession, AttendanceRecord (unique on SessionId+StudentId; no SessionDate
 *   column of its own — a record's date is derived via its parent AttendanceSession.
 *   A future date-range partition on this table, if added, must add that column and
 *   update every query below accordingly), AttendanceExcuse, AttendanceWarning,
 *   StudentCourseAttendanceSummary.
 *   AttendanceDenial (created by DB script 36_AttendanceDenial.sql, WP-3.4) — exam-denial
 *   candidacy/decision workflow layered on top of AttendanceWarning; see the DENIALS
 *   section below. `isStudentBarred` is safe for sibling modules (e.g. Exam Management)
 *   to call defensively or LEFT JOIN against — a missing row means not-barred.
 *
 * EXTERNAL DEPENDENCIES (owned by sibling modules — referenced read-only here):
 *   dbo.StudentCourseEnrollment (EnrollmentId, StudentId, CourseSectionId, SemesterId, Status, IsActive)
 *   dbo.Student       (StudentId, StudentNumber, FirstName, LastName, FullName, Email, Phone, UserId)
 *   dbo.CourseSection (SectionId, SectionCode, CourseId, SemesterId, RoomId — no InstructorId
 *   column exists on this table; teaching-staff assignment is not yet modeled anywhere)
 *   dbo.Course        (CourseId, CourseCode, CourseName)
 * (Corrected 2026-07-08 — this file originally referenced a nonexistent `dbo.Enrollment`
 *  table with a `SectionId` column; the real registration-module table is
 *  `dbo.StudentCourseEnrollment` with `CourseSectionId`. See buglog bug-027.)
 */

import { query, transaction, sql } from '../../infra/db.js';

/** External (cross-module) object names, centralised for easy reconciliation. */
const EXT = Object.freeze({
  Enrollment: 'dbo.StudentCourseEnrollment',
  Student: 'dbo.Student',
  CourseSection: 'dbo.CourseSection',
  CourseOffering: 'dbo.CourseOffering',
  Course: 'dbo.Course',
});

/** Columns selected for a session row (kept consistent across reads). */
const SESSION_COLUMNS = `
  s.SessionId, s.SectionId, s.SessionDate, s.StartTime, s.EndTime, s.SessionType,
  s.QRCode, s.QRExpiry, s.IsPosted, s.PostedBy, s.PostedDate, s.Notes,
  s.CreatedBy, s.CreatedDate, s.ModifiedBy, s.ModifiedDate`;

export class AttendanceRepository {
  // ==========================================================================
  // STUDENT CONTACT (for notification recipients)
  // ==========================================================================

  /**
   * A student's contact info for notification delivery.
   * @param {number} studentId
   * @returns {Promise<{StudentId:number, UserId:number|null, Email:string, Phone:string, FullName:string}|null>}
   */
  async findStudentContact(studentId) {
    const result = await query(
      `SELECT StudentId, UserId, Email, Phone, FullName
         FROM ${EXT.Student}
        WHERE StudentId = @studentId AND IsActive = 1`,
      { studentId: { type: sql.Int, value: studentId } }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * A staff member's contact info for notification delivery (advisors,
   * lecturers — anyone identified by StaffId rather than StudentId).
   * @param {number} staffId
   * @returns {Promise<{StaffId:number, UserId:number|null, Email:string, Phone:string, FullName:string}|null>}
   */
  async findStaffContact(staffId) {
    const result = await query(
      `SELECT StaffId, UserId, Email, Phone, FullName FROM dbo.StaffMember WHERE StaffId = @staffId AND IsActive = 1`,
      { staffId: { type: sql.Int, value: staffId } }
    );
    return result.recordset[0] ?? null;
  }

  // ==========================================================================
  // SESSIONS
  // ==========================================================================

  /**
   * List sessions for a section within an optional date range.
   * @param {number} sectionId
   * @param {string|null} [dateFrom] - ISO date (inclusive)
   * @param {string|null} [dateTo]   - ISO date (inclusive)
   * @returns {Promise<object[]>}
   */
  async findSessionsBySection(sectionId, dateFrom = null, dateTo = null) {
    const result = await query(
      `SELECT ${SESSION_COLUMNS},
              (SELECT COUNT(*) FROM dbo.AttendanceRecord r
                 WHERE r.SessionId = s.SessionId AND r.Status = N'Present') AS PresentCount,
              (SELECT COUNT(*) FROM dbo.AttendanceRecord r
                 WHERE r.SessionId = s.SessionId AND r.Status = N'Absent')  AS AbsentCount,
              (SELECT COUNT(*) FROM dbo.AttendanceRecord r
                 WHERE r.SessionId = s.SessionId AND r.Status = N'Late')    AS LateCount,
              (SELECT COUNT(*) FROM dbo.AttendanceRecord r
                 WHERE r.SessionId = s.SessionId) AS TotalStudents
         FROM dbo.AttendanceSession s
        WHERE s.SectionId = @sectionId
          AND s.IsActive = 1
          AND (@dateFrom IS NULL OR s.SessionDate >= @dateFrom)
          AND (@dateTo   IS NULL OR s.SessionDate <= @dateTo)
        ORDER BY s.SessionDate DESC, s.StartTime DESC`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        dateFrom: { type: sql.Date, value: dateFrom },
        dateTo: { type: sql.Date, value: dateTo },
      }
    );
    return result.recordset;
  }

  /**
   * Fetch a single session with course/section context.
   * @param {number} sessionId
   * @returns {Promise<object|null>}
   */
  async findSessionById(sessionId) {
    const result = await query(
      `SELECT ${SESSION_COLUMNS},
              sec.SectionCode, co.SemesterId, sec.RoomId,
              c.CourseCode, c.CourseName
         FROM dbo.AttendanceSession s
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = s.SectionId
         LEFT JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         LEFT JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE s.SessionId = @sessionId AND s.IsActive = 1`,
      { sessionId: { type: sql.Int, value: sessionId } }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Insert a new attendance session.
   * @param {object} data
   * @returns {Promise<object>} the created session row
   */
  async createSession(data) {
    const result = await query(
      `INSERT INTO dbo.AttendanceSession
         (SectionId, SessionDate, StartTime, EndTime, SessionType, QRCode, QRExpiry,
          IsPosted, Notes, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.SessionId
       VALUES
         (@sectionId, @sessionDate, @startTime, @endTime, @sessionType, @qrCode, @qrExpiry,
          0, @notes, @createdBy, GETUTCDATE(), 1)`,
      {
        sectionId: { type: sql.Int, value: data.sectionId },
        sessionDate: { type: sql.Date, value: data.sessionDate },
        startTime: { type: sql.NVarChar(8), value: data.startTime },
        endTime: { type: sql.NVarChar(8), value: data.endTime },
        sessionType: { type: sql.NVarChar(20), value: data.sessionType },
        qrCode: { type: sql.NVarChar(500), value: data.qrCode ?? null },
        qrExpiry: { type: sql.DateTime2, value: data.qrExpiry ?? null },
        notes: { type: sql.NVarChar(1000), value: data.notes ?? null },
        createdBy: { type: sql.NVarChar(100), value: data.createdBy },
      }
    );
    const sessionId = result.recordset[0].SessionId;
    return this.findSessionById(sessionId);
  }

  /**
   * Update editable session fields (date/time/type/notes). Never touches posting state.
   * @param {number} sessionId
   * @param {object} data
   * @param {string} modifiedBy
   * @returns {Promise<object|null>}
   */
  async updateSession(sessionId, data, modifiedBy) {
    await query(
      `UPDATE dbo.AttendanceSession
          SET SessionDate = COALESCE(@sessionDate, SessionDate),
              StartTime   = COALESCE(@startTime, StartTime),
              EndTime     = COALESCE(@endTime, EndTime),
              SessionType = COALESCE(@sessionType, SessionType),
              Notes       = COALESCE(@notes, Notes),
              ModifiedBy  = @modifiedBy,
              ModifiedDate = GETUTCDATE()
        WHERE SessionId = @sessionId AND IsActive = 1`,
      {
        sessionId: { type: sql.Int, value: sessionId },
        sessionDate: { type: sql.Date, value: data.sessionDate ?? null },
        startTime: { type: sql.NVarChar(8), value: data.startTime ?? null },
        endTime: { type: sql.NVarChar(8), value: data.endTime ?? null },
        sessionType: { type: sql.NVarChar(20), value: data.sessionType ?? null },
        notes: { type: sql.NVarChar(1000), value: data.notes ?? null },
        modifiedBy: { type: sql.NVarChar(100), value: modifiedBy },
      }
    );
    return this.findSessionById(sessionId);
  }

  /**
   * Persist a freshly rotated QR token + expiry for a live session.
   * @param {number} sessionId
   * @param {string} qrCode
   * @param {Date} qrExpiry
   * @param {string} modifiedBy
   * @returns {Promise<void>}
   */
  async updateSessionQR(sessionId, qrCode, qrExpiry, modifiedBy) {
    await query(
      `UPDATE dbo.AttendanceSession
          SET QRCode = @qrCode, QRExpiry = @qrExpiry,
              ModifiedBy = @modifiedBy, ModifiedDate = GETUTCDATE()
        WHERE SessionId = @sessionId AND IsActive = 1`,
      {
        sessionId: { type: sql.Int, value: sessionId },
        qrCode: { type: sql.NVarChar(500), value: qrCode },
        qrExpiry: { type: sql.DateTime2, value: qrExpiry },
        modifiedBy: { type: sql.NVarChar(100), value: modifiedBy },
      }
    );
  }

  /**
   * Mark a session posted (locks it for warning evaluation).
   * @param {number} sessionId
   * @param {string} postedBy
   * @returns {Promise<void>}
   */
  async postSession(sessionId, postedBy) {
    await query(
      `UPDATE dbo.AttendanceSession
          SET IsPosted = 1, PostedBy = @postedBy, PostedDate = GETUTCDATE(),
              ModifiedBy = @postedBy, ModifiedDate = GETUTCDATE()
        WHERE SessionId = @sessionId AND IsActive = 1 AND IsPosted = 0`,
      {
        sessionId: { type: sql.Int, value: sessionId },
        postedBy: { type: sql.NVarChar(100), value: postedBy },
      }
    );
  }

  /**
   * Unposted sessions for a section (batch-post candidates).
   * @param {number} sectionId
   * @returns {Promise<object[]>}
   */
  async findUnpostedSessions(sectionId) {
    const result = await query(
      `SELECT ${SESSION_COLUMNS}
         FROM dbo.AttendanceSession s
        WHERE s.SectionId = @sectionId AND s.IsActive = 1 AND s.IsPosted = 0
        ORDER BY s.SessionDate ASC, s.StartTime ASC`,
      { sectionId: { type: sql.Int, value: sectionId } }
    );
    return result.recordset;
  }

  // ==========================================================================
  // ROSTER GENERATION (W6-4)
  // ==========================================================================

  /**
   * Section's semester/campus, needed to scope the holiday lookup, plus its
   * SectionType (used to pick a sensible default SessionType for generated
   * sessions — CourseSection.SectionType shares three values with
   * AttendanceSession.SessionType: Lecture/Lab/Tutorial).
   * @param {number} sectionId
   * @returns {Promise<{semesterId:number, campusId:number, sectionType:string}|null>}
   */
  async getSectionContext(sectionId) {
    const result = await query(
      `SELECT co.SemesterId, co.CampusId, sec.SectionType
         FROM ${EXT.CourseSection} sec
         JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
        WHERE sec.SectionId = @sectionId AND sec.IsActive = 1`,
      { sectionId: { type: sql.Int, value: sectionId } }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * A section's slots from its campus's CURRENT published timetable version.
   * Slots on an unpublished draft version are deliberately excluded — a roster
   * must reflect what students were actually told to attend.
   *
   * TimetableVersion.CampusId is nullable by design (06_CourseOffering.sql:
   * "Versioned, publishable timetable per semester/campus") — NULL is an
   * institution-wide version, the same convention campusScope.js uses for row
   * scoping. A campus-specific version, where one exists, still takes
   * precedence for that campus.
   * @param {number} sectionId
   * @param {number} campusId
   * @returns {Promise<Array<{DayOfWeek:number, StartTime:string, EndTime:string, RoomId:number|null}>>}
   */
  async getPublishedSlotsForSection(sectionId, campusId) {
    const result = await query(
      `SELECT ts.DayOfWeek,
              CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
              CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
              ts.RoomId
         FROM dbo.TimetableSlot ts
         JOIN dbo.TimetableVersion tv ON tv.VersionId = ts.TimetableVersionId
        WHERE ts.SectionId = @sectionId AND ts.IsActive = 1 AND ts.IsExam = 0
          AND tv.IsActive = 1 AND tv.IsPublished = 1 AND tv.IsCurrent = 1
          AND (tv.CampusId IS NULL OR tv.CampusId = @campusId)
        ORDER BY ts.DayOfWeek, ts.StartTime`,
      { sectionId: { type: sql.Int, value: sectionId }, campusId: { type: sql.Int, value: campusId } }
    );
    return result.recordset;
  }

  /**
   * Dates in [dateFrom, dateTo] that already have an active session for this
   * section, so generation never creates a duplicate.
   * @returns {Promise<Set<string>>} ISO date strings
   */
  async getExistingSessionDates(sectionId, dateFrom, dateTo) {
    const result = await query(
      `SELECT CONVERT(VARCHAR(10), SessionDate, 120) AS D
         FROM dbo.AttendanceSession
        WHERE SectionId = @sectionId AND IsActive = 1
          AND SessionDate BETWEEN @dateFrom AND @dateTo`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        dateFrom: { type: sql.Date, value: dateFrom },
        dateTo: { type: sql.Date, value: dateTo },
      }
    );
    return new Set(result.recordset.map((r) => r.D));
  }

  /**
   * Holiday date ranges covering the window, for this semester and either this
   * campus or all campuses (CampusId NULL = institution-wide). Free-text
   * EventType is matched case-insensitively against 'Holiday' — the column has
   * no CHECK constraint (see academic.service.js), so this is the loosest
   * correct match rather than an exact-string assumption.
   * @returns {Promise<Array<{EventDate:string, EndDate:string}>>}
   */
  async getHolidayRanges(semesterId, campusId, dateFrom, dateTo) {
    const result = await query(
      `SELECT CONVERT(VARCHAR(10), EventDate, 120) AS EventDate,
              CONVERT(VARCHAR(10), ISNULL(EndDate, EventDate), 120) AS EndDate
         FROM dbo.SemesterCalendarEvent
        WHERE SemesterId = @semesterId
          AND (CampusId IS NULL OR CampusId = @campusId)
          AND IsActive = 1
          AND LOWER(EventType) = N'holiday'
          AND EventDate <= @dateTo AND ISNULL(EndDate, EventDate) >= @dateFrom`,
      {
        semesterId: { type: sql.Int, value: semesterId },
        campusId: { type: sql.Int, value: campusId },
        dateFrom: { type: sql.Date, value: dateFrom },
        dateTo: { type: sql.Date, value: dateTo },
      }
    );
    return result.recordset;
  }

  // ==========================================================================
  // SCHEDULED JOB SUPPORT (W6-5)
  // ==========================================================================

  /**
   * Sessions past their end time by more than graceHours, still unposted, not
   * cancelled, and either never reminded or not reminded within the last
   * graceHours — so a job running more often than the grace window never
   * double-sends for the same session.
   * @param {number} graceHours
   * @returns {Promise<Array<{SessionId:number, SectionId:number, SessionDate:Date,
   *   SectionCode:string, CourseCode:string, CourseName:string}>>}
   */
  async getUnmarkedSessions(graceHours) {
    const result = await query(
      `SELECT s.SessionId, s.SectionId, s.SessionDate,
              CONVERT(VARCHAR(5), s.EndTime, 108) AS EndTime,
              sec.SectionCode, c.CourseCode, c.CourseName
         FROM dbo.AttendanceSession s
         JOIN ${EXT.CourseSection} sec ON sec.SectionId = s.SectionId
         JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE s.IsActive = 1 AND s.IsPosted = 0 AND s.Status <> N'Cancelled'
          AND DATEADD(HOUR, @graceHours,
                DATEADD(MILLISECOND, DATEDIFF(MILLISECOND, 0, s.EndTime), CAST(s.SessionDate AS DATETIME2))
              ) <= GETUTCDATE()
          AND (s.LastReminderSentDate IS NULL OR s.LastReminderSentDate <= DATEADD(HOUR, -@graceHours, GETUTCDATE()))
        ORDER BY s.SessionDate`,
      { graceHours: { type: sql.Int, value: graceHours } }
    );
    return result.recordset;
  }

  /** Active lecturers for a section — primary first, so the caller can prefer just the primary. */
  async getSectionLecturers(sectionId) {
    const result = await query(
      `SELECT l.StaffId, l.IsPrimary, sm.UserId, sm.Email, sm.Phone, sm.FullName
         FROM dbo.Lecturer l
         JOIN dbo.StaffMember sm ON sm.StaffId = l.StaffId AND sm.IsActive = 1
        WHERE l.SectionId = @sectionId AND l.IsActive = 1
        ORDER BY l.IsPrimary DESC`,
      { sectionId: { type: sql.Int, value: sectionId } }
    );
    return result.recordset;
  }

  async markSessionReminderSent(sessionId) {
    await query(
      `UPDATE dbo.AttendanceSession SET LastReminderSentDate = GETUTCDATE() WHERE SessionId = @sessionId`,
      { sessionId: { type: sql.Int, value: sessionId } }
    );
  }

  /**
   * Active warnings never yet included in an advisor digest, for students who
   * have an assigned advisor. One row per warning; the job groups by AdvisorId.
   * @returns {Promise<Array<{WarningId:number, StudentId:number, StudentNumber:string,
   *   StudentName:string, AdvisorId:number, SectionId:number, CourseCode:string,
   *   WarningLevel:number, AttendancePercent:number, IssuedDate:Date}>>}
   */
  async getUndigestedWarningsForAdvisors() {
    const result = await query(
      `SELECT w.WarningId, w.StudentId, st.StudentNumber, st.FullName AS StudentName,
              st.AdvisorId, w.SectionId, c.CourseCode, w.WarningLevel,
              w.AttendancePercent, w.IssuedDate
         FROM dbo.AttendanceWarning w
         JOIN ${EXT.Student} st ON st.StudentId = w.StudentId AND st.IsActive = 1
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = w.SectionId
         LEFT JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         LEFT JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE w.IsActive = 1 AND w.Status = N'Active'
          AND w.AdvisorDigestSentDate IS NULL
          AND st.AdvisorId IS NOT NULL
        ORDER BY st.AdvisorId, w.WarningLevel DESC`
    );
    return result.recordset;
  }

  /** @param {number[]} warningIds */
  async markWarningsDigested(warningIds) {
    if (!warningIds?.length) return;
    const placeholders = warningIds.map((_, i) => `@w${i}`).join(',');
    const params = {};
    warningIds.forEach((id, i) => { params[`w${i}`] = { type: sql.Int, value: id }; });
    await query(
      `UPDATE dbo.AttendanceWarning SET AdvisorDigestSentDate = GETUTCDATE() WHERE WarningId IN (${placeholders})`,
      params
    );
  }

  // ==========================================================================
  // RECORDS
  // ==========================================================================

  /**
   * Attendance sheet for a session: every enrolled student with their current status.
   * @param {number} sessionId
   * @returns {Promise<object[]>}
   */
  async findRecordsBySession(sessionId) {
    const result = await query(
      `DECLARE @sectionId INT;
       SELECT @sectionId = s.SectionId FROM dbo.AttendanceSession s WHERE s.SessionId = @sessionId;

       SELECT e.EnrollmentId, e.StudentId, st.StudentNumber, st.FullName,
              r.RecordId, r.Status, r.MarkedBy, r.MarkedDate, r.MarkedMethod, r.ExcuseId
         FROM ${EXT.Enrollment} e
         JOIN ${EXT.Student} st ON st.StudentId = e.StudentId
         LEFT JOIN dbo.AttendanceRecord r
                ON r.SessionId = @sessionId AND r.StudentId = e.StudentId
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
        ORDER BY st.StudentNumber`,
      { sessionId: { type: sql.Int, value: sessionId } }
    );
    return result.recordset;
  }

  /**
   * A student's attendance records for a section within a date range.
   * @param {number} studentId
   * @param {number} sectionId
   * @param {string|null} [dateFrom]
   * @param {string|null} [dateTo]
   * @returns {Promise<object[]>}
   */
  async findRecordsByStudent(studentId, sectionId, dateFrom = null, dateTo = null) {
    const result = await query(
      `SELECT r.RecordId, r.SessionId, s.SessionDate, r.Status, r.MarkedMethod,
              r.MarkedBy, r.MarkedDate, r.ExcuseId,
              s.StartTime, s.EndTime, s.SessionType, s.IsPosted
         FROM dbo.AttendanceRecord r
         JOIN dbo.AttendanceSession s ON s.SessionId = r.SessionId
        WHERE r.StudentId = @studentId
          AND s.SectionId = @sectionId
          AND (@dateFrom IS NULL OR s.SessionDate >= @dateFrom)
          AND (@dateTo   IS NULL OR s.SessionDate <= @dateTo)
        ORDER BY s.SessionDate DESC, s.StartTime DESC`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        dateFrom: { type: sql.Date, value: dateFrom },
        dateTo: { type: sql.Date, value: dateTo },
      }
    );
    return result.recordset;
  }

  /**
   * Find an active attendance record by session + student.
   * @param {number} sessionId
   * @param {number} studentId
   * @returns {Promise<object|null>}
   */
  async findRecord(sessionId, studentId) {
    const result = await query(
      `SELECT RecordId, SessionId, StudentId, EnrollmentId, Status,
              MarkedBy, MarkedDate, MarkedMethod, ExcuseId
         FROM dbo.AttendanceRecord
        WHERE SessionId = @sessionId AND StudentId = @studentId`,
      {
        sessionId: { type: sql.Int, value: sessionId },
        studentId: { type: sql.Int, value: studentId },
      }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Pre-create Absent records for every enrolled student of a session's section.
   * Idempotent: skips students who already have a record for the session.
   * @param {number} sessionId
   * @param {number} sectionId
   * @param {string} createdBy
   * @returns {Promise<number>} rows inserted
   */
  async seedAbsentRecords(sessionId, sectionId, createdBy) {
    const result = await query(
      `INSERT INTO dbo.AttendanceRecord
         (SessionId, StudentId, EnrollmentId, Status, MarkedMethod,
          CreatedBy, CreatedDate, IsActive)
       SELECT @sessionId, e.StudentId, e.EnrollmentId, N'Absent', N'System',
              @createdBy, GETUTCDATE(), 1
         FROM ${EXT.Enrollment} e
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
          AND NOT EXISTS (
                SELECT 1 FROM dbo.AttendanceRecord r
                 WHERE r.SessionId = @sessionId AND r.StudentId = e.StudentId)`,
      {
        sessionId: { type: sql.Int, value: sessionId },
        sectionId: { type: sql.Int, value: sectionId },
        createdBy: { type: sql.NVarChar(100), value: createdBy },
      }
    );
    return result.rowsAffected[0] ?? 0;
  }

  /**
   * Upsert a single attendance record (idempotent on SessionId+StudentId).
   * @param {import('mssql').Request} [req] - optional bound request (transaction)
   * @param {object} data
   * @returns {Promise<void>}
   */
  async upsertRecord(data, req = null) {
    const text = `
      MERGE dbo.AttendanceRecord WITH (HOLDLOCK) AS tgt
      USING (SELECT @sessionId AS SessionId, @studentId AS StudentId) AS src
        ON (tgt.SessionId = src.SessionId AND tgt.StudentId = src.StudentId)
      WHEN MATCHED THEN
        UPDATE SET Status = @status, MarkedMethod = @markedMethod, MarkedBy = @markedBy,
                   MarkedDate = GETUTCDATE(), EnrollmentId = COALESCE(@enrollmentId, tgt.EnrollmentId),
                   ExcuseId = CASE WHEN @clearExcuse = 1 THEN NULL ELSE COALESCE(@excuseId, tgt.ExcuseId) END,
                   ModifiedBy = @markedBy, ModifiedDate = GETUTCDATE()
      WHEN NOT MATCHED THEN
        INSERT (SessionId, StudentId, EnrollmentId, Status, MarkedMethod,
                MarkedBy, MarkedDate, ExcuseId, CreatedBy, CreatedDate, IsActive)
        VALUES (@sessionId, @studentId, @enrollmentId, @status, @markedMethod,
                @markedBy, GETUTCDATE(), @excuseId, @markedBy, GETUTCDATE(), 1);`;
    const params = {
      sessionId: { type: sql.Int, value: data.sessionId },
      studentId: { type: sql.Int, value: data.studentId },
      enrollmentId: { type: sql.Int, value: data.enrollmentId ?? null },
      status: { type: sql.NVarChar(20), value: data.status },
      markedMethod: { type: sql.NVarChar(20), value: data.markedMethod },
      markedBy: { type: sql.NVarChar(100), value: data.markedBy },
      excuseId: { type: sql.Int, value: data.excuseId ?? null },
      clearExcuse: { type: sql.Bit, value: data.clearExcuse ? 1 : 0 },
    };
    if (req) {
      for (const [name, raw] of Object.entries(params)) req.input(name, raw.type, raw.value);
      await req.query(text);
    } else {
      await query(text, params);
    }
  }

  /**
   * Bulk upsert an array of records for one session inside a single transaction.
   * @param {number} sessionId
   * @param {Array<{studentId:number, enrollmentId?:number, status:string, markedMethod?:string}>} records
   * @param {string} markedBy
   * @returns {Promise<number>} rows processed
   */
  async bulkUpsertRecords(sessionId, records, markedBy) {
    return transaction(async (_tx, makeRequest) => {
      for (const rec of records) {
        await this.upsertRecord(
          {
            sessionId,
            studentId: rec.studentId,
            enrollmentId: rec.enrollmentId ?? null,
            status: rec.status,
            markedMethod: rec.markedMethod ?? 'Manual',
            markedBy,
          },
          makeRequest()
        );
      }
      return records.length;
    });
  }

  /**
   * Resolve a student's active enrollment in a section (QR check-in gate, ATT-B-03).
   * @param {number} studentId
   * @param {number} sectionId
   * @returns {Promise<{EnrollmentId:number, SemesterId:number}|null>}
   */
  async findActiveEnrollment(studentId, sectionId) {
    const result = await query(
      `SELECT TOP 1 e.EnrollmentId, e.SemesterId
         FROM ${EXT.Enrollment} e
        WHERE e.StudentId = @studentId AND e.CourseSectionId = @sectionId
          AND e.IsActive = 1 AND e.Status = N'Enrolled'`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
      }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Distinct (studentId, enrollmentId) pairs enrolled in a section — used to fan out
   * warning evaluation after a session is posted.
   * @param {number} sectionId
   * @returns {Promise<Array<{StudentId:number, EnrollmentId:number}>>}
   */
  async findEnrolledStudents(sectionId) {
    const result = await query(
      `SELECT e.StudentId, e.EnrollmentId
         FROM ${EXT.Enrollment} e
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
        ORDER BY e.StudentId`,
      { sectionId: { type: sql.Int, value: sectionId } }
    );
    return result.recordset;
  }

  // ==========================================================================
  // SUMMARY
  // ==========================================================================

  /**
   * Recalculate and materialise the summary row for one student+section+semester.
   * AttendancePercent is a computed column, so only the counts are written.
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object|null>} the refreshed summary row
   */
  async recalcSummary(studentId, sectionId, semesterId, opts = {}) {
    // Late->Absence conversion: every `lateToAbsence` lates count as one missed
    // session's worth of contact time. Default 3 (a common faculty rule); the
    // service resolves the real value through the policy scope cascade and
    // passes it in, so a faculty or program can tighten it.
    const lateToAbsence = Number(opts.lateToAbsenceRatio) > 0 ? Number(opts.lateToAbsenceRatio) : 3;

    await query(
      `WITH Marks AS (
         -- One row per marked session, carrying that session's real contact
         -- minutes. Cancelled sessions are excluded entirely: the institution
         -- called them off, so they belong in neither numerator nor denominator.
         SELECT r.Status,
                DATEDIFF(MINUTE, s.StartTime, s.EndTime) AS ContactMinutes
           FROM dbo.AttendanceRecord r
           JOIN dbo.AttendanceSession s ON s.SessionId = r.SessionId
          WHERE r.StudentId = @studentId
            AND s.SectionId = @sectionId
            AND r.IsActive = 1
            AND s.IsActive = 1
            AND s.Status <> N'Cancelled'
            AND r.Status <> N'NotApplicable'
       ),
       Totals AS (
         SELECT
           COUNT(*) AS TotalSessions,
           SUM(CASE WHEN Status = N'Present' THEN 1 ELSE 0 END) AS PresentCount,
           SUM(CASE WHEN Status = N'Absent'  THEN 1 ELSE 0 END) AS AbsentCount,
           SUM(CASE WHEN Status = N'Late'    THEN 1 ELSE 0 END) AS LateCount,
           SUM(CASE WHEN Status = N'Excused' THEN 1 ELSE 0 END) AS ExcusedCount,
           -- Denominator: every non-cancelled session the student was expected at.
           SUM(CASE WHEN ContactMinutes > 0 THEN ContactMinutes ELSE 0 END) AS TotalContactMinutes,
           -- Numerator: Present and Excused count in full. Late counts in full
           -- here and is discounted below, so the conversion is applied once
           -- against the whole term rather than per-session.
           SUM(CASE WHEN Status IN (N'Present', N'Excused', N'Late') AND ContactMinutes > 0
                    THEN ContactMinutes ELSE 0 END) AS RawAttendedMinutes,
           CASE WHEN SUM(CASE WHEN Status = N'Late' THEN 1 ELSE 0 END) > 0
                THEN SUM(CASE WHEN Status = N'Late' AND ContactMinutes > 0 THEN ContactMinutes ELSE 0 END)
                     / NULLIF(SUM(CASE WHEN Status = N'Late' THEN 1 ELSE 0 END), 0)
                ELSE 0 END AS AvgLateMinutes
         FROM Marks
       )
       MERGE dbo.StudentCourseAttendanceSummary WITH (HOLDLOCK) AS tgt
       USING (
         SELECT
           @studentId AS StudentId, @sectionId AS SectionId, @semesterId AS SemesterId,
           ISNULL(TotalSessions, 0) AS TotalSessions,
           ISNULL(PresentCount, 0)  AS PresentCount,
           ISNULL(AbsentCount, 0)   AS AbsentCount,
           ISNULL(LateCount, 0)     AS LateCount,
           ISNULL(ExcusedCount, 0)  AS ExcusedCount,
           ISNULL(TotalContactMinutes, 0) AS TotalContactMinutes,
           -- Deduct one average-length session's minutes per completed group of
           -- lateToAbsence lates; never let the numerator go negative.
           CASE WHEN ISNULL(RawAttendedMinutes, 0)
                     - (ISNULL(LateCount, 0) / @lateToAbsence) * ISNULL(AvgLateMinutes, 0) < 0
                THEN 0
                ELSE ISNULL(RawAttendedMinutes, 0)
                     - (ISNULL(LateCount, 0) / @lateToAbsence) * ISNULL(AvgLateMinutes, 0)
           END AS AttendedContactMinutes
         FROM Totals
       ) AS src
         ON (tgt.StudentId = src.StudentId AND tgt.SectionId = src.SectionId AND tgt.SemesterId = src.SemesterId)
       WHEN MATCHED THEN
         UPDATE SET TotalSessions = src.TotalSessions, PresentCount = src.PresentCount,
                    AbsentCount = src.AbsentCount, LateCount = src.LateCount,
                    ExcusedCount = src.ExcusedCount,
                    TotalContactMinutes = src.TotalContactMinutes,
                    AttendedContactMinutes = src.AttendedContactMinutes,
                    LastUpdated = GETUTCDATE()
       WHEN NOT MATCHED THEN
         INSERT (StudentId, SectionId, SemesterId, TotalSessions, PresentCount, AbsentCount,
                 LateCount, ExcusedCount, TotalContactMinutes, AttendedContactMinutes,
                 LastUpdated, CreatedBy, CreatedDate, IsActive)
         VALUES (src.StudentId, src.SectionId, src.SemesterId, src.TotalSessions, src.PresentCount,
                 src.AbsentCount, src.LateCount, src.ExcusedCount, src.TotalContactMinutes,
                 src.AttendedContactMinutes, GETUTCDATE(), N'system', GETUTCDATE(), 1);`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
        lateToAbsence: { type: sql.Int, value: lateToAbsence },
      }
    );
    return this.getSummaryRow(studentId, sectionId, semesterId);
  }

  /**
   * Single summary row.
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object|null>}
   */
  async getSummaryRow(studentId, sectionId, semesterId) {
    const result = await query(
      `SELECT SummaryId, StudentId, SectionId, SemesterId, TotalSessions, PresentCount,
              AbsentCount, LateCount, ExcusedCount, AttendancePercent, LastUpdated
         FROM dbo.StudentCourseAttendanceSummary
        WHERE StudentId = @studentId AND SectionId = @sectionId AND SemesterId = @semesterId`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * All students' summaries for a section+semester (staff view).
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getSummaryBySection(sectionId, semesterId) {
    const result = await query(
      `SELECT sm.SummaryId, sm.StudentId, st.StudentNumber, st.FullName,
              sm.TotalSessions, sm.PresentCount, sm.AbsentCount, sm.LateCount,
              sm.ExcusedCount, sm.AttendancePercent, sm.LastUpdated,
              (SELECT MAX(w.WarningLevel) FROM dbo.AttendanceWarning w
                 WHERE w.StudentId = sm.StudentId AND w.SectionId = sm.SectionId
                   AND w.SemesterId = sm.SemesterId AND w.IsActive = 1) AS WarningLevel
         FROM dbo.StudentCourseAttendanceSummary sm
         JOIN ${EXT.Student} st ON st.StudentId = sm.StudentId
        WHERE sm.SectionId = @sectionId AND sm.SemesterId = @semesterId AND sm.IsActive = 1
        ORDER BY sm.AttendancePercent ASC, st.StudentNumber`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset;
  }

  /**
   * A student's summaries across all their sections in a semester.
   * @param {number} studentId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getSummaryForStudent(studentId, semesterId) {
    const result = await query(
      `SELECT sm.SummaryId, sm.SectionId, sec.SectionCode, c.CourseCode, c.CourseName,
              sm.TotalSessions, sm.PresentCount, sm.AbsentCount, sm.LateCount,
              sm.ExcusedCount, sm.AttendancePercent, sm.LastUpdated,
              (SELECT MAX(w.WarningLevel) FROM dbo.AttendanceWarning w
                 WHERE w.StudentId = sm.StudentId AND w.SectionId = sm.SectionId
                   AND w.SemesterId = sm.SemesterId AND w.IsActive = 1) AS WarningLevel
         FROM dbo.StudentCourseAttendanceSummary sm
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = sm.SectionId
         LEFT JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         LEFT JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE sm.StudentId = @studentId AND sm.SemesterId = @semesterId AND sm.IsActive = 1
        ORDER BY c.CourseCode`,
      {
        studentId: { type: sql.Int, value: studentId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset;
  }

  // ==========================================================================
  // EXCUSES
  // ==========================================================================

  /**
   * List a student's excuses (optionally filtered by status).
   * @param {number} studentId
   * @param {{status?:string}} [filters]
   * @returns {Promise<object[]>}
   */
  async getStudentExcuses(studentId, filters = {}) {
    const result = await query(
      `SELECT ExcuseId, StudentId, SessionId, DateFrom, DateTo, ExcuseType, DocumentPath,
              Status, SubmittedDate, ReviewedBy, ReviewedDate, CreatedBy, CreatedDate
         FROM dbo.AttendanceExcuse
        WHERE StudentId = @studentId AND IsActive = 1
          AND (@status IS NULL OR Status = @status)
        ORDER BY SubmittedDate DESC`,
      {
        studentId: { type: sql.Int, value: studentId },
        status: { type: sql.NVarChar(20), value: filters.status ?? null },
      }
    );
    return result.recordset;
  }

  /**
   * Excuse review queue (pending, optionally scoped to a section).
   * @param {{sectionId?:number, status?:string}} [filters]
   * @returns {Promise<object[]>}
   */
  async getPendingExcuses(filters = {}) {
    const result = await query(
      `SELECT ex.ExcuseId, ex.StudentId, st.StudentNumber, st.FullName,
              ex.SessionId, ex.DateFrom, ex.DateTo, ex.ExcuseType, ex.DocumentPath,
              ex.Status, ex.SubmittedDate, ex.ReviewedBy, ex.ReviewedDate,
              s.SectionId, sec.SectionCode
         FROM dbo.AttendanceExcuse ex
         JOIN ${EXT.Student} st ON st.StudentId = ex.StudentId
         LEFT JOIN dbo.AttendanceSession s ON s.SessionId = ex.SessionId
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = s.SectionId
        WHERE ex.IsActive = 1
          AND (@status IS NULL OR ex.Status = @status)
          AND (@sectionId IS NULL OR s.SectionId = @sectionId)
        ORDER BY ex.SubmittedDate ASC`,
      {
        status: { type: sql.NVarChar(20), value: filters.status ?? 'Pending' },
        sectionId: { type: sql.Int, value: filters.sectionId ?? null },
      }
    );
    return result.recordset;
  }

  /**
   * Fetch a single excuse.
   * @param {number} excuseId
   * @returns {Promise<object|null>}
   */
  async findExcuseById(excuseId) {
    const result = await query(
      `SELECT ExcuseId, StudentId, SessionId, DateFrom, DateTo, ExcuseType, DocumentPath,
              Status, SubmittedDate, ReviewedBy, ReviewedDate
         FROM dbo.AttendanceExcuse
        WHERE ExcuseId = @excuseId AND IsActive = 1`,
      { excuseId: { type: sql.Int, value: excuseId } }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Create an excuse (status defaults to Pending).
   * @param {object} data
   * @returns {Promise<object>}
   */
  async createExcuse(data) {
    const result = await query(
      `INSERT INTO dbo.AttendanceExcuse
         (StudentId, SessionId, DateFrom, DateTo, ExcuseType, DocumentPath, Status,
          SubmittedDate, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.ExcuseId
       VALUES
         (@studentId, @sessionId, @dateFrom, @dateTo, @excuseType, @documentPath, N'Pending',
          GETUTCDATE(), @createdBy, GETUTCDATE(), 1)`,
      {
        studentId: { type: sql.Int, value: data.studentId },
        sessionId: { type: sql.Int, value: data.sessionId ?? null },
        dateFrom: { type: sql.Date, value: data.dateFrom },
        dateTo: { type: sql.Date, value: data.dateTo },
        excuseType: { type: sql.NVarChar(100), value: data.excuseType },
        documentPath: { type: sql.NVarChar(500), value: data.documentPath ?? null },
        createdBy: { type: sql.NVarChar(100), value: data.createdBy },
      }
    );
    return this.findExcuseById(result.recordset[0].ExcuseId);
  }

  /**
   * Approve/reject an excuse.
   * @param {number} excuseId
   * @param {'Approved'|'Rejected'} status
   * @param {string} reviewedBy
   * @returns {Promise<object|null>}
   */
  async updateExcuseStatus(excuseId, status, reviewedBy) {
    await query(
      `UPDATE dbo.AttendanceExcuse
          SET Status = @status, ReviewedBy = @reviewedBy, ReviewedDate = GETUTCDATE(),
              ModifiedBy = @reviewedBy, ModifiedDate = GETUTCDATE()
        WHERE ExcuseId = @excuseId AND IsActive = 1 AND Status = N'Pending'`,
      {
        excuseId: { type: sql.Int, value: excuseId },
        status: { type: sql.NVarChar(20), value: status },
        reviewedBy: { type: sql.NVarChar(100), value: reviewedBy },
      }
    );
    return this.findExcuseById(excuseId);
  }

  // ==========================================================================
  // WARNINGS
  // ==========================================================================

  /**
   * Warnings for a section+semester.
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getWarningsBySection(sectionId, semesterId) {
    const result = await query(
      `SELECT w.WarningId, w.StudentId, st.StudentNumber, st.FullName, w.SectionId,
              w.SemesterId, w.WarningLevel, w.AttendancePercent, w.IssuedDate, w.IssuedBy,
              w.NotificationSent
         FROM dbo.AttendanceWarning w
         JOIN ${EXT.Student} st ON st.StudentId = w.StudentId
        WHERE w.SectionId = @sectionId AND w.SemesterId = @semesterId AND w.IsActive = 1
        ORDER BY w.WarningLevel DESC, w.IssuedDate DESC`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset;
  }

  /**
   * All active warnings for a student.
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getStudentWarnings(studentId) {
    const result = await query(
      `SELECT w.WarningId, w.SectionId, sec.SectionCode, c.CourseCode, c.CourseName,
              w.SemesterId, w.WarningLevel, w.AttendancePercent, w.IssuedDate,
              w.IssuedBy, w.NotificationSent
         FROM dbo.AttendanceWarning w
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = w.SectionId
         LEFT JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         LEFT JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE w.StudentId = @studentId AND w.IsActive = 1
        ORDER BY w.IssuedDate DESC`,
      { studentId: { type: sql.Int, value: studentId } }
    );
    return result.recordset;
  }

  /**
   * The highest existing active warning level for a student in a section+semester,
   * used to keep warning issuance idempotent per level.
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<number>} 0 when none
   */
  async getMaxWarningLevel(studentId, sectionId, semesterId) {
    const result = await query(
      `SELECT ISNULL(MAX(WarningLevel), 0) AS MaxLevel
         FROM dbo.AttendanceWarning
        WHERE StudentId = @studentId AND SectionId = @sectionId
          AND SemesterId = @semesterId AND IsActive = 1
          AND Status = N'Active'`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset[0].MaxLevel;
  }

  /**
   * Lift every Active warning for this student+section whose issuing threshold
   * the recalculated percentage now clears (W6-3).
   *
   * Soft, not deleted: the student was notified when it was issued, so the
   * record has to survive with a visible Lifted status and reason rather than
   * vanishing from their history.
   *
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {number} currentPercent - the freshly recalculated attendance percent
   * @param {number[]} thresholds - warning-level floors, index 0 = level 1
   * @param {string} reason
   * @returns {Promise<number[]>} the WarningIds that were lifted
   */
  async liftClearedWarnings(studentId, sectionId, semesterId, currentPercent, thresholds, reason) {
    const result = await query(
      `UPDATE dbo.AttendanceWarning
          SET Status = N'Lifted', LiftedDate = GETUTCDATE(), LiftedReason = @reason,
              ModifiedBy = N'system', ModifiedDate = GETUTCDATE()
        OUTPUT INSERTED.WarningId, INSERTED.WarningLevel
        WHERE StudentId = @studentId AND SectionId = @sectionId AND SemesterId = @semesterId
          AND IsActive = 1 AND Status = N'Active'
          AND @currentPercent >= CASE WarningLevel
                                   WHEN 1 THEN @level1
                                   WHEN 2 THEN @level2
                                   WHEN 3 THEN @level3
                                   ELSE 100 END`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
        currentPercent: { type: sql.Decimal(9, 2), value: currentPercent },
        level1: { type: sql.Decimal(9, 2), value: thresholds[0] },
        level2: { type: sql.Decimal(9, 2), value: thresholds[1] },
        level3: { type: sql.Decimal(9, 2), value: thresholds[2] },
        reason: { type: sql.NVarChar(500), value: reason },
      }
    );
    return result.recordset.map((r) => r.WarningId);
  }

  /**
   * Insert a warning.
   * @param {object} data
   * @returns {Promise<object>}
   */
  async createWarning(data) {
    const result = await query(
      `INSERT INTO dbo.AttendanceWarning
         (StudentId, SectionId, SemesterId, WarningLevel, AttendancePercent, IssuedDate,
          IssuedBy, NotificationSent, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.WarningId
       VALUES
         (@studentId, @sectionId, @semesterId, @warningLevel, @attendancePercent, GETUTCDATE(),
          @issuedBy, 0, @issuedBy, GETUTCDATE(), 1)`,
      {
        studentId: { type: sql.Int, value: data.studentId },
        sectionId: { type: sql.Int, value: data.sectionId },
        semesterId: { type: sql.Int, value: data.semesterId },
        warningLevel: { type: sql.Int, value: data.warningLevel },
        attendancePercent: { type: sql.Decimal(5, 2), value: data.attendancePercent },
        issuedBy: { type: sql.NVarChar(100), value: data.issuedBy },
      }
    );
    return {
      WarningId: result.recordset[0].WarningId,
      StudentId: data.studentId,
      SectionId: data.sectionId,
      SemesterId: data.semesterId,
      WarningLevel: data.warningLevel,
      AttendancePercent: data.attendancePercent,
    };
  }

  /**
   * Flag a warning's notification as sent.
   * @param {number} warningId
   * @returns {Promise<void>}
   */
  async markNotificationSent(warningId) {
    await query(
      `UPDATE dbo.AttendanceWarning SET NotificationSent = 1, ModifiedDate = GETUTCDATE()
        WHERE WarningId = @warningId`,
      { warningId: { type: sql.Int, value: warningId } }
    );
  }

  // ==========================================================================
  // ANALYTICS
  // ==========================================================================

  /**
   * Average attendance percentage across a semester (institution-wide).
   * @param {number} semesterId
   * @returns {Promise<{AvgAttendancePercent:number, StudentSectionCount:number}>}
   */
  async getAttendanceRateBySemester(semesterId) {
    const result = await query(
      `SELECT CAST(ISNULL(AVG(AttendancePercent), 0) AS DECIMAL(5,2)) AS AvgAttendancePercent,
              COUNT(*) AS StudentSectionCount
         FROM dbo.StudentCourseAttendanceSummary
        WHERE SemesterId = @semesterId AND IsActive = 1 AND TotalSessions > 0`,
      { semesterId: { type: sql.Int, value: semesterId } }
    );
    return result.recordset[0];
  }

  /**
   * Students in a section below an attendance threshold.
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {number} threshold - percentage cut-off
   * @returns {Promise<object[]>}
   */
  async getAtRiskStudents(sectionId, semesterId, threshold) {
    const result = await query(
      `SELECT sm.StudentId, st.StudentNumber, st.FullName, sm.SectionId,
              sm.TotalSessions, sm.PresentCount, sm.AbsentCount, sm.LateCount,
              sm.ExcusedCount, sm.AttendancePercent,
              (SELECT MAX(w.WarningLevel) FROM dbo.AttendanceWarning w
                 WHERE w.StudentId = sm.StudentId AND w.SectionId = sm.SectionId
                   AND w.SemesterId = sm.SemesterId AND w.IsActive = 1) AS WarningLevel
         FROM dbo.StudentCourseAttendanceSummary sm
         JOIN ${EXT.Student} st ON st.StudentId = sm.StudentId
        WHERE sm.SectionId = @sectionId AND sm.SemesterId = @semesterId
          AND sm.IsActive = 1 AND sm.TotalSessions > 0 AND sm.AttendancePercent < @threshold
        ORDER BY sm.AttendancePercent ASC`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
        threshold: { type: sql.Decimal(5, 2), value: threshold },
      }
    );
    return result.recordset;
  }

  /**
   * Institution-wide at-risk list (bottom N by attendance) for a semester.
   * @param {number} semesterId
   * @param {number} threshold
   * @param {number} [limit]
   * @returns {Promise<object[]>}
   */
  async getAtRiskStudentsBySemester(semesterId, threshold, limit = 50) {
    const result = await query(
      `SELECT TOP (@limit) sm.StudentId, st.StudentNumber, st.FullName, sm.SectionId,
              sec.SectionCode, c.CourseCode, sm.AttendancePercent, sm.AbsentCount, sm.TotalSessions
         FROM dbo.StudentCourseAttendanceSummary sm
         JOIN ${EXT.Student} st ON st.StudentId = sm.StudentId
         LEFT JOIN ${EXT.CourseSection} sec ON sec.SectionId = sm.SectionId
         LEFT JOIN ${EXT.CourseOffering} co ON co.OfferingId = sec.OfferingId
         LEFT JOIN ${EXT.Course} c ON c.CourseId = co.CourseId
        WHERE sm.SemesterId = @semesterId AND sm.IsActive = 1
          AND sm.TotalSessions > 0 AND sm.AttendancePercent < @threshold
        ORDER BY sm.AttendancePercent ASC`,
      {
        semesterId: { type: sql.Int, value: semesterId },
        threshold: { type: sql.Decimal(5, 2), value: threshold },
        limit: { type: sql.Int, value: limit },
      }
    );
    return result.recordset;
  }

  /**
   * Weekly attendance trend for a section (last N ISO weeks).
   * @param {number} sectionId
   * @param {number} weekCount
   * @returns {Promise<object[]>}
   */
  async getAttendanceTrend(sectionId, weekCount) {
    const result = await query(
      `SELECT TOP (@weekCount)
              DATEPART(YEAR, s.SessionDate) AS Yr,
              DATEPART(ISO_WEEK, s.SessionDate) AS IsoWeek,
              MIN(s.SessionDate) AS WeekStart,
              COUNT(r.RecordId) AS TotalRecords,
              SUM(CASE WHEN r.Status IN (N'Present', N'Excused') THEN 1 ELSE 0 END) AS AttendedRecords,
              CAST(100.0 * SUM(CASE WHEN r.Status IN (N'Present', N'Excused') THEN 1 ELSE 0 END)
                   / NULLIF(COUNT(r.RecordId), 0) AS DECIMAL(5,2)) AS AttendancePercent
         FROM dbo.AttendanceSession s
         JOIN dbo.AttendanceRecord r ON r.SessionId = s.SessionId
        WHERE s.SectionId = @sectionId AND s.IsActive = 1 AND r.Status <> N'NotApplicable'
        GROUP BY DATEPART(YEAR, s.SessionDate), DATEPART(ISO_WEEK, s.SessionDate)
        ORDER BY Yr DESC, IsoWeek DESC`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        weekCount: { type: sql.Int, value: weekCount },
      }
    );
    return result.recordset.reverse();
  }

  /**
   * Count of sessions posted on a given date (KPI card).
   * @param {string} date - ISO date
   * @returns {Promise<number>}
   */
  async countSessionsPostedOn(date) {
    const result = await query(
      `SELECT COUNT(*) AS Cnt FROM dbo.AttendanceSession
        WHERE IsPosted = 1 AND CAST(PostedDate AS DATE) = @date AND IsActive = 1`,
      { date: { type: sql.Date, value: date } }
    );
    return result.recordset[0].Cnt;
  }

  /**
   * Warning counts grouped by level for a semester (analytics summary).
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getWarningCountsByLevel(semesterId) {
    const result = await query(
      `SELECT WarningLevel, COUNT(*) AS Cnt
         FROM dbo.AttendanceWarning
        WHERE SemesterId = @semesterId AND IsActive = 1
        GROUP BY WarningLevel
        ORDER BY WarningLevel`,
      { semesterId: { type: sql.Int, value: semesterId } }
    );
    return result.recordset;
  }

  // ==========================================================================
  // DENIALS (WP-3.4 Attendance Denial Workflow — owned table: AttendanceDenial,
  // created by DB script 36_AttendanceDenial.sql)
  // ==========================================================================

  /**
   * Fetch a single denial row (no joins — used for state-machine checks).
   * @param {number} denialId
   * @returns {Promise<object|null>}
   */
  async findDenialById(denialId) {
    const result = await query(
      `SELECT DenialId, WarningId, StudentId, SectionId, SemesterId, AttendancePercentAtIssue,
              Status, ExamBarred, ReviewedBy, ReviewedDate, ReviewNotes, AppealDeadline,
              CreatedBy, CreatedDate, ModifiedBy, ModifiedDate
         FROM dbo.AttendanceDenial
        WHERE DenialId = @denialId AND IsActive = 1`,
      { denialId: { type: sql.Int, value: denialId } }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * A student's currently "live" denial (any status other than Overturned) for a
   * section+semester — used to keep candidate creation idempotent (mirrors the
   * DB's UX_AttendanceDenial_LivePerStudentSection filtered unique index).
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object|null>}
   */
  async findActiveDenial(studentId, sectionId, semesterId) {
    const result = await query(
      `SELECT TOP 1 DenialId, WarningId, StudentId, SectionId, SemesterId, AttendancePercentAtIssue,
              Status, ExamBarred, ReviewedBy, ReviewedDate, ReviewNotes, AppealDeadline
         FROM dbo.AttendanceDenial
        WHERE StudentId = @studentId AND SectionId = @sectionId AND SemesterId = @semesterId
          AND Status <> N'Overturned' AND IsActive = 1
        ORDER BY CreatedDate DESC`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Insert a new Candidate denial row. ExamBarred is explicitly 0 at candidacy —
   * only a Confirmed denial bars the student from the exam.
   * @param {object} data
   * @returns {Promise<object>}
   */
  async createDenialCandidate(data) {
    const result = await query(
      `INSERT INTO dbo.AttendanceDenial
         (WarningId, StudentId, SectionId, SemesterId, AttendancePercentAtIssue, Status,
          ExamBarred, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.DenialId
       VALUES
         (@warningId, @studentId, @sectionId, @semesterId, @attendancePercentAtIssue, N'Candidate',
          0, @createdBy, GETUTCDATE(), 1)`,
      {
        warningId: { type: sql.Int, value: data.warningId ?? null },
        studentId: { type: sql.Int, value: data.studentId },
        sectionId: { type: sql.Int, value: data.sectionId },
        semesterId: { type: sql.Int, value: data.semesterId },
        attendancePercentAtIssue: { type: sql.Decimal(5, 2), value: data.attendancePercentAtIssue },
        createdBy: { type: sql.NVarChar(100), value: data.createdBy },
      }
    );
    return this.findDenialById(result.recordset[0].DenialId);
  }

  /**
   * Confirm a Candidate denial: bars the student from the exam and stamps the
   * appeal deadline. Only transitions rows currently in Candidate status
   * (guards against double-confirm races).
   * @param {number} denialId
   * @param {string} reviewedBy
   * @param {string|null} reviewNotes
   * @param {number} appealDays
   * @returns {Promise<object|null>}
   */
  async confirmDenial(denialId, reviewedBy, reviewNotes, appealDays) {
    await query(
      `UPDATE dbo.AttendanceDenial
          SET Status = N'Confirmed', ExamBarred = 1,
              ReviewedBy = @reviewedBy, ReviewedDate = GETUTCDATE(), ReviewNotes = @reviewNotes,
              AppealDeadline = CAST(DATEADD(DAY, @appealDays, GETUTCDATE()) AS DATE),
              ModifiedBy = @reviewedBy, ModifiedDate = GETUTCDATE()
        WHERE DenialId = @denialId AND IsActive = 1 AND Status = N'Candidate'`,
      {
        denialId: { type: sql.Int, value: denialId },
        reviewedBy: { type: sql.NVarChar(100), value: reviewedBy },
        reviewNotes: { type: sql.NVarChar(500), value: reviewNotes ?? null },
        appealDays: { type: sql.Int, value: appealDays },
      }
    );
    return this.findDenialById(denialId);
  }

  /**
   * Overturn a Candidate or Confirmed denial: dismisses it and lifts any exam bar.
   * @param {number} denialId
   * @param {string} reviewedBy
   * @param {string|null} reviewNotes
   * @returns {Promise<object|null>}
   */
  async overturnDenial(denialId, reviewedBy, reviewNotes) {
    await query(
      `UPDATE dbo.AttendanceDenial
          SET Status = N'Overturned', ExamBarred = 0,
              ReviewedBy = @reviewedBy, ReviewedDate = GETUTCDATE(), ReviewNotes = @reviewNotes,
              ModifiedBy = @reviewedBy, ModifiedDate = GETUTCDATE()
        WHERE DenialId = @denialId AND IsActive = 1 AND Status IN (N'Candidate', N'Confirmed')`,
      {
        denialId: { type: sql.Int, value: denialId },
        reviewedBy: { type: sql.NVarChar(100), value: reviewedBy },
        reviewNotes: { type: sql.NVarChar(500), value: reviewNotes ?? null },
      }
    );
    return this.findDenialById(denialId);
  }

  /**
   * Denials for a section+semester (staff Denial Management view), each flagged with
   * whether the student currently has a Pending excuse covering one of the absences
   * that pushed them over the threshold — confirmation is blocked while that's true.
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getDenialsBySection(sectionId, semesterId) {
    const result = await query(
      `SELECT d.DenialId, d.WarningId, d.StudentId, st.StudentNumber, st.FullName,
              d.SectionId, d.SemesterId, d.AttendancePercentAtIssue, d.Status, d.ExamBarred,
              d.ReviewedBy, d.ReviewedDate, d.ReviewNotes, d.AppealDeadline,
              d.CreatedDate,
              CASE WHEN EXISTS (
                SELECT 1 FROM dbo.AttendanceExcuse ex
                 WHERE ex.StudentId = d.StudentId AND ex.Status = N'Pending' AND ex.IsActive = 1
                   AND EXISTS (
                     SELECT 1 FROM dbo.AttendanceRecord r
                       JOIN dbo.AttendanceSession s ON s.SessionId = r.SessionId
                      WHERE r.StudentId = d.StudentId AND s.SectionId = d.SectionId
                        AND r.Status = N'Absent'
                        AND (
                          (ex.SessionId IS NOT NULL AND ex.SessionId = r.SessionId)
                          OR (ex.SessionId IS NULL AND s.SessionDate BETWEEN ex.DateFrom AND ex.DateTo)
                        )
                   )
              ) THEN 1 ELSE 0 END AS HasPendingExcuse
         FROM dbo.AttendanceDenial d
         JOIN ${EXT.Student} st ON st.StudentId = d.StudentId
        WHERE d.SectionId = @sectionId AND d.SemesterId = @semesterId AND d.IsActive = 1
        ORDER BY d.Status ASC, d.CreatedDate DESC`,
      {
        sectionId: { type: sql.Int, value: sectionId },
        semesterId: { type: sql.Int, value: semesterId },
      }
    );
    return result.recordset;
  }

  /**
   * Whether a student has a Pending (unreviewed) excuse covering any of their Absent
   * sessions in a section — used to block confirmation of a denial candidate.
   * @param {number} studentId
   * @param {number} sectionId
   * @returns {Promise<boolean>}
   */
  async hasPendingExcuseCoveringAbsences(studentId, sectionId) {
    const result = await query(
      `SELECT CASE WHEN EXISTS (
                SELECT 1 FROM dbo.AttendanceExcuse ex
                 WHERE ex.StudentId = @studentId AND ex.Status = N'Pending' AND ex.IsActive = 1
                   AND EXISTS (
                     SELECT 1 FROM dbo.AttendanceRecord r
                       JOIN dbo.AttendanceSession s ON s.SessionId = r.SessionId
                      WHERE r.StudentId = @studentId AND s.SectionId = @sectionId
                        AND r.Status = N'Absent'
                        AND (
                          (ex.SessionId IS NOT NULL AND ex.SessionId = r.SessionId)
                          OR (ex.SessionId IS NULL AND s.SessionDate BETWEEN ex.DateFrom AND ex.DateTo)
                        )
                   )
              ) THEN 1 ELSE 0 END AS Blocked`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
      }
    );
    return result.recordset[0].Blocked === 1;
  }

  /**
   * Whether a student is currently barred from exams in a section by a Confirmed
   * (or Final) attendance denial. Safe to call defensively from sibling modules
   * (e.g. Exam Management) — a missing/absent row is treated as not-barred via
   * natural LEFT JOIN / empty-recordset behaviour, never throws for a clean student.
   * @param {number} studentId
   * @param {number} sectionId
   * @returns {Promise<boolean>}
   */
  async isStudentBarred(studentId, sectionId) {
    const result = await query(
      `SELECT TOP 1 1 AS Hit
         FROM dbo.AttendanceDenial
        WHERE StudentId = @studentId AND SectionId = @sectionId
          AND Status IN (N'Confirmed', N'Final') AND ExamBarred = 1 AND IsActive = 1`,
      {
        studentId: { type: sql.Int, value: studentId },
        sectionId: { type: sql.Int, value: sectionId },
      }
    );
    return result.recordset.length > 0;
  }
}

export default new AttendanceRepository();
