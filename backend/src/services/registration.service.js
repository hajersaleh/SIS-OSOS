/**
 * @file services/registration.service.js
 * @description Course registration business logic (PRD Phase 5 §6 demand side +
 * the Phase 7 supply slice needed to run it: offerings, sections, slots).
 *
 * All enrollment gates (holds, window, duplicates, prerequisites, credit load,
 * clash, seats) live inside usp_Registration_EnrollStudent so the commit is a
 * single atomic round trip; this layer maps proc errors (REG-E-xxx) to problem
 * responses, enforces self-service scoping, audits, and notifies.
 */

import repo from '../repositories/registration.repository.js';
import academicRepo from '../repositories/academic.repository.js';
import financeService from './finance.service.js';
import creditNoteService from './credit-note.service.js';
import lmsAdapter from '../infra/lms.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';
import { getEffectiveCampusIds } from '../shared/rbac/campusScope.js';

const MODULE = 'Registration';

/** REG-E-xxx → HTTP status. Anything unlisted stays a 500. */
const PROC_ERROR_STATUS = {
  'REG-E-001': 422, // student not active
  'REG-E-002': 409, // hold
  'REG-E-003': 404, // section missing/closed
  'REG-E-004': 409, // window closed
  'REG-E-005': 409, // duplicate section
  'REG-E-006': 409, // duplicate course
  'REG-E-007': 422, // prerequisites
  'REG-E-008': 422, // credit load
  'REG-E-009': 409, // clash
  'REG-E-010': 409, // full
  'REG-E-011': 404, // no active enrollment
  'REG-E-012': 409, // withdrawal deadline passed
};

/** Convert a stored-procedure RAISERROR into a typed AppError. */
function mapProcError(err) {
  // Search anywhere: the msnodesqlv8/ODBC driver may prefix RAISERROR text.
  const match = /(REG-E-\d{3}):\s*([^\r\n[]+)/.exec(err?.message ?? '');
  if (match) {
    const [, code, message] = match;
    return new AppError(PROC_ERROR_STATUS[code] ?? 422, code, message);
  }
  return err;
}

function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

/**
 * Self-service scoping: students may act only on their own record. Staff pass
 * an explicit studentId; students get theirs resolved from the session.
 * @param {object} ctx - actorContext (+ userType)
 * @param {number|undefined} requestedStudentId
 * @returns {Promise<number>}
 */
export async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const own = await repo.findStudentIdByUserId(ctx.actorId);
    if (!own) throw AppError.notFound('Student record for the current user');
    if (requestedStudentId && requestedStudentId !== own) {
      throw AppError.forbidden('Students may only manage their own registration');
    }
    return own;
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

/* ------------------------------ Supply side ------------------------------ */

export async function createOffering(dto, ctx) {
  const course = await academicRepo.findCourseById(dto.courseId);
  if (!course || !course.IsActive) throw AppError.notFound('Course', dto.courseId);
  if (await repo.findOffering(dto.courseId, dto.semesterId, dto.campusId)) {
    throw AppError.conflict('This course is already offered for the semester and campus');
  }
  const offeringId = await repo.createOffering(
    { ...dto, departmentId: course.DepartmentId },
    ctx.actorName
  );
  await audit(ctx, 'Create', 'CourseOffering', offeringId, { after: dto });
  return repo.findOfferingById(offeringId);
}

/**
 * Idempotent variant of createOffering for admin UIs that just want "make sure
 * this course is offered here" without having to handle the strict-create 409.
 * @returns {Promise<object & { created: boolean }>}
 */
export async function ensureOffering(dto, ctx) {
  const existing = await repo.findOffering(dto.courseId, dto.semesterId, dto.campusId);
  if (existing) {
    return { ...(await repo.findOfferingById(existing.OfferingId)), created: false };
  }
  const created = await createOffering(dto, ctx);
  return { ...created, created: true };
}

export async function addSection(offeringId, dto, ctx) {
  const offering = await repo.findOfferingById(offeringId);
  if (!offering) throw AppError.notFound('CourseOffering', offeringId);
  const section = await repo.createSection({ ...dto, offeringId }, ctx.actorName);
  await audit(ctx, 'Create', 'CourseSection', section.SectionId, { after: section });
  return section;
}

export async function addSlot(sectionId, dto, ctx) {
  const section = await repo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);
  if (dto.startTime >= dto.endTime) {
    throw AppError.badRequest('startTime must precede endTime');
  }
  const versionId = await repo.getWorkingTimetableVersion(section.SemesterId, ctx.actorName);
  const slotId = await repo.addSlot({ ...dto, sectionId, versionId }, ctx.actorName);
  await audit(ctx, 'Create', 'TimetableSlot', slotId, { after: { sectionId, ...dto } });
  return { slotId, slots: await repo.getSectionSlots(sectionId) };
}

/**
 * Section catalog listing, row-level scoped to the caller's authorized
 * campuses (WP-1.3).
 * @param {object} filters
 * @param {object} [ctx] - authenticated caller, e.g. `req.user`
 *   (`{ id, campusScope }`); omitted/absent resolves to unscoped, so
 *   internal callers with no request context keep prior behavior.
 */
