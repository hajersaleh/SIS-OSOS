/**
 * @file assessment/repositories/assessment.repository.js
 * @description Data-access layer for the Assessment & Grades domain: assessment
 * plans/components, student marks, section grade sheets/entries, grade-change
 * requests, exam schedules/attendance, GPA & academic-standing history, and
 * grading scales.
 *
 * All SQL is parameterized via the shared `db` helper. Multi-row / multi-table
 * writes that must be atomic run inside a single DB transaction (`db.transaction`)
 * so partial writes cannot leave grades or GPA state inconsistent. No business
 * logic lives here — only persistence and query composition.
 */

import db, { sql } from '../../infra/db.js';
import { AppError } from '../../shared/errors.js';

/** Explicit type helpers for nullable / precise bindings. */
const nvarchar = (value, len = 255) => ({ type: sql.NVarChar(len), value: value ?? null });
const int = (value) => ({ type: sql.Int, value: value ?? null });
const bit = (value) => ({ type: sql.Bit, value: value == null ? null : value ? 1 : 0 });
const dec = (value, p = 10, s = 2) => ({ type: sql.Decimal(p, s), value: value ?? null });
const date = (value) => ({ type: sql.Date, value: value ?? null });

const AUDIT_INSERT = 'CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsActive';

export class AssessmentRepository {
  // ==========================================================================
  // Assessment Plan & Components
  // ==========================================================================

  /**
   * Fetch the assessment plan for a section together with its components.
   * @param {number} sectionId
   * @returns {Promise<{plan: object, components: object[]}|null>}
   */
  async getAssessmentPlan(sectionId) {
    const planRes = await db.query(
      `SELECT PlanId, SectionId, SemesterId, Status, TotalWeight,
              CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsActive
         FROM dbo.AssessmentPlan
        WHERE SectionId = @sectionId AND IsActive = 1;`,
      { sectionId },
    );
    const plan = planRes.recordset[0];
    if (!plan) return null;

    const components = await db.query(
      `SELECT ComponentId, PlanId, ComponentName, ComponentType, Weight, MaxMark,
              IsMandatory, DueDate, Description
         FROM dbo.AssessmentComponent
        WHERE PlanId = @planId AND IsActive = 1
        ORDER BY ComponentId;`,
      { planId: plan.PlanId },
    );
    return { plan, components: components.recordset };
  }

  /** @param {number} planId */
  async getPlanById(planId) {
    const res = await db.query(
      `SELECT PlanId, SectionId, SemesterId, Status, TotalWeight
         FROM dbo.AssessmentPlan WHERE PlanId = @planId AND IsActive = 1;`,
      { planId },
    );
    return res.recordset[0] ?? null;
  }

  /**
   * Create an assessment plan and its components atomically.
   * @param {{sectionId:number, semesterId:number, totalWeight?:number, createdBy:string, components:object[]}} data
   * @returns {Promise<number>} new PlanId
   */
  async createAssessmentPlan(data) {
    return db.transaction(async (_tx, mk) => {
      const head = await mk()
        .input('sectionId', sql.Int, data.sectionId)
        .input('semesterId', sql.Int, data.semesterId)
        .input('totalWeight', sql.Decimal(5, 2), data.totalWeight ?? 100)
        .input('createdBy', sql.NVarChar(100), data.createdBy)
        .query(`
          INSERT INTO dbo.AssessmentPlan
            (SectionId, SemesterId, Status, TotalWeight, ${AUDIT_INSERT})
          OUTPUT inserted.PlanId
          VALUES (@sectionId, @semesterId, 'Draft', @totalWeight,
                  @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`);
      const planId = head.recordset[0].PlanId;

      for (const c of data.components ?? []) {
        await this.#insertComponent(mk, planId, c, data.createdBy);
      }
      return planId;
    });
  }

