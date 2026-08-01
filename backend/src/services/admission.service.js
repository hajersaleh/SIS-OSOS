/**
 * @file services/admission.service.js
 * @description Admission Management business logic (PRD Phase 4).
 *
 * Lifecycle: Draft → Submitted (starts WF-ADM-APP) → Approved/Rejected via the
 * workflow engine → offer auto-issued on approval → Accepted/Declined →
 * convert-to-student (Enrolled). No approval chain is hardcoded — the engine's
 * `onDecided` hook drives the post-decision effects.
 *
 * Funding variants (self / fully / partially sponsored) are captured as the
 * ApplicationSponsorship declaration; sponsor-contract verification deepens in
 * Phase 6 when Sponsor/SponsorContract tables land.
 */

import repo from '../repositories/admission.repository.js';
import studentService from './student.service.js';
import financeService from './finance.service.js';
import { getNextNumber } from './numbering.service.js';
import wfService from '../engine/workflow/workflow.service.js';
import { notify } from '../engine/notification/notification.engine.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { hashPassword } from '../shared/auth/password.service.js';
import userRepo from '../repositories/user.repository.js';
import { query, sql } from '../infra/db.js';
import { randomBytes } from 'node:crypto';

const MODULE = 'Admissions';
const WORKFLOW_CODE = 'WF-ADM-APP';
const OFFER_EXPIRY_DAYS = Number(process.env.ADMISSION_OFFER_EXPIRY_DAYS) || 14;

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

/** Statuses in which the application content may still be edited. */
const EDITABLE = new Set(['Draft']);

/* ========================================================================= */
/* Applications                                                              */
/* ========================================================================= */

export async function listApplications(filters) {
  return repo.listApplications(filters);
}

export async function getApplicationDetail(id) {
  const app = await repo.findApplicationById(id);
  if (!app) throw AppError.notFound('Application', id);
  const [choices, documents, sponsorship, offer, evaluation] = await Promise.all([
    repo.getChoices(id),
    repo.getDocuments(id),
    repo.getSponsorship(id),
    repo.findOfferByApplication(id),
    repo.getEvaluation(id),
  ]);
  return { ...app, choices, documents, sponsorship, offer, evaluation };
}

/** Full communication log for an application (PRD ADM-F-14). */
export async function getCommunicationLog(id) {
  const app = await repo.findApplicationById(id);
  if (!app) throw AppError.notFound('Application', id);
  return repo.getCommunicationLog(id);
}

/** Ownership-proving lookup for the public "check my status" flow (see public.service.js). */
export async function findApplicationByNumberAndEmail(applicationNumber, email) {
  return repo.findApplicationByNumberAndEmail(applicationNumber, email);
}

/**
 * Create a Draft application (find-or-create the applicant by email).
 * @param {object} dto - { applicant:{...}, academicYearId, semesterId?, campusId,
 *                         admissionType, notes?, choices:[{programId,majorId?}],
 *                         sponsorship?:{sponsorName?, coverageType, coveragePercent?, coverageAmount?} }
 */
