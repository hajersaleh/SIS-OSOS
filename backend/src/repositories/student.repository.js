/**
 * @file repositories/student.repository.js
 * @description Data-access layer for the Student Management module. All SQL is
 * parameterized and executed through the shared mssql pool (`infra/db.js`).
 * No business logic lives here — only persistence and query composition.
 *
 * Tables:  Student, StudentStatusHistory, StudentHold, StudentTermRecord,
 *          StudentCourseEnrollment, RegistrationRequest, ServiceRequest,
 *          TranscriptIssueLog, NumberingScheme
 * View:    vw_StudentProfile (program/major/batch/campus/advisor joins)
 *
 * Soft delete convention: rows carry IsActive; deletes flip IsActive = 0.
 */

import { randomBytes } from 'node:crypto';

import db from '../infra/db.js';
import { AppError } from '../shared/errors.js';
import { campusInClause } from '../shared/rbac/campusScope.js';

const { sql } = db;

/**
 * Columns that may be targeted by `sort`. Guards against SQL injection through
 * the ORDER BY clause (which cannot be parameterized).
 * @type {Record<string, string>}
 */
const SORTABLE_COLUMNS = Object.freeze({
  studentNumber: 'StudentNumber',
  fullName: 'FullName',
  firstName: 'FirstName',
  lastName: 'LastName',
  enrollmentDate: 'EnrollmentDate',
  currentStatus: 'CurrentStatus',
  cumulativeGpa: 'CumulativeGPA',
  createdDate: 'CreatedDate',
});

const DEFAULT_SORT = 'CreatedDate DESC';

/**
 * Translate an API `sort` string (`field:asc|desc`) into a safe ORDER BY clause.
 * @param {string|undefined} sort
 * @param {string} [alias] - table alias prefix, if any
 * @returns {string}
 */
function buildOrderBy(sort, alias = '') {
  if (!sort) return `${alias}${DEFAULT_SORT}`;
  const [field, dirRaw] = String(sort).split(':');
  const column = SORTABLE_COLUMNS[field];
  if (!column) return `${alias}${DEFAULT_SORT}`;
  const dir = String(dirRaw).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  return `${alias}${column} ${dir}`;
}

