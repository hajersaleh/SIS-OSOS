/**
 * @file modules/attendance/advisorDigest.job.js
 * @description Scheduled job (W6-5): batches newly-issued attendance warnings
 * into one digest notification per advisor, instead of the advisor learning
 * about an advisee's attendance problem only if they happen to check.
 *
 * The student is already notified instantly per-warning (ATT_WARNING); this is
 * a separate, advisor-facing audience and cadence, so it uses its own
 * idempotency column (AttendanceWarning.AdvisorDigestSentDate) rather than the
 * student-facing NotificationSent bit — a warning is included in exactly one
 * digest, ever, regardless of how many times the job runs. Warnings that are
 * later Lifted still count as "digested" (the advisor was correctly told at
 * the time); the digest is a point-in-time notice, not a live status feed.
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not own
 * that file — see the work package's "MANUAL MERGE NEEDED" note). Can also be
 * invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/attendance/advisorDigest.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import repo from './attendance.repository.js';
import { notify } from '../../engine/notification/notification.engine.js';

export default async function advisorDigestJob(_job) {
  const warnings = await repo.getUndigestedWarningsForAdvisors();
  if (warnings.length === 0) return { itemsProcessed: 0 };

  const byAdvisor = new Map();
  for (const w of warnings) {
    if (!byAdvisor.has(w.AdvisorId)) byAdvisor.set(w.AdvisorId, []);
    byAdvisor.get(w.AdvisorId).push(w);
  }

  let itemsProcessed = 0;

  for (const [advisorId, advisorWarnings] of byAdvisor) {
    // eslint-disable-next-line no-await-in-loop
    const advisor = await repo.findStaffContact(advisorId);
    const recipients = advisor && (advisor.UserId || advisor.Email || advisor.Phone)
      ? [{ userId: advisor.UserId, email: advisor.Email, phone: advisor.Phone }]
      : [];

    const lines = advisorWarnings
      .map((w) => `${w.StudentName} (${w.StudentNumber}) - ${w.CourseCode ?? 'section ' + w.SectionId}: Level ${w.WarningLevel}, ${Number(w.AttendancePercent).toFixed(1)}%`)
      .join('; ');

    // eslint-disable-next-line no-await-in-loop
    await notify('ATT_ADVISOR_DIGEST', {
      recipients,
      data: {
        WarningCount: String(advisorWarnings.length),
        Summary: lines,
      },
      entityType: 'AdvisorDigest',
      entityId: advisorId,
    });

    // eslint-disable-next-line no-await-in-loop
    await repo.markWarningsDigested(advisorWarnings.map((w) => w.WarningId));
    itemsProcessed += advisorWarnings.length;
  }

  return { itemsProcessed };
}
