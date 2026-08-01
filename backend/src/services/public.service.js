/**
 * @file services/public.service.js
 * @description Business logic for the anonymous public admissions portal
 * (/apply). Deliberately thin: program/stats reads go through
 * `public.repository.js`; application creation, submission, and document
 * attachment are NOT reimplemented here — they call straight into
 * `admission.service.js` (the same code path staff use internally) so the
 * public flow can never drift from the authenticated one. This module's own
 * job is just the two things that are genuinely public-portal-specific:
 * the OTP email-verification gate, and building the "actor" the shared
 * services need (a locked system AppUser, since there's no real account).
 */
import repo from '../repositories/public.repository.js';
import admissionService from './admission.service.js';
import * as otpService from '../shared/otp.service.js';
import captchaService from '../shared/captcha.service.js';
import { AppError } from '../shared/errors.js';

const OTP_PURPOSE = 'Admission';
const STATUS_OTP_PURPOSE = 'Status';
let cachedPortalUserId = null;

/**
 * Whitelists an internal getApplicationDetail() DTO down to what an
 * anonymous applicant should see — drops staff-only fields (ReviewedBy,
 * internal Notes, WorkflowInstanceId, applicant PII beyond what they already
 * know about themselves).
 */
function toPublicStatus(detail) {
  const choices = (detail.choices ?? []).map((c) => ({
    programName: c.ProgramName,
    majorName: c.MajorName ?? null,
    choiceOrder: c.ChoiceOrder,
    status: c.Status,
  }));
  const offer = detail.offer
    ? {
        offerNumber: detail.offer.OfferNumber,
        status: detail.offer.Status,
        offerDate: detail.offer.OfferDate,
        expiryDate: detail.offer.ExpiryDate,
        acceptedDate: detail.offer.AcceptedDate,
        offerType: detail.offer.OfferType,
        conditionsStatus: detail.offer.ConditionsStatus,
        conditionalNotes: detail.offer.ConditionalNotes,
        programName: detail.choices?.find((c) => c.ProgramId === detail.offer.ProgramId)?.ProgramName ?? null,
      }
    : null;

  return {
    applicationId: detail.ApplicationId,
    applicationNumber: detail.ApplicationNumber,
    status: detail.Status,
    applicationDate: detail.ApplicationDate,
    submittedDate: detail.SubmittedDate,
    reviewedDate: detail.ReviewedDate,
    program: choices[0] ? { programName: choices[0].programName, majorName: choices[0].majorName } : null,
    choices,
    documents: (detail.documents ?? []).map((d) => ({
      documentType: d.DocumentType,
      fileName: d.FileName,
      uploadDate: d.UploadDate,
      isVerified: d.IsVerified,
    })),
    offer,
  };
}

async function getPortalCtx() {
  if (cachedPortalUserId == null) {
    cachedPortalUserId = await repo.getPortalServiceUserId();
    if (cachedPortalUserId == null) {
      throw AppError.internal('Public portal service account is not provisioned');
    }
  }
  return {
    actorId: cachedPortalUserId,
    actorName: 'public-portal',
    userType: 'System',
    correlationId: null,
    clientIp: null,
    userAgent: null,
  };
}

export async function listOpenPrograms() {
  return repo.listOpenPrograms();
}

export async function getProgramDetail(programId) {
  const program = await repo.findOpenProgramById(programId);
  if (!program) throw AppError.notFound('Program', programId);
  return program;
}

export async function getPublicStats() {
  return repo.getPublicStats();
}

/**
 * Public QR verification of an issued transcript (STU-A-04). Returns only
 * enough to confirm "yes, we issued this document, to this person, on this
 * date" — never grades/transcript contents. A missing/invalid code gets a
 * generic 404 so the response can't be used to probe whether codes are
 * sequential or guessable.
 * @param {string} code
 * @returns {Promise<object>}
 */
export async function verifyTranscript(code) {
  const row = await repo.getTranscriptVerification(code);
  if (!row) throw AppError.notFound('Verification code');

  return {
    studentFullName: row.StudentFullName,
    programName: row.ProgramName ?? null,
    issuedDate: row.IssuedDate,
    documentType: row.IsOfficial ? 'Official' : 'Unofficial',
  };
}

export async function getLookups() {
  const [countries, nationalities] = await Promise.all([repo.getCountries(), repo.getNationalities()]);
  return { countries, nationalities };
}

/** Step 1: request a 6-digit code emailed to the applicant. */
export async function requestOtp(email) {
  return otpService.requestOtp(email, OTP_PURPOSE);
}

/** Step 2: verify the code; returns a short-lived "email verified" token. */
export async function verifyOtp(email, code) {
  const verificationToken = await otpService.verifyOtp(email, code, OTP_PURPOSE);
  return { verificationToken };
}

