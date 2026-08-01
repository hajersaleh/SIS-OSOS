/**
 * @file modules/attendance/unmarkedSessionReminder.job.js
 * @description Scheduled job (W6-5): reminds a section's lecturer(s) when a
 * class session has ended but was never posted — i.e. attendance was opened
 * (or should have been) and nobody finished marking/locking it in.
 *
 * A session qualifies once its end time is more than `attendance.
 * unmarkedReminderGraceHours` (policy, default 24h, resolved through the
 * WP-4.3 scope cascade) in the past, is still unposted and not Cancelled, and
 * has not already been reminded within that same grace window —
 * AttendanceSession.LastReminderSentDate throttles re-runs so a job firing
 * more often than the grace window never spams the same session, and a
 * session that stays unposted for a week gets reminded roughly daily rather
 * than never again after the first nudge.
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not own
 * that file — see the work package's "MANUAL MERGE NEEDED" note). Can also be
 * invoked directly/manually, e.g.:
 *   node -e "import('./src/modules/attendance/unmarkedSessionReminder.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import repo from './attendance.repository.js';
import { notify } from '../../engine/notification/notification.engine.js';
import { resolvePolicies } from '../../services/system-config.service.js';

const DEFAULT_GRACE_HOURS = 24;

export default async function unmarkedSessionReminderJob(_job) {
  const { 'attendance.unmarkedReminderGraceHours': raw } = await resolvePolicies(
    ['attendance.unmarkedReminderGraceHours'],
    {},
    { 'attendance.unmarkedReminderGraceHours': DEFAULT_GRACE_HOURS }
  );
  const graceHours = Number(raw) > 0 ? Number(raw) : DEFAULT_GRACE_HOURS;

  const sessions = await repo.getUnmarkedSessions(graceHours);
  let itemsProcessed = 0;

  for (const session of sessions) {
    // eslint-disable-next-line no-await-in-loop
    const lecturers = await repo.getSectionLecturers(session.SectionId);
    // Every active lecturer on the section gets reminded, not just the
    // primary — a shared/co-taught section means either of them could post it.
    const recipients = lecturers
      .filter((l) => l.UserId || l.Email || l.Phone)
      .map((l) => ({ userId: l.UserId, email: l.Email, phone: l.Phone }));

    // eslint-disable-next-line no-await-in-loop
    await notify('ATT_UNMARKED_SESSION_REMINDER', {
      recipients,
      data: {
        CourseCode: session.CourseCode,
        CourseName: session.CourseName,
        SectionCode: session.SectionCode,
        SessionDate: session.SessionDate instanceof Date
          ? session.SessionDate.toISOString().slice(0, 10)
          : String(session.SessionDate),
        EndTime: session.EndTime,
      },
      entityType: 'AttendanceSession',
      entityId: session.SessionId,
    });

    // eslint-disable-next-line no-await-in-loop
    await repo.markSessionReminderSent(session.SessionId);
    itemsProcessed += 1;
  }

  return { itemsProcessed };
}
