/**
 * @file api/admissions/admissions.routes.js
 * @description Admissions module router (mounted at /api/v1/admissions).
 *
 * Applications : create draft, list queue, detail, submit (starts WF-ADM-APP),
 *                documents (+verify), convert-to-student.
 * Offers       : register, accept/decline (staff-recorded; applicant portal in
 *                a later phase records the applicant's own response).
 * Review decisions happen in the workflow module (/admin/workflows) — the
 * admission service reacts through the engine's onDecided hook.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { documentUpload } from '../../shared/upload.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import admissionService from '../../services/admission.service.js';
import * as s from './admissions.schemas.js';

const router = Router();
router.use(authenticate);

// Same subdir/prefix as the public applicant portal's upload
// (api/public/public.routes.js) — one shared storage location regardless of
// whether the file arrived via the staff console or the applicant's own
// submission, so a document's FilePath always resolves the same way.
const staffDocUpload = documentUpload('admissions', 'doc');

/* ------------------------------ Applications ----------------------------- */

router.get(
  '/applications',
  requirePermission('APPLICATIONS', 'READ'),
  validate(s.listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await admissionService.listApplications({
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
      search: req.query.search,
      status: req.query.status,
      academicYearId: toInt(req.query.academicYearId),
      campusId: toInt(req.query.campusId),
      admissionType: req.query.admissionType,
    });
    ok(res, rows, meta);
  })
);

router.get(
  '/applications/:id',
  requirePermission('APPLICATIONS', 'READ'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.getApplicationDetail(req.params.id)))
);

router.get(
  '/applications/:id/communications',
  requirePermission('APPLICATIONS', 'READ'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.getCommunicationLog(req.params.id)))
);

router.post(
  '/applications',
  requirePermission('APPLICATIONS', 'CREATE'),
  validate(s.applicationCreate),
  asyncHandler(async (req, res) => ok(res, await admissionService.createApplication(req.body, actorContext(req)), null, 201))
);

router.post(
  '/applications/:id/submit',
  requirePermission('APPLICATIONS', 'UPDATE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.submitApplication(req.params.id, actorContext(req))))
);

router.post(
  '/applications/:id/documents',
  requirePermission('APPLICATIONS', 'UPDATE'),
  staffDocUpload.single('file'),
  validateAll({ params: s.idParam, body: s.documentAdd }),
  asyncHandler(async (req, res) => {
    if (!req.file) throw AppError.badRequest('file is required');
    const dto = {
      documentType: req.body.documentType,
      fileName: req.file.originalname,
      filePath: `/uploads/admissions/${req.file.filename}`,
      fileSize: req.file.size,
    };
    ok(res, await admissionService.addDocument(req.params.id, dto, actorContext(req)), null, 201);
  })
);

router.post(
  '/documents/:id/review',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validateAll({ params: s.idParam, body: s.documentReview }),
  asyncHandler(async (req, res) => ok(res, await admissionService.reviewDocument(req.params.id, req.body, actorContext(req))))
);

router.delete(
  '/documents/:id',
  requirePermission('APPLICATIONS', 'UPDATE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.deleteDocument(req.params.id, actorContext(req))))
);

// Re-run the requirement snapshot (e.g. after documents change post-submit).
// Informational only — never blocks review; PRD ADM-F-04.
router.post(
  '/applications/:id/evaluate',
  requirePermission('APPLICATIONS', 'UPDATE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.evaluateApplicationRequirements(req.params.id, actorContext(req))))
);

// Bulk equivalent of a single workflow-inbox decision (POST
// /admin/workflows/instances/:id/action) — decides many applications' open
// WF-ADM-APP instances in one call so a registrar can clear a review queue
// without opening the inbox per application. Offer issuance and applicant
// notification still happen per-item through the normal onDecided hook.
router.post(
  '/applications/bulk-decision',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validate(s.bulkDecisionBody),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.bulkDecision(req.body.applicationIds, req.body.action, req.body.comment, actorContext(req))))
);

/* -------------------------------- Waitlist ------------------------------- */
/* FIFO per first-choice program + academic year (PRD ADM-F-12).             */

router.get(
  '/waitlist',
  requirePermission('APPLICATIONS', 'READ'),
  validate(s.waitlistQuery, 'query'),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.listWaitlist({
      programId: toInt(req.query.programId),
      academicYearId: toInt(req.query.academicYearId),
    })))
);

router.post(
  '/applications/:id/waitlist',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.waitlistApplication(req.params.id, actorContext(req))))
);

router.post(
  '/applications/:id/waitlist/promote',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.promoteFromWaitlist(req.params.id, actorContext(req))))
);

router.post(
  '/applications/:id/convert',
  requirePermission('ADMISSIONS', 'APPROVE'),
  validateAll({ params: s.idParam, body: s.convertBody }),
  asyncHandler(async (req, res) => ok(res, await admissionService.convertToStudent(req.params.id, req.body, actorContext(req)), null, 201))
);

/* ---------------------------- Duplicate queue (W7-3) ---------------------- */
/* Flagged automatically when a new applicant shares a NationalId/Passport    */
/* with an existing one (see admission.service.js#createApplication).        */

router.get(
  '/duplicates',
  requirePermission('APPLICATIONS', 'READ'),
  validate(s.duplicateListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await admissionService.listDuplicateCandidates({
      page: pg.page, size: pg.size, offset: pg.offset, status: req.query.status,
    });
    ok(res, rows, meta);
  })
);

router.post(
  '/duplicates/:id/dismiss',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validateAll({ params: s.idParam, body: s.duplicateDismissBody }),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.dismissDuplicateCandidate(req.params.id, req.body.notes, actorContext(req))))
);

router.post(
  '/duplicates/:id/merge',
  requirePermission('APPLICATIONS', 'APPROVE'),
  validateAll({ params: s.idParam, body: s.duplicateMergeBody }),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.mergeDuplicateCandidate(req.params.id, req.body.keepApplicantId, req.body.notes, actorContext(req))))
);

/* --------------------------------- Offers -------------------------------- */

router.get(
  '/offers',
  requirePermission('OFFERS', 'READ'),
  validate(s.offerListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await admissionService.listOffers({
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
      status: req.query.status,
    });
    ok(res, rows, meta);
  })
);

router.post(
  '/offers/:id/accept',
  requirePermission('OFFERS', 'APPROVE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.respondToOffer(req.params.id, 'Accept', actorContext(req))))
);

router.post(
  '/offers/:id/decline',
  requirePermission('OFFERS', 'APPROVE'),
  validate(s.idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await admissionService.respondToOffer(req.params.id, 'Decline', actorContext(req))))
);

// W7-2: a Conditional offer's conditions are auto-flagged 'Pending' when the
// offer is issued (see onWorkflowDecided) — a registrar resolves them here to
// Met/NotMet, which convertToStudent then gates on.
router.post(
  '/offers/:id/resolve-conditions',
  requirePermission('OFFERS', 'APPROVE'),
  validateAll({ params: s.idParam, body: s.resolveConditionsBody }),
  asyncHandler(async (req, res) =>
    ok(res, await admissionService.resolveOfferConditions(req.params.id, req.body.status, req.body.notes, actorContext(req))))
);

export default router;
