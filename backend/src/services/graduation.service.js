/**
 * @file services/graduation.service.js
 * @description Graduation Management business logic (PRD module 12): eligibility
 * evaluation, application submission, staff review (Approve/Reject), and
 * conferral (degree/honors/certificate + marking the student Graduated).
 */

import repo from '../repositories/graduation.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { assertStudentActive } from '../shared/student-status-guard.js';
import { notify } from '../engine/notification/notification.engine.js';
import { resolvePolicies } from './system-config.service.js';

const HONORS_POLICY_KEYS = [
  'graduation.honors.summaCumLaudeMinGPA',
  'graduation.honors.magnaCumLaudeMinGPA',
  'graduation.honors.cumLaudeMinGPA',
];
const HONORS_DEFAULTS = {
  'graduation.honors.summaCumLaudeMinGPA': 3.9,
  'graduation.honors.magnaCumLaudeMinGPA': 3.7,
  'graduation.honors.cumLaudeMinGPA': 3.5,
};

const MODULE = 'Graduation';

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
 * Resolve a student's id from context — mirrors registration.service.resolveStudentId
 * (students hard-scoped to self; staff must pass studentId explicitly).
 */
export async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    // Import lazily to avoid a hard circular dependency between service modules.
    const { default: registrationService } = await import('./registration.service.js');
    return registrationService.resolveStudentId(ctx, requestedStudentId);
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

/**
 * Evaluate whether a student currently meets graduation requirements.
 * @param {number} studentId
 * @returns {Promise<{eligible:boolean, gpaOk:boolean, creditsOk:boolean, noBlockingHolds:boolean, reasons:string[], student:object, program:object}>}
 */
export async function checkEligibility(studentId) {
  const inputs = await repo.getEligibilityInputs(studentId);
  if (!inputs) throw AppError.notFound('Student', studentId);
  const { student, program, blockingHolds } = inputs;
  if (!program) throw AppError.badRequest('Student has no assigned program');

  const cgpa = Number(student.CumulativeGPA ?? 0);
  const credits = Number(student.TotalCreditHoursEarned ?? 0);
  const minGpa = program.MinGPA != null ? Number(program.MinGPA) : 0;

  const openIncompletes = await repo.getOpenIncompletes(studentId);

  const gpaOk = cgpa >= minGpa;
  const creditsOk = credits >= Number(program.CreditHoursRequired);
  const noBlockingHolds = blockingHolds.length === 0;
  const noOpenIncompletes = openIncompletes.length === 0;

  const reasons = [];
  if (!gpaOk) reasons.push(`CGPA ${cgpa} is below the program minimum of ${minGpa}`);
  if (!creditsOk) reasons.push(`${credits} credit hours earned, ${program.CreditHoursRequired} required`);
  if (!noBlockingHolds) reasons.push(`${blockingHolds.length} active hold(s) prevent graduation`);
  if (!noOpenIncompletes) reasons.push(`${openIncompletes.length} unresolved Incomplete grade(s) must be finished first`);

  return {
    eligible: gpaOk && creditsOk && noBlockingHolds && noOpenIncompletes,
    gpaOk,
    creditsOk,
    noBlockingHolds,
    noOpenIncompletes,
    reasons,
    student: { studentId: student.StudentId, cumulativeGPA: cgpa, totalCreditHoursEarned: credits },
    program: { programId: program.ProgramId, programName: program.ProgramName, minGPA: minGpa, creditHoursRequired: program.CreditHoursRequired },
    blockingHolds,
    openIncompletes,
  };
}

/**
 * Computed Latin honors from a final CGPA, using SystemPolicy thresholds
 * (WP-4.3 scope cascade — a program/faculty/campus override wins over the
 * institution-wide default). Highest tier checked first. Returns null when
 * no threshold is met (no honors).
 */
export async function computeHonors(cgpa, programId = null) {
  const policies = await resolvePolicies(HONORS_POLICY_KEYS, { programId }, HONORS_DEFAULTS);
  const gpa = Number(cgpa);
  if (gpa >= Number(policies['graduation.honors.summaCumLaudeMinGPA'])) return 'Summa Cum Laude';
  if (gpa >= Number(policies['graduation.honors.magnaCumLaudeMinGPA'])) return 'Magna Cum Laude';
  if (gpa >= Number(policies['graduation.honors.cumLaudeMinGPA'])) return 'Cum Laude';
  return null;
}

/**
 * Submit a graduation application. Eligibility is snapshotted and surfaced to the
 * reviewer (not blocked at submission time) — a student close to finishing may
 * legitimately apply ahead of the final term's grades posting.
 */
export async function submitApplication(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  await assertStudentActive(studentId);

  const existing = await repo.findActiveApplication(studentId);
  if (existing) {
    throw AppError.conflict(`An active application already exists (${existing.ApplicationNumber}, status ${existing.Status})`);
  }

  const eligibility = await checkEligibility(studentId);
  const { number: applicationNumber } = await getNextNumber('GRADUATION');

  const created = await repo.createApplication({
    applicationNumber,
    studentId,
    programId: eligibility.program.programId,
    semesterId: dto.semesterId,
    cumulativeGPASnapshot: eligibility.student.cumulativeGPA,
    creditHoursSnapshot: eligibility.student.totalCreditHoursEarned,
    eligibilityNotes: eligibility.eligible ? null : eligibility.reasons.join('; '),
    createdBy: ctx.actorName,
  });

  await repo.ensureClearances(created.ApplicationId, ctx.actorName);

  await audit(ctx, 'Create', 'GraduationApplication', created.ApplicationId, {
    after: { applicationNumber, studentId, eligible: eligibility.eligible },
  });

  return { ...created, eligibility };
}

