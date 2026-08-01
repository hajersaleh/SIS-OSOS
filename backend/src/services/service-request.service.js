/**
 * @file services/service-request.service.js
 * @description Student Services business logic (PRD Phase 5 §12): students
 * request enrollment letters, GPA certificates, name-change, ID replacement
 * etc. from a data-driven ServiceType catalogue; fee-bearing types get a
 * one-line invoice attached at submission (paid through the existing
 * Finance checkout — this module does not reinvent payment collection).
 * Staff work the queue and, on completion, attach the fulfilled document
 * reference (reuses the existing document-upload infra — no auto-generated
 * PDF here; no SSRS in this environment, see the PRD gap-analysis matrix).
 */

import repo from '../repositories/service-request.repository.js';
import academicRepo from '../repositories/academic.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { assertStudentActive } from '../shared/student-status-guard.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'StudentServices';
const INVOICE_DUE_DAYS = 14;

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'ServiceRequest',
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

export async function listServiceTypes() {
  return repo.listServiceTypes({ isActive: true });
}

export async function listRequests(filters) {
  return repo.listRequests(filters);
}

export async function getRequest(serviceRequestId) {
  const r = await repo.findById(serviceRequestId);
  if (!r) throw AppError.notFound('ServiceRequest', serviceRequestId);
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

  const serviceType = await repo.findServiceTypeById(dto.serviceTypeId);
  if (!serviceType || !serviceType.IsActive) throw AppError.badRequest('Unknown or inactive service type');

  const { number: requestNumber } = await getNextNumber('SERVICEREQ');

  let invoice = null;
  if (serviceType.HasFee) {
    if (!serviceType.Amount || Number(serviceType.Amount) <= 0) {
      throw AppError.conflict(`Service type '${serviceType.Code}' is marked fee-bearing but has no configured amount`);
    }
    const semester = await academicRepo.getCurrentSemester();
    if (!semester) throw AppError.conflict('No current semester is configured — cannot bill a service fee');
    const { number: invoiceNumber } = await getNextNumber('INVOICE');
    invoice = {
      invoiceNumber,
      semesterId: semester.SemesterId,
      dueDate: new Date(Date.now() + INVOICE_DUE_DAYS * 86_400_000),
      amount: Number(serviceType.Amount),
      feeCategoryId: serviceType.FeeCategoryId,
      description: `${serviceType.Name} — Service Fee`,
    };
  }

  const created = await repo.createRequestTx({
    requestNumber,
    studentId,
    serviceType,
    requiredDate: dto.requiredDate,
    notes: dto.notes,
    createdBy: ctx.actorName,
    invoice,
  });

  await audit(ctx, 'Create', created.ServiceRequestId, { after: { serviceType: serviceType.Code, hasFee: serviceType.HasFee } });

  const contact = await studentRepo.findById(studentId);
  await notify('SERVICE_REQUEST_SUBMITTED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { RequestNumber: requestNumber, ServiceTypeName: serviceType.Name, SLADueAt: created.SLADueAt },
    entityType: 'ServiceRequest',
    entityId: created.ServiceRequestId,
  });

  return created;
}

export async function updateRequestStatus(serviceRequestId, dto, ctx) {
  const existing = await getRequest(serviceRequestId);
  if (['Completed', 'Cancelled'].includes(existing.Status)) {
    throw AppError.conflict(`Cannot change a request already ${existing.Status}`);
  }
  if (dto.status === 'Completed' && existing.HasFee && existing.InvoiceStatus && existing.InvoiceStatus !== 'Paid') {
    throw AppError.conflict('Cannot complete a fee-bearing request until its invoice is paid');
  }
  if (dto.status === 'Completed' && !dto.fulfilledDocumentRef) {
    throw AppError.badRequest('fulfilledDocumentRef is required to mark a request Completed');
  }

  const updated = await repo.updateStatus(serviceRequestId, {
    status: dto.status,
    fulfilledDocumentRef: dto.fulfilledDocumentRef,
    handledBy: ctx.actorName,
  });

  await audit(ctx, 'Update', serviceRequestId, { before: { status: existing.Status }, after: { status: dto.status } });

  const contact = await studentRepo.findById(existing.StudentId);
  const eventCode = { InProgress: 'SERVICE_REQUEST_IN_PROGRESS', Completed: 'SERVICE_REQUEST_COMPLETED', Cancelled: 'SERVICE_REQUEST_CANCELLED' }[dto.status];
  if (eventCode) {
    await notify(eventCode, {
      recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
      data: { RequestNumber: existing.RequestNumber, ServiceTypeName: existing.ServiceTypeName },
      entityType: 'ServiceRequest',
      entityId: serviceRequestId,
    });
  }

  return updated;
}

export default {
  listServiceTypes,
  listRequests,
  getRequest,
  getMyRequests,
  submitRequest,
  updateRequestStatus,
};
