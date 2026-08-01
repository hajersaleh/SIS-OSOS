/**
 * @file services/academic.service.js
 * @description Business logic for the Academic Structure and Curriculum modules. Enforces
 * invariants (code uniqueness, referential existence, circular-prerequisite prevention,
 * credit-hour coherence, single-current-year/semester), assembles composite read models
 * (program detail, study-plan detail, student plan progress), and emits audit records for
 * every mutation. No SQL or HTTP concerns leak into this layer.
 */

import repo from '../repositories/academic.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'Academic';

/**
 * @typedef {object} ActorContext
 * @property {number} actorId
 * @property {string} actorName - value stored in CreatedBy/ModifiedBy
 * @property {string} [userType]
 * @property {string} [correlationId]
 * @property {string} [clientIp]
 * @property {string} [userAgent]
 */

/**
 * Emit a business audit record from an actor context.
 * @param {ActorContext} ctx
 * @param {'Create'|'Update'|'Delete'|'Approve'|'Reject'|'Export'} action
 * @param {string} entityType
 * @param {number|null} entityId
 * @param {{ before?: any, after?: any }} [snapshot]
 */
function audit(ctx, action, entityType, entityId, snapshot = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snapshot.before ?? null,
    after: snapshot.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

class AcademicService {
  /* ===================================================================== */
  /* PROGRAMS                                                              */
  /* ===================================================================== */

  /** @param {object} filters */
  async listPrograms(filters) {
    const { rows, meta } = await repo.findAllPrograms(filters);
    return { data: rows, meta };
  }

  /** @param {number} programId */
  async getProgramDetail(programId) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    const [majors, studyPlans, batches] = await Promise.all([
      repo.findMajorsByProgram(programId),
      repo.findStudyPlansByProgram(programId),
      repo.findBatchesByProgram(programId),
    ]);
    return {
      ...program,
      majors,
      studyPlans,
      batches,
      stats: {
        activeBatches: batches.filter((b) => b.IsActive).length,
        studyPlanCount: studyPlans.length,
        majorCount: majors.length,
      },
    };
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createProgram(data, ctx) {
    const existing = await repo.findProgramByCode(data.programCode);
    if (existing) throw AppError.conflict(`Program code '${data.programCode}' already exists`);
    const created = await repo.createProgram(data, ctx.actorName);
    await audit(ctx, 'Create', 'Program', created.ProgramId, { after: created });
    return created;
  }

  /** @param {number} id @param {object} data @param {ActorContext} ctx */
  async updateProgram(id, data, ctx) {
    const before = await repo.findProgramById(id);
    if (!before) throw AppError.notFound('Program', id);
    const updated = await repo.updateProgram(id, data, ctx.actorName);
    await audit(ctx, 'Update', 'Program', id, { before, after: updated });
    return updated;
  }

  /** @param {number} id @param {ActorContext} ctx */
  async deleteProgram(id, ctx) {
    const before = await repo.findProgramById(id);
    if (!before) throw AppError.notFound('Program', id);
    await repo.softDeleteProgram(id, ctx.actorName);
    await audit(ctx, 'Delete', 'Program', id, { before });
  }

  /* ---- Majors ---- */

  /** @param {number} programId */
  async listMajors(programId) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    return repo.findMajorsByProgram(programId);
  }

  /** @param {number} programId @param {object} data @param {ActorContext} ctx */
  async addMajor(programId, data, ctx) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    const created = await repo.createMajor({ ...data, programId }, ctx.actorName);
    await audit(ctx, 'Create', 'Major', created.MajorId, { after: created });
    return created;
  }

  /* ---- Admission requirements (acceptance conditions) ---- */

  /** @param {number} programId */
  async listRequirements(programId) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    return repo.findRequirementsByProgram(programId);
  }

  /** @param {number} programId @param {object} data @param {ActorContext} ctx */
  async addRequirement(programId, data, ctx) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    const created = await repo.createRequirement({ ...data, programId }, ctx.actorName);
    await audit(ctx, 'Create', 'ProgramAdmissionRequirement', created.RequirementId, { after: created });
    return created;
  }

  /** @param {number} programId @param {number} requirementId @param {object} data @param {ActorContext} ctx */
  async updateRequirement(programId, requirementId, data, ctx) {
    const before = await repo.findRequirementById(requirementId);
    if (!before || Number(before.ProgramId) !== Number(programId)) throw AppError.notFound('ProgramAdmissionRequirement', requirementId);
    const updated = await repo.updateRequirement(requirementId, data, ctx.actorName);
    await audit(ctx, 'Update', 'ProgramAdmissionRequirement', requirementId, { before, after: updated });
    return updated;
  }

  /** @param {number} programId @param {number} requirementId @param {ActorContext} ctx */
  async removeRequirement(programId, requirementId, ctx) {
    const before = await repo.findRequirementById(requirementId);
    if (!before || Number(before.ProgramId) !== Number(programId)) throw AppError.notFound('ProgramAdmissionRequirement', requirementId);
    await repo.deactivateRequirement(requirementId, ctx.actorName);
    await audit(ctx, 'Delete', 'ProgramAdmissionRequirement', requirementId, { before });
  }

  /* ===================================================================== */
  /* COURSES                                                               */
  /* ===================================================================== */

  /** @param {object} filters */
  async listCourses(filters) {
    const { rows, meta } = await repo.findAllCourses(filters);
    return { data: rows, meta };
  }

  /** @param {number} courseId */
  async getCourseDetail(courseId) {
    const course = await repo.findCourseById(courseId);
    if (!course) throw AppError.notFound('Course', courseId);
    const prerequisites = await repo.getPrerequisites(courseId);
    return { ...course, prerequisites };
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createCourse(data, ctx) {
    const existing = await repo.findCourseByCode(data.courseCode);
    if (existing) throw AppError.conflict(`Course code '${data.courseCode}' already exists`);
    // Business defaults: Course columns are NOT NULL (explicit NULLs would
    // bypass the DB defaults) and CourseLevel/CourseType carry CHECK constraints.
    const dto = {
      ...data,
      contactHours: data.contactHours ?? data.creditHours ?? 0,
      lecHours: data.lecHours ?? 0,
      labHours: data.labHours ?? 0,
      tutHours: data.tutHours ?? 0,
      courseLevel: data.courseLevel ?? 100,
      courseType: data.courseType ?? 'Core',
    };
    const created = await repo.createCourse(dto, ctx.actorName);
    await audit(ctx, 'Create', 'Course', created.CourseId, { after: created });
    return created;
  }

  /** @param {number} id @param {object} data @param {ActorContext} ctx */
  async updateCourse(id, data, ctx) {
    const before = await repo.findCourseById(id);
    if (!before) throw AppError.notFound('Course', id);
    const updated = await repo.updateCourse(id, data, ctx.actorName);
    await audit(ctx, 'Update', 'Course', id, { before, after: updated });
    return updated;
  }

  /** @param {number} id @param {ActorContext} ctx */
  async deleteCourse(id, ctx) {
    const before = await repo.findCourseById(id);
    if (!before) throw AppError.notFound('Course', id);
    await repo.softDeleteCourse(id, ctx.actorName);
    await audit(ctx, 'Delete', 'Course', id, { before });
  }

  /* ---- Prerequisites ---- */

  /** @param {number} courseId */
  async listPrerequisites(courseId) {
    const course = await repo.findCourseById(courseId);
    if (!course) throw AppError.notFound('Course', courseId);
    return repo.getPrerequisites(courseId);
  }

  /** @param {number} courseId @param {object} data @param {ActorContext} ctx */
  async addPrerequisite(courseId, data, ctx) {
    const course = await repo.findCourseById(courseId);
    if (!course) throw AppError.notFound('Course', courseId);
    const prereqCourse = await repo.findCourseById(data.prerequisiteCourseId);
    if (!prereqCourse) throw AppError.notFound('Prerequisite course', data.prerequisiteCourseId);

    const cyclic = await repo.checkCircularPrerequisite(courseId, data.prerequisiteCourseId);
    if (cyclic) {
      throw AppError.unprocessable(
        `Adding '${prereqCourse.CourseCode}' as a prerequisite of '${course.CourseCode}' creates a circular dependency`
      );
    }

    const prereqId = await repo.addPrerequisite(
      courseId,
      data.prerequisiteCourseId,
      data.prerequisiteType ?? 'Prerequisite',
      data.minGrade ?? null,
      ctx.actorName
    );
    await audit(ctx, 'Create', 'CoursePrerequisite', prereqId, {
      after: { courseId, ...data },
    });
    return repo.getPrerequisites(courseId);
  }

  /** @param {number} courseId @param {number} prereqId @param {ActorContext} ctx */
  async removePrerequisite(courseId, prereqId, ctx) {
    const existing = await repo.findPrerequisiteById(prereqId);
    if (!existing || existing.CourseId !== courseId) {
      throw AppError.notFound('Prerequisite', prereqId);
    }
    await repo.removePrerequisite(prereqId, ctx.actorName);
    await audit(ctx, 'Delete', 'CoursePrerequisite', prereqId, { before: existing });
  }

  /* ===================================================================== */
  /* STUDY PLANS                                                           */
  /* ===================================================================== */

  /** @param {object} filters */
  async listStudyPlans(filters) {
    const { rows, meta } = await repo.findAllStudyPlans(filters);
    return { data: rows, meta };
  }

  /**
   * Full plan: header + categories, each carrying its courses, grouped by suggested semester.
   * @param {number} planId
   */
  async getStudyPlanDetail(planId) {
    const plan = await repo.findStudyPlanById(planId);
    if (!plan) throw AppError.notFound('Study plan', planId);
    const [categories, courses] = await Promise.all([
      repo.getCategoriesByPlan(planId),
      repo.getCoursesByPlan(planId),
    ]);

    const mappedByCategory = categories.map((cat) => {
      const catCourses = courses.filter((c) => c.CategoryId === cat.CategoryId);
      const mappedCredits = catCourses.reduce((sum, c) => sum + (c.CreditHours ?? 0), 0);
      return { ...cat, courses: catCourses, mappedCreditHours: mappedCredits };
    });

    const semesters = {};
    for (const c of courses) {
      const key = c.SuggestedSemester ?? 0;
      (semesters[key] ??= []).push(c);
    }

    const totalMapped = courses.reduce((sum, c) => sum + (c.CreditHours ?? 0), 0);
    return {
      ...plan,
      categories: mappedByCategory,
      coursesBySemester: semesters,
      summary: {
        totalCreditHours: plan.TotalCreditHours,
        mappedCreditHours: totalMapped,
        courseCount: courses.length,
      },
    };
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createStudyPlan(data, ctx) {
    const program = await repo.findProgramById(data.programId);
    if (!program) throw AppError.notFound('Program', data.programId);
    if (data.majorId) {
      const major = await repo.findMajorById(data.majorId);
      if (!major) throw AppError.notFound('Major', data.majorId);
    }
    const created = await repo.createStudyPlan(data, ctx.actorName);
    await audit(ctx, 'Create', 'StudyPlan', created.StudyPlanId, { after: created });
    return created;
  }

  /** @param {number} id @param {object} data @param {ActorContext} ctx */
  async updateStudyPlan(id, data, ctx) {
    const before = await repo.findStudyPlanById(id);
    if (!before) throw AppError.notFound('Study plan', id);
    const updated = await repo.updateStudyPlan(id, data, ctx.actorName);
    await audit(ctx, 'Update', 'StudyPlan', id, { before, after: updated });
    return updated;
  }

  /** @param {number} planId @param {ActorContext} ctx */
  async cloneStudyPlanVersion(planId, ctx) {
    const source = await repo.findStudyPlanById(planId);
    if (!source) throw AppError.notFound('Study plan', planId);
    const existingVersions = await repo.findStudyPlansByProgram(source.ProgramId);
    const maxVersion = existingVersions.reduce((m, p) => Math.max(m, p.VersionNumber ?? 0), 0);
    const newVersion = maxVersion + 1;

    const newPlanId = await repo.cloneStudyPlan(planId, newVersion, ctx.actorName);
    await audit(ctx, 'Create', 'StudyPlan', newPlanId, {
      after: { clonedFrom: planId, versionNumber: newVersion },
    });
    return repo.findStudyPlanById(newPlanId);
  }

  /* ---- Study plan categories ---- */

  /** @param {number} planId @param {object} data @param {ActorContext} ctx */
  async addCategory(planId, data, ctx) {
    const plan = await repo.findStudyPlanById(planId);
    if (!plan) throw AppError.notFound('Study plan', planId);
    const categoryId = await repo.createCategory({ ...data, studyPlanId: planId }, ctx.actorName);
    await audit(ctx, 'Create', 'StudyPlanCategory', categoryId, { after: { planId, ...data } });
    return repo.findCategoryById(categoryId);
  }

  /** @param {number} planId @param {number} categoryId @param {object} data @param {ActorContext} ctx */
  async updateCategory(planId, categoryId, data, ctx) {
    const before = await repo.findCategoryById(categoryId);
    if (!before || before.StudyPlanId !== planId) throw AppError.notFound('Study plan category', categoryId);
    await repo.updateCategory(categoryId, data, ctx.actorName);
    const after = await repo.findCategoryById(categoryId);
    await audit(ctx, 'Update', 'StudyPlanCategory', categoryId, { before, after });
    return after;
  }

  /** @param {number} planId @param {number} categoryId @param {ActorContext} ctx */
  async deleteCategory(planId, categoryId, ctx) {
    const before = await repo.findCategoryById(categoryId);
    if (!before || before.StudyPlanId !== planId) throw AppError.notFound('Study plan category', categoryId);
    await repo.deleteCategory(categoryId, ctx.actorName);
    await audit(ctx, 'Delete', 'StudyPlanCategory', categoryId, { before });
  }

  /* ---- Study plan courses ---- */

  /** @param {number} planId @param {number} categoryId @param {object} data @param {ActorContext} ctx */
  async addCourseToStudyPlan(planId, categoryId, data, ctx) {
    const plan = await repo.findStudyPlanById(planId);
    if (!plan) throw AppError.notFound('Study plan', planId);
    const category = await repo.findCategoryById(categoryId);
    if (!category || category.StudyPlanId !== planId) throw AppError.notFound('Study plan category', categoryId);
    const course = await repo.findCourseById(data.courseId);
    if (!course) throw AppError.notFound('Course', data.courseId);

    const duplicate = await repo.findPlanCourseByCourse(planId, data.courseId);
    if (duplicate) throw AppError.conflict(`Course '${course.CourseCode}' is already in this study plan`);

    const planCourseId = await repo.addCourseToCategory(
      { ...data, categoryId, studyPlanId: planId },
      ctx.actorName
    );
    await audit(ctx, 'Create', 'StudyPlanCourse', planCourseId, {
      after: { planId, categoryId, ...data },
    });
    return { planCourseId };
  }

  /** @param {number} planId @param {number} planCourseId @param {ActorContext} ctx */
  async removeCourseFromStudyPlan(planId, planCourseId, ctx) {
    await repo.removeCourseFromPlan(planCourseId, ctx.actorName);
    await audit(ctx, 'Delete', 'StudyPlanCourse', planCourseId, { before: { planId, planCourseId } });
  }

  /**
   * Validate a study plan's completeness and coherence.
   * @param {number} planId
   * @returns {Promise<{ valid: boolean, issues: Array<{ type: string, message: string }> }>}
   */
  async validateStudyPlan(planId) {
    const plan = await repo.findStudyPlanById(planId);
    if (!plan) throw AppError.notFound('Study plan', planId);

    const [categories, courses] = await Promise.all([
      repo.getCategoriesByPlan(planId),
      repo.getCoursesByPlan(planId),
    ]);
    const issues = [];

    // 1. Orphan categories (no courses mapped).
    for (const cat of categories) {
      const count = courses.filter((c) => c.CategoryId === cat.CategoryId).length;
      if (count === 0) {
        issues.push({ type: 'ORPHAN_CATEGORY', message: `Category '${cat.CategoryName}' has no courses` });
      }
    }

    // 2. Category credit hours: mapped vs required.
    for (const cat of categories) {
      const mapped = courses
        .filter((c) => c.CategoryId === cat.CategoryId)
        .reduce((sum, c) => sum + (c.CreditHours ?? 0), 0);
      if (cat.RequiredCreditHours != null && mapped !== cat.RequiredCreditHours) {
        issues.push({
          type: 'CATEGORY_CREDIT_MISMATCH',
          message: `Category '${cat.CategoryName}' maps ${mapped} credit hours but requires ${cat.RequiredCreditHours}`,
        });
      }
    }

    // 3. Total plan credit hours.
    const totalMapped = courses.reduce((sum, c) => sum + (c.CreditHours ?? 0), 0);
    if (plan.TotalCreditHours != null && totalMapped !== plan.TotalCreditHours) {
      issues.push({
        type: 'TOTAL_CREDIT_MISMATCH',
        message: `Plan maps ${totalMapped} credit hours but declares ${plan.TotalCreditHours}`,
      });
    }

    // 4. Prerequisites present in the plan.
    const planCourseIds = new Set(courses.map((c) => c.CourseId));
    for (const c of courses) {
      if (!c.PrerequisiteCount) continue;
      const prereqs = await repo.getPrerequisites(c.CourseId);
      for (const pr of prereqs) {
        if (!planCourseIds.has(pr.PrerequisiteCourseId)) {
          issues.push({
            type: 'MISSING_PREREQUISITE',
            message: `Course '${c.CourseCode}' requires '${pr.PrerequisiteCourseCode}', which is not in this plan`,
          });
        }
      }
    }

    return { valid: issues.length === 0, issues };
  }

  /* ===================================================================== */
  /* ACADEMIC YEARS                                                        */
  /* ===================================================================== */

  async listAcademicYears() {
    return repo.findAllYears();
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createAcademicYear(data, ctx) {
    const created = await repo.createYear(data, ctx.actorName);
    if (data.isCurrent) await repo.setCurrentYear(created.AcademicYearId, ctx.actorName);
    await audit(ctx, 'Create', 'AcademicYear', created.AcademicYearId, { after: created });
    return repo.findYearById(created.AcademicYearId);
  }

  /** @param {number} yearId @param {ActorContext} ctx */
  async setCurrentAcademicYear(yearId, ctx) {
    const year = await repo.findYearById(yearId);
    if (!year) throw AppError.notFound('Academic year', yearId);
    await repo.setCurrentYear(yearId, ctx.actorName);
    await audit(ctx, 'Update', 'AcademicYear', yearId, { after: { isCurrent: true } });
    return repo.findYearById(yearId);
  }

  /* ===================================================================== */
  /* SEMESTERS                                                             */
  /* ===================================================================== */

  /** @param {?number} yearId */
  async listSemesters(yearId) {
    return repo.findAllSemesters(yearId);
  }

  async getCurrentSemester() {
    const semester = await repo.getCurrentSemester();
    if (!semester) throw AppError.notFound('Current semester');
    return semester;
  }

  /** @param {number} id */
  async getSemesterDetail(id) {
    const semester = await repo.findSemesterById(id);
    if (!semester) throw AppError.notFound('Semester', id);
    const events = await repo.getEventsBySemester(id);
    return { ...semester, calendarEvents: events };
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createSemester(data, ctx) {
    const year = await repo.findYearById(data.academicYearId);
    if (!year) throw AppError.notFound('Academic year', data.academicYearId);
    if (data.startDate && data.endDate && new Date(data.startDate) >= new Date(data.endDate)) {
      throw AppError.badRequest('Semester start date must be before end date');
    }
    const created = await repo.createSemester(data, ctx.actorName);
    if (data.isCurrent) await repo.setSemesterCurrent(created.SemesterId, ctx.actorName);
    await audit(ctx, 'Create', 'Semester', created.SemesterId, { after: created });
    return repo.findSemesterById(created.SemesterId);
  }

  /** @param {number} id @param {object} data @param {ActorContext} ctx */
  async updateSemester(id, data, ctx) {
    const before = await repo.findSemesterById(id);
    if (!before) throw AppError.notFound('Semester', id);
    if (data.startDate && data.endDate && new Date(data.startDate) >= new Date(data.endDate)) {
      throw AppError.badRequest('Semester start date must be before end date');
    }
    const updated = await repo.updateSemester(id, data, ctx.actorName);
    await audit(ctx, 'Update', 'Semester', id, { before, after: updated });
    return updated;
  }

  /** @param {number} id @param {ActorContext} ctx */
  async setCurrentSemester(id, ctx) {
    const semester = await repo.findSemesterById(id);
    if (!semester) throw AppError.notFound('Semester', id);
    await repo.setSemesterCurrent(id, ctx.actorName);
    await audit(ctx, 'Update', 'Semester', id, { after: { isCurrent: true } });
    return repo.findSemesterById(id);
  }

  /** @param {number} id @param {?string} openDate @param {ActorContext} ctx */
  async openRegistration(id, openDate, ctx) {
    const semester = await repo.findSemesterById(id);
    if (!semester) throw AppError.notFound('Semester', id);
    const updated = await repo.setRegistrationOpen(id, openDate ?? new Date(), ctx.actorName);
    await audit(ctx, 'Update', 'Semester', id, {
      before: { registrationOpenDate: semester.RegistrationOpenDate },
      after: { registrationOpenDate: updated.RegistrationOpenDate },
    });
    return updated;
  }

  /** @param {number} id @param {?string} closeDate @param {ActorContext} ctx */
  async closeRegistration(id, closeDate, ctx) {
    const semester = await repo.findSemesterById(id);
    if (!semester) throw AppError.notFound('Semester', id);
    const updated = await repo.setRegistrationClose(id, closeDate ?? new Date(), ctx.actorName);
    await audit(ctx, 'Update', 'Semester', id, {
      before: { registrationCloseDate: semester.RegistrationCloseDate },
      after: { registrationCloseDate: updated.RegistrationCloseDate },
    });
    return updated;
  }

  /* ---- Calendar ---- */

  /** @param {number} semesterId */
  async getAcademicCalendar(semesterId) {
    const semester = await repo.findSemesterById(semesterId);
    if (!semester) throw AppError.notFound('Semester', semesterId);
    return repo.getEventsBySemester(semesterId);
  }

  /** @param {number} semesterId @param {object} data @param {ActorContext} ctx */
  async addCalendarEvent(semesterId, data, ctx) {
    const semester = await repo.findSemesterById(semesterId);
    if (!semester) throw AppError.notFound('Semester', semesterId);
    const eventId = await repo.addEvent({ ...data, semesterId }, ctx.actorName);
    await audit(ctx, 'Create', 'SemesterCalendarEvent', eventId, { after: { semesterId, ...data } });
    return repo.getEventsBySemester(semesterId);
  }

  /* ===================================================================== */
  /* BATCHES                                                               */
  /* ===================================================================== */

  /** @param {number} programId */
  async listBatches(programId) {
    const program = await repo.findProgramById(programId);
    if (!program) throw AppError.notFound('Program', programId);
    const batches = await repo.findBatchesByProgram(programId);
    return Promise.all(
      batches.map(async (b) => ({ ...b, enrolledCount: await repo.getBatchEnrollmentCount(b.BatchId) }))
    );
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createBatch(data, ctx) {
    const [program, plan] = await Promise.all([
      repo.findProgramById(data.programId),
      repo.findStudyPlanById(data.studyPlanId),
    ]);
    if (!program) throw AppError.notFound('Program', data.programId);
    if (!plan) throw AppError.notFound('StudyPlan', data.studyPlanId);
    if (plan.ProgramId !== data.programId) {
      throw AppError.badRequest('Study plan does not belong to the selected program');
    }
    const created = await repo.createBatch(data, ctx.actorName);
    await audit(ctx, 'Create', 'Batch', created.BatchId, { after: created });
    return created;
  }

  /** @param {number} id @param {object} data @param {ActorContext} ctx */
  async updateBatch(id, data, ctx) {
    const before = await repo.findBatchById(id);
    if (!before) throw AppError.notFound('Batch', id);
    if (data.studyPlanId && data.studyPlanId !== before.StudyPlanId) {
      const enrolled = await repo.getBatchEnrollmentCount(id);
      if (enrolled > 0) {
        throw AppError.conflict('Batch study plan cannot change after students are enrolled');
      }
    }
    const updated = await repo.updateBatch(id, data, ctx.actorName);
    await audit(ctx, 'Update', 'Batch', id, { before, after: updated });
    return updated;
  }

  /* ===================================================================== */
  /* GRADING SCALES                                                        */
  /* ===================================================================== */

  async listGradingScales() {
    return repo.findAllScales();
  }

  /** @param {number} id */
  async getGradingScale(id) {
    const scale = await repo.findScaleById(id);
    if (!scale) throw AppError.notFound('Grading scale', id);
    return scale;
  }

  /** @param {object} data @param {ActorContext} ctx */
  async createGradingScale(data, ctx) {
    const scaleId = await repo.createScale(data, ctx.actorName);
    if (data.isDefault) await repo.setDefaultScale(scaleId, ctx.actorName);
    await audit(ctx, 'Create', 'GradingScale', scaleId, { after: { ...data } });
    return repo.findScaleById(scaleId);
  }

  /** @param {number} scaleId @param {ActorContext} ctx */
  async cloneGradingScale(scaleId, ctx) {
    const source = await repo.findScaleById(scaleId);
    if (!source) throw AppError.notFound('Grading scale', scaleId);
    const newId = await repo.cloneScale(scaleId, ctx.actorName);
    await audit(ctx, 'Create', 'GradingScale', newId, { after: { clonedFrom: scaleId } });
    return repo.findScaleById(newId);
  }

  /* ===================================================================== */
  /* STUDENT STUDY PLAN                                                    */
  /* ===================================================================== */

  /**
   * Student-facing plan with per-course completion status.
   * @param {number} studentId
   * @returns {Promise<object>}
   */
  async getStudentStudyPlan(studentId) {
    const ref = await repo.findStudentStudyPlanRef(studentId);
    if (!ref) throw AppError.notFound('Study plan for student', studentId);

    const [plan, progressRows] = await Promise.all([
      repo.findStudyPlanById(ref.StudyPlanId),
      repo.getStudentPlanProgress(studentId, ref.StudyPlanId),
    ]);

    let earnedCredits = 0;
    const courses = progressRows.map((r) => {
      const status = this.#deriveCourseStatus(r);
      if (status === 'completed') earnedCredits += r.CreditHours ?? 0;
      return {
        courseId: r.CourseId,
        courseCode: r.CourseCode,
        courseName: r.CourseName,
        creditHours: r.CreditHours,
        courseType: r.CourseType,
        categoryName: r.CategoryName,
        suggestedSemester: r.SuggestedSemester,
        isCore: r.IsCore,
        finalGrade: r.FinalGrade,
        status,
      };
    });

    const bySemester = {};
    for (const c of courses) (bySemester[c.suggestedSemester ?? 0] ??= []).push(c);

    return {
      studyPlan: plan,
      coursesBySemester: bySemester,
      progress: {
        requiredCreditHours: plan?.TotalCreditHours ?? 0,
        earnedCreditHours: earnedCredits,
        percent: plan?.TotalCreditHours ? Math.round((earnedCredits / plan.TotalCreditHours) * 100) : 0,
      },
    };
  }

  /**
   * Map an enrollment record to a UI status token.
   * @param {object} row
   * @returns {'completed'|'enrolled'|'failed'|'pending'}
   */
  #deriveCourseStatus(row) {
    if (row.EnrollmentStatus == null) return 'pending';
    if (row.IsPassed === true || row.IsPassed === 1) return 'completed';
    const status = String(row.EnrollmentStatus).toLowerCase();
    if (status === 'enrolled' || status === 'inprogress' || status === 'registered') return 'enrolled';
    if (row.IsPassed === false || row.IsPassed === 0) return 'failed';
    return 'pending';
  }
}

export const academicService = new AcademicService();
export default academicService;
