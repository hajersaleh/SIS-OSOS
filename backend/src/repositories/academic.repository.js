/**
 * @file repositories/academic.repository.js
 * @description Data-access layer for the Academic Structure and Curriculum modules:
 * programs, majors, courses, prerequisites, study plans (with categories and courses),
 * academic years, semesters, calendar events, batches, and grading scales.
 *
 * All statements are parameterised via `db.query` / typed `sql` inputs — no user value is
 * ever concatenated into SQL text. Sort/filter columns are constrained by the callers'
 * allow-lists (see the *_SORT / *_FILTER maps) so ORDER BY / WHERE composition is safe.
 * Soft deletes flip IsActive = 0; no physical deletes are issued.
 */

import { query, sql, transaction } from '../infra/db.js';
import { buildOrderBy, buildMetaResponse } from '../shared/pagination.js';

/* -------------------------------------------------------------------------- */
/* Typed-parameter helpers                                                    */
/* -------------------------------------------------------------------------- */

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  bit: (v) => ({ type: sql.Bit, value: v == null ? null : v ? 1 : 0 }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  dec: (p, s) => (v) => ({ type: sql.Decimal(p, s), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
  dt: (v) => ({ type: sql.DateTime2, value: v ?? null }),
};
const nv20 = P.str(20);
const nv50 = P.str(50);
const nv200 = P.str(200);
const nvMax = P.str(sql.MAX);

/* Sort/filter allow-lists per entity (whitelist → injection-safe ORDER BY). */
export const PROGRAM_SORT = ['ProgramId', 'ProgramCode', 'ProgramName', 'ProgramType', 'DurationYears', 'CreditHoursRequired'];
export const COURSE_SORT = ['CourseId', 'CourseCode', 'CourseName', 'CreditHours', 'CourseLevel', 'CourseType'];
export const STUDYPLAN_SORT = ['StudyPlanId', 'PlanCode', 'PlanName', 'VersionNumber', 'EffectiveYear'];
export const SEMESTER_SORT = ['SemesterId', 'SemesterCode', 'SemesterName', 'StartDate', 'SemesterType'];

/**
 * Run a COUNT + page query pair against a common FROM/WHERE body.
 * @param {object} args
 * @param {string} args.selectCols - projected columns for the page query
 * @param {string} args.fromWhere - `FROM ... WHERE ...` shared body
 * @param {string} args.orderBy - validated ORDER BY clause (may be empty)
 * @param {Record<string, any>} args.params - bound parameters
 * @param {number} args.offset
 * @param {number} args.size
 * @param {number} args.page
 * @returns {Promise<{ rows: any[], meta: object }>}
 */
async function pageQuery({ selectCols, fromWhere, orderBy, params, offset, size, page }) {
  const countResult = await query(`SELECT COUNT(*) AS Total ${fromWhere}`, params);
  const total = countResult.recordset[0]?.Total ?? 0;

  const effectiveOrder = orderBy || 'ORDER BY 1';
  const pageResult = await query(
    `SELECT ${selectCols} ${fromWhere} ${effectiveOrder}
       OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
    { ...params, offset: P.int(offset), size: P.int(size) }
  );
  return { rows: pageResult.recordset, meta: buildMetaResponse(total, page, size) };
}

class AcademicRepository {
  /* ===================================================================== */
  /* PROGRAMS                                                              */
  /* ===================================================================== */

  /**
   * List programs with filters + pagination.
   * @param {{ offset:number, size:number, page:number, sort:Array, search:?string, programType:?string, facultyId:?number, departmentId:?number, isActive:?boolean }} f
   */
  async findAllPrograms(f) {
    const clauses = ['1 = 1'];
    const params = {};
    if (f.isActive !== undefined && f.isActive !== null) {
      clauses.push('p.IsActive = @isActive');
      params.isActive = P.bit(f.isActive);
    }
    if (f.programType) {
      clauses.push('p.ProgramType = @programType');
      params.programType = nv50(f.programType);
    }
    if (f.facultyId) {
      clauses.push('p.FacultyId = @facultyId');
      params.facultyId = P.int(f.facultyId);
    }
    if (f.departmentId) {
      clauses.push('p.DepartmentId = @departmentId');
      params.departmentId = P.int(f.departmentId);
    }
    if (f.search) {
      clauses.push('(p.ProgramCode LIKE @search OR p.ProgramName LIKE @search)');
      params.search = nv200(`%${f.search}%`);
    }

    const fromWhere = `
      FROM dbo.Program p
      LEFT JOIN dbo.Faculty fac ON fac.FacultyId = p.FacultyId
      LEFT JOIN dbo.Department dep ON dep.DepartmentId = p.DepartmentId
      WHERE ${clauses.join(' AND ')}`;

    return pageQuery({
      selectCols: `p.ProgramId, p.ProgramCode, p.ProgramName, p.ProgramNameAr, p.ProgramType,
                   p.DepartmentId, dep.DepartmentName, p.FacultyId, fac.FacultyName,
                   p.DurationYears, p.CreditHoursRequired, p.MinGPA, p.MaxCreditHoursPerSem,
                   p.MinCreditHoursPerSem, p.IsMultiCampus, p.IsActive`,
      fromWhere,
      orderBy: buildOrderBy(f.sort, PROGRAM_SORT),
      params,
      offset: f.offset,
      size: f.size,
      page: f.page,
    });
  }

  /** @param {number} id */
  async findProgramById(id) {
    const result = await query(
      `SELECT p.*, fac.FacultyName, dep.DepartmentName
         FROM dbo.Program p
         LEFT JOIN dbo.Faculty fac ON fac.FacultyId = p.FacultyId
         LEFT JOIN dbo.Department dep ON dep.DepartmentId = p.DepartmentId
        WHERE p.ProgramId = @id`,
      { id: P.int(id) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {string} code */
  async findProgramByCode(code) {
    const result = await query(
      `SELECT ProgramId, ProgramCode FROM dbo.Program WHERE ProgramCode = @code`,
      { code: nv20(code) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createProgram(d, actor) {
    const result = await query(
      `INSERT INTO dbo.Program
         (ProgramCode, ProgramName, ProgramNameAr, DepartmentId, FacultyId, ProgramType,
          DurationYears, CreditHoursRequired, MinGPA, MaxCreditHoursPerSem, MinCreditHoursPerSem,
          IsMultiCampus, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.ProgramId
       VALUES
         (@code, @name, @nameAr, @deptId, @facultyId, @type, @duration, @credits, @minGpa,
          @maxCh, @minCh, @multiCampus, 1, @actor, GETUTCDATE())`,
      {
        code: nv20(d.programCode),
        name: nv200(d.programName),
        nameAr: nv200(d.programNameAr),
        deptId: P.int(d.departmentId),
        facultyId: P.int(d.facultyId),
        type: nv50(d.programType),
        duration: P.int(d.durationYears),
        credits: P.int(d.creditHoursRequired),
        minGpa: P.dec(4, 2)(d.minGPA),
        maxCh: P.int(d.maxCreditHoursPerSem),
        minCh: P.int(d.minCreditHoursPerSem),
        multiCampus: P.bit(d.isMultiCampus ?? false),
        actor: nv200(actor),
      }
    );
    return this.findProgramById(result.recordset[0].ProgramId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateProgram(id, d, actor) {
    await query(
      `UPDATE dbo.Program SET
         ProgramName = @name, ProgramNameAr = @nameAr, DepartmentId = @deptId,
         FacultyId = @facultyId, ProgramType = @type, DurationYears = @duration,
         CreditHoursRequired = @credits, MinGPA = @minGpa, MaxCreditHoursPerSem = @maxCh,
         MinCreditHoursPerSem = @minCh, IsMultiCampus = @multiCampus,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE ProgramId = @id`,
      {
        id: P.int(id),
        name: nv200(d.programName),
        nameAr: nv200(d.programNameAr),
        deptId: P.int(d.departmentId),
        facultyId: P.int(d.facultyId),
        type: nv50(d.programType),
        duration: P.int(d.durationYears),
        credits: P.int(d.creditHoursRequired),
        minGpa: P.dec(4, 2)(d.minGPA),
        maxCh: P.int(d.maxCreditHoursPerSem),
        minCh: P.int(d.minCreditHoursPerSem),
        multiCampus: P.bit(d.isMultiCampus),
        actor: nv200(actor),
      }
    );
    return this.findProgramById(id);
  }

  /** @param {number} id @param {string} actor */
  async softDeleteProgram(id, actor) {
    await query(
      `UPDATE dbo.Program SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE ProgramId = @id`,
      { id: P.int(id), actor: nv200(actor) }
    );
  }

  /* ===================================================================== */
  /* MAJORS                                                                */
  /* ===================================================================== */

  /** @param {number} programId */
  async findMajorsByProgram(programId) {
    const result = await query(
      `SELECT MajorId, ProgramId, MajorCode, MajorName, MajorNameAr, CreditHoursRequired, IsActive
         FROM dbo.Major WHERE ProgramId = @programId AND IsActive = 1
        ORDER BY MajorName`,
      { programId: P.int(programId) }
    );
    return result.recordset;
  }

  /** @param {number} id */
  async findMajorById(id) {
    const result = await query(`SELECT * FROM dbo.Major WHERE MajorId = @id`, { id: P.int(id) });
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createMajor(d, actor) {
    const result = await query(
      `INSERT INTO dbo.Major
         (ProgramId, MajorCode, MajorName, MajorNameAr, CreditHoursRequired, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.MajorId
       VALUES (@programId, @code, @name, @nameAr, @credits, 1, @actor, GETUTCDATE())`,
      {
        programId: P.int(d.programId),
        code: nv20(d.majorCode),
        name: nv200(d.majorName),
        nameAr: nv200(d.majorNameAr),
        credits: P.int(d.creditHoursRequired),
        actor: nv200(actor),
      }
    );
    return this.findMajorById(result.recordset[0].MajorId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateMajor(id, d, actor) {
    await query(
      `UPDATE dbo.Major SET
         MajorName = @name, MajorNameAr = @nameAr, CreditHoursRequired = @credits,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE MajorId = @id`,
      {
        id: P.int(id),
        name: nv200(d.majorName),
        nameAr: nv200(d.majorNameAr),
        credits: P.int(d.creditHoursRequired),
        actor: nv200(actor),
      }
    );
    return this.findMajorById(id);
  }

  /* ===================================================================== */
  /* ADMISSION REQUIREMENTS (acceptance conditions per posted program)     */
  /* ===================================================================== */

  /** @param {number} programId */
  async findRequirementsByProgram(programId) {
    const result = await query(
      `SELECT RequirementId, ProgramId, RequirementType, RequirementValue, DocumentType,
              Description, IsMandatory, IsActive
         FROM dbo.ProgramAdmissionRequirement WHERE ProgramId = @programId AND IsActive = 1
        ORDER BY IsMandatory DESC, RequirementId`,
      { programId: P.int(programId) }
    );
    return result.recordset;
  }

  /** @param {number} id */
  async findRequirementById(id) {
    const result = await query(`SELECT * FROM dbo.ProgramAdmissionRequirement WHERE RequirementId = @id`, {
      id: P.int(id),
    });
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createRequirement(d, actor) {
    const result = await query(
      `INSERT INTO dbo.ProgramAdmissionRequirement
         (ProgramId, RequirementType, RequirementValue, DocumentType, Description, IsMandatory, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.RequirementId
       VALUES (@programId, @type, @value, @docType, @description, @mandatory, 1, @actor, GETUTCDATE())`,
      {
        programId: P.int(d.programId),
        type: nv20(d.requirementType),
        value: P.dec(10, 2)(d.requirementValue),
        docType: P.str(100)(d.documentType),
        description: P.str(300)(d.description),
        mandatory: P.bit(d.isMandatory ?? true),
        actor: nv200(actor),
      }
    );
    return this.findRequirementById(result.recordset[0].RequirementId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateRequirement(id, d, actor) {
    await query(
      `UPDATE dbo.ProgramAdmissionRequirement SET
         RequirementType = @type, RequirementValue = @value, DocumentType = @docType,
         Description = @description, IsMandatory = @mandatory,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE RequirementId = @id`,
      {
        id: P.int(id),
        type: nv20(d.requirementType),
        value: P.dec(10, 2)(d.requirementValue),
        docType: P.str(100)(d.documentType),
        description: P.str(300)(d.description),
        mandatory: P.bit(d.isMandatory ?? true),
        actor: nv200(actor),
      }
    );
    return this.findRequirementById(id);
  }

  /** @param {number} id @param {string} actor */
  async deactivateRequirement(id, actor) {
    await query(
      `UPDATE dbo.ProgramAdmissionRequirement SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE RequirementId = @id`,
      { id: P.int(id), actor: nv200(actor) }
    );
  }

  /* ===================================================================== */
  /* COURSES                                                               */
  /* ===================================================================== */

  /** @param {object} f */
  async findAllCourses(f) {
    const clauses = ['1 = 1'];
    const params = {};
    if (f.isActive !== undefined && f.isActive !== null) {
      clauses.push('c.IsActive = @isActive');
      params.isActive = P.bit(f.isActive);
    }
    if (f.departmentId) {
      clauses.push('c.DepartmentId = @deptId');
      params.deptId = P.int(f.departmentId);
    }
    if (f.courseType) {
      clauses.push('c.CourseType = @courseType');
      params.courseType = nv50(f.courseType);
    }
    if (f.courseLevel) {
      clauses.push('c.CourseLevel = @courseLevel');
      params.courseLevel = P.int(f.courseLevel);
    }
    if (f.creditHours) {
      clauses.push('c.CreditHours = @creditHours');
      params.creditHours = P.int(f.creditHours);
    }
    if (f.search) {
      clauses.push('(c.CourseCode LIKE @search OR c.CourseName LIKE @search)');
      params.search = nv200(`%${f.search}%`);
    }

    const fromWhere = `
      FROM dbo.Course c
      LEFT JOIN dbo.Department dep ON dep.DepartmentId = c.DepartmentId
      WHERE ${clauses.join(' AND ')}`;

    return pageQuery({
      selectCols: `c.CourseId, c.CourseCode, c.CourseName, c.CourseNameAr, c.DepartmentId,
                   dep.DepartmentName, c.CreditHours, c.ContactHours, c.CourseLevel, c.CourseType,
                   c.IsGraduate, c.IsActive`,
      fromWhere,
      orderBy: buildOrderBy(f.sort, COURSE_SORT),
      params,
      offset: f.offset,
      size: f.size,
      page: f.page,
    });
  }

  /** @param {number} id */
  async findCourseById(id) {
    const result = await query(
      `SELECT c.*, dep.DepartmentName
         FROM dbo.Course c
         LEFT JOIN dbo.Department dep ON dep.DepartmentId = c.DepartmentId
        WHERE c.CourseId = @id`,
      { id: P.int(id) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {string} code */
  async findCourseByCode(code) {
    const result = await query(
      `SELECT CourseId, CourseCode FROM dbo.Course WHERE CourseCode = @code`,
      { code: nv20(code) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createCourse(d, actor) {
    const result = await query(
      `INSERT INTO dbo.Course
         (CourseCode, CourseName, CourseNameAr, DepartmentId, CreditHours, ContactHours,
          LecHours, LabHours, TutHours, CourseLevel, CourseType, Description, Objectives,
          IsGraduate, MinGradeToPass, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.CourseId
       VALUES
         (@code, @name, @nameAr, @deptId, @credits, @contact, @lec, @lab, @tut, @level,
          @type, @desc, @obj, @isGrad, @minGrade, 1, @actor, GETUTCDATE())`,
      {
        code: nv20(d.courseCode),
        name: nv200(d.courseName),
        nameAr: nv200(d.courseNameAr),
        deptId: P.int(d.departmentId),
        credits: P.int(d.creditHours),
        contact: P.int(d.contactHours),
        lec: P.int(d.lecHours),
        lab: P.int(d.labHours),
        tut: P.int(d.tutHours),
        level: P.int(d.courseLevel),
        type: nv50(d.courseType),
        desc: nvMax(d.description),
        obj: nvMax(d.objectives),
        isGrad: P.bit(d.isGraduate ?? false),
        minGrade: P.dec(5, 2)(d.minGradeToPass),
        actor: nv200(actor),
      }
    );
    return this.findCourseById(result.recordset[0].CourseId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateCourse(id, d, actor) {
    await query(
      `UPDATE dbo.Course SET
         CourseName = @name, CourseNameAr = @nameAr, DepartmentId = @deptId,
         CreditHours = @credits, ContactHours = @contact, LecHours = @lec, LabHours = @lab,
         TutHours = @tut, CourseLevel = @level, CourseType = @type, Description = @desc,
         Objectives = @obj, IsGraduate = @isGrad, MinGradeToPass = @minGrade,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE CourseId = @id`,
      {
        id: P.int(id),
        name: nv200(d.courseName),
        nameAr: nv200(d.courseNameAr),
        deptId: P.int(d.departmentId),
        credits: P.int(d.creditHours),
        contact: P.int(d.contactHours),
        lec: P.int(d.lecHours),
        lab: P.int(d.labHours),
        tut: P.int(d.tutHours),
        level: P.int(d.courseLevel),
        type: nv50(d.courseType),
        desc: nvMax(d.description),
        obj: nvMax(d.objectives),
        isGrad: P.bit(d.isGraduate),
        minGrade: P.dec(5, 2)(d.minGradeToPass),
        actor: nv200(actor),
      }
    );
    return this.findCourseById(id);
  }

  /** @param {number} id @param {string} actor */
  async softDeleteCourse(id, actor) {
    await query(
      `UPDATE dbo.Course SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE CourseId = @id`,
      { id: P.int(id), actor: nv200(actor) }
    );
  }

  /* ===================================================================== */
  /* PREREQUISITES                                                         */
  /* ===================================================================== */

  /** @param {number} courseId */
  async getPrerequisites(courseId) {
    const result = await query(
      `SELECT pr.PrerequisiteId, pr.CourseId, pr.PrerequisiteCourseId, pr.PrerequisiteType,
              pr.MinGrade, c.CourseCode AS PrerequisiteCourseCode, c.CourseName AS PrerequisiteCourseName,
              c.CreditHours AS PrerequisiteCreditHours
         FROM dbo.CoursePrerequisite pr
         JOIN dbo.Course c ON c.CourseId = pr.PrerequisiteCourseId
        WHERE pr.CourseId = @courseId AND pr.IsActive = 1
        ORDER BY c.CourseCode`,
      { courseId: P.int(courseId) }
    );
    return result.recordset;
  }

  /** @param {number} courseId @param {number} prereqCourseId @param {string} type @param {?string} minGrade @param {string} actor */
  async addPrerequisite(courseId, prereqCourseId, type, minGrade, actor) {
    const result = await query(
      `INSERT INTO dbo.CoursePrerequisite
         (CourseId, PrerequisiteCourseId, PrerequisiteType, MinGrade, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.PrerequisiteId
       VALUES (@courseId, @prereqId, @type, @minGrade, 1, @actor, GETUTCDATE())`,
      {
        courseId: P.int(courseId),
        prereqId: P.int(prereqCourseId),
        type: nv50(type),
        minGrade: nv20(minGrade),
        actor: nv200(actor),
      }
    );
    return result.recordset[0].PrerequisiteId;
  }

  /** @param {number} prereqId @param {string} actor */
  async removePrerequisite(prereqId, actor) {
    await query(
      `UPDATE dbo.CoursePrerequisite SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE PrerequisiteId = @prereqId`,
      { prereqId: P.int(prereqId), actor: nv200(actor) }
    );
  }

  /** @param {number} prereqId */
  async findPrerequisiteById(prereqId) {
    const result = await query(
      `SELECT * FROM dbo.CoursePrerequisite WHERE PrerequisiteId = @prereqId AND IsActive = 1`,
      { prereqId: P.int(prereqId) }
    );
    return result.recordset[0] ?? null;
  }

  /**
   * Detect whether adding prereqCourseId as a prerequisite of courseId would create a cycle.
   * Walks the prerequisite graph upward from prereqCourseId looking for courseId.
   * @param {number} courseId
   * @param {number} prereqCourseId
   * @returns {Promise<boolean>} true if a circular dependency would result
   */
  async checkCircularPrerequisite(courseId, prereqCourseId) {
    if (courseId === prereqCourseId) return true;
    const result = await query(
      `WITH PrereqChain AS (
         SELECT PrerequisiteCourseId FROM dbo.CoursePrerequisite
          WHERE CourseId = @prereqCourseId AND IsActive = 1
         UNION ALL
         SELECT pr.PrerequisiteCourseId
           FROM dbo.CoursePrerequisite pr
           JOIN PrereqChain pc ON pc.PrerequisiteCourseId = pr.CourseId
          WHERE pr.IsActive = 1
       )
       SELECT TOP 1 1 AS Cyclic FROM PrereqChain WHERE PrerequisiteCourseId = @courseId
       OPTION (MAXRECURSION 100)`,
      { courseId: P.int(courseId), prereqCourseId: P.int(prereqCourseId) }
    );
    return result.recordset.length > 0;
  }

  /* ===================================================================== */
  /* STUDY PLANS                                                           */
  /* ===================================================================== */

  /** @param {number} programId */
  async findStudyPlansByProgram(programId) {
    const result = await query(
      `SELECT StudyPlanId, ProgramId, MajorId, PlanCode, PlanName, VersionNumber,
              EffectiveYear, ExpiryYear, TotalCreditHours, IsActive, IsCurrent
         FROM dbo.StudyPlan WHERE ProgramId = @programId
        ORDER BY VersionNumber DESC`,
      { programId: P.int(programId) }
    );
    return result.recordset;
  }

  /** @param {object} f */
  async findAllStudyPlans(f) {
    const clauses = ['1 = 1'];
    const params = {};
    if (f.programId) {
      clauses.push('sp.ProgramId = @programId');
      params.programId = P.int(f.programId);
    }
    if (f.isActive !== undefined && f.isActive !== null) {
      clauses.push('sp.IsActive = @isActive');
      params.isActive = P.bit(f.isActive);
    }
    if (f.search) {
      clauses.push('(sp.PlanCode LIKE @search OR sp.PlanName LIKE @search)');
      params.search = nv200(`%${f.search}%`);
    }
    const fromWhere = `
      FROM dbo.StudyPlan sp
      LEFT JOIN dbo.Program p ON p.ProgramId = sp.ProgramId
      WHERE ${clauses.join(' AND ')}`;
    return pageQuery({
      selectCols: `sp.StudyPlanId, sp.ProgramId, p.ProgramName, sp.MajorId, sp.PlanCode, sp.PlanName,
                   sp.VersionNumber, sp.EffectiveYear, sp.ExpiryYear, sp.TotalCreditHours,
                   sp.IsActive, sp.IsCurrent`,
      fromWhere,
      orderBy: buildOrderBy(f.sort, STUDYPLAN_SORT),
      params,
      offset: f.offset,
      size: f.size,
      page: f.page,
    });
  }

  /** @param {number} id */
  async findStudyPlanById(id) {
    const result = await query(
      `SELECT sp.*, p.ProgramName, p.ProgramCode, m.MajorName
         FROM dbo.StudyPlan sp
         LEFT JOIN dbo.Program p ON p.ProgramId = sp.ProgramId
         LEFT JOIN dbo.Major m ON m.MajorId = sp.MajorId
        WHERE sp.StudyPlanId = @id`,
      { id: P.int(id) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createStudyPlan(d, actor) {
    const result = await query(
      `INSERT INTO dbo.StudyPlan
         (ProgramId, MajorId, PlanCode, PlanName, VersionNumber, EffectiveYear, ExpiryYear,
          TotalCreditHours, IsActive, IsCurrent, CreatedBy, CreatedDate)
       OUTPUT INSERTED.StudyPlanId
       VALUES (@programId, @majorId, @code, @name, @version, @effYear, @expYear, @totalCh,
               1, @isCurrent, @actor, GETUTCDATE())`,
      {
        programId: P.int(d.programId),
        majorId: P.int(d.majorId),
        code: nv20(d.planCode),
        name: nv200(d.planName),
        version: P.int(d.versionNumber ?? 1),
        effYear: P.int(d.effectiveYear),
        expYear: P.int(d.expiryYear),
        totalCh: P.int(d.totalCreditHours),
        isCurrent: P.bit(d.isCurrent ?? false),
        actor: nv200(actor),
      }
    );
    return this.findStudyPlanById(result.recordset[0].StudyPlanId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateStudyPlan(id, d, actor) {
    await query(
      `UPDATE dbo.StudyPlan SET
         PlanName = @name, MajorId = @majorId, EffectiveYear = @effYear, ExpiryYear = @expYear,
         TotalCreditHours = @totalCh, IsCurrent = @isCurrent,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE StudyPlanId = @id`,
      {
        id: P.int(id),
        name: nv200(d.planName),
        majorId: P.int(d.majorId),
        effYear: P.int(d.effectiveYear),
        expYear: P.int(d.expiryYear),
        totalCh: P.int(d.totalCreditHours),
        isCurrent: P.bit(d.isCurrent),
        actor: nv200(actor),
      }
    );
    return this.findStudyPlanById(id);
  }

  /**
   * Clone a study plan (header + categories + courses) into a new version atomically.
   * @param {number} id - source plan
   * @param {number} newVersion
   * @param {string} actor
   * @returns {Promise<number>} new StudyPlanId
   */
  async cloneStudyPlan(id, newVersion, actor) {
    return transaction(async (_tx, makeRequest) => {
      const bind = (req, params) => {
        for (const [k, v] of Object.entries(params)) {
          if (v !== null && typeof v === 'object' && 'type' in v) req.input(k, v.type, v.value);
          else req.input(k, v);
        }
        return req;
      };

      const srcRes = await bind(makeRequest(), { id: P.int(id) }).query(
        `SELECT * FROM dbo.StudyPlan WHERE StudyPlanId = @id`
      );
      const src = srcRes.recordset[0];
      if (!src) return null;

      const newPlanRes = await bind(makeRequest(), {
        programId: P.int(src.ProgramId),
        majorId: P.int(src.MajorId),
        code: nv20(`${src.PlanCode}-V${newVersion}`),
        name: nv200(src.PlanName),
        version: P.int(newVersion),
        effYear: P.int(src.EffectiveYear),
        expYear: P.int(src.ExpiryYear),
        totalCh: P.int(src.TotalCreditHours),
        actor: nv200(actor),
      }).query(
        `INSERT INTO dbo.StudyPlan
           (ProgramId, MajorId, PlanCode, PlanName, VersionNumber, EffectiveYear, ExpiryYear,
            TotalCreditHours, IsActive, IsCurrent, CreatedBy, CreatedDate)
         OUTPUT INSERTED.StudyPlanId
         VALUES (@programId, @majorId, @code, @name, @version, @effYear, @expYear, @totalCh,
                 1, 0, @actor, GETUTCDATE())`
      );
      const newPlanId = newPlanRes.recordset[0].StudyPlanId;

      const catsRes = await bind(makeRequest(), { id: P.int(id) }).query(
        `SELECT * FROM dbo.StudyPlanCategory WHERE StudyPlanId = @id AND IsActive = 1`
      );
      for (const cat of catsRes.recordset) {
        const newCatRes = await bind(makeRequest(), {
          planId: P.int(newPlanId),
          name: nv200(cat.CategoryName),
          type: nv50(cat.CategoryType),
          reqCh: P.int(cat.RequiredCreditHours),
          order: P.int(cat.DisplayOrder),
          actor: nv200(actor),
        }).query(
          `INSERT INTO dbo.StudyPlanCategory
             (StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder, IsActive, CreatedBy, CreatedDate)
           OUTPUT INSERTED.CategoryId
           VALUES (@planId, @name, @type, @reqCh, @order, 1, @actor, GETUTCDATE())`
        );
        const newCatId = newCatRes.recordset[0].CategoryId;

        await bind(makeRequest(), {
          srcCatId: P.int(cat.CategoryId),
          newCatId: P.int(newCatId),
          newPlanId: P.int(newPlanId),
          actor: nv200(actor),
        }).query(
          `INSERT INTO dbo.StudyPlanCourse
             (CategoryId, StudyPlanId, CourseId, SuggestedSemester, IsCore, SubstitutableBy, IsActive, CreatedBy, CreatedDate)
           SELECT @newCatId, @newPlanId, CourseId, SuggestedSemester, IsCore, SubstitutableBy, 1, @actor, GETUTCDATE()
             FROM dbo.StudyPlanCourse WHERE CategoryId = @srcCatId AND IsActive = 1`
        );
      }
      return newPlanId;
    });
  }

  /* ------------------------- Study plan categories ------------------------ */

  /** @param {number} planId */
  async getCategoriesByPlan(planId) {
    const result = await query(
      `SELECT CategoryId, StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder
         FROM dbo.StudyPlanCategory WHERE StudyPlanId = @planId AND IsActive = 1
        ORDER BY DisplayOrder, CategoryName`,
      { planId: P.int(planId) }
    );
    return result.recordset;
  }

  /** @param {object} d @param {string} actor */
  async createCategory(d, actor) {
    const result = await query(
      `INSERT INTO dbo.StudyPlanCategory
         (StudyPlanId, CategoryName, CategoryType, RequiredCreditHours, DisplayOrder, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.CategoryId
       VALUES (@planId, @name, @type, @reqCh, @order, 1, @actor, GETUTCDATE())`,
      {
        planId: P.int(d.studyPlanId),
        name: nv200(d.categoryName),
        type: nv50(d.categoryType),
        reqCh: P.int(d.requiredCreditHours),
        order: P.int(d.displayOrder ?? 0),
        actor: nv200(actor),
      }
    );
    return result.recordset[0].CategoryId;
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateCategory(id, d, actor) {
    await query(
      `UPDATE dbo.StudyPlanCategory SET
         CategoryName = @name, CategoryType = @type, RequiredCreditHours = @reqCh,
         DisplayOrder = @order, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE CategoryId = @id`,
      {
        id: P.int(id),
        name: nv200(d.categoryName),
        type: nv50(d.categoryType),
        reqCh: P.int(d.requiredCreditHours),
        order: P.int(d.displayOrder),
        actor: nv200(actor),
      }
    );
  }

  /** @param {number} id @param {string} actor */
  async deleteCategory(id, actor) {
    await query(
      `UPDATE dbo.StudyPlanCategory SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE CategoryId = @id;
       UPDATE dbo.StudyPlanCourse SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE CategoryId = @id;`,
      { id: P.int(id), actor: nv200(actor) }
    );
  }

  /** @param {number} id */
  async findCategoryById(id) {
    const result = await query(
      `SELECT * FROM dbo.StudyPlanCategory WHERE CategoryId = @id AND IsActive = 1`,
      { id: P.int(id) }
    );
    return result.recordset[0] ?? null;
  }

  /* ------------------------- Study plan courses --------------------------- */

  /** @param {number} planId */
  async getCoursesByPlan(planId) {
    const result = await query(
      `SELECT spc.PlanCourseId, spc.CategoryId, spc.StudyPlanId, spc.CourseId,
              spc.SuggestedSemester, spc.IsCore, spc.SubstitutableBy,
              c.CourseCode, c.CourseName, c.CreditHours, c.CourseType, c.CourseLevel,
              cat.CategoryName, cat.CategoryType,
              (SELECT COUNT(*) FROM dbo.CoursePrerequisite pr
                WHERE pr.CourseId = c.CourseId AND pr.IsActive = 1) AS PrerequisiteCount
         FROM dbo.StudyPlanCourse spc
         JOIN dbo.Course c ON c.CourseId = spc.CourseId
         JOIN dbo.StudyPlanCategory cat ON cat.CategoryId = spc.CategoryId
        WHERE spc.StudyPlanId = @planId AND spc.IsActive = 1
        ORDER BY spc.SuggestedSemester, cat.DisplayOrder, c.CourseCode`,
      { planId: P.int(planId) }
    );
    return result.recordset;
  }

  /** @param {object} d @param {string} actor */
  async addCourseToCategory(d, actor) {
    const result = await query(
      `INSERT INTO dbo.StudyPlanCourse
         (CategoryId, StudyPlanId, CourseId, SuggestedSemester, IsCore, SubstitutableBy, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.PlanCourseId
       VALUES (@catId, @planId, @courseId, @semester, @isCore, @subBy, 1, @actor, GETUTCDATE())`,
      {
        catId: P.int(d.categoryId),
        planId: P.int(d.studyPlanId),
        courseId: P.int(d.courseId),
        semester: P.int(d.suggestedSemester),
        isCore: P.bit(d.isCore ?? true),
        subBy: P.int(d.substitutableBy),
        actor: nv200(actor),
      }
    );
    return result.recordset[0].PlanCourseId;
  }

  /** @param {number} planCourseId @param {string} actor */
  async removeCourseFromPlan(planCourseId, actor) {
    await query(
      `UPDATE dbo.StudyPlanCourse SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE PlanCourseId = @id`,
      { id: P.int(planCourseId), actor: nv200(actor) }
    );
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updatePlanCourse(id, d, actor) {
    await query(
      `UPDATE dbo.StudyPlanCourse SET
         CategoryId = @catId, SuggestedSemester = @semester, IsCore = @isCore,
         SubstitutableBy = @subBy, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE PlanCourseId = @id`,
      {
        id: P.int(id),
        catId: P.int(d.categoryId),
        semester: P.int(d.suggestedSemester),
        isCore: P.bit(d.isCore),
        subBy: P.int(d.substitutableBy),
        actor: nv200(actor),
      }
    );
  }

  /** @param {number} planId @param {number} courseId */
  async findPlanCourseByCourse(planId, courseId) {
    const result = await query(
      `SELECT PlanCourseId FROM dbo.StudyPlanCourse
        WHERE StudyPlanId = @planId AND CourseId = @courseId AND IsActive = 1`,
      { planId: P.int(planId), courseId: P.int(courseId) }
    );
    return result.recordset[0] ?? null;
  }

  /* ===================================================================== */
  /* ACADEMIC YEARS                                                        */
  /* ===================================================================== */

  async findAllYears() {
    const result = await query(
      `SELECT AcademicYearId, YearCode, YearName, StartDate, EndDate, IsCurrent, CampusId
         FROM dbo.AcademicYear WHERE IsActive = 1 ORDER BY StartDate DESC`
    );
    return result.recordset;
  }

  async getCurrentYear() {
    const result = await query(
      `SELECT TOP 1 * FROM dbo.AcademicYear WHERE IsCurrent = 1 AND IsActive = 1 ORDER BY StartDate DESC`
    );
    return result.recordset[0] ?? null;
  }

  /** @param {number} id */
  async findYearById(id) {
    const result = await query(`SELECT * FROM dbo.AcademicYear WHERE AcademicYearId = @id`, { id: P.int(id) });
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createYear(d, actor) {
    const result = await query(
      `INSERT INTO dbo.AcademicYear
         (YearCode, YearName, StartDate, EndDate, IsCurrent, CampusId, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.AcademicYearId
       VALUES (@code, @name, @start, @end, @isCurrent, @campusId, 1, @actor, GETUTCDATE())`,
      {
        code: nv20(d.yearCode),
        name: nv200(d.yearName),
        start: P.date(d.startDate),
        end: P.date(d.endDate),
        isCurrent: P.bit(d.isCurrent ?? false),
        campusId: P.int(d.campusId),
        actor: nv200(actor),
      }
    );
    return this.findYearById(result.recordset[0].AcademicYearId);
  }

  /**
   * Mark one academic year current, clearing the flag on all others (single-writer TX).
   * @param {number} yearId @param {string} actor
   */
  async setCurrentYear(yearId, actor) {
    return transaction(async (_tx, makeRequest) => {
      const r1 = makeRequest();
      r1.input('actor', sql.NVarChar(200), actor);
      await r1.query(
        `UPDATE dbo.AcademicYear SET IsCurrent = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE IsCurrent = 1`
      );
      const r2 = makeRequest();
      r2.input('id', sql.Int, yearId);
      r2.input('actor', sql.NVarChar(200), actor);
      await r2.query(
        `UPDATE dbo.AcademicYear SET IsCurrent = 1, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE AcademicYearId = @id`
      );
    });
  }

  /* ===================================================================== */
  /* SEMESTERS                                                             */
  /* ===================================================================== */

  /** @param {?number} yearId */
  async findAllSemesters(yearId) {
    const where = yearId ? 'WHERE s.AcademicYearId = @yearId AND s.IsActive = 1' : 'WHERE s.IsActive = 1';
    const result = await query(
      `SELECT s.SemesterId, s.AcademicYearId, ay.YearName, s.SemesterCode, s.SemesterName,
              s.SemesterType, s.StartDate, s.EndDate, s.IsCurrent, s.RegistrationOpenDate,
              s.RegistrationCloseDate, s.AddDropDeadline, s.WithdrawalDeadline,
              s.GradeDeadline, s.AttendanceDeadline
         FROM dbo.Semester s
         LEFT JOIN dbo.AcademicYear ay ON ay.AcademicYearId = s.AcademicYearId
         ${where}
        ORDER BY s.StartDate DESC`,
      yearId ? { yearId: P.int(yearId) } : {}
    );
    return result.recordset;
  }

  async getCurrentSemester() {
    const result = await query(
      `SELECT TOP 1 s.*, ay.YearName
         FROM dbo.Semester s
         LEFT JOIN dbo.AcademicYear ay ON ay.AcademicYearId = s.AcademicYearId
        WHERE s.IsCurrent = 1 AND s.IsActive = 1
        ORDER BY s.StartDate DESC`
    );
    return result.recordset[0] ?? null;
  }

  /** @param {number} id */
  async findSemesterById(id) {
    const result = await query(
      `SELECT s.*, ay.YearName
         FROM dbo.Semester s
         LEFT JOIN dbo.AcademicYear ay ON ay.AcademicYearId = s.AcademicYearId
        WHERE s.SemesterId = @id`,
      { id: P.int(id) }
    );
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createSemester(d, actor) {
    const result = await query(
      `INSERT INTO dbo.Semester
         (AcademicYearId, SemesterCode, SemesterName, SemesterType, StartDate, EndDate,
          GradeDeadline, AttendanceDeadline, IsCurrent, RegistrationOpenDate, RegistrationCloseDate,
          AddDropDeadline, WithdrawalDeadline, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.SemesterId
       VALUES (@yearId, @code, @name, @type, @start, @end, @gradeDl, @attDl, @isCurrent,
               @regOpen, @regClose, @addDrop, @withdrawal, 1, @actor, GETUTCDATE())`,
      {
        yearId: P.int(d.academicYearId),
        code: nv20(d.semesterCode),
        name: nv200(d.semesterName),
        type: nv50(d.semesterType),
        start: P.date(d.startDate),
        end: P.date(d.endDate),
        gradeDl: P.date(d.gradeDeadline),
        attDl: P.date(d.attendanceDeadline),
        isCurrent: P.bit(d.isCurrent ?? false),
        regOpen: P.dt(d.registrationOpenDate),
        regClose: P.dt(d.registrationCloseDate),
        addDrop: P.date(d.addDropDeadline),
        withdrawal: P.date(d.withdrawalDeadline),
        actor: nv200(actor),
      }
    );
    return this.findSemesterById(result.recordset[0].SemesterId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateSemester(id, d, actor) {
    await query(
      `UPDATE dbo.Semester SET
         SemesterName = @name, SemesterType = @type, StartDate = @start, EndDate = @end,
         GradeDeadline = @gradeDl, AttendanceDeadline = @attDl, RegistrationOpenDate = @regOpen,
         RegistrationCloseDate = @regClose, AddDropDeadline = @addDrop, WithdrawalDeadline = @withdrawal,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE SemesterId = @id`,
      {
        id: P.int(id),
        name: nv200(d.semesterName),
        type: nv50(d.semesterType),
        start: P.date(d.startDate),
        end: P.date(d.endDate),
        gradeDl: P.date(d.gradeDeadline),
        attDl: P.date(d.attendanceDeadline),
        regOpen: P.dt(d.registrationOpenDate),
        regClose: P.dt(d.registrationCloseDate),
        addDrop: P.date(d.addDropDeadline),
        withdrawal: P.date(d.withdrawalDeadline),
        actor: nv200(actor),
      }
    );
    return this.findSemesterById(id);
  }

  /** @param {number} semesterId @param {string} actor */
  async setSemesterCurrent(semesterId, actor) {
    return transaction(async (_tx, makeRequest) => {
      const r1 = makeRequest();
      r1.input('actor', sql.NVarChar(200), actor);
      await r1.query(
        `UPDATE dbo.Semester SET IsCurrent = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE IsCurrent = 1`
      );
      const r2 = makeRequest();
      r2.input('id', sql.Int, semesterId);
      r2.input('actor', sql.NVarChar(200), actor);
      await r2.query(
        `UPDATE dbo.Semester SET IsCurrent = 1, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE SemesterId = @id`
      );
    });
  }

  /** @param {number} semesterId @param {?Date} openDate @param {string} actor */
  async setRegistrationOpen(semesterId, openDate, actor) {
    await query(
      `UPDATE dbo.Semester SET RegistrationOpenDate = @openDate,
              ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE SemesterId = @id`,
      { id: P.int(semesterId), openDate: P.dt(openDate), actor: nv200(actor) }
    );
    return this.findSemesterById(semesterId);
  }

  /** @param {number} semesterId @param {?Date} closeDate @param {string} actor */
  async setRegistrationClose(semesterId, closeDate, actor) {
    await query(
      `UPDATE dbo.Semester SET RegistrationCloseDate = @closeDate,
              ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE SemesterId = @id`,
      { id: P.int(semesterId), closeDate: P.dt(closeDate), actor: nv200(actor) }
    );
    return this.findSemesterById(semesterId);
  }

  /* ===================================================================== */
  /* CALENDAR EVENTS                                                       */
  /* ===================================================================== */

  /** @param {number} semesterId */
  async getEventsBySemester(semesterId) {
    const result = await query(
      `SELECT EventId, SemesterId, CampusId, EventType, EventName, EventDate, EndDate, Description
         FROM dbo.SemesterCalendarEvent
        WHERE SemesterId = @semesterId AND IsActive = 1
        ORDER BY EventDate`,
      { semesterId: P.int(semesterId) }
    );
    return result.recordset;
  }

  /** @param {object} d @param {string} actor */
  async addEvent(d, actor) {
    const result = await query(
      `INSERT INTO dbo.SemesterCalendarEvent
         (SemesterId, CampusId, EventType, EventName, EventDate, EndDate, Description, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.EventId
       VALUES (@semesterId, @campusId, @type, @name, @eventDate, @endDate, @desc, 1, @actor, GETUTCDATE())`,
      {
        semesterId: P.int(d.semesterId),
        campusId: P.int(d.campusId),
        type: nv50(d.eventType),
        name: nv200(d.eventName),
        eventDate: P.date(d.eventDate),
        endDate: P.date(d.endDate),
        desc: nvMax(d.description),
        actor: nv200(actor),
      }
    );
    return result.recordset[0].EventId;
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateEvent(id, d, actor) {
    await query(
      `UPDATE dbo.SemesterCalendarEvent SET
         EventType = @type, EventName = @name, EventDate = @eventDate, EndDate = @endDate,
         Description = @desc, CampusId = @campusId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE EventId = @id`,
      {
        id: P.int(id),
        type: nv50(d.eventType),
        name: nv200(d.eventName),
        eventDate: P.date(d.eventDate),
        endDate: P.date(d.endDate),
        desc: nvMax(d.description),
        campusId: P.int(d.campusId),
        actor: nv200(actor),
      }
    );
  }

  /** @param {number} id @param {string} actor */
  async deleteEvent(id, actor) {
    await query(
      `UPDATE dbo.SemesterCalendarEvent SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE EventId = @id`,
      { id: P.int(id), actor: nv200(actor) }
    );
  }

  /* ===================================================================== */
  /* BATCHES                                                               */
  /* ===================================================================== */

  /** @param {number} programId */
  async findBatchesByProgram(programId) {
    const result = await query(
      `SELECT b.BatchId, b.ProgramId, b.BatchCode, b.BatchName, b.AcademicYearId, ay.YearName,
              b.StudyPlanId, sp.PlanName, b.MaxStudents, b.CampusId, cmp.CampusName, b.IsActive
         FROM dbo.Batch b
         LEFT JOIN dbo.AcademicYear ay ON ay.AcademicYearId = b.AcademicYearId
         LEFT JOIN dbo.StudyPlan sp ON sp.StudyPlanId = b.StudyPlanId
         LEFT JOIN dbo.Campus cmp ON cmp.CampusId = b.CampusId
        WHERE b.ProgramId = @programId AND b.IsActive = 1
        ORDER BY b.BatchCode DESC`,
      { programId: P.int(programId) }
    );
    return result.recordset;
  }

  /** @param {number} id */
  async findBatchById(id) {
    const result = await query(`SELECT * FROM dbo.Batch WHERE BatchId = @id`, { id: P.int(id) });
    return result.recordset[0] ?? null;
  }

  /** @param {object} d @param {string} actor */
  async createBatch(d, actor) {
    const result = await query(
      `INSERT INTO dbo.Batch
         (ProgramId, BatchCode, BatchName, AcademicYearId, StudyPlanId, MaxStudents, CampusId, IsActive, CreatedBy, CreatedDate)
       OUTPUT INSERTED.BatchId
       VALUES (@programId, @code, @name, @yearId, @planId, @maxStudents, @campusId, 1, @actor, GETUTCDATE())`,
      {
        programId: P.int(d.programId),
        code: nv20(d.batchCode),
        name: nv200(d.batchName),
        yearId: P.int(d.academicYearId),
        planId: P.int(d.studyPlanId),
        maxStudents: P.int(d.maxStudents),
        campusId: P.int(d.campusId),
        actor: nv200(actor),
      }
    );
    return this.findBatchById(result.recordset[0].BatchId);
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateBatch(id, d, actor) {
    await query(
      `UPDATE dbo.Batch SET
         BatchName = @name, AcademicYearId = @yearId, StudyPlanId = @planId,
         MaxStudents = @maxStudents, CampusId = @campusId,
         ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
       WHERE BatchId = @id`,
      {
        id: P.int(id),
        name: nv200(d.batchName),
        yearId: P.int(d.academicYearId),
        planId: P.int(d.studyPlanId),
        maxStudents: P.int(d.maxStudents),
        campusId: P.int(d.campusId),
        actor: nv200(actor),
      }
    );
    return this.findBatchById(id);
  }

  /**
   * Count active students assigned to a batch.
   * @param {number} batchId
   * @returns {Promise<number>}
   * @remarks Reads dbo.Student (owned by Student Management module).
   */
  async getBatchEnrollmentCount(batchId) {
    const result = await query(
      `SELECT COUNT(*) AS Total FROM dbo.Student WHERE BatchId = @batchId AND IsActive = 1`,
      { batchId: P.int(batchId) }
    );
    return result.recordset[0]?.Total ?? 0;
  }

  /* ===================================================================== */
  /* GRADING SCALES                                                        */
  /* ===================================================================== */

  async findAllScales() {
    const result = await query(
      `SELECT GradingScaleId, ScaleCode, ScaleName, IsDefault, IsActive
         FROM dbo.GradingScale WHERE IsActive = 1 ORDER BY ScaleName`
    );
    return result.recordset;
  }

  /** @param {number} id */
  async findScaleById(id) {
    const scaleRes = await query(`SELECT * FROM dbo.GradingScale WHERE GradingScaleId = @id`, { id: P.int(id) });
    const scale = scaleRes.recordset[0];
    if (!scale) return null;
    const gradesRes = await query(
      `SELECT GradeId, GradingScaleId, GradeCode, MinScore, MaxScore, GradePoint, IsPassing, DisplayOrder
         FROM dbo.GradingScaleGrade WHERE GradingScaleId = @id AND IsActive = 1
        ORDER BY DisplayOrder DESC, MinScore DESC`,
      { id: P.int(id) }
    );
    scale.grades = gradesRes.recordset;
    return scale;
  }

  /** @param {object} d @param {string} actor */
  async createScale(d, actor) {
    return transaction(async (_tx, makeRequest) => {
      const r1 = makeRequest();
      r1.input('code', sql.NVarChar(20), d.scaleCode);
      r1.input('name', sql.NVarChar(200), d.scaleName);
      r1.input('isDefault', sql.Bit, d.isDefault ? 1 : 0);
      r1.input('actor', sql.NVarChar(200), actor);
      const scaleRes = await r1.query(
        `INSERT INTO dbo.GradingScale (ScaleCode, ScaleName, IsDefault, IsActive, CreatedBy, CreatedDate)
         OUTPUT INSERTED.GradingScaleId
         VALUES (@code, @name, @isDefault, 1, @actor, GETUTCDATE())`
      );
      const scaleId = scaleRes.recordset[0].GradingScaleId;
      for (const g of d.grades ?? []) {
        const rg = makeRequest();
        rg.input('scaleId', sql.Int, scaleId);
        rg.input('gradeCode', sql.NVarChar(10), g.gradeCode);
        rg.input('minScore', sql.Decimal(5, 2), g.minScore ?? null);
        rg.input('maxScore', sql.Decimal(5, 2), g.maxScore ?? null);
        rg.input('gradePoint', sql.Decimal(4, 2), g.gradePoint ?? null);
        rg.input('isPassing', sql.Bit, g.isPassing ? 1 : 0);
        rg.input('order', sql.Int, g.displayOrder ?? 0);
        rg.input('actor', sql.NVarChar(200), actor);
        await rg.query(
          `INSERT INTO dbo.GradingScaleGrade
             (GradingScaleId, GradeCode, MinScore, MaxScore, GradePoint, IsPassing, DisplayOrder, IsActive, CreatedBy, CreatedDate)
           VALUES (@scaleId, @gradeCode, @minScore, @maxScore, @gradePoint, @isPassing, @order, 1, @actor, GETUTCDATE())`
        );
      }
      return scaleId;
    });
  }

  /** @param {number} id @param {object} d @param {string} actor */
  async updateScale(id, d, actor) {
    await query(
      `UPDATE dbo.GradingScale SET ScaleName = @name, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE GradingScaleId = @id`,
      { id: P.int(id), name: nv200(d.scaleName), actor: nv200(actor) }
    );
    return this.findScaleById(id);
  }

  /** @param {number} scaleId @param {string} actor */
  async setDefaultScale(scaleId, actor) {
    return transaction(async (_tx, makeRequest) => {
      const r1 = makeRequest();
      r1.input('actor', sql.NVarChar(200), actor);
      await r1.query(
        `UPDATE dbo.GradingScale SET IsDefault = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE IsDefault = 1`
      );
      const r2 = makeRequest();
      r2.input('id', sql.Int, scaleId);
      r2.input('actor', sql.NVarChar(200), actor);
      await r2.query(
        `UPDATE dbo.GradingScale SET IsDefault = 1, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE GradingScaleId = @id`
      );
    });
  }

  /** @param {number} id @param {string} actor @returns {Promise<number>} new scale id */
  async cloneScale(id, actor) {
    return transaction(async (_tx, makeRequest) => {
      const srcReq = makeRequest();
      srcReq.input('id', sql.Int, id);
      const srcRes = await srcReq.query(`SELECT * FROM dbo.GradingScale WHERE GradingScaleId = @id`);
      const src = srcRes.recordset[0];
      if (!src) return null;

      const insReq = makeRequest();
      insReq.input('code', sql.NVarChar(20), `${src.ScaleCode}-COPY`);
      insReq.input('name', sql.NVarChar(200), `${src.ScaleName} (Copy)`);
      insReq.input('actor', sql.NVarChar(200), actor);
      const newRes = await insReq.query(
        `INSERT INTO dbo.GradingScale (ScaleCode, ScaleName, IsDefault, IsActive, CreatedBy, CreatedDate)
         OUTPUT INSERTED.GradingScaleId
         VALUES (@code, @name, 0, 1, @actor, GETUTCDATE())`
      );
      const newId = newRes.recordset[0].GradingScaleId;

      const copyReq = makeRequest();
      copyReq.input('newId', sql.Int, newId);
      copyReq.input('srcId', sql.Int, id);
      copyReq.input('actor', sql.NVarChar(200), actor);
      await copyReq.query(
        `INSERT INTO dbo.GradingScaleGrade
           (GradingScaleId, GradeCode, MinScore, MaxScore, GradePoint, IsPassing, DisplayOrder, IsActive, CreatedBy, CreatedDate)
         SELECT @newId, GradeCode, MinScore, MaxScore, GradePoint, IsPassing, DisplayOrder, 1, @actor, GETUTCDATE()
           FROM dbo.GradingScaleGrade WHERE GradingScaleId = @srcId AND IsActive = 1`
      );
      return newId;
    });
  }

  /* ===================================================================== */
  /* STUDENT STUDY PLAN (cross-module read)                                */
  /* ===================================================================== */

  /**
   * Return the student's plan courses annotated with completion status.
   * @param {number} studentId
   * @param {number} studyPlanId
   * @returns {Promise<any[]>}
   * @remarks Left-joins dbo.CourseEnrollment (owned by Registration/Assessment modules);
   *          courses with no enrollment surface as status 'pending'.
   */
  async getStudentPlanProgress(studentId, studyPlanId) {
    const result = await query(
      `SELECT spc.PlanCourseId, spc.CourseId, spc.SuggestedSemester, spc.IsCore,
              c.CourseCode, c.CourseName, c.CreditHours, c.CourseType,
              cat.CategoryName, cat.CategoryType,
              ce.EnrollmentStatus, ce.FinalGrade, ce.IsPassed
         FROM dbo.StudyPlanCourse spc
         JOIN dbo.Course c ON c.CourseId = spc.CourseId
         JOIN dbo.StudyPlanCategory cat ON cat.CategoryId = spc.CategoryId
         OUTER APPLY (
           SELECT TOP 1 ce2.EnrollmentStatus, ce2.FinalGrade, ce2.IsPassed
             FROM dbo.CourseEnrollment ce2
            WHERE ce2.StudentId = @studentId AND ce2.CourseId = spc.CourseId
            ORDER BY ce2.IsPassed DESC, ce2.EnrollmentId DESC
         ) ce
        WHERE spc.StudyPlanId = @studyPlanId AND spc.IsActive = 1
        ORDER BY spc.SuggestedSemester, cat.DisplayOrder, c.CourseCode`,
      { studentId: P.int(studentId), studyPlanId: P.int(studyPlanId) }
    );
    return result.recordset;
  }

  /**
   * Resolve the active study plan for a student via their batch.
   * @param {number} studentId
   * @returns {Promise<{ StudyPlanId:number }|null>}
   */
  async findStudentStudyPlanRef(studentId) {
    const result = await query(
      `SELECT TOP 1 b.StudyPlanId
         FROM dbo.Student s
         JOIN dbo.Batch b ON b.BatchId = s.BatchId
        WHERE s.StudentId = @studentId AND b.StudyPlanId IS NOT NULL`,
      { studentId: P.int(studentId) }
    );
    return result.recordset[0] ?? null;
  }
}

export const academicRepository = new AcademicRepository();
export default academicRepository;