  /** Insert a single component using a transaction-bound request factory. */
  async #insertComponent(mk, planId, c, createdBy) {
    await mk()
      .input('planId', sql.Int, planId)
      .input('componentName', sql.NVarChar(100), c.componentName)
      .input('componentType', sql.NVarChar(30), c.componentType)
      .input('weight', sql.Decimal(5, 2), c.weight)
      .input('maxMark', sql.Decimal(10, 2), c.maxMark)
      .input('isMandatory', sql.Bit, c.isMandatory == null ? 1 : c.isMandatory ? 1 : 0)
      .input('dueDate', sql.Date, c.dueDate ?? null)
      .input('description', sql.NVarChar(500), c.description ?? null)
      .input('createdBy', sql.NVarChar(100), createdBy)
      .query(`
        INSERT INTO dbo.AssessmentComponent
          (PlanId, ComponentName, ComponentType, Weight, MaxMark, IsMandatory,
           DueDate, Description, ${AUDIT_INSERT})
        VALUES (@planId, @componentName, @componentType, @weight, @maxMark, @isMandatory,
                @dueDate, @description,
                @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`);
  }

  /**
   * Transition an assessment plan's status.
   * @param {number} planId
   * @param {'Draft'|'Published'|'Locked'} status
   * @param {string} by
   */
  async updatePlanStatus(planId, status, by) {
    const res = await db.query(
      `UPDATE dbo.AssessmentPlan
          SET Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE PlanId = @planId AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      { planId, status: nvarchar(status, 20), by: nvarchar(by, 100) },
    );
    return res.recordset[0].affected > 0;
  }

  /** @param {object} data */
  async addComponent(data) {
    const res = await db.query(
      `INSERT INTO dbo.AssessmentComponent
         (PlanId, ComponentName, ComponentType, Weight, MaxMark, IsMandatory,
          DueDate, Description, ${AUDIT_INSERT})
       OUTPUT inserted.ComponentId
       VALUES (@planId, @componentName, @componentType, @weight, @maxMark, @isMandatory,
               @dueDate, @description,
               @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`,
      {
        planId: int(data.planId),
        componentName: nvarchar(data.componentName, 100),
        componentType: nvarchar(data.componentType, 30),
        weight: dec(data.weight, 5, 2),
        maxMark: dec(data.maxMark, 10, 2),
        isMandatory: bit(data.isMandatory ?? 1),
        dueDate: date(data.dueDate),
        description: nvarchar(data.description, 500),
        createdBy: nvarchar(data.createdBy, 100),
      },
    );
    return res.recordset[0].ComponentId;
  }

  /** @param {number} id @param {object} data */
  async updateComponent(id, data) {
    const res = await db.query(
      `UPDATE dbo.AssessmentComponent
          SET ComponentName = @componentName, ComponentType = @componentType,
              Weight = @weight, MaxMark = @maxMark, IsMandatory = @isMandatory,
              DueDate = @dueDate, Description = @description,
              ModifiedBy = @modifiedBy, ModifiedDate = GETUTCDATE()
        WHERE ComponentId = @id AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      {
        id,
        componentName: nvarchar(data.componentName, 100),
        componentType: nvarchar(data.componentType, 30),
        weight: dec(data.weight, 5, 2),
        maxMark: dec(data.maxMark, 10, 2),
        isMandatory: bit(data.isMandatory ?? 1),
        dueDate: date(data.dueDate),
        description: nvarchar(data.description, 500),
        modifiedBy: nvarchar(data.modifiedBy, 100),
      },
    );
    return res.recordset[0].affected > 0;
  }

  /** Soft-delete a component. @param {number} id @param {string} by */
  async deleteComponent(id, by) {
    const res = await db.query(
      `UPDATE dbo.AssessmentComponent
          SET IsActive = 0, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE ComponentId = @id AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      { id, by: nvarchar(by, 100) },
    );
    return res.recordset[0].affected > 0;
  }

  // ==========================================================================
  // Student Marks
  // ==========================================================================

  /**
   * All enrolled students in the section with their mark for one component.
   * @param {number} componentId
   */
  async getStudentMarks(componentId) {
    const res = await db.query(
      `SELECT c.ComponentId, c.MaxMark, e.EnrollmentId, e.StudentId,
              s.StudentNumber, s.FullName,
              m.MarkId, m.Mark,
              CASE WHEN m.Mark IS NOT NULL AND c.MaxMark > 0
                   THEN CAST(m.Mark / c.MaxMark * 100 AS DECIMAL(5,2)) END AS Percentage,
              m.IsExcused, m.Notes, m.EnteredBy, m.EnteredDate, m.ReviewedBy
         FROM dbo.AssessmentComponent c
         JOIN dbo.AssessmentPlan p          ON p.PlanId = c.PlanId
         JOIN dbo.StudentCourseEnrollment e ON e.CourseSectionId = p.SectionId AND e.IsActive = 1
         JOIN dbo.Student s                 ON s.StudentId = e.StudentId
         LEFT JOIN dbo.StudentAssessmentMark m
                ON m.ComponentId = c.ComponentId AND m.StudentId = e.StudentId AND m.IsActive = 1
        WHERE c.ComponentId = @componentId AND c.IsActive = 1
        ORDER BY s.StudentNumber;`,
      { componentId },
    );
    return res.recordset;
  }

  /**
   * Full grade matrix for a plan: every component × every enrolled student's mark
   * (flat rows; the service/UI pivots into a spreadsheet).
   * @param {number} planId
   */
  async getSectionMarks(planId) {
    const res = await db.query(
      `SELECT e.EnrollmentId, e.StudentId, s.StudentNumber, s.FullName,
              c.ComponentId, c.ComponentName, c.ComponentType, c.Weight, c.MaxMark,
              m.MarkId, m.Mark,
              CASE WHEN m.Mark IS NOT NULL AND c.MaxMark > 0
                   THEN CAST(m.Mark / c.MaxMark * 100 AS DECIMAL(5,2)) END AS Percentage,
              m.IsExcused, m.Notes
         FROM dbo.AssessmentPlan p
         JOIN dbo.StudentCourseEnrollment e ON e.CourseSectionId = p.SectionId AND e.IsActive = 1
         JOIN dbo.Student s                 ON s.StudentId = e.StudentId
         CROSS JOIN dbo.AssessmentComponent c
         LEFT JOIN dbo.StudentAssessmentMark m
                ON m.ComponentId = c.ComponentId AND m.StudentId = e.StudentId AND m.IsActive = 1
        WHERE p.PlanId = @planId AND c.PlanId = @planId AND c.IsActive = 1
        ORDER BY s.StudentNumber, c.ComponentId;`,
      { planId },
    );
    return res.recordset;
  }

  /** MERGE SQL body shared by single + bulk mark upsert. */
  #markMergeSql() {
    return `
      MERGE dbo.StudentAssessmentMark AS tgt
      USING (SELECT @componentId AS ComponentId, @studentId AS StudentId) AS src
         ON tgt.ComponentId = src.ComponentId AND tgt.StudentId = src.StudentId
      WHEN MATCHED THEN
        UPDATE SET Mark = @mark, IsExcused = @isExcused, Notes = @notes,
                   EnteredBy = @enteredBy, EnteredDate = GETUTCDATE(),
                   ModifiedBy = @enteredBy, ModifiedDate = GETUTCDATE(), IsActive = 1
      WHEN NOT MATCHED THEN
        INSERT (ComponentId, StudentId, EnrollmentId, Mark, IsExcused, Notes,
                EnteredBy, EnteredDate, ${AUDIT_INSERT})
        VALUES (@componentId, @studentId, @enrollmentId, @mark, @isExcused, @notes,
                @enteredBy, GETUTCDATE(),
                @enteredBy, GETUTCDATE(), @enteredBy, GETUTCDATE(), 1);`;
  }

  #bindMark(req, m, enteredBy) {
    return req
      .input('componentId', sql.Int, m.componentId)
      .input('studentId', sql.Int, m.studentId)
      .input('enrollmentId', sql.Int, m.enrollmentId)
      .input('mark', sql.Decimal(10, 2), m.mark ?? null)
      .input('isExcused', sql.Bit, m.isExcused ? 1 : 0)
      .input('notes', sql.NVarChar(500), m.notes ?? null)
      .input('enteredBy', sql.NVarChar(100), enteredBy);
  }

  /** Insert or update a single mark (keyed on ComponentId + StudentId). */
  async upsertMark(data) {
    const res = await this.#bindMark(await db.request(), data, data.enteredBy).query(this.#markMergeSql());
    return res.rowsAffected[0] > 0;
  }

  /**
   * Batch upsert marks for a plan in one transaction.
   * @param {object[]} marksArray - {componentId, studentId, enrollmentId, mark, isExcused, notes}
   * @param {string} enteredBy
   */
  async bulkUpsertMarks(marksArray, enteredBy) {
    const mergeSql = this.#markMergeSql();
    return db.transaction(async (_tx, mk) => {
      let affected = 0;
      for (const m of marksArray) {
        const res = await this.#bindMark(mk(), m, enteredBy).query(mergeSql);
        affected += res.rowsAffected[0];
      }
      return affected;
    });
  }

  // ==========================================================================
  // Grade Sheet & Entries
  // ==========================================================================

  /** @param {number} sectionId */
  async getGradeSheet(sectionId) {
    const sheetRes = await db.query(
      `SELECT SheetId, SectionId, SemesterId, Status,
              SubmittedBy, SubmittedDate, ApprovedBy, ApprovedDate,
              PublishedDate, WorkflowInstanceId,
              CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsActive
         FROM dbo.SectionGradeSheet
        WHERE SectionId = @sectionId AND IsActive = 1;`,
      { sectionId },
    );
    const sheet = sheetRes.recordset[0];
    if (!sheet) return null;

    const entries = await db.query(
      `SELECT ge.EntryId, ge.SheetId, ge.StudentId, ge.EnrollmentId,
              ge.TotalPercent, ge.LetterGrade, ge.GradePoints, ge.IsPassed,
              ge.IsAbsent, ge.Notes, s.StudentNumber, s.FullName
         FROM dbo.SectionGradeEntry ge
         JOIN dbo.Student s ON s.StudentId = ge.StudentId
        WHERE ge.SheetId = @sheetId
        ORDER BY s.StudentNumber;`,
      { sheetId: sheet.SheetId },
    );
    return { sheet, entries: entries.recordset };
  }

  /** @param {number} sheetId */
  async getGradeSheetById(sheetId) {
    const res = await db.query(
      `SELECT SheetId, SectionId, SemesterId, Status, WorkflowInstanceId
         FROM dbo.SectionGradeSheet WHERE SheetId = @sheetId AND IsActive = 1;`,
      { sheetId },
    );
    return res.recordset[0] ?? null;
  }

  /**
   * Return the existing draft sheet for a section or create one.
   * @param {{sectionId:number, semesterId:number, createdBy:string}} data
   */
  async getOrCreateGradeSheet(data) {
    const existing = await db.query(
      `SELECT SheetId, Status FROM dbo.SectionGradeSheet
        WHERE SectionId = @sectionId AND IsActive = 1;`,
      { sectionId: data.sectionId },
    );
    if (existing.recordset[0]) return existing.recordset[0].SheetId;
    return this.createGradeSheet(data);
  }

  /** @param {{sectionId:number, semesterId:number, createdBy:string}} data */
  async createGradeSheet(data) {
    const res = await db.query(
      `INSERT INTO dbo.SectionGradeSheet (SectionId, SemesterId, Status, ${AUDIT_INSERT})
       OUTPUT inserted.SheetId
       VALUES (@sectionId, @semesterId, 'Draft',
               @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`,
      {
        sectionId: int(data.sectionId),
        semesterId: int(data.semesterId),
        createdBy: nvarchar(data.createdBy, 100),
      },
    );
    return res.recordset[0].SheetId;
  }

  /**
   * Transition grade-sheet status and stamp the relevant actor/date columns.
   * @param {number} sheetId
   * @param {'Draft'|'Submitted'|'Approved'|'Published'|'Locked'} status
   * @param {string} by
   * @param {number|null} [workflowInstanceId]
   */
  async updateGradeSheetStatus(sheetId, status, by, workflowInstanceId = null) {
    const stamp =
      status === 'Submitted'
        ? 'SubmittedBy = @by, SubmittedDate = GETUTCDATE(),'
        : status === 'Approved'
          ? 'ApprovedBy = @by, ApprovedDate = GETUTCDATE(),'
          : status === 'Published'
            ? 'PublishedDate = GETUTCDATE(),'
            : '';
    const wf = workflowInstanceId !== null ? 'WorkflowInstanceId = @wf,' : '';
    const res = await db.query(
      `UPDATE dbo.SectionGradeSheet
          SET Status = @status, ${stamp} ${wf}
              ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE SheetId = @sheetId AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      workflowInstanceId !== null
        ? { sheetId, status: nvarchar(status, 20), by: nvarchar(by, 100), wf: int(workflowInstanceId) }
        : { sheetId, status: nvarchar(status, 20), by: nvarchar(by, 100) },
    );
    return res.recordset[0].affected > 0;
  }

  #gradeEntryMergeSql() {
    return `
      MERGE dbo.SectionGradeEntry AS tgt
      USING (SELECT @sheetId AS SheetId, @studentId AS StudentId) AS src
         ON tgt.SheetId = src.SheetId AND tgt.StudentId = src.StudentId
      WHEN MATCHED THEN
        UPDATE SET TotalPercent = @totalPercent, LetterGrade = @letterGrade,
                   GradePoints = @gradePoints, IsPassed = @isPassed,
                   IsAbsent = @isAbsent, Notes = @notes,
                   ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHEN NOT MATCHED THEN
        INSERT (SheetId, StudentId, EnrollmentId, TotalPercent, LetterGrade,
                GradePoints, IsPassed, IsAbsent, Notes, ${AUDIT_INSERT})
        VALUES (@sheetId, @studentId, @enrollmentId, @totalPercent, @letterGrade,
                @gradePoints, @isPassed, @isAbsent, @notes,
                @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`;
  }

  #bindGradeEntry(req, e, by) {
    return req
      .input('sheetId', sql.Int, e.sheetId)
      .input('studentId', sql.Int, e.studentId)
      .input('enrollmentId', sql.Int, e.enrollmentId)
      .input('totalPercent', sql.Decimal(5, 2), e.totalPercent ?? null)
      .input('letterGrade', sql.NVarChar(5), e.letterGrade ?? null)
      .input('gradePoints', sql.Decimal(4, 2), e.gradePoints ?? null)
      .input('isPassed', sql.Bit, e.isPassed == null ? null : e.isPassed ? 1 : 0)
      .input('isAbsent', sql.Bit, e.isAbsent ? 1 : 0)
      .input('notes', sql.NVarChar(500), e.notes ?? null)
      .input('by', sql.NVarChar(100), by);
  }

  /** @param {object} data @param {string} by */
  async upsertGradeEntry(data, by) {
    const res = await this.#bindGradeEntry(await db.request(), data, by).query(this.#gradeEntryMergeSql());
    return res.rowsAffected[0] > 0;
  }

  /**
   * Batch upsert computed grade entries in one transaction.
   * @param {number} sheetId
   * @param {object[]} entriesArray
   * @param {string} by
   */
  async bulkUpsertGradeEntries(sheetId, entriesArray, by) {
    const mergeSql = this.#gradeEntryMergeSql();
    return db.transaction(async (_tx, mk) => {
      let affected = 0;
      for (const e of entriesArray) {
        const res = await this.#bindGradeEntry(mk(), { ...e, sheetId }, by).query(mergeSql);
        affected += res.rowsAffected[0];
      }
      return affected;
    });
  }

  /**
   * Compute weighted percentages per student directly from stored marks.
   * Excused components are dropped and remaining weights re-normalised so an
   * excused student is not penalised. One row per enrolled student.
   * @param {number} sectionId
   */
  async computeSectionGrades(sectionId) {
    const res = await db.query(
      `WITH Marks AS (
          SELECT e.EnrollmentId, e.StudentId, c.Weight, c.MaxMark, m.Mark, m.IsExcused
            FROM dbo.AssessmentPlan p
            JOIN dbo.AssessmentComponent c     ON c.PlanId = p.PlanId AND c.IsActive = 1
            JOIN dbo.StudentCourseEnrollment e ON e.CourseSectionId = p.SectionId AND e.IsActive = 1
            LEFT JOIN dbo.StudentAssessmentMark m
                   ON m.ComponentId = c.ComponentId AND m.StudentId = e.StudentId AND m.IsActive = 1
           WHERE p.SectionId = @sectionId AND p.IsActive = 1
       )
       SELECT EnrollmentId, StudentId,
              CASE WHEN SUM(CASE WHEN ISNULL(IsExcused,0) = 0 THEN Weight ELSE 0 END) = 0
                   THEN 0
                   ELSE CAST(
                       SUM(CASE WHEN ISNULL(IsExcused,0) = 0
                                THEN (ISNULL(Mark,0) / NULLIF(MaxMark,0)) * Weight ELSE 0 END)
                       / SUM(CASE WHEN ISNULL(IsExcused,0) = 0 THEN Weight ELSE 0 END) * 100
                       AS DECIMAL(5,2))
              END AS TotalPercent,
              SUM(CASE WHEN m.Mark IS NULL AND ISNULL(m.IsExcused,0) = 0 THEN 1 ELSE 0 END) AS MissingCount
         FROM Marks m
        GROUP BY EnrollmentId, StudentId;`,
      { sectionId },
    );
    return res.recordset;
  }

  // ==========================================================================
  // Grade Change Requests
  // ==========================================================================

  /** @param {{status?:string, page?:number, pageSize?:number}} filters */
  async getGradeChangeRequests(filters = {}) {
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));
    const offset = (page - 1) * pageSize;
    const res = await db.query(
      `SELECT COUNT(1) OVER() AS TotalCount,
              r.RequestId, r.RequestNumber, r.SectionId, r.StudentId, r.EnrollmentId,
              r.OldGrade, r.NewGrade, r.Reason, r.SupportingDoc, r.Status,
              r.WorkflowInstanceId, r.CreatedBy, r.CreatedDate,
              s.StudentNumber, s.FullName
         FROM dbo.GradeChangeRequest r
         JOIN dbo.Student s ON s.StudentId = r.StudentId
        WHERE r.IsActive = 1
          AND (@status IS NULL OR r.Status = @status)
        ORDER BY r.CreatedDate DESC
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;`,
      {
        status: nvarchar(filters.status ?? null, 20),
        offset: int(offset),
        pageSize: int(pageSize),
      },
    );
    const rows = res.recordset;
    return { rows: rows.map(({ TotalCount, ...r }) => r), total: rows[0]?.TotalCount ?? 0, page, pageSize };
  }

  /** @param {number} requestId */
  async getGradeChangeRequestById(requestId) {
    const res = await db.query(
      `SELECT RequestId, RequestNumber, SectionId, StudentId, EnrollmentId,
              OldGrade, NewGrade, Reason, SupportingDoc, Status, WorkflowInstanceId
         FROM dbo.GradeChangeRequest WHERE RequestId = @requestId AND IsActive = 1;`,
      { requestId },
    );
    return res.recordset[0] ?? null;
  }

  /**
   * Create a grade-change request; generates the request number inside the TX.
   * @param {object} data
   */
  async createGradeChangeRequest(data) {
    return db.transaction(async (_tx, mk) => {
      const year = new Date().getUTCFullYear();
      const seqRes = await mk()
        .input('year', sql.Int, year)
        .query(
          `SELECT ISNULL(MAX(TRY_CONVERT(INT, RIGHT(RequestNumber, 6))), 0) + 1 AS Seq
             FROM dbo.GradeChangeRequest WHERE YEAR(CreatedDate) = @year;`,
        );
      const requestNumber = `GCR-${year}-${String(seqRes.recordset[0].Seq).padStart(6, '0')}`;

      const res = await mk()
        .input('requestNumber', sql.NVarChar(50), requestNumber)
        .input('sectionId', sql.Int, data.sectionId)
        .input('studentId', sql.Int, data.studentId)
        .input('enrollmentId', sql.Int, data.enrollmentId)
        .input('oldGrade', sql.NVarChar(5), data.oldGrade)
        .input('newGrade', sql.NVarChar(5), data.newGrade)
        .input('reason', sql.NVarChar(sql.MAX), data.reason)
        .input('supportingDoc', sql.NVarChar(500), data.supportingDoc ?? null)
        .input('createdBy', sql.NVarChar(100), data.createdBy)
        .query(`
          INSERT INTO dbo.GradeChangeRequest
            (RequestNumber, SectionId, StudentId, EnrollmentId, OldGrade, NewGrade,
             Reason, SupportingDoc, Status, ${AUDIT_INSERT})
          OUTPUT inserted.RequestId, inserted.RequestNumber
          VALUES (@requestNumber, @sectionId, @studentId, @enrollmentId, @oldGrade, @newGrade,
             @reason, @supportingDoc, 'Submitted',
             @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`);
      return res.recordset[0];
    });
  }

  /** @param {number} requestId @param {string} status @param {string} by @param {number|null} [workflowInstanceId] */
  async updateGradeChangeStatus(requestId, status, by, workflowInstanceId = null) {
    const wf = workflowInstanceId !== null ? 'WorkflowInstanceId = @wf,' : '';
    const res = await db.query(
      `UPDATE dbo.GradeChangeRequest
          SET Status = @status, ${wf}
              ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE RequestId = @requestId AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      workflowInstanceId !== null
        ? { requestId, status: nvarchar(status, 20), by: nvarchar(by, 100), wf: int(workflowInstanceId) }
        : { requestId, status: nvarchar(status, 20), by: nvarchar(by, 100) },
    );
    return res.recordset[0].affected > 0;
  }

  /**
   * Apply an approved grade change to the entry + underlying enrollment atomically.
   * @param {object} req grade-change request row
   * @param {number} gradePoints new grade points
   * @param {boolean} isPassed
   * @param {string} by
   */
  async applyGradeChange(req, gradePoints, isPassed, by) {
    return db.transaction(async (_tx, mk) => {
      await mk()
        .input('enrollmentId', sql.Int, req.EnrollmentId)
        .input('newGrade', sql.NVarChar(5), req.NewGrade)
        .input('gradePoints', sql.Decimal(4, 2), gradePoints)
        .input('isPassed', sql.Bit, isPassed ? 1 : 0)
        .input('by', sql.NVarChar(100), by)
        .query(`
          UPDATE dbo.StudentCourseEnrollment
             SET FinalGrade = @newGrade, GradePoints = @gradePoints, IsPassed = @isPassed,
                 ModifiedBy = @by, ModifiedDate = GETUTCDATE()
           WHERE EnrollmentId = @enrollmentId;`);
      await mk()
        .input('enrollmentId', sql.Int, req.EnrollmentId)
        .input('newGrade', sql.NVarChar(5), req.NewGrade)
        .input('gradePoints', sql.Decimal(4, 2), gradePoints)
        .input('isPassed', sql.Bit, isPassed ? 1 : 0)
        .query(`
          UPDATE dbo.SectionGradeEntry
             SET LetterGrade = @newGrade, GradePoints = @gradePoints, IsPassed = @isPassed
           WHERE EnrollmentId = @enrollmentId;`);
    });
  }

  // ==========================================================================
  // Exam Schedules & Attendance
  // ==========================================================================

  /** @param {number} sectionId */
  async getExamSchedules(sectionId) {
    const res = await db.query(
      `SELECT ExamId, SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime,
              RoomId, InvigilatorIds, Status, Notes, ParentExamId
         FROM dbo.ExamSchedule
        WHERE SectionId = @sectionId AND IsActive = 1
        ORDER BY ExamDate, StartTime;`,
      { sectionId },
    );
    return res.recordset;
  }

  /** @param {{semesterId?:number}} filters */
  async listExamSchedules(filters = {}) {
    const res = await db.query(
      `SELECT ExamId, SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime,
              RoomId, InvigilatorIds, Status, Notes, ParentExamId
         FROM dbo.ExamSchedule
        WHERE IsActive = 1
          AND (@semesterId IS NULL OR SemesterId = @semesterId)
        ORDER BY ExamDate, StartTime;`,
      { semesterId: int(filters.semesterId ?? null) },
    );
    return res.recordset;
  }

  /** @param {number} examId */
  async getExamById(examId) {
    const res = await db.query(
      `SELECT ExamId, SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime,
              RoomId, InvigilatorIds, Status, Notes, ParentExamId
         FROM dbo.ExamSchedule WHERE ExamId = @examId AND IsActive = 1;`,
      { examId: int(examId) },
    );
    return res.recordset[0] ?? null;
  }

  /**
   * Hard-constraint conflict scan for a proposed exam slot (W6-1). Mirrors the
   * timetable engine's findSlotConflicts shape: returns a keyed object, empty
   * when the slot is clean, so the service maps each key to its own error.
   *
   * `excludeExamId` lets an update re-check itself without colliding with its
   * own currently-stored row.
   *
   * @param {{sectionId:number, semesterId:number, examDate:string, startTime:string,
   *          endTime:string, roomId?:number|null, invigilatorIds?:string|null,
   *          excludeExamId?:number|null, maxExamsPerDay:number}} p
   */
  async findExamConflicts(p) {
    const conflicts = {};
    const base = {
      sectionId: int(p.sectionId),
      semesterId: int(p.semesterId),
      examDate: date(p.examDate),
      startTime: nvarchar(p.startTime, 20),
      endTime: nvarchar(p.endTime, 20),
      excludeExamId: int(p.excludeExamId ?? 0),
    };

    // 1. Student double-booking: anyone enrolled in this section who already sits
    //    another exam overlapping this window on the same date. Enrollment is the
    //    only reliable roster source (ExamAttendance rows don't exist until the day).
    const studentHit = await db.query(
      `SELECT TOP 1 s.StudentId, s.StudentNumber, s.FullName AS StudentName,
              x.ExamId AS OtherExamId, c.CourseCode AS OtherCourseCode,
              CONVERT(VARCHAR(5), x.StartTime, 108) AS OtherStartTime,
              CONVERT(VARCHAR(5), x.EndTime, 108) AS OtherEndTime,
              (SELECT COUNT(*) FROM dbo.StudentCourseEnrollment e2
                 JOIN dbo.ExamSchedule x2 ON x2.SectionId = e2.CourseSectionId
                WHERE e2.StudentId = s.StudentId AND e2.IsActive = 1 AND e2.Status = N'Enrolled'
                  AND x2.IsActive = 1 AND x2.Status <> N'Cancelled'
                  AND x2.ExamDate = @examDate AND x2.ExamId <> @excludeExamId
                  AND @startTime < x2.EndTime AND @endTime > x2.StartTime) AS OverlapCount
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.Student s ON s.StudentId = e.StudentId
         JOIN dbo.StudentCourseEnrollment e2 ON e2.StudentId = e.StudentId
              AND e2.IsActive = 1 AND e2.Status = N'Enrolled'
         JOIN dbo.ExamSchedule x ON x.SectionId = e2.CourseSectionId
              AND x.IsActive = 1 AND x.Status <> N'Cancelled'
         JOIN dbo.CourseSection cs ON cs.SectionId = x.SectionId
         JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
         JOIN dbo.Course c ON c.CourseId = co.CourseId
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
          AND x.ExamDate = @examDate
          AND x.ExamId <> @excludeExamId
          AND @startTime < x.EndTime AND @endTime > x.StartTime`,
      base,
    );
    if (studentHit.recordset[0]) conflicts.student = studentHit.recordset[0];

    // 2. Max exams per day for any student on this section's roster (policy-driven).
    const perDayHit = await db.query(
      `SELECT TOP 1 s.StudentId, s.StudentNumber, s.FullName AS StudentName, x.ExamCount
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.Student s ON s.StudentId = e.StudentId
         CROSS APPLY (
             SELECT COUNT(*) AS ExamCount
               FROM dbo.StudentCourseEnrollment e2
               JOIN dbo.ExamSchedule x2 ON x2.SectionId = e2.CourseSectionId
              WHERE e2.StudentId = e.StudentId AND e2.IsActive = 1 AND e2.Status = N'Enrolled'
                AND x2.IsActive = 1 AND x2.Status <> N'Cancelled'
                AND x2.ExamDate = @examDate AND x2.ExamId <> @excludeExamId
         ) x
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
          AND x.ExamCount >= @maxPerDay
        ORDER BY x.ExamCount DESC`,
      { ...base, maxPerDay: int(p.maxExamsPerDay) },
    );
    if (perDayHit.recordset[0]) conflicts.perDay = perDayHit.recordset[0];

    if (p.roomId) {
      // 3. Room double-booking.
      const roomHit = await db.query(
        `SELECT TOP 1 x.ExamId AS OtherExamId, c.CourseCode AS OtherCourseCode,
                CONVERT(VARCHAR(5), x.StartTime, 108) AS OtherStartTime,
                CONVERT(VARCHAR(5), x.EndTime, 108) AS OtherEndTime
           FROM dbo.ExamSchedule x
           JOIN dbo.CourseSection cs ON cs.SectionId = x.SectionId
           JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
           JOIN dbo.Course c ON c.CourseId = co.CourseId
          WHERE x.RoomId = @roomId AND x.IsActive = 1 AND x.Status <> N'Cancelled'
            AND x.ExamDate = @examDate AND x.ExamId <> @excludeExamId
            AND @startTime < x.EndTime AND @endTime > x.StartTime`,
        { ...base, roomId: int(p.roomId) },
      );
      if (roomHit.recordset[0]) conflicts.room = roomHit.recordset[0];

      // 4. Room capacity vs the number of students actually sitting the exam.
      const capHit = await db.query(
        `SELECT r.RoomId, r.RoomCode, r.Capacity, r.IsBookable,
                (SELECT COUNT(*) FROM dbo.StudentCourseEnrollment e
                  WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1
                    AND e.Status = N'Enrolled') AS RosterSize
           FROM dbo.Room r
          WHERE r.RoomId = @roomId AND r.IsActive = 1`,
        { ...base, roomId: int(p.roomId) },
      );
      const room = capHit.recordset[0];
      if (!room) conflicts.roomMissing = { roomId: p.roomId };
      else if (!room.IsBookable) conflicts.roomNotBookable = room;
      else if (room.Capacity != null && room.RosterSize > room.Capacity) conflicts.capacity = room;
    }

    // 5. Invigilator double-booking. InvigilatorIds is a comma-separated staff-id
    //    list on the row, so overlap is tested by splitting both sides.
    if (p.invigilatorIds) {
      const invHit = await db.query(
        `SELECT TOP 1 x.ExamId AS OtherExamId, c.CourseCode AS OtherCourseCode,
                TRY_CAST(mine.value AS INT) AS StaffId
           FROM dbo.ExamSchedule x
           JOIN dbo.CourseSection cs ON cs.SectionId = x.SectionId
           JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
           JOIN dbo.Course c ON c.CourseId = co.CourseId
          CROSS APPLY STRING_SPLIT(@invigilatorIds, ',') AS mine
          CROSS APPLY STRING_SPLIT(ISNULL(x.InvigilatorIds, N''), ',') AS theirs
          WHERE x.IsActive = 1 AND x.Status <> N'Cancelled'
            AND x.ExamDate = @examDate AND x.ExamId <> @excludeExamId
            AND @startTime < x.EndTime AND @endTime > x.StartTime
            AND LTRIM(RTRIM(mine.value)) = LTRIM(RTRIM(theirs.value))
            AND LTRIM(RTRIM(mine.value)) <> N''`,
        { ...base, invigilatorIds: nvarchar(p.invigilatorIds, 4000) },
      );
      if (invHit.recordset[0]) conflicts.invigilator = invHit.recordset[0];
    }

    return conflicts;
  }

  /** @param {object} data */
  async createExamSchedule(data) {
    const res = await db.query(
      `INSERT INTO dbo.ExamSchedule
         (SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime, RoomId,
          InvigilatorIds, Status, Notes, ${AUDIT_INSERT})
       OUTPUT inserted.ExamId
       VALUES (@sectionId, @semesterId, @examType, @examDate, @startTime, @endTime, @roomId,
               @invigilatorIds, 'Scheduled', @notes,
               @createdBy, GETUTCDATE(), @createdBy, GETUTCDATE(), 1);`,
      {
        sectionId: int(data.sectionId),
        semesterId: int(data.semesterId),
        examType: nvarchar(data.examType, 20),
        examDate: date(data.examDate),
        startTime: nvarchar(data.startTime, 20),
        endTime: nvarchar(data.endTime, 20),
        roomId: int(data.roomId ?? null),
        invigilatorIds: nvarchar(data.invigilatorIds ?? null, 4000),
        notes: nvarchar(data.notes ?? null, 500),
        createdBy: nvarchar(data.createdBy, 100),
      },
    );
    return res.recordset[0].ExamId;
  }

  /** @param {number} id @param {object} data */
  async updateExamSchedule(id, data) {
    const res = await db.query(
      `UPDATE dbo.ExamSchedule
          SET ExamType = @examType, ExamDate = @examDate, StartTime = @startTime,
              EndTime = @endTime, RoomId = @roomId, InvigilatorIds = @invigilatorIds,
              Status = @status, Notes = @notes,
              ModifiedBy = @modifiedBy, ModifiedDate = GETUTCDATE()
        WHERE ExamId = @id AND IsActive = 1;
       SELECT @@ROWCOUNT AS affected;`,
      {
        id,
        examType: nvarchar(data.examType, 20),
        examDate: date(data.examDate),
        startTime: nvarchar(data.startTime, 20),
        endTime: nvarchar(data.endTime, 20),
        roomId: int(data.roomId ?? null),
        invigilatorIds: nvarchar(data.invigilatorIds ?? null, 4000),
        status: nvarchar(data.status ?? 'Scheduled', 20),
        notes: nvarchar(data.notes ?? null, 500),
        modifiedBy: nvarchar(data.modifiedBy, 100),
      },
    );
    return res.recordset[0].affected > 0;
  }

  /**
   * Upsert exam attendance rows in one transaction.
   * @param {number} examId
   * @param {Array<{studentId:number, status:string}>} records
   * @param {string} markedBy
   */
  async upsertExamAttendance(examId, records, markedBy) {
    return db.transaction(async (_tx, mk) => {
      let affected = 0;
      for (const r of records) {
        const res = await mk()
          .input('examId', sql.Int, examId)
          .input('studentId', sql.Int, r.studentId)
          .input('status', sql.NVarChar(20), r.status)
          .input('markedBy', sql.NVarChar(100), markedBy)
          .query(`
            MERGE dbo.ExamAttendance AS tgt
            USING (SELECT @examId AS ExamId, @studentId AS StudentId) AS src
               ON tgt.ExamId = src.ExamId AND tgt.StudentId = src.StudentId
            WHEN MATCHED THEN
              UPDATE SET Status = @status, MarkedBy = @markedBy, MarkedDate = GETUTCDATE(),
                         ModifiedBy = @markedBy, ModifiedDate = GETUTCDATE()
            WHEN NOT MATCHED THEN
              INSERT (ExamId, StudentId, Status, MarkedBy, MarkedDate, ${AUDIT_INSERT})
              VALUES (@examId, @studentId, @status, @markedBy, GETUTCDATE(),
                      @markedBy, GETUTCDATE(), @markedBy, GETUTCDATE(), 1);`);
        affected += res.rowsAffected[0];
      }
      return affected;
    });
  }

  // ==========================================================================
  // Exam Depth — Make-up Exams, Seats, Invigilators, Incidents  (WP-3.5)
  // ==========================================================================

  /**
   * Create a make-up exam sitting linked to a parent exam via ParentExamId.
   * Section/Semester are inherited from the parent (a make-up exam belongs to
   * the same section as the exam it replaces).
   * @param {number} parentExamId
   * @param {{examDate:string, startTime:string, endTime:string, roomId?:number|null, notes?:string|null, invigilatorIds?:string|null}} data
   * @param {{by:string}} ctx
   * @returns {Promise<number|null>} new ExamId, or null if the parent does not exist
   */
  async createMakeupExam(parentExamId, data, ctx) {
    const parent = await this.getExamById(parentExamId);
    if (!parent) return null;
    const res = await db.query(
      `INSERT INTO dbo.ExamSchedule
         (SectionId, SemesterId, ExamType, ExamDate, StartTime, EndTime, RoomId,
          InvigilatorIds, Status, Notes, ParentExamId, ${AUDIT_INSERT})
       OUTPUT inserted.ExamId
       VALUES (@sectionId, @semesterId, 'Makeup', @examDate, @startTime, @endTime, @roomId,
               @invigilatorIds, 'Scheduled', @notes, @parentExamId,
               @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`,
      {
        sectionId: int(parent.SectionId),
        semesterId: int(parent.SemesterId),
        examDate: date(data.examDate),
        startTime: nvarchar(data.startTime, 20),
        endTime: nvarchar(data.endTime, 20),
        roomId: int(data.roomId ?? null),
        invigilatorIds: nvarchar(data.invigilatorIds ?? null, 4000),
        notes: nvarchar(data.notes ?? null, 500),
        parentExamId: int(parentExamId),
        by: nvarchar(ctx.by, 100),
      },
    );
    return res.recordset[0].ExamId;
  }

  /**
   * Upsert seat assignments for an exam. Rejects with a 409 AppError if any
   * room's assignments would exceed dbo.Room.Capacity after this batch (computed
   * against the projected room membership: existing assignments for the exam,
   * overridden by this batch).
   * @param {number} examId
   * @param {Array<{studentId:number, roomId?:number|null, seatNumber?:string|null}>} assignments
   * @param {{by:string}} ctx
   * @returns {Promise<number>} rows processed
   */
  async assignSeats(examId, assignments, ctx) {
    return db.transaction(async (_tx, mk) => {
      const currentRes = await mk()
        .input('examId', sql.Int, examId)
        .query(`SELECT StudentId, RoomId FROM dbo.ExamSeatAssignment WHERE ExamId = @examId AND IsActive = 1;`);
      const projected = new Map(currentRes.recordset.map((r) => [r.StudentId, r.RoomId]));
      for (const a of assignments) projected.set(a.studentId, a.roomId ?? null);

      const roomCounts = new Map();
      for (const roomId of projected.values()) {
        if (roomId == null) continue;
        roomCounts.set(roomId, (roomCounts.get(roomId) ?? 0) + 1);
      }

      for (const [roomId, count] of roomCounts) {
        const capRes = await mk()
          .input('roomId', sql.Int, roomId)
          .query(`SELECT Capacity FROM dbo.Room WHERE RoomId = @roomId AND IsActive = 1;`);
        const capacity = capRes.recordset[0]?.Capacity;
        if (capacity == null) {
          throw AppError.badRequest(`Room ${roomId} was not found`);
        }
        if (count > capacity) {
          throw AppError.conflict(
            `Room ${roomId} capacity exceeded: ${count} seat(s) requested against a capacity of ${capacity}`,
          );
        }
      }

      let affected = 0;
      for (const a of assignments) {
        const res = await mk()
          .input('examId', sql.Int, examId)
          .input('studentId', sql.Int, a.studentId)
          .input('roomId', sql.Int, a.roomId ?? null)
          .input('seatNumber', sql.NVarChar(20), a.seatNumber ?? null)
          .input('by', sql.NVarChar(100), ctx.by)
          .query(`
            MERGE dbo.ExamSeatAssignment AS tgt
            USING (SELECT @examId AS ExamId, @studentId AS StudentId) AS src
               ON tgt.ExamId = src.ExamId AND tgt.StudentId = src.StudentId
            WHEN MATCHED THEN
              UPDATE SET RoomId = @roomId, SeatNumber = @seatNumber, IsActive = 1,
                         ModifiedBy = @by, ModifiedDate = GETUTCDATE()
            WHEN NOT MATCHED THEN
              INSERT (ExamId, StudentId, RoomId, SeatNumber, ${AUDIT_INSERT})
              VALUES (@examId, @studentId, @roomId, @seatNumber, @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`);
        affected += res.rowsAffected[0];
      }
      return affected;
    });
  }

  /** @param {number} examId */
  async getSeatAssignments(examId) {
    const res = await db.query(
      `SELECT sa.SeatId, sa.ExamId, sa.StudentId, s.StudentNumber, s.FullName, sa.RoomId, sa.SeatNumber
         FROM dbo.ExamSeatAssignment sa
         JOIN dbo.Student s ON s.StudentId = sa.StudentId
        WHERE sa.ExamId = @examId AND sa.IsActive = 1
        ORDER BY sa.RoomId, sa.SeatNumber;`,
      { examId: int(examId) },
    );
    return res.recordset;
  }

  /**
   * Upsert invigilator assignments (idempotent on ExamId+StaffId). Additive to
   * the pre-existing free-text ExamSchedule.InvigilatorIds column, which is
   * left untouched.
   * @param {number} examId
   * @param {Array<{staffId:number, role:'Chief'|'Assistant'}>} invigilators
   * @param {{by:string}} ctx
   * @returns {Promise<number>} rows processed
   */
  async assignInvigilators(examId, invigilators, ctx) {
    return db.transaction(async (_tx, mk) => {
      let affected = 0;
      for (const inv of invigilators) {
        const res = await mk()
          .input('examId', sql.Int, examId)
          .input('staffId', sql.Int, inv.staffId)
          .input('role', sql.NVarChar(20), inv.role ?? 'Assistant')
          .input('by', sql.NVarChar(100), ctx.by)
          .query(`
            MERGE dbo.ExamInvigilator AS tgt
            USING (SELECT @examId AS ExamId, @staffId AS StaffId) AS src
               ON tgt.ExamId = src.ExamId AND tgt.StaffId = src.StaffId
            WHEN MATCHED THEN
              UPDATE SET Role = @role, IsActive = 1, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
            WHEN NOT MATCHED THEN
              INSERT (ExamId, StaffId, Role, ${AUDIT_INSERT})
              VALUES (@examId, @staffId, @role, @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`);
        affected += res.rowsAffected[0];
      }
      return affected;
    });
  }

  /** @param {number} examId */
  async getInvigilators(examId) {
    const res = await db.query(
      `SELECT i.InvigilatorId, i.ExamId, i.StaffId, st.StaffNumber, st.FullName, i.Role
         FROM dbo.ExamInvigilator i
         JOIN dbo.StaffMember st ON st.StaffId = i.StaffId
        WHERE i.ExamId = @examId AND i.IsActive = 1
        ORDER BY i.Role, st.FullName;`,
      { examId: int(examId) },
    );
    return res.recordset;
  }

  /**
   * Full exam roster (every enrolled student in the exam's section) with each
   * student's seat/attendance and a read-only "barred" flag.
   *
   * Defensive by design against the sibling WP-3.4 (Attendance Denial) package,
   * which may land before or after this one: only attempts the
   * dbo.AttendanceDenial LEFT JOIN when the table already exists, and falls
   * back to "not barred" (rather than crashing) if the join fails for any
   * reason — e.g. a column-shape difference from the version assumed here.
   * A student only counts as barred when Status IN ('Confirmed','Final') AND
   * ExamBarred = 1 (confirmed with wp3-4b) — a Candidate/Overturned/Appealed
   * row exists but must NOT read as barred.
   * @param {number} examId
   * @returns {Promise<{exam:object, roster:object[]}|null>}
   */
  async getRosterWithBarredFlag(examId) {
    const exam = await this.getExamById(examId);
    if (!exam) return null;

    const baseSelect = `
      SELECT e.EnrollmentId, e.StudentId, s.StudentNumber, s.FullName,
             sa.SeatId, sa.RoomId, sa.SeatNumber, ea.Status AS AttendanceStatus`;
    const baseFrom = `
        FROM dbo.StudentCourseEnrollment e
        JOIN dbo.Student s ON s.StudentId = e.StudentId
        LEFT JOIN dbo.ExamSeatAssignment sa
               ON sa.ExamId = @examId AND sa.StudentId = e.StudentId AND sa.IsActive = 1
        LEFT JOIN dbo.ExamAttendance ea ON ea.ExamId = @examId AND ea.StudentId = e.StudentId`;
    const baseWhere = `
       WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled'
       ORDER BY s.StudentNumber;`;
    const params = { examId: int(examId), sectionId: int(exam.SectionId) };

    let hasDenialTable = false;
    try {
      const chk = await db.query(`SELECT OBJECT_ID(N'dbo.AttendanceDenial', N'U') AS ObjId;`, {});
      hasDenialTable = chk.recordset[0]?.ObjId != null;
    } catch {
      hasDenialTable = false;
    }

    if (hasDenialTable) {
      try {
        const res = await db.query(
          `${baseSelect}, CASE WHEN ad.DenialId IS NOT NULL THEN 1 ELSE 0 END AS IsBarred
           ${baseFrom}
           LEFT JOIN dbo.AttendanceDenial ad
                  ON ad.StudentId = e.StudentId AND ad.SectionId = @sectionId AND ad.IsActive = 1
                 AND ad.Status IN (N'Confirmed', N'Final') AND ad.ExamBarred = 1
           ${baseWhere}`,
          params,
        );
        return { exam, roster: res.recordset };
      } catch (err) {
        // Table exists but the join failed (e.g. different column names than
        // assumed here) — degrade to "not barred" instead of crashing the roster.
        // eslint-disable-next-line no-console
        console.error('[assessment] AttendanceDenial join failed, degrading to not-barred:', err.message);
      }
    }

    const res = await db.query(`${baseSelect}, CAST(0 AS BIT) AS IsBarred ${baseFrom} ${baseWhere}`, params);
    return { exam, roster: res.recordset };
  }

  /**
   * Report an exam incident, optionally flagging a grade hold for the student.
   * @param {number} examId
   * @param {{studentId?:number|null, incidentType:string, description?:string|null, gradeHold?:boolean}} data
   * @param {{by:string}} ctx
   * @returns {Promise<number>} new IncidentId
   */
  async reportIncident(examId, data, ctx) {
    const res = await db.query(
      `INSERT INTO dbo.ExamIncident
         (ExamId, StudentId, IncidentType, Description, Status, GradeHold, ${AUDIT_INSERT})
       OUTPUT inserted.IncidentId
       VALUES (@examId, @studentId, @incidentType, @description, 'Reported', @gradeHold,
               @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`,
      {
        examId: int(examId),
        studentId: int(data.studentId ?? null),
        incidentType: nvarchar(data.incidentType, 50),
        description: nvarchar(data.description ?? null, 500),
        gradeHold: bit(data.gradeHold ?? false),
        by: nvarchar(ctx.by, 100),
      },
    );
    return res.recordset[0].IncidentId;
  }

  /** @param {number} examId */
  async getIncidents(examId) {
    const res = await db.query(
      `SELECT i.IncidentId, i.ExamId, i.StudentId, s.StudentNumber, s.FullName,
              i.IncidentType, i.Description, i.Status, i.GradeHold, i.CreatedDate
         FROM dbo.ExamIncident i
         LEFT JOIN dbo.Student s ON s.StudentId = i.StudentId
        WHERE i.ExamId = @examId AND i.IsActive = 1
        ORDER BY i.CreatedDate DESC;`,
      { examId: int(examId) },
    );
    return res.recordset;
  }

  /**
   * Unresolved grade-hold incidents affecting students in a section — used to
   * gate grade-sheet publication (additive check in grading.service.js).
   * @param {number} sectionId
   * @returns {Promise<object[]>}
   */
  async getGradeHoldIncidentsForSection(sectionId) {
    const res = await db.query(
      `SELECT i.IncidentId, i.ExamId, i.StudentId, i.IncidentType, i.Status
         FROM dbo.ExamIncident i
         JOIN dbo.ExamSchedule ex ON ex.ExamId = i.ExamId
        WHERE ex.SectionId = @sectionId AND i.GradeHold = 1 AND i.IsActive = 1
          AND i.Status <> 'Resolved';`,
      { sectionId: int(sectionId) },
    );
    return res.recordset;
  }

  /**
   * Contact info for every actively-enrolled student in a section — used to
   * resolve GRADES_PUBLISHED notification recipients.
   * @param {number} sectionId
   * @returns {Promise<{StudentId:number, UserId:number|null, Email:string|null, Phone:string|null}[]>}
   */
  async findSectionStudentContacts(sectionId) {
    const res = await db.query(
      `SELECT s.StudentId, s.UserId, s.Email, s.Phone
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.Student s ON s.StudentId = e.StudentId
        WHERE e.CourseSectionId = @sectionId AND e.IsActive = 1 AND e.Status = N'Enrolled';`,
      { sectionId: int(sectionId) },
    );
    return res.recordset;
  }

  /**
   * Contact info for one student — used to resolve student-directed grading
   * notification recipients (standing changes, grade-change decisions).
   * @param {number} studentId
   */
  async findStudentContact(studentId) {
    const res = await db.query(
      `SELECT StudentId, UserId, Email, Phone FROM dbo.Student WHERE StudentId = @studentId;`,
      { studentId: int(studentId) },
    );
    return res.recordset[0] ?? null;
  }

  // ==========================================================================
  // GPA propagation, Transcript, Standing
  // ==========================================================================

  /**
   * Copy approved grade entries onto the underlying enrollments and return the
   * affected student ids for GPA recalculation. Runs in one transaction.
   * @param {number} sheetId
   * @param {string} approvedBy
   * @returns {Promise<number[]>}
   */
  async propagateApprovedGrades(sheetId, approvedBy) {
    return db.transaction(async (_tx, mk) => {
      await mk()
        .input('sheetId', sql.Int, sheetId)
        .input('approvedBy', sql.NVarChar(100), approvedBy)
        .query(`
          UPDATE e
             SET e.FinalGrade = ge.LetterGrade,
                 e.GradePoints = ge.GradePoints,
                 e.IsPassed = ge.IsPassed,
                 e.ModifiedBy = @approvedBy,
                 e.ModifiedDate = GETUTCDATE()
            FROM dbo.StudentCourseEnrollment e
            JOIN dbo.SectionGradeEntry ge ON ge.EnrollmentId = e.EnrollmentId
           WHERE ge.SheetId = @sheetId;`);
      const res = await mk()
        .input('sheetId', sql.Int, sheetId)
        .query(`SELECT DISTINCT StudentId FROM dbo.SectionGradeEntry WHERE SheetId = @sheetId;`);
      return res.recordset.map((r) => r.StudentId);
    });
  }

  /**
   * GPA-countable enrollments for a student in one semester.
   * StudentCourseEnrollment has no CourseId/CreditHours of its own — both are
   * reached via CourseSection.OfferingId -> CourseOffering.CourseId -> Course.
   */
  async getSemesterEnrollmentsForGPA(studentId, semesterId) {
    const res = await db.query(
      `SELECT e.EnrollmentId, co.CourseId, c.CreditHours, e.GradePoints, e.FinalGrade, e.IsPassed, e.IsCountedInGPA
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.CourseSection sec  ON sec.SectionId = e.CourseSectionId
         JOIN dbo.CourseOffering co  ON co.OfferingId = sec.OfferingId
         JOIN dbo.Course c           ON c.CourseId = co.CourseId
        WHERE e.StudentId = @studentId AND e.SemesterId = @semesterId
          AND e.IsActive = 1 AND e.GradePoints IS NOT NULL;`,
      { studentId, semesterId },
    );
    return res.recordset;
  }

  /** All GPA-countable enrollments across semesters (for CGPA + repeat policy). */
  async getAllEnrollmentsForGPA(studentId) {
    const res = await db.query(
      `SELECT e.EnrollmentId, e.SemesterId, co.CourseId, c.CreditHours, e.GradePoints,
              e.FinalGrade, e.IsPassed, e.IsCountedInGPA
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.CourseSection sec  ON sec.SectionId = e.CourseSectionId
         JOIN dbo.CourseOffering co  ON co.OfferingId = sec.OfferingId
         JOIN dbo.Course c           ON c.CourseId = co.CourseId
        WHERE e.StudentId = @studentId AND e.IsActive = 1
          AND e.IsCountedInGPA = 1 AND e.GradePoints IS NOT NULL
        ORDER BY e.SemesterId;`,
      { studentId },
    );
    return res.recordset;
  }

  /** Upsert the per-term GPA record. @param {object} data */
  async upsertTermRecord(data) {
    await db.query(
      `MERGE dbo.StudentTermRecord AS tgt
       USING (SELECT @studentId AS StudentId, @semesterId AS SemesterId) AS src
          ON tgt.StudentId = src.StudentId AND tgt.SemesterId = src.SemesterId
       WHEN MATCHED THEN
         UPDATE SET TermGPA = @termGPA, CumulativeGPA = @cumulativeGPA,
                    CreditHoursAttempted = @attempted, CreditHoursEarned = @earned,
                    ModifiedBy = @by, ModifiedDate = GETUTCDATE()
       WHEN NOT MATCHED THEN
         INSERT (StudentId, SemesterId, TermGPA, CumulativeGPA,
                 CreditHoursAttempted, CreditHoursEarned, ${AUDIT_INSERT})
         VALUES (@studentId, @semesterId, @termGPA, @cumulativeGPA,
                 @attempted, @earned,
                 @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`,
      {
        studentId: int(data.studentId),
        semesterId: int(data.semesterId),
        termGPA: dec(data.termGPA, 4, 2),
        cumulativeGPA: dec(data.cumulativeGPA, 4, 2),
        attempted: int(data.attempted),
        earned: int(data.earned),
        by: nvarchar(data.by, 100),
      },
    );
  }

  /** Persist the aggregate GPA on the Student master row. */
  async updateStudentAggregate(studentId, cgpa, earned, by) {
    await db.query(
      `UPDATE dbo.Student
          SET CumulativeGPA = @cgpa, TotalCreditHoursEarned = @earned,
              ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE StudentId = @studentId;`,
      { studentId, cgpa: dec(cgpa, 4, 2), earned: int(earned), by: nvarchar(by, 100) },
    );
  }

  /** Insert/refresh a standing-history row (idempotent on StudentId+SemesterId). */
  async upsertStandingHistory(data) {
    await db.query(
      `MERGE dbo.StudentStandingHistory AS tgt
       USING (SELECT @studentId AS StudentId, @semesterId AS SemesterId) AS src
          ON tgt.StudentId = src.StudentId AND tgt.SemesterId = src.SemesterId
       WHEN MATCHED THEN
         UPDATE SET TermGPA = @termGPA, CumulativeGPA = @cumulativeGPA,
                    CreditHoursAttempted = @attempted, CreditHoursEarned = @earned,
                    AcademicStanding = @standing, PreviousStanding = @previous,
                    EvaluationDate = GETUTCDATE(), ModifiedBy = @by, ModifiedDate = GETUTCDATE()
       WHEN NOT MATCHED THEN
         INSERT (StudentId, SemesterId, TermGPA, CumulativeGPA, CreditHoursAttempted,
                 CreditHoursEarned, AcademicStanding, PreviousStanding, EvaluationDate, ${AUDIT_INSERT})
         VALUES (@studentId, @semesterId, @termGPA, @cumulativeGPA, @attempted,
                 @earned, @standing, @previous, GETUTCDATE(),
                 @by, GETUTCDATE(), @by, GETUTCDATE(), 1);`,
      {
        studentId: int(data.studentId),
        semesterId: int(data.semesterId),
        termGPA: dec(data.termGPA, 4, 2),
        cumulativeGPA: dec(data.cumulativeGPA, 4, 2),
        attempted: int(data.attempted),
        earned: int(data.earned),
        standing: nvarchar(data.standing, 30),
        previous: nvarchar(data.previous ?? null, 30),
        by: nvarchar(data.by, 100),
      },
    );
  }

  /** Most recent standing record (to derive PreviousStanding). */
  async getLatestStanding(studentId) {
    const res = await db.query(
      `SELECT TOP 1 AcademicStanding, SemesterId, EvaluationDate
         FROM dbo.StudentStandingHistory
        WHERE StudentId = @studentId AND IsActive = 1
        ORDER BY EvaluationDate DESC;`,
      { studentId },
    );
    return res.recordset[0] ?? null;
  }

  /**
   * A student's ProgramId (WP-4.3: scope for the Program-level
   * Policy Scope-Cascade override on the academic-standing thresholds).
   * @param {number} studentId
   * @returns {Promise<number|null>}
   */
  async getStudentProgramId(studentId) {
    const res = await db.query(
      `SELECT ProgramId FROM dbo.Student WHERE StudentId = @studentId AND IsActive = 1;`,
      { studentId },
    );
    return res.recordset[0]?.ProgramId ?? null;
  }

  /** Count of consecutive most-recent semesters on a given standing. */
  async countConsecutiveStanding(studentId, standing) {
    const res = await db.query(
      `SELECT AcademicStanding
         FROM dbo.StudentStandingHistory
        WHERE StudentId = @studentId AND IsActive = 1
        ORDER BY SemesterId DESC;`,
      { studentId },
    );
    let count = 0;
    for (const row of res.recordset) {
      if (row.AcademicStanding === standing) count += 1;
      else break;
    }
    return count;
  }

  /**
   * Full standing history. Semester has no AcademicYear column of its own — only
   * AcademicYearId, joined to dbo.AcademicYear for the display code.
   */
  async getStandingHistory(studentId) {
    const res = await db.query(
      `SELECT h.HistoryId, h.StudentId, h.SemesterId, h.TermGPA, h.CumulativeGPA,
              h.CreditHoursAttempted, h.CreditHoursEarned, h.AcademicStanding,
              h.PreviousStanding, h.EvaluationDate, sem.SemesterName, ay.YearCode AS AcademicYear
         FROM dbo.StudentStandingHistory h
         JOIN dbo.Semester sem ON sem.SemesterId = h.SemesterId
         JOIN dbo.AcademicYear ay ON ay.AcademicYearId = sem.AcademicYearId
        WHERE h.StudentId = @studentId AND h.IsActive = 1
        ORDER BY h.SemesterId;`,
      { studentId },
    );
    return res.recordset;
  }

  /** GPA history per semester (from term records). */
  async getGpaHistory(studentId) {
    const res = await db.query(
      `SELECT tr.SemesterId, tr.TermGPA, tr.CumulativeGPA,
              tr.CreditHoursAttempted, tr.CreditHoursEarned,
              sem.SemesterName, ay.YearCode AS AcademicYear
         FROM dbo.StudentTermRecord tr
         JOIN dbo.Semester sem ON sem.SemesterId = tr.SemesterId
         JOIN dbo.AcademicYear ay ON ay.AcademicYearId = sem.AcademicYearId
        WHERE tr.StudentId = @studentId AND tr.IsActive = 1
        ORDER BY tr.SemesterId;`,
      { studentId },
    );
    return res.recordset;
  }

  /**
   * Full transcript dataset: every semester with its enrollments and grades.
   * CourseId/CreditHours reached via CourseSection -> CourseOffering -> Course
   * (see getSemesterEnrollmentsForGPA); AcademicYear via Semester.AcademicYearId.
   */
  /**
   * PRD ACA-A-02: unpublished grades must be unreachable by any student-scope
   * API. `StudentCourseEnrollment.FinalGrade`/`GradePoints` are written at
   * grade-sheet APPROVAL time (`propagateApprovedGrades`, called from
   * `approveGradeSheet`), a full workflow step before the separate
   * `publishGradeSheet` action — this read was returning an Approved-but-
   * not-yet-Published grade the moment staff approved it, before the
   * registrar's deliberate publish step. Found via regression testing
   * 2026-07-30 (same leak class as FIX-1/FIX-2 earlier this session). The
   * NOT EXISTS clause suppresses only rows whose section HAS a grade sheet
   * that isn't Published yet — a section with no sheet at all (not yet
   * graded) still shows its ungraded row with FinalGrade NULL, unchanged
   * from prior behavior.
   */
  async getStudentTranscriptData(studentId) {
    const res = await db.query(
      `SELECT sem.SemesterId, sem.SemesterName, ay.YearCode AS AcademicYear,
              c.CourseCode, c.CourseName, c.CreditHours,
              e.FinalGrade, e.GradePoints, e.IsPassed, e.IsCountedInGPA,
              tr.TermGPA, tr.CumulativeGPA
         FROM dbo.StudentCourseEnrollment e
         JOIN dbo.Semester sem      ON sem.SemesterId = e.SemesterId
         JOIN dbo.AcademicYear ay   ON ay.AcademicYearId = sem.AcademicYearId
         JOIN dbo.CourseSection sec ON sec.SectionId = e.CourseSectionId
         JOIN dbo.CourseOffering co ON co.OfferingId = sec.OfferingId
         JOIN dbo.Course c          ON c.CourseId = co.CourseId
         LEFT JOIN dbo.StudentTermRecord tr
                ON tr.StudentId = e.StudentId AND tr.SemesterId = e.SemesterId
        WHERE e.StudentId = @studentId AND e.IsActive = 1
          AND NOT EXISTS (
            SELECT 1 FROM dbo.SectionGradeSheet gs
             WHERE gs.SectionId = e.CourseSectionId AND gs.IsActive = 1 AND gs.Status <> N'Published'
          )
        ORDER BY sem.SemesterId, c.CourseCode;`,
      { studentId },
    );
    return res.recordset;
  }

  /** All students with GPA-countable enrollments in a semester (batch recalc). */
  /**
   * Students whose (single, per the StudentId+SemesterId MERGE key)
   * StudentStandingHistory row for a semester is Honors or Reinstated.
   * @param {number} semesterId
   */
  async getHonorsList(semesterId) {
    const res = await db.query(
      `SELECT h.HistoryId, h.StudentId, s.StudentNumber, s.FullName,
              h.SemesterId, h.TermGPA, h.CumulativeGPA, h.AcademicStanding,
              h.PreviousStanding, h.EvaluationDate
         FROM dbo.StudentStandingHistory h
         JOIN dbo.Student s ON s.StudentId = h.StudentId
        WHERE h.SemesterId = @semesterId
          AND h.IsActive = 1
          AND h.AcademicStanding IN (N'Honors', N'Reinstated')
        ORDER BY h.CumulativeGPA DESC, s.StudentNumber;`,
      { semesterId: int(semesterId) },
    );
    return res.recordset;
  }

  async getStudentsInSemester(semesterId) {
    const res = await db.query(
      `SELECT DISTINCT StudentId FROM dbo.StudentCourseEnrollment
        WHERE SemesterId = @semesterId AND IsActive = 1 AND IsCountedInGPA = 1;`,
      { semesterId },
    );
    return res.recordset.map((r) => r.StudentId);
  }

  // ==========================================================================
  // Grading Scale
  // ==========================================================================

  /**
   * Resolve the applicable grading scale by program → faculty → institutional
   * default. Uses only documented GradingScale columns so it is robust to the
   * academic-structure schema still being built by another agent.
   * @param {{facultyId?:number, programId?:number}} [scope]
   */
  async getApplicableGradingScale(scope = {}) {
    const res = await db.query(
      `SELECT TOP 1 ScaleId, ScaleName, FacultyId, ProgramId, IsDefault
         FROM dbo.GradingScale
        WHERE IsActive = 1
          AND ( (@programId IS NOT NULL AND ProgramId = @programId)
             OR (@facultyId IS NOT NULL AND FacultyId = @facultyId)
             OR IsDefault = 1 )
        ORDER BY CASE WHEN ProgramId = @programId THEN 0
                      WHEN FacultyId = @facultyId THEN 1
                      ELSE 2 END;`,
      { programId: int(scope.programId ?? null), facultyId: int(scope.facultyId ?? null) },
    );
    const scale = res.recordset[0];
    if (!scale) return null;
    const grades = await this.getGradingScale(scale.ScaleId);
    return { scale, grades };
  }

  /** Grade rows for a scale. */
  async getGradingScale(scaleId) {
    const res = await db.query(
      `SELECT GradeId, ScaleId, LetterGrade, MinPercent, MaxPercent, GradePoints,
              IsPassing, Description, DisplayOrder
         FROM dbo.GradingScaleGrade
        WHERE ScaleId = @scaleId
        ORDER BY DisplayOrder;`,
      { scaleId },
    );
    return res.recordset;
  }

  /** Resolve the grade row for a percentage within a scale. */
  async lookupGrade(scaleId, percent) {
    const res = await db.query(
      `SELECT TOP 1 LetterGrade, GradePoints, IsPassing
         FROM dbo.GradingScaleGrade
        WHERE ScaleId = @scaleId AND @percent >= MinPercent AND @percent <= MaxPercent
        ORDER BY DisplayOrder;`,
      { scaleId, percent: dec(percent, 6, 2) },
    );
    return res.recordset[0] ?? null;
  }

  // ==========================================================================
  // System policy (standing thresholds, repeat policy)
  // ==========================================================================

  /**
   * Read a set of SystemPolicy values by key. Returns a { key: value } map;
   * missing keys are simply absent so the service can apply defaults.
   * @param {string[]} keys
   */
  async getPolicies(keys) {
    if (!keys?.length) return {};
    const list = keys.map((_, i) => `@k${i}`).join(',');
    const params = {};
    keys.forEach((k, i) => (params[`k${i}`] = { type: sql.NVarChar(100), value: k }));
    const res = await db.query(
      `SELECT PolicyKey, PolicyValue FROM dbo.SystemPolicy
        WHERE PolicyKey IN (${list}) AND IsActive = 1;`,
      params,
    );
    const map = {};
    for (const row of res.recordset) map[row.PolicyKey] = row.PolicyValue;
    return map;
  }
}

export const assessmentRepository = new AssessmentRepository();
export default assessmentRepository;