export async function createApplication(dto, ctx) {
  let applicant = await repo.findApplicantByEmail(dto.applicant.email);
  if (!applicant) {
    applicant = await repo.createApplicant(dto.applicant, ctx.actorName);
    await audit(ctx, 'Create', 'Applicant', applicant.ApplicantId, { after: applicant });

    // W7-3: a genuinely new applicant record (different email) sharing a
    // NationalId/PassportNumber with an existing one is very likely the same
    // person applying twice, or a data-entry duplicate — flag it for a
    // registrar to review rather than silently letting both stand. Never
    // blocks the application itself (informational queue, same "registrar
    // decides" philosophy as the requirement-evaluation snapshot).
    try {
      const matches = await repo.findPotentialDuplicates(
        applicant.ApplicantId, applicant.NationalId, applicant.PassportNumber
      );
      for (const m of matches) {
        // eslint-disable-next-line no-await-in-loop
        await repo.createDuplicateCandidate(
          { applicantId: applicant.ApplicantId, matchedApplicantId: m.ApplicantId, matchReason: m.MatchReason },
          ctx.actorName
        );
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[admissions] duplicate-detection failed for applicant ${applicant.ApplicantId}:`, err.message);
    }
  }

  // Duplicate guard: one open application per applicant per academic year.
  const existing = await repo.listApplications({
    page: 1, size: 1, offset: 0, academicYearId: dto.academicYearId, search: applicant.Email,
  });
  const open = existing.rows.find((r) => !['Rejected', 'Cancelled'].includes(r.Status));
  if (open) {
    throw AppError.conflict(`Applicant already has application ${open.ApplicationNumber} (${open.Status}) for this academic year`);
  }

  // Partial sponsorship must state its share; Full must not carry a partial share.
  if (dto.sponsorship) {
    const s = dto.sponsorship;
    if (s.coverageType === 'Percent' && !(s.coveragePercent > 0 && s.coveragePercent < 100)) {
      throw AppError.badRequest('Percent coverage requires coveragePercent between 1 and 99');
    }
    if (s.coverageType === 'Amount' && !(s.coverageAmount > 0)) {
      throw AppError.badRequest('Amount coverage requires a positive coverageAmount');
    }
  }

  const { number } = await getNextNumber('APPLICATION');
  const applicationId = await repo.createApplication(
    {
      applicationNumber: number,
      applicantId: applicant.ApplicantId,
      academicYearId: dto.academicYearId,
      semesterId: dto.semesterId,
      campusId: dto.campusId,
      admissionType: dto.admissionType,
      notes: dto.notes,
      choices: dto.choices,
      sponsorship: dto.sponsorship ?? null,
    },
    ctx.actorName
  );

  await audit(ctx, 'Create', 'AdmissionApplication', applicationId, {
    after: { applicationNumber: number, applicantId: applicant.ApplicantId, choices: dto.choices },
  });
  return getApplicationDetail(applicationId);
}

/* ========================================================================= */
/* Requirement auto-evaluation (PRD ADM-F-04)                                */
/* ========================================================================= */

function ageInYears(dateOfBirth, at = new Date()) {
  const dob = new Date(dateOfBirth);
  let age = at.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    at.getMonth() < dob.getMonth() ||
    (at.getMonth() === dob.getMonth() && at.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age;
}

/** Evaluate one requirement against the application's data/documents. */
function evaluateRequirement(req, app, documents) {
  const docsOfType = (type) => documents.filter((d) => d.DocumentType === type);

  switch (req.RequirementType) {
    case 'RequiredDocument': {
      const docs = docsOfType(req.DocumentType);
      const verified = docs.find((d) => d.ReviewStatus === 'Verified');
      const pending = docs.find((d) => d.ReviewStatus !== 'Rejected');
      if (verified) return { result: 'Meets', detail: `${req.DocumentType} verified on file` };
      if (pending) return { result: 'Meets', detail: `${req.DocumentType} on file (pending document review)` };
      if (docs.length > 0) return { result: 'DoesNotMeet', detail: `${req.DocumentType} was rejected — a valid copy must be re-uploaded` };
      return { result: 'DoesNotMeet', detail: `${req.DocumentType} not uploaded` };
    }
    case 'MinAge': {
      const age = ageInYears(app.DateOfBirth);
      const min = Number(req.RequirementValue);
      return age >= min
        ? { result: 'Meets', detail: `Applicant is ${age} (minimum ${min})` }
        : { result: 'DoesNotMeet', detail: `Applicant is ${age}, below the minimum of ${min}` };
    }
    case 'MinGPA': {
      const hasTranscript = docsOfType('Transcript').some((d) => d.ReviewStatus !== 'Rejected');
      return {
        result: 'NeedsReview',
        detail: hasTranscript
          ? `No structured GPA on file — verify >= ${Number(req.RequirementValue)} against the uploaded transcript`
          : `No structured GPA on file and no transcript uploaded — verify >= ${Number(req.RequirementValue)} manually`,
      };
    }
    case 'EnglishScore': {
      const hasScoreDoc = docsOfType('EnglishTestScore').some((d) => d.ReviewStatus !== 'Rejected');
      return {
        result: 'NeedsReview',
        detail: hasScoreDoc
          ? 'English test score document on file — verify the score manually'
          : 'No English test score document uploaded — verify manually',
      };
    }
    case 'Interview':
      return { result: 'NeedsReview', detail: 'Interview outcome must be recorded by the admission officer' };
    default:
      return { result: 'NeedsReview', detail: 'Unknown requirement type — manual review required' };
  }
}

/**
 * Evaluate the first-choice program's admission requirements against the
 * application's data/documents and SNAPSHOT the per-requirement results +
 * overall eligibility onto the application (ApplicationRequirementEvaluation
 * + AdmissionApplication.EligibilityStatus).
 *
 * Deliberately informational, never a submission gate — mirrors the
 * graduation module's registrar-office philosophy: the reviewer sees exactly
 * why an application does or does not meet the bar, and decides.
 *
 * @returns {Promise<{eligibilityStatus:string, items:object[]}>}
 */
export async function evaluateApplicationRequirements(applicationId, ctx = {}) {
  const actor = ctx.actorName ?? 'system';
  const app = await repo.findApplicationById(applicationId);
  if (!app) throw AppError.notFound('Application', applicationId);

  const [choices, documents] = await Promise.all([
    repo.getChoices(applicationId),
    repo.getDocuments(applicationId),
  ]);
  const first = choices[0];
  if (!first) throw AppError.unprocessable('Application has no program choice to evaluate against');

  const requirements = await repo.getProgramRequirements(first.ProgramId);
  const items = requirements.map((req) => {
    const { result, detail } = evaluateRequirement(req, app, documents);
    return {
      requirementId: req.RequirementId,
      requirementType: req.RequirementType,
      description: req.Description,
      isMandatory: Boolean(req.IsMandatory),
      result,
      detail,
    };
  });

  const mandatory = items.filter((i) => i.isMandatory);
  let overall = 'Eligible';
  if (mandatory.some((i) => i.result === 'DoesNotMeet')) overall = 'NotEligible';
  else if (mandatory.some((i) => i.result === 'NeedsReview')) overall = 'NeedsReview';

  await repo.saveEvaluation(applicationId, overall, items, actor);
  if (ctx.actorName) {
    await audit(ctx, 'Update', 'AdmissionApplication', applicationId, {
      after: { eligibilityStatus: overall, requirementResults: items.map((i) => `${i.requirementType}:${i.result}`) },
    });
  }
  return { eligibilityStatus: overall, items };
}

/**
 * Submit a Draft application into WF-ADM-APP.
 */
export async function submitApplication(id, ctx) {
  const app = await getApplicationDetail(id);
  if (!EDITABLE.has(app.Status)) {
    throw AppError.conflict(`Application is '${app.Status}' and cannot be submitted`);
  }
  if (app.choices.length === 0) {
    throw AppError.unprocessable('At least one program choice is required before submission');
  }

  const { instanceId } = await wfService.submit(WORKFLOW_CODE, 'AdmissionApplication', id, {
    initiatedByUserId: ctx.actorId,
    context: {
      applicationNumber: app.ApplicationNumber,
      applicant: app.FullName,
      firstChoiceProgramId: app.choices[0].ProgramId,
      hasSponsorship: Boolean(app.HasSponsorship),
    },
    auditCtx: ctx,
  });

  await repo.updateApplicationStatus(id, { status: 'Submitted', workflowInstanceId: instanceId, submitted: true }, ctx.actorName);

  // Submit-time requirement snapshot (PRD: "assign APP number, auto-evaluate
  // requirements, start WF-ADM-APP"). Best-effort: an evaluation problem must
  // never roll back an already-started review workflow.
  let evaluation = null;
  try {
    evaluation = await evaluateApplicationRequirements(id, ctx);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[admissions] requirement evaluation failed for application ${id}:`, err.message);
  }

  await notify('ADM_APPLICATION_SUBMITTED', {
    data: { ApplicantName: app.FullName, ApplicationNumber: app.ApplicationNumber },
    recipients: [{ email: app.ApplicantEmail }],
    entityType: 'AdmissionApplication',
    entityId: id,
    correlationId: ctx.correlationId,
  });

  return { status: 'Submitted', workflowInstanceId: instanceId, evaluation };
}

/* ========================================================================= */
/* Waitlist (PRD ADM-F-12) — FIFO per first-choice program + academic year   */
/* ========================================================================= */

/** Statuses a reviewed application may be waitlisted from. */
const WAITLISTABLE = new Set(['Submitted', 'UnderReview']);

/**
 * Staff decision: park a reviewed application on the program's waitlist.
 * Position is auto-assigned FIFO per (first-choice program, academic year).
 * The open WF-ADM-APP instance stays pending — a later workflow approval is
 * itself a promotion (the decision hook clears the queue slot).
 */
export async function waitlistApplication(id, ctx) {
  const app = await getApplicationDetail(id);
  if (!WAITLISTABLE.has(app.Status)) {
    throw AppError.conflict(`Application is '${app.Status}' and cannot be waitlisted (must be Submitted or UnderReview)`);
  }
  const first = app.choices[0];
  if (!first) throw AppError.unprocessable('Application has no program choice');

  const position = await repo.getNextWaitlistPosition(first.ProgramId, app.AcademicYearId);
  await repo.setWaitlisted(id, position, ctx.actorName);

  await audit(ctx, 'Update', 'AdmissionApplication', id, {
    before: { status: app.Status },
    after: { status: 'Waitlisted', waitlistPosition: position, programId: first.ProgramId },
  });
  await notify('ADM_APPLICATION_WAITLISTED', {
    data: {
      ApplicantName: app.FullName,
      ApplicationNumber: app.ApplicationNumber,
      ProgramName: first.ProgramName,
      Position: position,
    },
    recipients: [{ email: app.ApplicantEmail }],
    entityType: 'AdmissionApplication',
    entityId: id,
    correlationId: ctx.correlationId,
  });
  return { status: 'Waitlisted', position };
}

/**
 * Promote a waitlisted application back into the review/offer path
 * (status → UnderReview; the pending workflow approver decides as normal)
 * and close the ranking gap for everyone behind it.
 */
export async function promoteFromWaitlist(id, ctx) {
  const app = await getApplicationDetail(id);
  if (app.Status !== 'Waitlisted') {
    throw AppError.conflict(`Application is '${app.Status}' — only Waitlisted applications can be promoted`);
  }
  const first = app.choices[0];
  const fromPosition = app.WaitlistPosition;

  // updateApplicationStatus clears WaitlistPosition/WaitlistedDate on any
  // non-Waitlisted status (repository rule).
  await repo.updateApplicationStatus(id, { status: 'UnderReview' }, ctx.actorName);
  if (first) await repo.resequenceWaitlist(first.ProgramId, app.AcademicYearId, ctx.actorName);

  await audit(ctx, 'Update', 'AdmissionApplication', id, {
    before: { status: 'Waitlisted', waitlistPosition: fromPosition },
    after: { status: 'UnderReview' },
  });
  await notify('ADM_WAITLIST_PROMOTED', {
    data: {
      ApplicantName: app.FullName,
      ApplicationNumber: app.ApplicationNumber,
      ProgramName: first?.ProgramName ?? '',
    },
    recipients: [{ email: app.ApplicantEmail }],
    entityType: 'AdmissionApplication',
    entityId: id,
    correlationId: ctx.correlationId,
  });
  return { status: 'UnderReview', fromPosition };
}

/** Ordered waitlist register for one program (+ optional academic year). */
export async function listWaitlist(filters) {
  return repo.listWaitlist(filters);
}

/* ========================================================================= */
/* Bulk review decisions (W7-1)                                              */
/* ========================================================================= */

/** Statuses whose open WF-ADM-APP instance can accept a bulk decision. */
const BULK_DECIDABLE = new Set(['Submitted', 'UnderReview']);

/**
 * Apply the same Approve/Reject decision to many applications' open workflow
 * instances in one call, so a registrar can clear a review queue instead of
 * opening the workflow inbox per application. Each application is decided
 * independently through the exact same `wfService.act()` path a single-item
 * decision uses — offer auto-issuance and applicant notification still run
 * via `onWorkflowDecided` for every item, unchanged. One application's
 * failure (wrong status, not the assigned approver, etc.) never blocks the
 * rest of the batch; the caller gets a per-item result to show which ones
 * actually went through.
 * @param {number[]} applicationIds
 * @param {'Approve'|'Reject'} action
 * @param {string} [comment] - required by the engine for Reject
 * @param {object} ctx
 */
export async function bulkDecision(applicationIds, action, comment, ctx) {
  if (!['Approve', 'Reject'].includes(action)) {
    throw AppError.badRequest(`Unsupported bulk decision action '${action}'`);
  }
  if (!Array.isArray(applicationIds) || applicationIds.length === 0) {
    throw AppError.badRequest('applicationIds must be a non-empty array');
  }

  const results = [];
  for (const applicationId of applicationIds) {
    // eslint-disable-next-line no-await-in-loop
    const app = await repo.findApplicationById(applicationId);
    if (!app) {
      results.push({ applicationId, success: false, error: 'Application not found' });
      continue; // eslint-disable-line no-continue
    }
    if (!app.WorkflowInstanceId || !BULK_DECIDABLE.has(app.Status)) {
      results.push({
        applicationId,
        applicationNumber: app.ApplicationNumber,
        success: false,
        error: `Application is '${app.Status}' and has no pending review decision`,
      });
      continue; // eslint-disable-line no-continue
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      const { status } = await wfService.act(app.WorkflowInstanceId, action, {
        userId: ctx.actorId,
        comment,
        auditCtx: ctx,
      });
      results.push({ applicationId, applicationNumber: app.ApplicationNumber, success: true, status });
    } catch (err) {
      results.push({ applicationId, applicationNumber: app.ApplicationNumber, success: false, error: err.message });
    }
  }

  return {
    results,
    summary: {
      total: results.length,
      succeeded: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
    },
  };
}

/* ========================================================================= */
/* Duplicate applicant detection + merge queue (W7-3)                       */
/* ========================================================================= */

export async function listDuplicateCandidates(filters) {
  return repo.listDuplicateCandidates(filters);
}

/** Staff reviewed the pair and decided it is NOT the same person. */
export async function dismissDuplicateCandidate(candidateId, notes, ctx) {
  const candidate = await repo.findDuplicateCandidateById(candidateId);
  if (!candidate) throw AppError.notFound('ApplicantDuplicateCandidate', candidateId);
  if (candidate.Status !== 'Pending') {
    throw AppError.conflict(`Candidate is already '${candidate.Status}'`);
  }
  const updated = await repo.resolveDuplicateCandidate(candidateId, 'Dismissed', notes, ctx.actorName);
  await audit(ctx, 'Update', 'ApplicantDuplicateCandidate', candidateId, {
    before: { status: 'Pending' }, after: { status: 'Dismissed', notes },
  });
  return updated;
}

/**
 * Staff confirmed the pair IS the same person: consolidate every application
 * under `keepApplicantId` and deactivate the other Applicant record. Every
 * application's own history (status, offer, documents) is untouched — only
 * which Applicant it's grouped under changes.
 */
export async function mergeDuplicateCandidate(candidateId, keepApplicantId, notes, ctx) {
  const candidate = await repo.findDuplicateCandidateById(candidateId);
  if (!candidate) throw AppError.notFound('ApplicantDuplicateCandidate', candidateId);
  if (candidate.Status !== 'Pending') {
    throw AppError.conflict(`Candidate is already '${candidate.Status}'`);
  }
  if (![candidate.ApplicantId, candidate.MatchedApplicantId].includes(keepApplicantId)) {
    throw AppError.badRequest('keepApplicantId must be one of the two applicants on this candidate');
  }
  const mergeApplicantId = keepApplicantId === candidate.ApplicantId ? candidate.MatchedApplicantId : candidate.ApplicantId;

  await repo.mergeApplicants(keepApplicantId, mergeApplicantId, ctx.actorName);
  const updated = await repo.resolveDuplicateCandidate(candidateId, 'Merged', notes, ctx.actorName);
  await audit(ctx, 'Update', 'Applicant', mergeApplicantId, {
    before: { isActive: true }, after: { isActive: false, mergedInto: keepApplicantId },
  });
  await audit(ctx, 'Update', 'ApplicantDuplicateCandidate', candidateId, {
    before: { status: 'Pending' }, after: { status: 'Merged', keepApplicantId, notes },
  });
  return updated;
}

/* ========================================================================= */
/* Workflow decision hook: Approved → offer; Rejected/Cancelled → status.    */
/* ========================================================================= */

async function onWorkflowDecided(instance, decision) {
  if (instance.EntityType !== 'AdmissionApplication') return;
  const id = instance.EntityId;
  const systemCtx = { actorId: null, actorName: 'workflow-engine', userType: 'System' };

  // A decision on a Waitlisted application vacates its queue slot (the status
  // update clears the position) — close the ranking gap for those behind it.
  const before = await repo.findApplicationById(id);
  const resequenceIfWaitlisted = async () => {
    if (before?.Status !== 'Waitlisted') return;
    try {
      const choices = await repo.getChoices(id);
      const first = choices[0];
      if (first) await repo.resequenceWaitlist(first.ProgramId, before.AcademicYearId, 'workflow-engine');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[admissions] waitlist resequence after decision failed for application ${id}:`, err.message);
    }
  };

  if (decision === 'Rejected' || decision === 'Cancelled') {
    await repo.updateApplicationStatus(id, { status: decision, reviewedBy: 'workflow-engine' }, 'workflow-engine');
    await resequenceIfWaitlisted();
    const app = await repo.findApplicationById(id);
    await notify('ADM_APPLICATION_DECIDED', {
      data: { ApplicantName: app?.FullName, ApplicationNumber: app?.ApplicationNumber, Decision: decision },
      recipients: app ? [{ email: app.ApplicantEmail }] : [],
      entityType: 'AdmissionApplication',
      entityId: id,
    });
    return;
  }

  if (decision === 'Approved') {
    await repo.updateApplicationStatus(id, { status: 'Approved', reviewedBy: 'workflow-engine' }, 'workflow-engine');
    await resequenceIfWaitlisted();
    const app = await repo.findApplicationById(id);
    const choices = await repo.getChoices(id);
    const first = choices[0];
    if (!first) return; // guarded at submission; defensive only

    // Standard offers auto-issue on approval (PRD ADM-F-09); out-of-band offers
    // go through WF-ADM-OFFER later.
    const existing = await repo.findOfferByApplication(id);
    if (!existing) {
      const { number } = await getNextNumber('OFFER');
      const today = new Date();
      const expiry = new Date(today.getTime() + OFFER_EXPIRY_DAYS * 86_400_000);

      // W7-2: branch on the submit-time requirement snapshot (evaluateApplicationRequirements)
      // — a staff decision to approve despite an unresolved/failed mandatory
      // requirement (EligibilityStatus 'NeedsReview'/'NotEligible') issues a
      // CONDITIONAL offer instead of an unconditional one, carrying exactly
      // which requirements remain outstanding. An 'Eligible' snapshot (or no
      // snapshot at all — evaluation is best-effort) issues Unconditional,
      // unchanged from prior behavior.
      let offerType = 'Unconditional';
      let conditionalNotes = null;
      if (app.EligibilityStatus && app.EligibilityStatus !== 'Eligible') {
        const items = await repo.getEvaluation(id);
        const outstanding = items.filter((i) => i.IsMandatory && i.Result !== 'Meets');
        if (outstanding.length > 0) {
          offerType = 'Conditional';
          conditionalNotes = outstanding
            .map((i) => `${i.RequirementType}: ${i.Detail ?? i.Result}`)
            .join('; ');
        }
      }

      const offer = await repo.createOffer(
        {
          offerNumber: number,
          applicationId: id,
          programId: first.ProgramId,
          majorId: first.MajorId,
          campusId: app.CampusId,
          offerDate: today,
          expiryDate: expiry,
          startSemesterId: app.SemesterId,
          offerType,
          conditionalNotes,
        },
        'workflow-engine'
      );
      await audit(systemCtx, 'Create', 'OfferLetter', offer.OfferId, { after: offer });
      await notify('ADM_OFFER_ISSUED', {
        data: {
          ApplicantName: app.FullName,
          ApplicationNumber: app.ApplicationNumber,
          OfferNumber: offer.OfferNumber,
          ExpiryDate: expiry.toISOString().slice(0, 10),
          OfferType: offerType,
          ConditionalNotes: conditionalNotes ?? '',
        },
        recipients: [{ email: app.ApplicantEmail }],
        entityType: 'OfferLetter',
        entityId: offer.OfferId,
      });
    }
  }
}

/* ========================================================================= */
/* Conditional offers (W7-2)                                                */
/* ========================================================================= */

/**
 * Registrar resolves a Conditional offer's outstanding conditions. Resolving
 * 'Met' lifts the enrollment gate in `convertToStudent`; 'NotMet' leaves it
 * blocked — deliberately no auto-revoke, mirroring this codebase's standing
 * "never silently fail, always an explicit staff decision" philosophy (same
 * one behind the Attendance Denial workflow and the auto-drop job's own
 * choice to drop rather than silently ignore).
 */
export async function resolveOfferConditions(offerId, status, notes, ctx) {
  if (!['Met', 'NotMet'].includes(status)) {
    throw AppError.badRequest(`Unsupported conditions status '${status}'`);
  }
  const offer = await repo.findOfferById(offerId);
  if (!offer) throw AppError.notFound('Offer', offerId);
  if (offer.OfferType !== 'Conditional') {
    throw AppError.conflict('Only a Conditional offer has conditions to resolve');
  }
  if (offer.ConditionsStatus === status) {
    return offer; // already in the requested state — idempotent no-op
  }

  const updated = await repo.resolveOfferConditions(offerId, status, notes, ctx.actorName);
  await audit(ctx, 'Update', 'OfferLetter', offerId, {
    before: { conditionsStatus: offer.ConditionsStatus },
    after: { conditionsStatus: status, notes: notes ?? offer.ConditionalNotes },
  });
  await notify('ADM_OFFER_CONDITIONS_RESOLVED', {
    data: {
      ApplicantName: offer.FullName,
      OfferNumber: offer.OfferNumber,
      ConditionsStatus: status,
      Notes: notes ?? offer.ConditionalNotes ?? '',
    },
    recipients: [{ email: offer.ApplicantEmail }],
    entityType: 'OfferLetter',
    entityId: offerId,
  });
  return updated;
}

// Register once at module load; the workflow engine fans decisions out here.
wfService.onDecided(onWorkflowDecided);

/* ========================================================================= */
/* Documents                                                                 */
/* ========================================================================= */

export async function addDocument(applicationId, dto, ctx) {
  const app = await repo.findApplicationById(applicationId);
  if (!app) throw AppError.notFound('Application', applicationId);
  const documentId = await repo.addDocument(applicationId, dto, ctx.actorName);
  await audit(ctx, 'Create', 'ApplicantDocument', documentId, { after: dto });
  return { documentId };
}

export async function reviewDocument(documentId, { status, reason }, ctx) {
  const result = await repo.reviewDocument(documentId, { status, reason }, ctx.actorName);
  if (!result) throw AppError.notFound('Document', documentId);
  await audit(ctx, status === 'Verified' ? 'Approve' : 'Reject', 'ApplicantDocument', documentId, {
    after: { reviewStatus: status, rejectionReason: reason ?? null },
  });
  return result;
}

export async function deleteDocument(documentId, ctx) {
  const result = await repo.softDeleteDocument(documentId, ctx.actorName);
  if (!result) throw AppError.notFound('Document', documentId);
  await audit(ctx, 'Delete', 'ApplicantDocument', documentId, {});
  return result;
}

/* ========================================================================= */
/* Offers                                                                    */
/* ========================================================================= */

export async function listOffers(filters) {
  return repo.listOffers(filters);
}

export async function respondToOffer(offerId, action, ctx) {
  const offer = await repo.findOfferById(offerId);
  if (!offer) throw AppError.notFound('Offer', offerId);
  if (offer.Status !== 'Issued') {
    const verb = action === 'Accept' ? 'accepted' : 'declined';
    throw AppError.conflict(`Offer is '${offer.Status}' and cannot be ${verb}`);
  }
  if (action === 'Accept' && new Date(offer.ExpiryDate) < new Date()) {
    await repo.updateOfferStatus(offerId, 'Expired', 'system');
    throw AppError.conflict('Offer has expired');
  }

  const status = action === 'Accept' ? 'Accepted' : 'Declined';
  await repo.updateOfferStatus(offerId, status, ctx.actorName);
  await audit(ctx, action === 'Accept' ? 'Approve' : 'Update', 'OfferLetter', offerId, {
    before: { status: offer.Status }, after: { status },
  });
  await notify('ADM_OFFER_RESPONDED', {
    data: { ApplicantName: offer.FullName, OfferNumber: offer.OfferNumber, Decision: status },
    recipients: [{ email: offer.ApplicantEmail }],
    entityType: 'OfferLetter',
    entityId: offerId,
  });
  return { status };
}

/* ========================================================================= */
/* Conversion: accepted admit → enrolled student + portal account            */
/* ========================================================================= */

/**
 * Convert an Approved application with an Accepted offer into a Student.
 * @param {number} applicationId
 * @param {{ batchId: number, semesterId?: number }} dto - batch fixes program/plan/campus
 */
export async function convertToStudent(applicationId, dto, ctx) {
  const app = await getApplicationDetail(applicationId);
  if (app.Status !== 'Approved') {
    throw AppError.conflict(`Application must be Approved to enroll (current: '${app.Status}')`);
  }
  if (!app.offer || app.offer.Status !== 'Accepted') {
    throw AppError.conflict('The admission offer must be Accepted before enrollment');
  }
  if (app.offer.OfferType === 'Conditional' && app.offer.ConditionsStatus !== 'Met') {
    throw AppError.conflict(
      `This is a Conditional offer whose conditions are '${app.offer.ConditionsStatus}' — resolve them to 'Met' before enrollment`
    );
  }

  const batch = await query(
    `SELECT b.BatchId, b.ProgramId, b.StudyPlanId, b.CampusId FROM dbo.Batch b WHERE b.BatchId = @id AND b.IsActive = 1`,
    { id: { type: sql.Int, value: dto.batchId } }
  ).then((r) => r.recordset[0]);
  if (!batch) throw AppError.notFound('Batch', dto.batchId);
  if (batch.ProgramId !== app.offer.ProgramId) {
    throw AppError.badRequest('Batch program does not match the offered program');
  }

  const student = await studentService.createStudent(
    {
      applicationId,
      batchId: batch.BatchId,
      programId: batch.ProgramId,
      majorId: app.offer.MajorId ?? null,
      studyPlanId: batch.StudyPlanId,
      campusId: batch.CampusId ?? app.CampusId,
      nationalId: app.NationalId,
      passportNumber: app.PassportNumber,
      firstName: app.FirstName,
      lastName: app.LastName,
      dateOfBirth: app.DateOfBirth,
      gender: app.Gender,
      nationalityId: app.NationalityId,
      email: app.ApplicantEmail,
      phone: app.ApplicantPhone,
      enrollmentDate: new Date(),
      currentSemesterId: dto.semesterId ?? app.offer.StartSemesterId ?? null,
    },
    ctx.actorName,
    // This flow provisions its own unlocked account with an immediately-revealed
    // temporary password (below) — opt out of student.service.js's auto-provision.
    { skipAutoProvision: true },
  );

  // Portal account: username = student number, temp password, STUDENT role.
  const tempPassword = `Aa1!${randomBytes(9).toString('base64url')}`;
  let temporaryPassword;
  try {
    const userId = await userRepo.createUser({
      username: student.StudentNumber,
      email: app.ApplicantEmail,
      passwordHash: await hashPassword(tempPassword),
      userType: 'Student',
      linkedEntityId: student.StudentId,
      linkedEntityType: 'Student',
      forcePasswordChange: true,
      createdBy: ctx.actorId,
    });
    await query(
      `INSERT INTO UserRole (UserId, RoleId, GrantedBy, CreatedBy)
       SELECT @userId, RoleId, @actor, @actor FROM Role WHERE RoleCode = N'STUDENT'`,
      { userId: { type: sql.Int, value: userId }, actor: { type: sql.NVarChar(100), value: ctx.actorName } }
    );
    await query(
      `UPDATE dbo.Student SET UserId = @userId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE StudentId = @studentId`,
      {
        userId: { type: sql.Int, value: userId },
        studentId: { type: sql.Int, value: student.StudentId },
        actor: { type: sql.NVarChar(100), value: ctx.actorName },
      }
    );
    temporaryPassword = tempPassword;
  } catch (err) {
    // Account provisioning is compensable: the student record stands; an admin
    // can create the portal account from the Users screen. Surface the fact.
    // eslint-disable-next-line no-console
    console.error(`[admissions] portal account for ${student.StudentNumber} failed:`, err.message);
  }

  await repo.markEnrolled(applicationId, ctx.actorName);
  await audit(ctx, 'Create', 'Student', student.StudentId, {
    after: { studentNumber: student.StudentNumber, fromApplication: app.ApplicationNumber },
  });
  await notify('ADM_ENROLLED', {
    data: { ApplicantName: app.FullName, StudentNumber: student.StudentNumber },
    recipients: [{ email: app.ApplicantEmail }],
    entityType: 'Student',
    entityId: student.StudentId,
  });

  // Carry the admission-time funding declaration (Phase 4 §7) into an active
  // StudentSponsorship so billing splits correctly from the first invoice.
  // Best-effort: an unmatched sponsor just leaves the student self-liable
  // until a Sponsorship Officer links it manually (PRD WF-FIN-SPON).
  let sponsorship = { activated: false };
  if (app.sponsorship) {
    try {
      sponsorship = await financeService.activateSponsorshipFromDeclaration(
        {
          studentId: student.StudentId,
          sponsorName: app.sponsorship.SponsorName,
          coverageType: app.sponsorship.CoverageType,
          coveragePercent: app.sponsorship.CoveragePercent,
          coverageAmount: app.sponsorship.CoverageAmount,
          semesterId: dto.semesterId ?? app.offer.StartSemesterId,
        },
        ctx.actorName
      );
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[admissions] sponsorship activation failed for student ${student.StudentId}:`, err.message);
    }
  }

  return { student, temporaryPassword, portalAccountCreated: Boolean(temporaryPassword), sponsorship };
}

export default {
  listApplications,
  getApplicationDetail,
  findApplicationByNumberAndEmail,
  createApplication,
  submitApplication,
  evaluateApplicationRequirements,
  waitlistApplication,
  promoteFromWaitlist,
  listWaitlist,
  bulkDecision,
  listDuplicateCandidates,
  dismissDuplicateCandidate,
  mergeDuplicateCandidate,
  addDocument,
  reviewDocument,
  deleteDocument,
  resolveOfferConditions,
  listOffers,
  respondToOffer,
  convertToStudent,
  getCommunicationLog,
};
