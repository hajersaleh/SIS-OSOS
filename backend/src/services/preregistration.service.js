/**
 * @file services/preregistration.service.js
 * @description Registration Planning & Pre-registration business logic
 * (PRD Phase 7 §4): a policy-enabled intent-capture window ahead of real
 * registration, plus the demand-forecast grid that feeds the offering plan.
 */

import repo from '../repositories/preregistration.repository.js';
import { resolveStudentId } from './registration.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { getEffectiveCampusIds } from '../shared/rbac/campusScope.js';

const MODULE = 'PreRegistration';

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

function isWindowOpen(win) {
  if (!win?.PreRegistrationOpenDate || !win?.PreRegistrationCloseDate) return false;
  const now = new Date();
  return now >= new Date(win.PreRegistrationOpenDate) && now <= new Date(win.PreRegistrationCloseDate);
}

/* ------------------------------- Window ---------------------------------- */

export async function getWindow(semesterId) {
  const win = await repo.getWindow(semesterId);
  if (!win) throw AppError.notFound('Semester', semesterId);
  return { ...win, IsOpen: isWindowOpen(win) };
}

export async function setWindow(semesterId, dto, ctx) {
  if (dto.openDate && dto.closeDate && new Date(dto.openDate) >= new Date(dto.closeDate)) {
    throw AppError.badRequest('openDate must be before closeDate');
  }
  const win = await repo.setWindow(semesterId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'Semester.PreRegistrationWindow', semesterId, { after: dto });
  return { ...win, IsOpen: isWindowOpen(win) };
}

/* ------------------------------- Intents ---------------------------------- */

export async function getMyIntents(ctx, semesterId) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.listIntents(studentId, semesterId);
}

export async function getEligibleCourses(ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.getEligibleCourses(studentId);
}

export async function submitIntent(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  const win = await repo.getWindow(dto.semesterId);
  if (!win) throw AppError.notFound('Semester', dto.semesterId);
  if (!isWindowOpen(win)) throw AppError.conflict('Pre-registration window is not open for this semester');

  const eligible = await repo.getEligibleCourses(studentId);
  if (!eligible.some((c) => c.CourseId === dto.courseId)) {
    throw AppError.badRequest('This course is not part of your current study plan');
  }

  await repo.addIntent(studentId, dto.semesterId, dto.courseId, ctx.actorName);
  await audit(ctx, 'Create', 'PreRegistrationIntent', studentId, { after: dto });
  return repo.listIntents(studentId, dto.semesterId);
}

export async function withdrawIntent(intentId, semesterId, ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  await repo.removeIntent(studentId, intentId);
  await audit(ctx, 'Delete', 'PreRegistrationIntent', intentId, {});
  return repo.listIntents(studentId, semesterId);
}

/* --------------------------- Demand forecast ------------------------------ */

export async function getDemandForecast(semesterId, ctx) {
  const campusIds = await getEffectiveCampusIds(ctx);
  return repo.getDemandForecast(semesterId, campusIds);
}

export default {
  getWindow,
  setWindow,
  getMyIntents,
  getEligibleCourses,
  submitIntent,
  withdrawIntent,
  getDemandForecast,
};
