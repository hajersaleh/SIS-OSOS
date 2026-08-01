/**
 * @file services/advisory.service.js
 * @description Business logic for Advisory Management: advisor assignment,
 * advising sessions, and advisor recommendations.
 */

import repo from '../repositories/advisory.repository.js';
import studentRepo from '../repositories/student.repository.js';
import studentService from './student.service.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'Advisory';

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

/**
 * Resolve the effective StaffId for the current actor.
 * Mirrors resolveStudentId: a Faculty user (AppUser.UserType = 'Staff') may
 * only act as themselves; staff-shaped callers acting on behalf of another
 * staff member (e.g. an Administrator reassigning advisors) must pass
 * staffId explicitly.
 */
export async function resolveStaffId(ctx, requestedStaffId) {
  if (ctx.userType === 'Staff') {
    const own = await repo.findStaffIdByUserId(ctx.actorId);
    if (!own) throw AppError.notFound('Staff record for the current user');
    if (requestedStaffId && Number(requestedStaffId) !== own) {
      throw AppError.forbidden('You may only act as yourself');
    }
    return own;
  }
  if (!requestedStaffId) throw AppError.badRequest('staffId is required');
  return Number(requestedStaffId);
}

export async function getStudentAdvisors(studentId) {
  return repo.getStudentAdvisors(studentId);
}

export async function getMyAdvisors(ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.getStudentAdvisors(studentId);
}

export async function getAdvisees(ctx, requestedStaffId) {
  const staffId = await resolveStaffId(ctx, requestedStaffId);
  return repo.getAdvisees(staffId);
}

const HIGH_RISK_STANDINGS = new Set(['Probation', 'Suspension', 'Dismissal']);

/** Pure function so the risk rule is easy to see/change in one place. */
function computeRiskLevel(row) {
  if (
    (row.LatestStanding && HIGH_RISK_STANDINGS.has(row.LatestStanding)) ||
    row.OpenCaseType === 'DismissalRisk' ||
    row.ActiveWarningLevel === 3
  ) {
    return 'High';
  }
  if (row.ActiveWarningLevel != null || row.UnacknowledgedCount > 0 || row.LatestStanding === 'Warning' || row.OpenCaseType) {
    return 'Medium';
  }
  return 'Low';
}

const RISK_ORDER = { High: 0, Medium: 1, Low: 2 };

/**
 * Consolidates every risk signal the system already tracks (academic
 * standing, attendance warnings, open dismissal-risk committee cases,
 * unacknowledged recommendations) into one per-advisee view, sorted
 * worst-first (W7-6). Read-only across modules — invents no new "risk"
 * state of its own.
 */
export async function getRiskDashboard(ctx) {
  const staffId = await resolveStaffId(ctx, undefined);
  const rows = await repo.getRiskDashboard(staffId);
  return rows
    .map((r) => ({ ...r, RiskLevel: computeRiskLevel(r) }))
    .sort((a, b) => RISK_ORDER[a.RiskLevel] - RISK_ORDER[b.RiskLevel] || a.FullName.localeCompare(b.FullName));
}

export async function assignAdvisor(dto, ctx) {
  const existing = await repo.findActiveAssignment(dto.studentId, dto.role);
  if (existing) {
    await repo.endAssignment(existing.AssignmentId, ctx.actorName);
  }
  const assignmentId = await repo.assignAdvisor({
    studentId: dto.studentId,
    staffId: dto.staffId,
    role: dto.role,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'StudentAdvisorAssignment', assignmentId, { after: dto });

  const contact = await studentRepo.findById(dto.studentId);
  await notify('ADVISOR_ASSIGNED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { Role: dto.role },
    entityType: 'StudentAdvisorAssignment',
    entityId: assignmentId,
  });

  return { assignmentId };
}

const DEFAULT_MAX_ADVISEES = 25;

/**
 * Assign advisors to many students at once, spreading the load across the
 * eligible academic-staff pool (least-loaded first) and never pushing any one
 * advisor past `advisory.maxAdviseesPerAdvisor` (SystemPolicy, WP-4.3
 * cascade). A student who already has an active advisor for this role is
 * left alone (this is for onboarding students with NO advisor yet, not a
 * bulk reassignment tool — use the single `assignAdvisor` to deliberately
 * replace one student's advisor). If every eligible advisor is already at
 * the cap, the remaining students are reported unassigned rather than
 * silently exceeding it.
 * @param {number[]} studentIds
 * @param {'PrimaryAdvisor'|'Secondary'|'Counselor'} role
 * @param {object} ctx
 * @param {{departmentId?: number}} [opts]
 */
