/**
 * @file services/privacy.service.js
 * @description Consent capture and the right-to-erasure workflow (W5-2).
 *
 * Erasure is deliberately a three-step process — request, review, execute —
 * because it cannot be undone and because the decision belongs to a data
 * officer, not to whoever happens to be holding the mouse. Retention blockers
 * are recomputed at execution time (not just at review), so a request approved
 * last week cannot execute against a student who has since re-enrolled.
 */

import repo from '../repositories/privacy.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'Privacy';

function audit(ctx, action, entityType, entityId, extra = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
    ...extra,
  });
}

/* ------------------------------- Consent -------------------------------- */

/**
 * Record (or update) a consent decision. Withdrawal is the same call with
 * isGranted=false, so a subject's current position is always one row.
 */
export async function recordConsent(dto, ctx) {
  const consentId = await repo.recordConsent(
    { ...dto, sourceIp: dto.sourceIp ?? ctx.clientIp ?? null },
    ctx.actorName
  );
  await audit(ctx, 'Update', 'DataConsent', consentId, {
    after: {
      subjectType: dto.subjectType,
      subjectId: dto.subjectId,
      consentType: dto.consentType,
      isGranted: dto.isGranted,
      policyVersion: dto.policyVersion,
    },
  });
  return { consentId, ...dto };
}

export async function getConsents(subjectType, subjectId) {
  return repo.listConsents(subjectType, subjectId);
}

/* ------------------------------- Erasure -------------------------------- */

/** Blockers for a subject, or [] when erasure may proceed. */
export async function getRetentionBlockers(subjectType, subjectId) {
  // Applicants carry no statutory academic/financial record of their own, so
  // only a Student needs the retention interrogation.
  if (subjectType !== 'Student') return [];
  return repo.getStudentRetentionBlockers(subjectId);
}

export async function requestErasure(dto, ctx) {
  if (!dto.reason?.trim()) {
    throw AppError.badRequest('A reason is required for an erasure request');
  }
  const erasureId = await repo.createErasureRequest(dto, ctx.actorName);
  // Surfaced at request time purely as guidance; the binding check is at execute.
  const blockers = await getRetentionBlockers(dto.subjectType, dto.subjectId);
  await audit(ctx, 'Create', 'DataErasureRequest', erasureId, {
    after: { ...dto, blockersAtRequest: blockers },
  });
  return { erasureId, status: 'Requested', blockers };
}

export async function reviewErasure(erasureId, decision, notes, ctx) {
  const request = await repo.findErasureRequest(erasureId);
  if (!request) throw AppError.notFound('DataErasureRequest', erasureId);
  if (request.Status !== 'Requested') {
    throw AppError.conflict(`This request is already ${request.Status.toLowerCase()}`);
  }
  if (decision === 'Reject' && !notes?.trim()) {
    throw AppError.badRequest('A rejection must state its reason');
  }

  const status = decision === 'Approve' ? 'Approved' : 'Rejected';
  await repo.updateErasureStatus(erasureId, status, { reviewedBy: ctx.actorName, notes }, ctx.actorName);
  await audit(ctx, decision === 'Approve' ? 'Approve' : 'Reject', 'DataErasureRequest', erasureId, {
    before: { status: request.Status },
    after: { status, notes },
  });
  return { erasureId, status };
}

/**
 * Execute an approved erasure: overwrite every registered PII column, disable
 * the login, and record what was cleared.
 *
 * Blockers are re-evaluated here rather than trusted from review time. If any
 * hold, the request is parked as 'Blocked' with the reasons stored, so the
 * refusal is explainable months later without re-deriving it.
 */
export async function executeErasure(erasureId, ctx) {
  const request = await repo.findErasureRequest(erasureId);
  if (!request) throw AppError.notFound('DataErasureRequest', erasureId);
  if (request.Status === 'Executed') {
    throw AppError.conflict('This erasure has already been executed');
  }
  if (request.Status !== 'Approved' && request.Status !== 'Blocked') {
    throw AppError.conflict(`Only an approved request can be executed (current status: ${request.Status})`);
  }

  const blockers = await getRetentionBlockers(request.SubjectType, request.SubjectId);
  if (blockers.length > 0) {
    await repo.updateErasureStatus(
      erasureId,
      'Blocked',
      { blockers: JSON.stringify(blockers) },
      ctx.actorName
    );
    await audit(ctx, 'Update', 'DataErasureRequest', erasureId, {
      after: { status: 'Blocked', blockers },
    });
    throw AppError.unprocessable(
      'Statutory retention still applies to this record and erasure cannot proceed',
      blockers.map((b) => ({ field: 'subjectId', message: b, type: 'RETENTION_BLOCKER' }))
    );
  }

  const columns = await repo.getSensitiveColumns(request.SubjectType);
  const columnsCleared = await repo.anonymiseSubject(
    request.SubjectType,
    request.SubjectId,
    columns,
    ctx.actorName
  );
  const loginDisabled = await repo.disableSubjectLogin(request.SubjectType, request.SubjectId, ctx.actorName);

  await repo.updateErasureStatus(
    erasureId,
    'Executed',
    { executedDate: new Date(), columnsCleared, blockers: JSON.stringify([]) },
    ctx.actorName
  );

  // The audit row deliberately records only WHAT was cleared, never the values
  // that were there before — an erasure that leaves the PII in the audit trail
  // has not erased anything.
  await audit(ctx, 'Delete', 'DataErasureRequest', erasureId, {
    after: {
      status: 'Executed',
      subjectType: request.SubjectType,
      subjectId: request.SubjectId,
      columnsCleared,
      loginDisabled,
    },
  });

  return { erasureId, status: 'Executed', columnsCleared, loginDisabled };
}

export async function listErasureRequests(filters) {
  return repo.listErasureRequests(filters);
}

export async function getErasureRequest(erasureId) {
  const request = await repo.findErasureRequest(erasureId);
  if (!request) throw AppError.notFound('DataErasureRequest', erasureId);
  const blockers = await getRetentionBlockers(request.SubjectType, request.SubjectId);
  return { ...request, currentBlockers: blockers };
}

export default {
  recordConsent,
  getConsents,
  getRetentionBlockers,
  requestErasure,
  reviewErasure,
  executeErasure,
  listErasureRequests,
  getErasureRequest,
};