/** Ownership-checked clearance list for an application (staff always allowed; a student only their own). */
export async function listClearances(applicationId, ctx) {
  const app = await repo.findById(applicationId);
  if (!app) throw AppError.notFound('GraduationApplication', applicationId);
  if (ctx.userType === 'Student') {
    const ownId = await resolveStudentId(ctx, undefined);
    if (app.StudentId !== ownId) throw AppError.forbidden('You may only view your own graduation application');
  }
  return repo.listClearances(applicationId);
}

/** Staff-only (route-gated): set one clearance's status. */
export async function updateClearance(clearanceId, status, notes, ctx) {
  const clearance = await repo.findClearanceById(clearanceId);
  if (!clearance) throw AppError.notFound('GraduationClearance', clearanceId);

  await repo.updateClearanceStatus(clearanceId, status, notes, ctx.actorName);
  await audit(ctx, 'Update', 'GraduationClearance', clearanceId, {
    before: { status: clearance.Status },
    after: { status, notes },
  });

  return repo.findClearanceById(clearanceId);
}

export async function getApplication(ctx, applicationId) {
  const app = await repo.findById(applicationId);
  if (!app) throw AppError.notFound('GraduationApplication', applicationId);
  if (ctx.userType === 'Student') {
    const ownId = await resolveStudentId(ctx, undefined);
    if (app.StudentId !== ownId) throw AppError.forbidden('You may only view your own graduation application');
  }
  return app;
}

export async function getMyApplications(ctx) {
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.findByStudentId(studentId);
}

export async function listApplications(filters) {
  return repo.listApplications(filters);
}

/**
 * Staff review: Submitted/UnderReview -> Approved|Rejected.
 * @param {number} applicationId
 * @param {'Approve'|'Reject'} action
 * @param {string} [reason] required for Reject
 * @param {object} ctx
 */
export async function reviewApplication(applicationId, action, reason, ctx) {
  const app = await repo.findById(applicationId);
  if (!app) throw AppError.notFound('GraduationApplication', applicationId);
  if (app.Status !== 'Submitted' && app.Status !== 'UnderReview') {
    throw AppError.conflict(`Application cannot be reviewed in status ${app.Status}`);
  }
  if (action === 'Reject' && !reason) {
    throw AppError.badRequest('A rejection reason is required');
  }

  const status = action === 'Approve' ? 'Approved' : 'Rejected';
  const updated = await repo.reviewApplication(applicationId, status, ctx.actorName, action === 'Reject' ? reason : null);

  await audit(ctx, action === 'Approve' ? 'Approve' : 'Reject', 'GraduationApplication', applicationId, {
    before: { status: app.Status },
    after: { status, reason },
  });

  const contact = await studentRepo.findById(app.StudentId);
  await notify('GRADUATION_DECISION', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { ApplicationNumber: app.ApplicationNumber, Decision: status, Reason: reason ?? null },
    entityType: 'GraduationApplication',
    entityId: applicationId,
  });

  return updated;
}

/**
 * Confer the degree: Approved -> Conferred, allocates a CERTIFICATE number, and
 * marks the underlying Student record Graduated.
 */
export async function conferApplication(applicationId, data, ctx) {
  const app = await repo.findById(applicationId);
  if (!app) throw AppError.notFound('GraduationApplication', applicationId);
  if (app.Status !== 'Approved') {
    throw AppError.conflict(`Only an Approved application can be conferred (current: ${app.Status})`);
  }

  const cleared = await repo.allClearancesCleared(applicationId);
  if (!cleared) throw AppError.conflict('All graduation clearances must be Cleared before conferral');

  // Honors is staff-suppliable (an explicit override always wins) but defaults
  // to the policy-computed value from the student's final CGPA snapshot when
  // omitted — see computeHonors().
  const honors = data.honors !== undefined && data.honors !== null && data.honors !== ''
    ? data.honors
    : await computeHonors(app.CumulativeGPASnapshot ?? 0, app.ProgramId);

  const { number: certificateNumber } = await getNextNumber('CERTIFICATE');
  const updated = await repo.conferApplication(
    applicationId,
    { degreeAwarded: data.degreeAwarded, honors, certificateNumber },
    ctx.actorName
  );
  await repo.markStudentGraduated(app.StudentId, ctx.actorName);

  await audit(ctx, 'Update', 'GraduationApplication', applicationId, {
    before: { status: 'Approved' },
    after: { status: 'Conferred', certificateNumber, degreeAwarded: data.degreeAwarded },
  });

  const contact = await studentRepo.findById(app.StudentId);
  await notify('GRADUATION_CONFERRED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { ApplicationNumber: app.ApplicationNumber, DegreeAwarded: data.degreeAwarded, CertificateNumber: certificateNumber },
    entityType: 'GraduationApplication',
    entityId: applicationId,
  });

  return updated;
}

export default {
  resolveStudentId,
  checkEligibility,
  computeHonors,
  submitApplication,
  getApplication,
  getMyApplications,
  listApplications,
  reviewApplication,
  listClearances,
  updateClearance,
  conferApplication,
};