export async function bulkAutoAssignAdvisors(studentIds, role, ctx, opts = {}) {
  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    throw AppError.badRequest('studentIds must be a non-empty array');
  }

  const { resolvePolicy } = await import('./system-config.service.js');
  const cap = await resolvePolicy('advisory.maxAdviseesPerAdvisor', {}, DEFAULT_MAX_ADVISEES);

  const pool = await repo.getAdvisorLoadCounts(opts.departmentId ?? null);
  if (pool.length === 0) {
    throw AppError.unprocessable('No eligible academic-staff advisors are available to assign');
  }
  // Mutable working copy: { staffId, fullName, load } sorted ascending by load.
  const advisors = pool.map((a) => ({ staffId: a.StaffId, fullName: a.FullName, load: a.CurrentLoad }));

  const results = [];
  for (const studentId of studentIds) {
    // eslint-disable-next-line no-await-in-loop
    const existing = await repo.findActiveAssignment(studentId, role);
    if (existing) {
      results.push({ studentId, success: false, skipped: true, reason: 'Already has an active advisor for this role' });
      continue; // eslint-disable-line no-continue
    }

    advisors.sort((a, b) => a.load - b.load);
    const pick = advisors.find((a) => a.load < cap);
    if (!pick) {
      results.push({ studentId, success: false, reason: `Every eligible advisor is at the ${cap}-advisee cap` });
      continue; // eslint-disable-line no-continue
    }

    try {
      // eslint-disable-next-line no-await-in-loop
      const { assignmentId } = await assignAdvisor({ studentId, staffId: pick.staffId, role }, ctx);
      pick.load += 1;
      results.push({ studentId, success: true, staffId: pick.staffId, advisorName: pick.fullName, assignmentId });
    } catch (err) {
      results.push({ studentId, success: false, reason: err.message });
    }
  }

  return {
    results,
    summary: {
      total: results.length,
      assigned: results.filter((r) => r.success).length,
      skipped: results.filter((r) => r.skipped).length,
      failed: results.filter((r) => !r.success && !r.skipped).length,
    },
  };
}

export async function listSessions(filters, ctx) {
  // Students may reach this list route holding ADVISORY:READ — scope them to
  // their own sessions and never project advisor-only PrivateNotes (ADV-B-02).
  if (ctx?.userType === 'Student') {
    const studentId = await resolveStudentId(ctx, undefined);
    return repo.listSessions({ studentId });
  }
  return repo.listSessions(filters, { includePrivate: true });
}

export async function getMySessions(ctx) {
  if (ctx.userType === 'Staff') {
    const staffId = await resolveStaffId(ctx, undefined);
    return repo.listSessions({ staffId }, { includePrivate: true });
  }
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.listSessions({ studentId });
}

export async function createSession(dto, ctx) {
  const staffId = await resolveStaffId(ctx, dto.staffId);
  const session = await repo.createSession({
    studentId: dto.studentId,
    staffId,
    sessionDate: dto.sessionDate,
    duration: dto.duration,
    sessionType: dto.sessionType,
    mode: dto.mode,
    notes: dto.notes,
    recommendations: dto.recommendations,
    privateNotes: dto.privateNotes,
    nextSessionDate: dto.nextSessionDate,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'AdvisingSession', session.SessionId, { after: dto });

  const contact = await studentRepo.findById(dto.studentId);
  await notify('ADVISING_SESSION_LOGGED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { AdvisorName: session.AdvisorName, SessionDate: session.SessionDate, SessionType: session.SessionType },
    entityType: 'AdvisingSession',
    entityId: session.SessionId,
  });

  return session;
}

export async function listRecommendations(filters, ctx) {
  // Same leak class as listSessions above (ADV-B-02): STUDENT holds
  // ADVISORY:READ, but nothing previously stopped a student from passing
  // ANY studentId (or none, listing everyone) and reading other students'
  // recommendation details. Force-scope to the caller's own record.
  if (ctx?.userType === 'Student') {
    const studentId = await resolveStudentId(ctx, undefined);
    return repo.listRecommendations({ studentId, status: filters?.status });
  }
  return repo.listRecommendations(filters);
}

