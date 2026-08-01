/**
 * @file services/credit-transfer.service.js
 * @description Credit Transfer Management business logic (PRD module 22):
 * students submit external-course transfer requests, staff maps the source
 * course to an internal equivalent and an approved credit value. On
 * approval, EquivalentCredits is added to Student.TotalCreditHoursEarned —
 * transfer credits are deliberately NOT counted toward CGPA (standard
 * higher-ed policy: no grade-points column on this table at all).
 */

import repo from '../repositories/credit-transfer.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { assertStudentActive } from '../shared/student-status-guard.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'CreditTransfer';

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'CreditTransferRequest',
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

export async function listRequests(filters) {
  return repo.listRequests(filters);
}

export async function getRequest(requestId) {
  const r = await repo.findById(requestId);
  if (!r) throw AppError.notFound('CreditTransferRequest', requestId);
  return r;
}

export async function getMyRequests(ctx, status) {
  const studentId = await resolveStudentId(ctx, undefined);
  const { rows } = await repo.listRequests({ studentId, status, size: 100 });
  return rows;
}

export async function submitRequest(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  await assertStudentActive(studentId);
  const { number } = await getNextNumber('CREDITTRANSFER');
  const created = await repo.createRequest({
    requestNumber: number,
    studentId,
    sourceInstitution: dto.sourceInstitution,
    sourceCourseCode: dto.sourceCourseCode,
    sourceCourseName: dto.sourceCourseName,
    sourceCredits: dto.sourceCredits,
    sourceGrade: dto.sourceGrade,
    targetCourseId: dto.targetCourseId,
    notes: dto.notes,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', created.RequestId, { after: dto });
  return created;
}

export async function decideRequest(requestId, dto, ctx) {
  const existing = await getRequest(requestId);
  if (!['Submitted', 'UnderReview'].includes(existing.Status)) {
    throw AppError.conflict(`Cannot decide a request in status ${existing.Status}`);
  }
  if (dto.status === 'Approved' && !dto.equivalentCredits && !existing.EquivalentCredits) {
    throw AppError.badRequest('equivalentCredits is required to approve a request');
  }
  if (dto.status === 'Rejected' && !dto.rejectionReason) {
    throw AppError.badRequest('rejectionReason is required to reject a request');
  }

  const updated = await repo.decideRequest(requestId, {
    status: dto.status,
    equivalentCredits: dto.equivalentCredits,
    targetCourseId: dto.targetCourseId,
    rejectionReason: dto.rejectionReason,
    reviewedBy: ctx.actorName,
  });

  if (dto.status === 'Approved') {
    await repo.addCreditsToStudent(existing.StudentId, updated.EquivalentCredits);
  }

  await audit(ctx, 'Update', requestId, { before: { status: existing.Status }, after: { status: dto.status } });

  const contact = await studentRepo.findById(existing.StudentId);
  await notify(dto.status === 'Approved' ? 'CREDIT_TRANSFER_APPROVED' : 'CREDIT_TRANSFER_REJECTED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { SourceCourseName: existing.SourceCourseName, EquivalentCredits: updated.EquivalentCredits },
    entityType: 'CreditTransferRequest',
    entityId: requestId,
  });

  return updated;
}

export default {
  listRequests,
  getRequest,
  getMyRequests,
  submitRequest,
  decideRequest,
};
