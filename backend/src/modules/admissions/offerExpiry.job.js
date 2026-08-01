/**
 * @file modules/admissions/offerExpiry.job.js
 * @description Scheduled job (WP-3.6): auto-expires admission OfferLetter rows
 * that were never responded to before their ExpiryDate. Finds every offer
 * still `Issued` whose ExpiryDate has passed, flips it to `Expired` via the
 * existing `admission.repository.js#updateOfferStatus` (unchanged — same
 * function `admission.service.js#respondToOffer` already calls lazily when a
 * stale offer is responded to after the fact), and notifies the applicant via
 * the `ADM_OFFER_EXPIRED` event (template/rule seeded in
 * Database/Seeds/17_OfferIncompleteExpiryNotifications.sql).
 *
 * PRD ADM-A-04 also requires promoting waitlist rank 1 when an offer expires
 * (a seat frees up) — added 2026-07-30 during regression testing, which
 * caught that `admission.service.js#promoteFromWaitlist` existed but was
 * never called from anywhere (only reachable via a manual staff action). For
 * each expired offer, this now promotes the top-ranked Waitlisted applicant
 * on the SAME program + academic year, if one exists. Best-effort per offer —
 * a promotion failure must not stop the rest of the batch from expiring.
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not own
 * that file — see the work package's "MANUAL MERGE NEEDED" note). Can also be
 * invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/admissions/offerExpiry.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import { query } from '../../infra/db.js';
import { updateOfferStatus } from '../../repositories/admission.repository.js';
import { notify } from '../../engine/notification/notification.engine.js';
import { listWaitlist, promoteFromWaitlist } from '../../services/admission.service.js';

const ACTOR = 'job-scheduler';
const SYSTEM_CTX = { actorId: null, actorName: ACTOR, userType: 'System', correlationId: 'OFFER_EXPIRY_WAITLIST_PROMOTE' };

/**
 * Every OfferLetter still `Issued` whose ExpiryDate is strictly before today
 * (UTC, date-only comparison — matches the CLAUDE.md-mandated date semantics
 * used elsewhere in Admissions), plus the applicant/program/year fields the
 * ADM_OFFER_EXPIRED template and the waitlist-promotion lookup need.
 */
async function findExpiredIssuedOffers() {
  const r = await query(
    `SELECT o.OfferId, o.OfferNumber, o.ExpiryDate, o.ApplicationId, o.ProgramId,
            app.ApplicationNumber, app.AcademicYearId,
            a.FullName AS ApplicantName, a.Email AS ApplicantEmail,
            p.ProgramName
       FROM dbo.OfferLetter o
       JOIN dbo.AdmissionApplication app ON app.ApplicationId = o.ApplicationId
       JOIN dbo.Applicant a ON a.ApplicantId = app.ApplicantId
       JOIN dbo.Program p ON p.ProgramId = o.ProgramId
      WHERE o.Status = N'Issued'
        AND o.ExpiryDate < CAST(GETUTCDATE() AS DATE)
        AND o.IsActive = 1`,
    {}
  );
  return r.recordset;
}

/** Promote the top-ranked Waitlisted applicant for this program+year, if any. Best-effort. */
async function promoteWaitlistRankOne(programId, academicYearId) {
  try {
    const queue = await listWaitlist({ programId, academicYearId });
    const first = queue?.[0];
    if (!first) return null;
    return await promoteFromWaitlist(first.ApplicationId, SYSTEM_CTX);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[offerExpiryJob] waitlist promotion failed for program ${programId}/year ${academicYearId}:`, err.message);
    return null;
  }
}

export default async function offerExpiryJob(_job) {
  const offers = await findExpiredIssuedOffers();
  let itemsProcessed = 0;
  let waitlistPromotions = 0;

  for (const offer of offers) {
    // eslint-disable-next-line no-await-in-loop
    await updateOfferStatus(offer.OfferId, 'Expired', ACTOR);

    // eslint-disable-next-line no-await-in-loop
    await notify('ADM_OFFER_EXPIRED', {
      recipients: offer.ApplicantEmail ? [{ email: offer.ApplicantEmail }] : [],
      data: {
        ApplicantName: offer.ApplicantName,
        OfferNumber: offer.OfferNumber,
        ApplicationNumber: offer.ApplicationNumber,
        ProgramName: offer.ProgramName,
        ExpiryDate: offer.ExpiryDate instanceof Date ? offer.ExpiryDate.toISOString().slice(0, 10) : String(offer.ExpiryDate),
      },
      entityType: 'OfferLetter',
      entityId: offer.OfferId,
      correlationId: 'OFFER_EXPIRED',
    });

    // ADM-A-04: an expired offer frees a seat — promote waitlist rank 1 for
    // the same program+year, if anyone is waiting.
    // eslint-disable-next-line no-await-in-loop
    const promoted = await promoteWaitlistRankOne(offer.ProgramId, offer.AcademicYearId);
    if (promoted) waitlistPromotions += 1;

    itemsProcessed += 1;
  }

  return { itemsProcessed, waitlistPromotions };
}