export async function getMyRecommendations(ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.listRecommendations({ studentId });
}

export async function createRecommendation(dto, ctx) {
  const staffId = await resolveStaffId(ctx, dto.staffId);
  const recommendationId = await repo.createRecommendation({
    sessionId: dto.sessionId,
    studentId: dto.studentId,
    staffId,
    recommendationType: dto.recommendationType,
    details: dto.details,
    dueDate: dto.dueDate,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'AdvisorRecommendation', recommendationId, { after: dto });

  const contact = await studentRepo.findById(dto.studentId);
  await notify('ADVISOR_RECOMMENDATION_CREATED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { RecommendationType: dto.recommendationType, Details: dto.details },
    entityType: 'AdvisorRecommendation',
    entityId: recommendationId,
  });

  return { recommendationId };
}

export async function updateRecommendationStatus(recommendationId, status, ctx) {
  const updated = await repo.updateRecommendationStatus(recommendationId, status, ctx.actorName);
  if (!updated) throw AppError.notFound('Recommendation', recommendationId);
  await audit(ctx, 'Update', 'AdvisorRecommendation', recommendationId, { after: { status } });
  return { recommendationId, status };
}

/**
 * Student-side "I've seen this" acknowledgement — separate from the
 * advisor-driven Status workflow (Open/InProgress/Completed/Dismissed).
 * Self-scoped: only the recommendation's own student may acknowledge it.
 * Idempotent — acknowledging an already-acknowledged recommendation is a
 * no-op that just returns the current state (the original AcknowledgedDate
 * is never overwritten).
 */
export async function acknowledgeRecommendation(recommendationId, ctx) {
  // This is the student's own attestation, not a staff action performed on a
  // student's behalf — unlike resolveStudentId's other callers, a Staff/Admin
  // ctx is never allowed through here at all.
  if (ctx.userType !== 'Student') {
    throw AppError.forbidden('Only the student themselves may acknowledge a recommendation');
  }

  const recommendation = await repo.findRecommendationById(recommendationId);
  if (!recommendation) throw AppError.notFound('Recommendation', recommendationId);

  const studentId = await resolveStudentId(ctx, recommendation.StudentId);

  const updated = await repo.acknowledgeRecommendation(recommendationId, studentId, ctx.actorName);
  if (!recommendation.AcknowledgedDate) {
    await audit(ctx, 'Update', 'AdvisorRecommendation', recommendationId, {
      before: { acknowledgedDate: null }, after: { acknowledgedDate: updated.AcknowledgedDate },
    });
  }
  return updated;
}

/* ------------------------------ Advisory committees ------------------------------ */

