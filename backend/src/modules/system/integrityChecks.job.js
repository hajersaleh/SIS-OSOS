/**
 * @file modules/system/integrityChecks.job.js
 * @description Scheduled job (WP-3.8): nightly cross-module data-integrity
 * sweep. Every check below is a READ-ONLY SELECT against another module's
 * tables (Student, Advisory, Finance, Registration, Admissions) — this job
 * NEVER writes to any table other than its own `dbo.IntegrityExceptionLog`.
 * Findings are data-quality signals, not job failures: the job always
 * reports `Completed` (via its return value) even when it finds issues:
 *
 *   1. Active students with zero active StudentAdvisorAssignment rows.
 *   2. Invoices where PaidAmount exceeds TotalAmount (negative balance).
 *   3. Active students with zero 'Enrolled' StudentCourseEnrollment rows for
 *      the current semester.
 *   4. CourseSection.EnrolledCount (denormalized) vs actual COUNT(*) of
 *      'Enrolled' StudentCourseEnrollment rows.
 *   5. Accepted OfferLetters, 30+ days past acceptance, with no corresponding
 *      Student row.
 *
 * Each finding is deduped within a rolling 24h window on
 * (CheckCode, EntityType, EntityId) so re-runs never flood the log with the
 * same still-unresolved issue (integrity.repository.js#existsRecentException).
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not
 * own that file — see the work package's "MANUAL MERGE NEEDED" note). Can
 * also be invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/system/integrityChecks.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import repo from '../../repositories/integrity.repository.js';

const ACTOR = 'integrity-checks-job';
const JOB_CODE = 'NIGHTLY_INTEGRITY_CHECKS';
const OFFER_GRACE_PERIOD_DAYS = 30;

/**
 * Record one finding, applying the 24h dedup guard.
 * @param {{checkCode:string, severity:'Low'|'Medium'|'High', entityType:string, entityId:number|null, description:string}} finding
 * @param {number|null} jobRunLogId
 * @returns {Promise<boolean>} true if a new row was inserted (not a dedup skip)
 */
async function recordFinding(finding, jobRunLogId) {
  const alreadyLogged = await repo.existsRecentException(finding.checkCode, finding.entityType, finding.entityId ?? null);
  if (alreadyLogged) return false;
  await repo.insertException({ ...finding, jobRunLogId }, ACTOR);
  return true;
}

export default async function integrityChecksJob(_job) {
  // Best-effort: link findings to the JobRunLog row the scheduler-queue
  // worker started for this run (worker.js keeps JobRunLogId internal, so we
  // resolve it ourselves). Stays null for ad-hoc/manual invocations.
  const jobRunLogId = await repo.findRunningJobRunLogId(JOB_CODE);

  let itemsProcessed = 0;
  const skipped = [];

  // ---- Check 1: active students with no active advisor ----
  const noAdvisor = await repo.findActiveStudentsWithoutAdvisor();
  for (const s of noAdvisor) {
    // eslint-disable-next-line no-await-in-loop
    const inserted = await recordFinding(
      {
        checkCode: 'STUDENT_NO_ADVISOR',
        severity: 'Medium',
        entityType: 'Student',
        entityId: s.StudentId,
        description: `Active student ${s.StudentNumber} (${s.FullName}) has no active advisor assignment.`,
      },
      jobRunLogId
    );
    if (inserted) itemsProcessed += 1;
  }

  // ---- Check 2: invoice balance anomalies (PaidAmount > TotalAmount) ----
  const badInvoices = await repo.findInvoiceBalanceAnomalies();
  for (const inv of badInvoices) {
    // eslint-disable-next-line no-await-in-loop
    const inserted = await recordFinding(
      {
        checkCode: 'INVOICE_NEGATIVE_BALANCE',
        severity: 'High',
        entityType: 'Invoice',
        entityId: inv.InvoiceId,
        description: `Invoice ${inv.InvoiceNumber} has PaidAmount (${Number(inv.PaidAmount).toFixed(2)}) exceeding TotalAmount (${Number(inv.TotalAmount).toFixed(2)}); balance ${Number(inv.Balance).toFixed(2)}.`,
      },
      jobRunLogId
    );
    if (inserted) itemsProcessed += 1;
  }

  // ---- Check 3: active students with no current-semester enrollment ----
  const currentSemesterId = await repo.getCurrentSemesterId();
  if (currentSemesterId) {
    const noEnrollment = await repo.findActiveStudentsWithoutCurrentEnrollment(currentSemesterId);
    for (const s of noEnrollment) {
      // eslint-disable-next-line no-await-in-loop
      const inserted = await recordFinding(
        {
          checkCode: 'STUDENT_NO_CURRENT_ENROLLMENT',
          severity: 'Medium',
          entityType: 'Student',
          entityId: s.StudentId,
          description: `Active student ${s.StudentNumber} (${s.FullName}) has no 'Enrolled' course registration for the current semester.`,
        },
        jobRunLogId
      );
      if (inserted) itemsProcessed += 1;
    }
  } else {
    skipped.push('STUDENT_NO_CURRENT_ENROLLMENT: no Semester row is currently marked IsCurrent = 1');
  }

  // ---- Check 4: CourseSection.EnrolledCount drift vs actual enrolled count ----
  const mismatches = await repo.findSectionEnrolledCountMismatches();
  for (const sec of mismatches) {
    // eslint-disable-next-line no-await-in-loop
    const inserted = await recordFinding(
      {
        checkCode: 'SECTION_ENROLLED_COUNT_MISMATCH',
        severity: 'Low',
        entityType: 'CourseSection',
        entityId: sec.SectionId,
        description: `Section ${sec.SectionCode} EnrolledCount (${sec.EnrolledCount}) does not match actual enrolled row count (${sec.ActualCount}).`,
      },
      jobRunLogId
    );
    if (inserted) itemsProcessed += 1;
  }

  // ---- Check 5: accepted offers past grace period with no Student row ----
  const staleOffers = await repo.findStaleAcceptedOffersWithoutStudent(OFFER_GRACE_PERIOD_DAYS);
  for (const off of staleOffers) {
    const acceptedDate = off.AcceptedDate instanceof Date ? off.AcceptedDate.toISOString().slice(0, 10) : String(off.AcceptedDate);
    // eslint-disable-next-line no-await-in-loop
    const inserted = await recordFinding(
      {
        checkCode: 'OFFER_ACCEPTED_NO_STUDENT',
        severity: 'High',
        entityType: 'OfferLetter',
        entityId: off.OfferId,
        description: `Offer ${off.OfferNumber} was accepted on ${acceptedDate} (${OFFER_GRACE_PERIOD_DAYS}+ days ago) but no Student record exists for application #${off.ApplicationId}.`,
      },
      jobRunLogId
    );
    if (inserted) itemsProcessed += 1;
  }

  return { itemsProcessed, skipped };
}