export async function getCatalog(filters, ctx = null) {
  if (!filters.semesterId) throw AppError.badRequest('semesterId is required');
  const effectiveCampusIds = await getEffectiveCampusIds(ctx);
  return repo.listCatalog({ ...filters, effectiveCampusIds });
}

export async function getSectionDetail(sectionId) {
  const section = await repo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);
  return { ...section, slots: await repo.getSectionSlots(sectionId) };
}

/* ------------------------------ Demand side ------------------------------ */

export async function enroll(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  let enrollmentId;
  try {
    enrollmentId = await repo.enroll(studentId, dto.sectionId, ctx.actorName);
  } catch (err) {
    throw mapProcError(err);
  }

  const section = await repo.findSectionById(dto.sectionId);
  await audit(ctx, 'Create', 'StudentCourseEnrollment', enrollmentId, {
    after: { studentId, sectionId: dto.sectionId, course: section?.CourseCode },
  });
  const studentEmail = await repo.findStudentEmail(studentId);
  await notify('REG_ENROLLED', {
    data: { CourseCode: section?.CourseCode, CourseName: section?.CourseName, SectionCode: section?.SectionCode },
    recipients: studentEmail ? [{ email: studentEmail }] : [],
    entityType: 'StudentCourseEnrollment',
    entityId: enrollmentId,
    correlationId: ctx.correlationId,
  });

  // Billing event (PRD Phase 6 §5): a fee-structure/finance problem must never
  // block the registration commit that already succeeded — best-effort only.
  let billing = null;
  try {
    billing = await financeService.billForEnrollment(
      {
        studentId,
        sectionId: dto.sectionId,
        semesterId: section.SemesterId,
        courseCredits: section.CreditHours,
        courseCode: section.CourseCode,
        courseName: section.CourseName,
        sectionCode: section.SectionCode,
      },
      ctx.actorName
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[registration] billing failed for enrollment ${enrollmentId}:`, err.message);
  }

  // LMS roster sync (WP-9 scaffolding): best-effort, mirrors the billing
  // call above — an LMS outage must never block a commit that already
  // succeeded in the SIS.
  try {
    await lmsAdapter.syncEnrollment({
      studentId, sectionId: dto.sectionId, courseCode: section?.CourseCode, sectionCode: section?.SectionCode, action: 'enroll',
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[registration] LMS sync failed for enrollment ${enrollmentId}:`, err.message);
  }

  return { enrollmentId, billing, section: { ...section, slots: await repo.getSectionSlots(dto.sectionId) } };
}

export async function drop(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  let outcome;
  try {
    outcome = await repo.drop(studentId, dto.sectionId, ctx.actorName);
  } catch (err) {
    throw mapProcError(err);
  }
  await audit(ctx, 'Update', 'StudentCourseEnrollment', null, {
    after: { studentId, sectionId: dto.sectionId, outcome },
  });

  // Billing correction (PRD Phase 6 / WP-4.2, refined per FIN-A-04 2026-07-30):
  // reverse the tuition charge via an auto-generated CreditNote only for a
  // true 'Dropped' outcome — within the semester's add/drop window, matching
  // STU-B-03's "Drop = no trace" (no academic AND no financial trace). A
  // 'Withdrawn' outcome happens after that window has closed (W grade, GPA-
  // exempt) and gets no automatic refund by default — standard higher-ed
  // practice, and distinct from a category simply being non-refundable.
  // A billing-side problem must never block a drop that has already
  // committed — best-effort only, mirrors the fail-open pattern enroll()
  // above uses for billForEnrollment.
  let creditNote = null;
  if (outcome === 'Dropped') {
    try {
      creditNote = await creditNoteService.generateCreditNoteForDrop(studentId, dto.sectionId, null, ctx);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[registration] credit-note generation failed for drop (student ${studentId}, section ${dto.sectionId}):`, err.message);
    }
  }

  // LMS roster sync (WP-9 scaffolding): best-effort, same fail-open pattern.
  try {
    await lmsAdapter.syncEnrollment({ studentId, sectionId: dto.sectionId, action: 'drop' });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[registration] LMS sync failed for drop (student ${studentId}, section ${dto.sectionId}):`, err.message);
  }

  return { outcome, creditNote };
}

export async function getSchedule(ctx, requestedStudentId, semesterId) {
  const studentId = await resolveStudentId(ctx, requestedStudentId);
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  const enrollments = await repo.getStudentSchedule(studentId, semesterId);
  const enrolled = enrollments.filter((e) => e.Status === 'Enrolled');
  return {
    studentId,
    semesterId,
    totalCredits: enrolled.reduce((sum, e) => sum + Number(e.CreditHours ?? 0), 0),
    enrollments,
  };
}

export default {
  resolveStudentId,
  createOffering,
  ensureOffering,
  addSection,
  addSlot,
  getCatalog,
  getSectionDetail,
  enroll,
  drop,
  getSchedule,
};