export async function createCommittee(dto, ctx) {
  const committee = await repo.createCommittee({
    committeeCode: dto.committeeCode,
    committeeName: dto.committeeName,
    programId: dto.programId,
    facultyId: dto.facultyId,
    type: dto.type,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'AdvisoryCommittee', committee.CommitteeId, { after: dto });
  return committee;
}

export async function listCommittees(filters) {
  return repo.listCommittees(filters);
}

export async function getCommittee(committeeId) {
  const committee = await repo.findCommitteeById(committeeId);
  if (!committee) throw AppError.notFound('AdvisoryCommittee', committeeId);
  const members = await repo.listCommitteeMembers(committeeId);
  return { ...committee, members };
}

export async function addCommitteeMember(committeeId, dto, ctx) {
  const committee = await repo.findCommitteeById(committeeId);
  if (!committee) throw AppError.notFound('AdvisoryCommittee', committeeId);

  const existing = await repo.findActiveMember(committeeId, dto.staffId);
  if (existing) throw AppError.conflict('This staff member is already an active member of the committee');

  const memberId = await repo.addCommitteeMember({
    committeeId,
    staffId: dto.staffId,
    role: dto.role,
    effectiveFrom: dto.effectiveFrom,
  });
  await audit(ctx, 'Create', 'AdvisoryCommitteeMember', memberId, { after: { committeeId, ...dto } });
  return { memberId };
}

export async function removeCommitteeMember(committeeId, memberId, ctx) {
  const removed = await repo.removeCommitteeMember(memberId);
  if (!removed) throw AppError.notFound('AdvisoryCommitteeMember', memberId);
  await audit(ctx, 'Delete', 'AdvisoryCommitteeMember', memberId, { after: { committeeId } });
  return { memberId };
}

/* ------------------------------ Committee cases ------------------------------ */

export async function openCase(dto, ctx) {
  const committee = await repo.findCommitteeById(dto.committeeId);
  if (!committee) throw AppError.notFound('AdvisoryCommittee', dto.committeeId);

  const student = await studentRepo.findById(dto.studentId);
  if (!student) throw AppError.notFound('Student', dto.studentId);

  const { number } = await getNextNumber('COMMITTEE_CASE');
  const created = await repo.openCase({
    caseNumber: number,
    committeeId: dto.committeeId,
    studentId: dto.studentId,
    caseType: dto.caseType,
    openedBy: ctx.actorName,
    summary: dto.summary,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'CommitteeCase', created.CaseId, { after: dto });

  await notify('COMMITTEE_CASE_OPENED', {
    recipients: student.UserId ? [{ userId: student.UserId, email: student.Email, phone: student.Phone }] : [],
    data: { CaseNumber: created.CaseNumber, CaseType: created.CaseType, CommitteeName: created.CommitteeName },
    entityType: 'CommitteeCase',
    entityId: created.CaseId,
  });

  return created;
}

export async function listCases(filters) {
  return repo.listCases(filters);
}

export async function getCaseById(caseId) {
  const committeeCase = await repo.findCaseById(caseId);
  if (!committeeCase) throw AppError.notFound('CommitteeCase', caseId);
  const decisions = await repo.listDecisions(caseId);
  return { ...committeeCase, decisions };
}

/* ------------------------------ Committee decisions ------------------------------ */

/**
 * Record a committee decision against a case. When `statusChangeRequired`
 * is set, the target `newStatus` is applied to the student EXCLUSIVELY
 * through StudentService.changeStudentStatus — the project's single
 * validated state-machine entry point for dbo.Student.CurrentStatus (see
 * student.service.js §"Move a student to a new lifecycle status"). This
 * guarantees the normal transition validation, audit trail (action
 * 'STATUS_CHANGE'), and status-entry notifications fire exactly as they
 * would for any other caller (e.g. the Registrar's manual status screen or
 * Graduation's auto-graduate flow) — never a silent raw UPDATE here.
 */
export async function recordDecision(caseId, dto, ctx) {
  const committeeCase = await repo.findCaseById(caseId);
  if (!committeeCase) throw AppError.notFound('CommitteeCase', caseId);
  if (committeeCase.Status === 'Closed') {
    throw AppError.conflict('This case is closed; no further decisions can be recorded');
  }

  if (dto.statusChangeRequired && !dto.newStatus) {
    throw AppError.badRequest('newStatus is required when statusChangeRequired is true');
  }

  const decision = await repo.recordDecision({
    caseId,
    decisionText: dto.decisionText,
    decidedBy: ctx.actorName,
    statusChangeRequired: dto.statusChangeRequired,
    newStatus: dto.statusChangeRequired ? dto.newStatus : null,
    statusChangeReason: dto.statusChangeReason,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'CommitteeDecision', decision.DecisionId, { after: dto });

  await repo.updateCaseStatus(caseId, 'Decided', ctx.actorName);

  let statusChangeResult = null;
  if (dto.statusChangeRequired) {
    const reason = dto.statusChangeReason
      || `Advisory committee decision on case ${committeeCase.CaseNumber}: ${dto.decisionText}`.slice(0, 500);
    statusChangeResult = await studentService.changeStudentStatus(
      committeeCase.StudentId,
      dto.newStatus,
      reason,
      ctx.actorName,
      null,
    );
  }

  return { ...decision, studentStatusChange: statusChangeResult ? { CurrentStatus: statusChangeResult.CurrentStatus } : null };
}

export default {
  resolveStaffId,
  getStudentAdvisors,
  getMyAdvisors,
  getAdvisees,
  getRiskDashboard,
  assignAdvisor,
  bulkAutoAssignAdvisors,
  listSessions,
  getMySessions,
  createSession,
  listRecommendations,
  getMyRecommendations,
  createRecommendation,
  updateRecommendationStatus,
  acknowledgeRecommendation,
  createCommittee,
  listCommittees,
  getCommittee,
  addCommitteeMember,
  removeCommitteeMember,
  openCase,
  listCases,
  getCaseById,
  recordDecision,
};
