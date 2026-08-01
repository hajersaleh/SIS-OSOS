/**
 * @file services/scholarship.service.js
 * @description Scholarship Management business logic (PRD module 15): catalog
 * CRUD, GPA-based eligibility, award/terminate, and self-service reads.
 *
 * Deliberately out of scope for this pass: wiring awards into the live
 * enrollment billing pipeline (Sponsorship's accrual/batch-invoice model) —
 * see the schema file header. This module tracks eligibility and awards only.
 */

import repo from '../repositories/scholarship.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'Scholarship';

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

async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const { default: registrationService } = await import('./registration.service.js');
    return registrationService.resolveStudentId(ctx, requestedStudentId);
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

export async function listScholarships(filters) {
  return repo.listScholarships(filters);
}

export async function getScholarship(scholarshipId) {
  const s = await repo.findById(scholarshipId);
  if (!s) throw AppError.notFound('Scholarship', scholarshipId);
  return s;
}

export async function createScholarship(dto, ctx) {
  if (dto.coverageType === 'Percent' && dto.coveragePercent == null) {
    throw AppError.badRequest('coveragePercent is required when coverageType is Percent');
  }
  if (dto.coverageType === 'Amount' && dto.coverageAmount == null) {
    throw AppError.badRequest('coverageAmount is required when coverageType is Amount');
  }
  const created = await repo.createScholarship({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'Scholarship', created.ScholarshipId, { after: dto });
  return created;
}

export async function closeScholarship(scholarshipId, ctx) {
  const s = await getScholarship(scholarshipId);
  const updated = await repo.updateScholarshipStatus(scholarshipId, 'Closed', ctx.actorName);
  await audit(ctx, 'Update', 'Scholarship', scholarshipId, { before: { status: s.Status }, after: { status: 'Closed' } });
  return updated;
}

/**
 * Evaluate whether a student meets a scholarship's GPA requirement.
 * @param {number} studentId
 * @param {number} scholarshipId
 */
export async function checkEligibility(studentId, scholarshipId) {
  const [student, scholarship] = await Promise.all([
    repo.getStudentEligibilityInputs(studentId),
    getScholarship(scholarshipId),
  ]);
  if (!student) throw AppError.notFound('Student', studentId);

  const cgpa = Number(student.CumulativeGPA ?? 0);
  const minGpa = scholarship.MinGPARequired != null ? Number(scholarship.MinGPARequired) : null;
  const gpaOk = minGpa == null || cgpa >= minGpa;
  const programOk = !scholarship.ProgramId || scholarship.ProgramId === student.ProgramId;
  const seatsAvailable = scholarship.MaxRecipients == null || scholarship.ActiveAwardCount < scholarship.MaxRecipients;

  const reasons = [];
  if (!gpaOk) reasons.push(`CGPA ${cgpa} is below the required ${minGpa}`);
  if (!programOk) reasons.push('Scholarship is restricted to a different program');
  if (!seatsAvailable) reasons.push(`All ${scholarship.MaxRecipients} recipient slot(s) are filled`);

  return { eligible: gpaOk && programOk && seatsAvailable, gpaOk, programOk, seatsAvailable, reasons, cumulativeGPA: cgpa };
}

/**
 * Award a scholarship to a student for a semester. Not eligibility-gated at
 * the API layer (mirrors Graduation's pattern) — staff sees the eligibility
 * check result and decides; exceptions (department discretion) are normal.
 */
export async function awardScholarship(dto, ctx) {
  const existing = await repo.findExistingAward(dto.studentId, dto.scholarshipId, dto.semesterId);
  if (existing) {
    throw AppError.conflict(`This student already has an award for this scholarship in this term (status ${existing.Status})`);
  }
  const scholarship = await getScholarship(dto.scholarshipId);
  if (scholarship.Status !== 'Active') {
    throw AppError.conflict('This scholarship is closed and no longer accepts new awards');
  }

  const awardedAmount = dto.awardedAmount ?? (scholarship.CoverageType === 'Amount' ? scholarship.CoverageAmount : null);
  const created = await repo.awardScholarship({ ...dto, awardedAmount, createdBy: ctx.actorName });

  await audit(ctx, 'Create', 'StudentScholarship', created.StudentScholarshipId, { after: dto });

  const contact = await studentRepo.findById(dto.studentId);
  await notify('SCHOLARSHIP_AWARDED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { ScholarshipName: created.ScholarshipName },
    entityType: 'StudentScholarship',
    entityId: created.StudentScholarshipId,
  });

  return created;
}

export async function terminateAward(studentScholarshipId, reason, ctx) {
  const award = await repo.findAwardById(studentScholarshipId);
  if (!award) throw AppError.notFound('StudentScholarship', studentScholarshipId);
  if (award.Status === 'Terminated') throw AppError.conflict('Award is already terminated');

  const updated = await repo.terminateAward(studentScholarshipId, reason, ctx.actorName);
  await audit(ctx, 'Update', 'StudentScholarship', studentScholarshipId, {
    before: { status: award.Status },
    after: { status: 'Terminated', reason },
  });

  const contact = await studentRepo.findById(award.StudentId);
  await notify('SCHOLARSHIP_TERMINATED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { ScholarshipName: award.ScholarshipName, Reason: reason ?? null },
    entityType: 'StudentScholarship',
    entityId: studentScholarshipId,
  });

  return updated;
}

export async function getScholarshipAwards(scholarshipId) {
  await getScholarship(scholarshipId);
  return repo.getScholarshipAwards(scholarshipId);
}

export async function getMyAwards(ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.getStudentAwards(studentId);
}

export async function getStudentAwards(studentId) {
  return repo.getStudentAwards(studentId);
}

export default {
  resolveStudentId,
  listScholarships,
  getScholarship,
  createScholarship,
  closeScholarship,
  checkEligibility,
  awardScholarship,
  terminateAward,
  getScholarshipAwards,
  getMyAwards,
  getStudentAwards,
};