/**
 * Step 3: create + immediately submit the application, gated on proof the
 * email was OTP-verified in step 2. Reuses admissionService end-to-end
 * (find-or-create Applicant, numbering, WF-ADM-APP submission, applicant
 * email notification) so this is exactly the same lifecycle a staff-entered
 * application goes through — the only public-specific step is the OTP check
 * and issuing the follow-up applicationToken for document upload.
 */
/** Issue a fresh arithmetic CAPTCHA challenge for the application form (PRD ADM-F-01). */
export function getCaptchaChallenge() {
  return captchaService.generateChallenge();
}

export async function submitPublicApplication(dto) {
  captchaService.verifyChallenge(dto.captchaToken, dto.captchaAnswer);
  otpService.assertEmailVerified(dto.verificationToken, dto.applicant.email);

  const ctx = await getPortalCtx();
  const academicYearId = dto.academicYearId ?? (await repo.getDefaultAcademicYearId());
  const campusId = dto.campusId ?? (await repo.getDefaultCampusId());
  if (!academicYearId) throw AppError.conflict('No active academic year is configured — registration is temporarily closed');
  if (!campusId) throw AppError.conflict('No active campus is configured — registration is temporarily closed');

  const created = await admissionService.createApplication(
    {
      applicant: dto.applicant,
      academicYearId,
      campusId,
      admissionType: 'Regular',
      choices: [{ programId: dto.programId, majorId: dto.majorId ?? undefined }],
    },
    ctx,
  );

  await admissionService.submitApplication(created.ApplicationId, ctx);

  const applicationToken = otpService.issueApplicationToken({
    applicationId: created.ApplicationId,
    email: dto.applicant.email,
  });

  return {
    applicationId: created.ApplicationId,
    applicationNumber: created.ApplicationNumber,
    applicationToken,
  };
}

/** Step 4 (repeatable): attach one supporting document to the just-submitted application. */
export async function uploadApplicationDocument(applicationId, applicationToken, { documentType, fileName, filePath, fileSize }) {
  otpService.assertApplicationAccess(applicationToken, applicationId);
  const ctx = await getPortalCtx();
  return admissionService.addDocument(applicationId, { documentType, fileName, filePath, fileSize }, ctx);
}

/* ------------------------- Self-service status/offer -------------------------
 * A returning applicant re-proves ownership by application number + email
 * (the one thing only they and the institution both know) before an OTP is
 * ever sent, then the OTP itself is the second factor. This is deliberately
 * a fresh OTP purpose ('Status') from the one used at submission time
 * ('Admission') — an unconsumed submission code should never satisfy a
 * status check and vice versa.
 * --------------------------------------------------------------------------- */

async function resolveOwnedApplication(applicationNumber, email) {
  const app = await admissionService.findApplicationByNumberAndEmail(applicationNumber, email);
  if (!app) throw AppError.notFound('Application', applicationNumber);
  return app;
}

/** Status step 1: request a 6-digit code, only once number+email match a real application. */
export async function requestStatusOtp({ applicationNumber, email }) {
  await resolveOwnedApplication(applicationNumber, email);
  return otpService.requestOtp(email, STATUS_OTP_PURPOSE);
}

/** Status step 2: verify the code, then hand back a status snapshot + an access token for later actions. */
export async function verifyStatusOtp({ applicationNumber, email, code }) {
  const app = await resolveOwnedApplication(applicationNumber, email);
  await otpService.verifyOtp(email, code, STATUS_OTP_PURPOSE);
  const applicationToken = otpService.issueApplicationToken({ applicationId: app.ApplicationId, email });
  const detail = await admissionService.getApplicationDetail(app.ApplicationId);
  return { applicationToken, status: toPublicStatus(detail) };
}

/** Re-fetch status with an already-issued token (e.g. after acting on an offer, or a manual refresh). */
export async function getApplicationStatus({ applicationId, applicationToken }) {
  otpService.assertApplicationAccess(applicationToken, applicationId);
  const detail = await admissionService.getApplicationDetail(applicationId);
  return toPublicStatus(detail);
}

/** The self-service piece that was missing: applicant accepts/declines their own offer. */
export async function respondToApplicationOffer({ applicationId, applicationToken, action }) {
  otpService.assertApplicationAccess(applicationToken, applicationId);
  const detail = await admissionService.getApplicationDetail(applicationId);
  if (!detail.offer) throw AppError.notFound('Offer', applicationId);

  const ctx = await getPortalCtx();
  await admissionService.respondToOffer(detail.offer.OfferId, action, ctx);

  const refreshed = await admissionService.getApplicationDetail(applicationId);
  return toPublicStatus(refreshed);
}

export default {
  listOpenPrograms,
  getProgramDetail,
  getPublicStats,
  getLookups,
  getCaptchaChallenge,
  requestOtp,
  verifyOtp,
  submitPublicApplication,
  uploadApplicationDocument,
  requestStatusOtp,
  verifyStatusOtp,
  getApplicationStatus,
  respondToApplicationOffer,
  verifyTranscript,
};
