/**
 * @file modules/registration/inProgressPrerequisiteAutoDrop.job.js
 * @description Scheduled job (W6-7): the safety net for in-progress
 * prerequisites. usp_Registration_EnrollStudent lets a student enroll in a
 * course while its prerequisite is still being taken, PROVIDED that specific
 * CoursePrerequisite relationship is marked AllowConcurrent — recorded on the
 * downstream enrollment via PrerequisiteOverrideCourseId. If that prerequisite
 * is later graded and FAILED, the reliance was misplaced: this job finds every
 * such enrollment and auto-drops it through the same window-aware
 * usp_Registration_DropCourse path a manual drop would use (so the seat is
 * released and the Dropped/Withdrawn distinction still respects the add/drop
 * and withdrawal deadlines — this never bypasses that policy).
 *
 * A student whose prerequisite passes, or is still in progress, is left alone;
 * the underlying query only ever matches a genuinely failed prerequisite.
 * Naturally idempotent — see registration.repository.js#getConcurrentPrerequisiteFailures.
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not own
 * that file — see the work package's "MANUAL MERGE NEEDED" note). Can also be
 * invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/registration/inProgressPrerequisiteAutoDrop.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import repo from '../../repositories/registration.repository.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { notify } from '../../engine/notification/notification.engine.js';

const ACTOR = 'job-scheduler';

export default async function inProgressPrerequisiteAutoDropJob(_job) {
  const candidates = await repo.getConcurrentPrerequisiteFailures();
  let itemsProcessed = 0;

  for (const c of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const outcome = await repo.drop(c.StudentId, c.CourseSectionId, ACTOR);

    // eslint-disable-next-line no-await-in-loop
    await emitAudit({
      userId: null,
      username: ACTOR,
      userType: 'System',
      entityType: 'StudentCourseEnrollment',
      entityId: c.EnrollmentId,
      action: 'Update',
      module: 'Registration',
      before: { status: 'Enrolled' },
      after: {
        status: outcome,
        reason: `Prerequisite ${c.PrereqCourseCode} was failed (grade ${c.PrereqFinalGrade ?? 'N/A'}) after ` +
          `${c.DownstreamCourseCode} was provisionally allowed to proceed concurrently.`,
      },
    });

    // eslint-disable-next-line no-await-in-loop
    await notify('REG_CONCURRENT_PREREQ_AUTODROP', {
      recipients: c.StudentUserId || c.StudentEmail || c.StudentPhone
        ? [{ userId: c.StudentUserId, email: c.StudentEmail, phone: c.StudentPhone }]
        : [],
      data: {
        DownstreamCourseCode: c.DownstreamCourseCode,
        DownstreamCourseName: c.DownstreamCourseName,
        PrereqCourseCode: c.PrereqCourseCode,
        PrereqFinalGrade: c.PrereqFinalGrade ?? 'N/A',
        Outcome: outcome,
      },
      entityType: 'StudentCourseEnrollment',
      entityId: c.EnrollmentId,
    });

    itemsProcessed += 1;
  }

  return { itemsProcessed };
}