export class StudentRepository {
  /**
   * Paginated, filtered student list backed by vw_StudentProfile.
   * @param {object} args
   * @param {number} args.page - 1-based page index
   * @param {number} args.size - page size
   * @param {string} [args.sort] - `field:asc|desc`
   * @param {object} [args.filters]
   * @param {string[]|string} [args.filters.status]
   * @param {number} [args.filters.campusId]
   * @param {number} [args.filters.programId]
   * @param {number} [args.filters.batchId]
   * @param {number} [args.filters.semesterId]
   * @param {string} [args.filters.search]
   * @param {number[]|null} [args.effectiveCampusIds] - row-level security scope
   *   from `shared/rbac/campusScope.js#getEffectiveCampusIds(req.user)`; `null`
   *   means unscoped (caller sees all campuses). This is ANDed on top of the
   *   optional `filters.campusId` UX filter above, not a substitute for it —
   *   a scoped caller narrowing further via `filters.campusId` to a campus
   *   outside their scope correctly yields zero rows rather than leaking data.
   * @returns {Promise<{ rows: object[], total: number }>}
   */
  async findAll({ page = 1, size = 20, sort, filters = {}, effectiveCampusIds = null }) {
    const params = {};
    const where = ['IsActive = 1'];

    if (filters.status) {
      const statuses = Array.isArray(filters.status) ? filters.status : [filters.status];
      const names = statuses.map((s, i) => {
        const key = `status${i}`;
        params[key] = { type: sql.NVarChar(30), value: s };
        return `@${key}`;
      });
      if (names.length) where.push(`CurrentStatus IN (${names.join(', ')})`);
    }
    if (filters.campusId != null) {
      params.campusId = { type: sql.Int, value: filters.campusId };
      where.push('CampusId = @campusId');
    }
    const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'CampusId' });
    if (scopeClause) where.push(scopeClause);
    if (filters.programId != null) {
      params.programId = { type: sql.Int, value: filters.programId };
      where.push('ProgramId = @programId');
    }
    if (filters.batchId != null) {
      params.batchId = { type: sql.Int, value: filters.batchId };
      where.push('BatchId = @batchId');
    }
    if (filters.semesterId != null) {
      params.semesterId = { type: sql.Int, value: filters.semesterId };
      where.push('CurrentSemesterId = @semesterId');
    }
    if (filters.search) {
      params.search = { type: sql.NVarChar(200), value: `%${filters.search}%` };
      where.push(
        '(FullName LIKE @search OR StudentNumber LIKE @search OR Email LIKE @search OR NationalId LIKE @search)',
      );
    }

    const whereSql = where.join(' AND ');
    const orderBy = buildOrderBy(sort);

    params.offset = { type: sql.Int, value: (page - 1) * size };
    params.limit = { type: sql.Int, value: size };

    const listSql = `
      SELECT *
      FROM dbo.vw_StudentProfile
      WHERE ${whereSql}
      ORDER BY ${orderBy}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;`;

    const countSql = `
      SELECT COUNT(1) AS Total
      FROM dbo.vw_StudentProfile
      WHERE ${whereSql};`;

    const [listResult, countResult] = await Promise.all([
      db.query(listSql, params),
      db.query(countSql, params),
    ]);

    return {
      rows: listResult.recordset,
      total: countResult.recordset[0]?.Total ?? 0,
    };
  }

  /**
   * Full student profile (view-backed joins) by surrogate id.
   * @param {number} studentId
   * @returns {Promise<object|null>}
   */
  async findById(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.vw_StudentProfile WHERE StudentId = @studentId AND IsActive = 1;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset[0] ?? null;
  }

  /**
   * @param {string} studentNumber
   * @returns {Promise<object|null>}
   */
  async findByStudentNumber(studentNumber) {
    const result = await db.query(
      `SELECT * FROM dbo.vw_StudentProfile WHERE StudentNumber = @studentNumber AND IsActive = 1;`,
      { studentNumber: { type: sql.NVarChar(50), value: studentNumber } },
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Resolve the student record linked to an AppUser (self-service).
   * @param {number} userId
   * @returns {Promise<object|null>}
   */
  async findByUserId(userId) {
    const result = await db.query(
      `SELECT * FROM dbo.vw_StudentProfile WHERE UserId = @userId AND IsActive = 1;`,
      { userId: { type: sql.Int, value: userId } },
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Atomically reserve the next serial for a numbering scheme and format the
   * resulting number (e.g. STU-2026-000001). Runs inside the supplied request
   * so it participates in the caller's transaction.
   * @param {import('mssql').Request} request
   * @param {string} schemeCode
   * @returns {Promise<string>}
   */
  async #nextNumber(request, schemeCode) {
    request.input('schemeCode', sql.NVarChar(50), schemeCode);
    const res = await request.query(`
      UPDATE dbo.NumberingScheme
      SET CurrentSerial = CurrentSerial + 1,
          ModifiedDate = SYSUTCDATETIME()
      OUTPUT
        inserted.Prefix,
        inserted.Root,
        inserted.CurrentSerial,
        inserted.Padding,
        inserted.Separator
      WHERE SchemeCode = @schemeCode AND IsActive = 1;`);

    const row = res.recordset[0];
    if (!row) {
      throw AppError.unprocessable(`Numbering scheme '${schemeCode}' is not configured`);
    }
    const sep = row.Separator ?? '';
    const serial = String(row.CurrentSerial).padStart(row.Padding ?? 6, '0');
    return [row.Prefix, row.Root, serial].filter((p) => p != null && p !== '').join(sep);
  }

  /**
   * Insert a new student, generating StudentNumber from NumberingScheme when not
   * supplied. Executes atomically. Returns the created row (view-backed).
   * @param {object} data - normalized student fields
   * @param {string} createdBy
   * @returns {Promise<object>}
   */
  async create(data, createdBy) {
    return db.transaction(async (_tx, makeRequest) => {
      const numberRequest = makeRequest();
      // Scheme code per Database/Seeds/01_NumberingSchemes.sql ('STUDENT', not the prefix 'STU').
      const studentNumber = data.studentNumber ?? (await this.#nextNumber(numberRequest, 'STUDENT'));

      const req = makeRequest();
      req.input('studentNumber', sql.NVarChar(50), studentNumber);
      req.input('userId', sql.Int, data.userId ?? null);
      req.input('applicationId', sql.Int, data.applicationId ?? null);
      req.input('batchId', sql.Int, data.batchId ?? null);
      req.input('programId', sql.Int, data.programId ?? null);
      req.input('majorId', sql.Int, data.majorId ?? null);
      req.input('studyPlanId', sql.Int, data.studyPlanId ?? null);
      req.input('campusId', sql.Int, data.campusId ?? null);
      req.input('nationalId', sql.NVarChar(50), data.nationalId ?? null);
      req.input('passportNumber', sql.NVarChar(50), data.passportNumber ?? null);
      req.input('firstName', sql.NVarChar(100), data.firstName);
      req.input('lastName', sql.NVarChar(100), data.lastName);
      req.input('firstNameAr', sql.NVarChar(100), data.firstNameAr ?? null);
      req.input('lastNameAr', sql.NVarChar(100), data.lastNameAr ?? null);
      req.input('dateOfBirth', sql.Date, data.dateOfBirth ?? null);
      req.input('gender', sql.NVarChar(10), data.gender ?? null);
      req.input('nationalityId', sql.Int, data.nationalityId ?? null);
      req.input('email', sql.NVarChar(256), data.email ?? null);
      req.input('personalEmail', sql.NVarChar(256), data.personalEmail ?? null);
      req.input('phone', sql.NVarChar(30), data.phone ?? null);
      req.input('photo', sql.NVarChar(500), data.photo ?? null);
      req.input('enrollmentDate', sql.Date, data.enrollmentDate ?? new Date());
      req.input('expectedGraduationYear', sql.Int, data.expectedGraduationYear ?? null);
      req.input('currentStatus', sql.NVarChar(30), data.currentStatus ?? 'Active');
      req.input('currentSemesterId', sql.Int, data.currentSemesterId ?? null);
      req.input('advisorId', sql.Int, data.advisorId ?? null);
      req.input('sponsorId', sql.Int, data.sponsorId ?? null);
      req.input('createdBy', sql.NVarChar(100), createdBy);

      const insert = await req.query(`
        INSERT INTO dbo.Student
          (StudentNumber, UserId, ApplicationId, BatchId, ProgramId, MajorId, StudyPlanId,
           CampusId, NationalId, PassportNumber, FirstName, LastName, FirstNameAr, LastNameAr,
           DateOfBirth, Gender, NationalityId, Email, PersonalEmail, Phone, Photo,
           EnrollmentDate, ExpectedGraduationYear, CurrentStatus, CurrentSemesterId,
           CumulativeGPA, TotalCreditHoursEarned, TotalCreditHoursAttempted,
           AdvisorId, SponsorId, CreatedBy, CreatedDate, IsActive)
        OUTPUT inserted.StudentId
        VALUES
          (@studentNumber, @userId, @applicationId, @batchId, @programId, @majorId, @studyPlanId,
           @campusId, @nationalId, @passportNumber, @firstName, @lastName, @firstNameAr, @lastNameAr,
           @dateOfBirth, @gender, @nationalityId, @email, @personalEmail, @phone, @photo,
           @enrollmentDate, @expectedGraduationYear, @currentStatus, @currentSemesterId,
           0, 0, 0, @advisorId, @sponsorId, @createdBy, SYSUTCDATETIME(), 1);`);

      const newId = insert.recordset[0].StudentId;

      const profileReq = makeRequest();
      profileReq.input('id', sql.Int, newId);
      const profile = await profileReq.query(
        `SELECT * FROM dbo.vw_StudentProfile WHERE StudentId = @id;`,
      );
      return profile.recordset[0];
    });
  }

  /**
   * Link a just-provisioned portal account to a student record (post-create,
   * since the account's username is the student's generated StudentNumber).
   * @param {number} studentId
   * @param {number} userId
   * @param {string} actor
   */
  async linkUserAccount(studentId, userId, actor) {
    await db.query(
      `UPDATE dbo.Student SET UserId = @userId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE StudentId = @studentId`,
      {
        userId: { type: sql.Int, value: userId },
        studentId: { type: sql.Int, value: studentId },
        actor: { type: sql.NVarChar(100), value: actor },
      },
    );
  }

  /**
   * Renew the student's ID card: resets CardIssueDate to today (pushing the
   * card's yearly expiry out another year, computed client-side) and bumps
   * CardRenewalCount. Deliberately does not touch EnrollmentDate.
   * @param {number} studentId
   * @param {string} actor
   * @returns {Promise<object|null>} updated profile row
   */
  async renewCard(studentId, actor) {
    await db.query(
      `UPDATE dbo.Student
         SET CardIssueDate = CAST(GETUTCDATE() AS DATE),
             CardRenewalCount = CardRenewalCount + 1,
             ModifiedBy = @actor,
             ModifiedDate = GETUTCDATE()
       WHERE StudentId = @studentId;`,
      {
        studentId: { type: sql.Int, value: studentId },
        actor: { type: sql.NVarChar(100), value: actor },
      },
    );
    return this.findById(studentId);
  }

  /**
   * Partial update of mutable student columns. Only provided keys are written.
   * @param {number} studentId
   * @param {object} updateData
   * @param {string} modifiedBy
   * @returns {Promise<object|null>} updated profile row
   */
  async update(studentId, updateData, modifiedBy) {
    const columnMap = {
      batchId: { col: 'BatchId', type: sql.Int },
      programId: { col: 'ProgramId', type: sql.Int },
      majorId: { col: 'MajorId', type: sql.Int },
      studyPlanId: { col: 'StudyPlanId', type: sql.Int },
      campusId: { col: 'CampusId', type: sql.Int },
      nationalId: { col: 'NationalId', type: sql.NVarChar(50) },
      passportNumber: { col: 'PassportNumber', type: sql.NVarChar(50) },
      firstName: { col: 'FirstName', type: sql.NVarChar(100) },
      lastName: { col: 'LastName', type: sql.NVarChar(100) },
      firstNameAr: { col: 'FirstNameAr', type: sql.NVarChar(100) },
      lastNameAr: { col: 'LastNameAr', type: sql.NVarChar(100) },
      dateOfBirth: { col: 'DateOfBirth', type: sql.Date },
      gender: { col: 'Gender', type: sql.NVarChar(10) },
      nationalityId: { col: 'NationalityId', type: sql.Int },
      email: { col: 'Email', type: sql.NVarChar(256) },
      personalEmail: { col: 'PersonalEmail', type: sql.NVarChar(256) },
      phone: { col: 'Phone', type: sql.NVarChar(30) },
      photo: { col: 'Photo', type: sql.NVarChar(500) },
      expectedGraduationYear: { col: 'ExpectedGraduationYear', type: sql.Int },
      currentSemesterId: { col: 'CurrentSemesterId', type: sql.Int },
      advisorId: { col: 'AdvisorId', type: sql.Int },
      sponsorId: { col: 'SponsorId', type: sql.Int },
    };

    const params = { studentId: { type: sql.Int, value: studentId }, modifiedBy: { type: sql.NVarChar(100), value: modifiedBy } };
    const sets = [];
    for (const [key, meta] of Object.entries(columnMap)) {
      if (Object.prototype.hasOwnProperty.call(updateData, key)) {
        params[key] = { type: meta.type, value: updateData[key] ?? null };
        sets.push(`${meta.col} = @${key}`);
      }
    }

    if (sets.length === 0) return this.findById(studentId);

    sets.push('ModifiedBy = @modifiedBy', 'ModifiedDate = SYSUTCDATETIME()');

    await db.query(
      `UPDATE dbo.Student SET ${sets.join(', ')} WHERE StudentId = @studentId AND IsActive = 1;`,
      params,
    );
    return this.findById(studentId);
  }

  /**
   * Change CurrentStatus and record the transition in StudentStatusHistory, atomically.
   * @param {number} studentId
   * @param {string} newStatus
   * @param {string} changedBy
   * @param {string} [reason]
   * @param {number|null} [workflowInstanceId]
   * @returns {Promise<{ oldStatus: string, newStatus: string }>}
   */
  async updateStatus(studentId, newStatus, changedBy, reason = null, workflowInstanceId = null) {
    return db.transaction(async (_tx, makeRequest) => {
      const currentReq = makeRequest();
      currentReq.input('studentId', sql.Int, studentId);
      const current = await currentReq.query(
        `SELECT CurrentStatus FROM dbo.Student WHERE StudentId = @studentId AND IsActive = 1;`,
      );
      if (current.recordset.length === 0) {
        throw AppError.notFound('Student', studentId);
      }
      const oldStatus = current.recordset[0].CurrentStatus;

      const updReq = makeRequest();
      updReq.input('studentId', sql.Int, studentId);
      updReq.input('newStatus', sql.NVarChar(30), newStatus);
      updReq.input('changedBy', sql.NVarChar(100), changedBy);
      await updReq.query(`
        UPDATE dbo.Student
        SET CurrentStatus = @newStatus, ModifiedBy = @changedBy, ModifiedDate = SYSUTCDATETIME()
        WHERE StudentId = @studentId AND IsActive = 1;`);

      const histReq = makeRequest();
      histReq.input('studentId', sql.Int, studentId);
      histReq.input('oldStatus', sql.NVarChar(30), oldStatus);
      histReq.input('newStatus', sql.NVarChar(30), newStatus);
      histReq.input('reason', sql.NVarChar(500), reason);
      histReq.input('changedBy', sql.NVarChar(100), changedBy);
      histReq.input('workflowInstanceId', sql.Int, workflowInstanceId);
      await histReq.query(`
        INSERT INTO dbo.StudentStatusHistory
          (StudentId, OldStatus, NewStatus, EffectiveDate, Reason, ChangedBy,
           WorkflowInstanceId, CreatedBy, CreatedDate, IsActive)
        VALUES
          (@studentId, @oldStatus, @newStatus, SYSUTCDATETIME(), @reason, @changedBy,
           @workflowInstanceId, @changedBy, SYSUTCDATETIME(), 1);`);

      return { oldStatus, newStatus };
    });
  }

  /**
   * Soft delete: flip IsActive to 0.
   * @param {number} studentId
   * @param {string} deletedBy
   * @returns {Promise<boolean>} true if a row was affected
   */
  async softDelete(studentId, deletedBy) {
    const result = await db.query(
      `UPDATE dbo.Student
       SET IsActive = 0, ModifiedBy = @deletedBy, ModifiedDate = SYSUTCDATETIME()
       WHERE StudentId = @studentId AND IsActive = 1;`,
      {
        studentId: { type: sql.Int, value: studentId },
        deletedBy: { type: sql.NVarChar(100), value: deletedBy },
      },
    );
    return result.rowsAffected[0] > 0;
  }

  // ---- Term records -------------------------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getTermRecords(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentTermRecord
       WHERE StudentId = @studentId AND IsActive = 1
       ORDER BY SemesterId ASC;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset;
  }

  /**
   * @param {number} studentId
   * @param {number} semesterId
   * @returns {Promise<object|null>}
   */
  async getCurrentTermRecord(studentId, semesterId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentTermRecord
       WHERE StudentId = @studentId AND SemesterId = @semesterId AND IsActive = 1;`,
      {
        studentId: { type: sql.Int, value: studentId },
        semesterId: { type: sql.Int, value: semesterId },
      },
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Insert or update a term record for (student, semester).
   * @param {object} data
   * @returns {Promise<object>}
   */
  async upsertTermRecord(data) {
    const params = {
      studentId: { type: sql.Int, value: data.studentId },
      semesterId: { type: sql.Int, value: data.semesterId },
      creditHoursAttempted: { type: sql.Decimal(6, 2), value: data.creditHoursAttempted ?? 0 },
      creditHoursEarned: { type: sql.Decimal(6, 2), value: data.creditHoursEarned ?? 0 },
      termGpa: { type: sql.Decimal(4, 2), value: data.termGpa ?? null },
      cumulativeGpa: { type: sql.Decimal(4, 2), value: data.cumulativeGpa ?? null },
      academicStanding: { type: sql.NVarChar(50), value: data.academicStanding ?? null },
      isEnrolled: { type: sql.Bit, value: data.isEnrolled ?? 1 },
      actor: { type: sql.NVarChar(100), value: data.actor ?? 'system' },
    };

    const result = await db.query(
      `MERGE dbo.StudentTermRecord AS target
       USING (SELECT @studentId AS StudentId, @semesterId AS SemesterId) AS src
         ON target.StudentId = src.StudentId AND target.SemesterId = src.SemesterId
       WHEN MATCHED THEN
         UPDATE SET CreditHoursAttempted = @creditHoursAttempted,
                    CreditHoursEarned = @creditHoursEarned,
                    TermGPA = @termGpa,
                    CumulativeGPA = @cumulativeGpa,
                    AcademicStanding = @academicStanding,
                    IsEnrolled = @isEnrolled,
                    ModifiedBy = @actor,
                    ModifiedDate = SYSUTCDATETIME()
       WHEN NOT MATCHED THEN
         INSERT (StudentId, SemesterId, CreditHoursAttempted, CreditHoursEarned, TermGPA,
                 CumulativeGPA, AcademicStanding, IsEnrolled, RegistrationDate,
                 CreatedBy, CreatedDate, IsActive)
         VALUES (@studentId, @semesterId, @creditHoursAttempted, @creditHoursEarned, @termGpa,
                 @cumulativeGpa, @academicStanding, @isEnrolled, SYSUTCDATETIME(),
                 @actor, SYSUTCDATETIME(), 1)
       OUTPUT inserted.*;`,
      params,
    );
    return result.recordset[0];
  }

  // ---- Enrollments --------------------------------------------------------

  /**
   * Course enrollments for a student, optionally scoped to a semester.
   * @param {number} studentId
   * @param {number} [semesterId]
   * @returns {Promise<object[]>}
   */
  async getEnrollments(studentId, semesterId) {
    const params = { studentId: { type: sql.Int, value: studentId } };
    let semesterClause = '';
    if (semesterId != null) {
      params.semesterId = { type: sql.Int, value: semesterId };
      semesterClause = ' AND e.SemesterId = @semesterId';
    }
    const result = await db.query(
      `SELECT e.*, co.CourseCode, co.CourseName, cs.SectionCode, sem.SemesterName, sem.SemesterCode
       FROM dbo.StudentCourseEnrollment e
       LEFT JOIN dbo.CourseSection cs ON cs.SectionId = e.CourseSectionId
       LEFT JOIN dbo.CourseOffering off ON off.OfferingId = cs.OfferingId
       LEFT JOIN dbo.Course co ON co.CourseId = off.CourseId
       LEFT JOIN dbo.Semester sem ON sem.SemesterId = e.SemesterId
       WHERE e.StudentId = @studentId AND e.IsActive = 1${semesterClause}
       ORDER BY e.SemesterId ASC, e.EnrollmentId ASC;`,
      params,
    );
    return result.recordset;
  }

  // ---- Holds --------------------------------------------------------------

  /**
   * Active (unreleased) holds for a student.
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getHolds(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentHold
       WHERE StudentId = @studentId AND IsActive = 1
       ORDER BY ReleasedDate ASC, PlacedDate DESC;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset;
  }

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>} only holds not yet released
   */
  async getActiveHolds(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentHold
       WHERE StudentId = @studentId AND IsActive = 1 AND ReleasedDate IS NULL
       ORDER BY PlacedDate DESC;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset;
  }

  /**
   * @param {object} holdData
   * @returns {Promise<object>} created hold row
   */
  async placeHold(holdData) {
    const params = {
      studentId: { type: sql.Int, value: holdData.studentId },
      holdType: { type: sql.NVarChar(50), value: holdData.holdType },
      holdDescription: { type: sql.NVarChar(500), value: holdData.holdDescription ?? null },
      placedBy: { type: sql.NVarChar(100), value: holdData.placedBy },
      preventRegistration: { type: sql.Bit, value: holdData.preventRegistration ?? 0 },
      preventTranscript: { type: sql.Bit, value: holdData.preventTranscript ?? 0 },
      preventGraduation: { type: sql.Bit, value: holdData.preventGraduation ?? 0 },
    };
    const result = await db.query(
      `INSERT INTO dbo.StudentHold
         (StudentId, HoldType, HoldDescription, PlacedDate, PlacedBy,
          PreventRegistration, PreventTranscript, PreventGraduation,
          CreatedBy, CreatedDate, IsActive)
       OUTPUT inserted.*
       VALUES
         (@studentId, @holdType, @holdDescription, SYSUTCDATETIME(), @placedBy,
          @preventRegistration, @preventTranscript, @preventGraduation,
          @placedBy, SYSUTCDATETIME(), 1);`,
      params,
    );
    return result.recordset[0];
  }

  /**
   * Release a hold (sets ReleasedDate/ReleasedBy). Idempotent-safe: only affects
   * a currently-open hold.
   * @param {number} holdId
   * @param {string} releasedBy
   * @returns {Promise<object|null>} released hold row, or null if not found/open
   */
  async releaseHold(holdId, releasedBy) {
    const result = await db.query(
      `UPDATE dbo.StudentHold
       SET ReleasedDate = SYSUTCDATETIME(), ReleasedBy = @releasedBy,
           ModifiedBy = @releasedBy, ModifiedDate = SYSUTCDATETIME()
       OUTPUT inserted.*
       WHERE HoldId = @holdId AND IsActive = 1 AND ReleasedDate IS NULL;`,
      {
        holdId: { type: sql.Int, value: holdId },
        releasedBy: { type: sql.NVarChar(100), value: releasedBy },
      },
    );
    return result.recordset[0] ?? null;
  }

  /**
   * @param {number} holdId
   * @returns {Promise<object|null>}
   */
  async getHoldById(holdId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentHold WHERE HoldId = @holdId AND IsActive = 1;`,
      { holdId: { type: sql.Int, value: holdId } },
    );
    return result.recordset[0] ?? null;
  }

  // ---- Status history -----------------------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getStatusHistory(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.StudentStatusHistory
       WHERE StudentId = @studentId AND IsActive = 1
       ORDER BY EffectiveDate DESC, HistoryId DESC;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset;
  }

  // ---- Transcript issue log ----------------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getTranscriptLog(studentId) {
    const result = await db.query(
      `SELECT * FROM dbo.TranscriptIssueLog
       WHERE StudentId = @studentId AND IsActive = 1
       ORDER BY IssuedDate DESC;`,
      { studentId: { type: sql.Int, value: studentId } },
    );
    return result.recordset;
  }

  /**
   * @param {object} data
   * @returns {Promise<object>} created log row
   */
  async logTranscriptIssue(data) {
    const verificationCode = `TRX-${randomBytes(12).toString('hex').toUpperCase()}`;
    const params = {
      studentId: { type: sql.Int, value: data.studentId },
      issuedBy: { type: sql.NVarChar(100), value: data.issuedBy },
      purpose: { type: sql.NVarChar(200), value: data.purpose ?? null },
      isOfficial: { type: sql.Bit, value: data.isOfficial ?? 0 },
      deliveryMethod: { type: sql.NVarChar(50), value: data.deliveryMethod ?? null },
      fee: { type: sql.Decimal(10, 2), value: data.fee ?? 0 },
      verificationCode: { type: sql.NVarChar(40), value: verificationCode },
    };
    const result = await db.query(
      `INSERT INTO dbo.TranscriptIssueLog
         (StudentId, IssuedDate, IssuedBy, Purpose, IsOfficial, DeliveryMethod, Fee,
          VerificationCode, CreatedBy, CreatedDate, IsActive)
       OUTPUT inserted.*
       VALUES
         (@studentId, SYSUTCDATETIME(), @issuedBy, @purpose, @isOfficial, @deliveryMethod, @fee,
          @verificationCode, @issuedBy, SYSUTCDATETIME(), 1);`,
      params,
    );
    return result.recordset[0];
  }

  // ---- Aggregates / stats -------------------------------------------------

  /**
   * @returns {Promise<Record<string, number>>} CurrentStatus → count
   */
  async countByStatus() {
    const result = await db.query(
      `SELECT CurrentStatus, COUNT(1) AS Total
       FROM dbo.Student WHERE IsActive = 1
       GROUP BY CurrentStatus;`,
    );
    return Object.fromEntries(result.recordset.map((r) => [r.CurrentStatus, r.Total]));
  }

  /**
   * @returns {Promise<object[]>} [{ CampusId, CampusName, Total }]
   */
  async countByCampus() {
    const result = await db.query(
      `SELECT CampusId, CampusName, COUNT(1) AS Total
       FROM dbo.vw_StudentProfile WHERE IsActive = 1
       GROUP BY CampusId, CampusName
       ORDER BY Total DESC;`,
    );
    return result.recordset;
  }

  /**
   * @returns {Promise<object[]>} [{ ProgramId, ProgramName, Total }]
   */
  async countByProgram() {
    const result = await db.query(
      `SELECT ProgramId, ProgramName, COUNT(1) AS Total
       FROM dbo.vw_StudentProfile WHERE IsActive = 1
       GROUP BY ProgramId, ProgramName
       ORDER BY Total DESC;`,
    );
    return result.recordset;
  }

  // ---- Quick search -------------------------------------------------------

  /**
   * Lightweight typeahead search by name / number / email.
   * @param {string} queryText
   * @param {number} [limit]
   * @returns {Promise<object[]>}
   */
  async search(queryText, limit = 10) {
    const result = await db.query(
      `SELECT TOP (@limit) StudentId, StudentNumber, FullName, Email, CurrentStatus,
              ProgramName, CampusName
       FROM dbo.vw_StudentProfile
       WHERE IsActive = 1
         AND (FullName LIKE @q OR StudentNumber LIKE @q OR Email LIKE @q OR NationalId LIKE @q)
       ORDER BY FullName ASC;`,
      {
        limit: { type: sql.Int, value: limit },
        q: { type: sql.NVarChar(200), value: `%${queryText}%` },
      },
    );
    return result.recordset;
  }
}

export default new StudentRepository();
