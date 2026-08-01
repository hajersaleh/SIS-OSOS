/**
 * @file modules/appointments/appointmentReminder.job.js
 * @description Scheduled job (WP-3.7): fires T-24h and T-1h reminders for
 * `Confirmed` appointments. Runs every 15 minutes (see registry entry in the
 * "MANUAL MERGE NEEDED" note this work package reports), so each pass only
 * scans a narrow window just wide enough to guarantee a `Confirmed`
 * appointment is caught exactly once per checkpoint even with cron jitter:
 *   - T-24h pass: AppointmentDate+StartTime falls within [now+23h45m, now+24h)
 *   - T-1h  pass: AppointmentDate+StartTime falls within [now+45m,  now+1h)
 *
 * Dedup: before calling notify() for a given Appointment+checkpoint, this
 * checks dbo.NotificationLog for an existing row keyed to
 * (EntityType='Appointment', EntityId=<AppointmentId>, CorrelationId=<checkpoint
 * key>). notify() (engine/notification/notification.engine.js) writes one
 * NotificationLog row per recipient/channel carrying that same
 * EntityType/EntityId/CorrelationId (payload.entityType / .entityId /
 * .correlationId become `meta` and are stamped on every row `deliver()`
 * writes) — so a re-run within the same window is a no-op.
 *
 * Read-only against repositories/appointment.repository.js and
 * services/appointment.service.js — this file queries Appointment /
 * AppointmentSlot / Student / StaffMember directly instead (per WP-3.7 scope:
 * those two files are shared with sibling work packages and must not be
 * edited).
 *
 * Not registered in jobs/registry.js by this file (that array is shared with
 * WP-3.6/WP-3.8 siblings — a human merges the entries afterward). Can be
 * invoked directly for manual/verification runs, e.g.:
 *   node -e "import('./src/modules/appointments/appointmentReminder.job.js').then(m=>m.default({}).then(console.log))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import { query, sql } from '../../infra/db.js';
import { notify } from '../../engine/notification/notification.engine.js';

const CHECKPOINTS = [
  {
    key: 'T24H',
    eventCode: 'APT_REMINDER_T24H',
    windowStartMs: 23 * 60 * 60 * 1000 + 45 * 60 * 1000, // now + 23h45m
    windowEndMs: 24 * 60 * 60 * 1000, // now + 24h
  },
  {
    key: 'T1H',
    eventCode: 'APT_REMINDER_T1H',
    windowStartMs: 45 * 60 * 1000, // now + 45m
    windowEndMs: 60 * 60 * 1000, // now + 1h
  },
];

/**
 * Confirmed appointments whose AppointmentDate+StartTime falls inside
 * [windowStart, windowEnd). The DATEDIFF/DATEADD idiom below combines the
 * DATE and TIME(0) columns into one comparable value without relying on a
 * computed column that doesn't exist on dbo.Appointment.
 * @param {Date} windowStart
 * @param {Date} windowEnd
 * @returns {Promise<object[]>}
 */
async function findApptsInWindow(windowStart, windowEnd) {
  const r = await query(
    `SELECT a.AppointmentId, a.AppointmentNumber, a.StudentId, a.StaffId, a.AppointmentDate,
            CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
            st.FullName AS StudentName, st.UserId AS StudentUserId, st.Email AS StudentEmail, st.Phone AS StudentPhone,
            staff.FullName AS StaffName, staff.UserId AS StaffUserId, staff.Email AS StaffEmail, staff.Phone AS StaffPhone
       FROM dbo.Appointment a
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = a.StaffId
      WHERE a.Status = N'Confirmed' AND a.IsActive = 1
        AND DATEADD(SECOND, DATEDIFF(SECOND, 0, CAST(a.StartTime AS DATETIME)), CAST(a.AppointmentDate AS DATETIME))
            >= @windowStart
        AND DATEADD(SECOND, DATEDIFF(SECOND, 0, CAST(a.StartTime AS DATETIME)), CAST(a.AppointmentDate AS DATETIME))
            < @windowEnd`,
    {
      windowStart: { type: sql.DateTime2, value: windowStart },
      windowEnd: { type: sql.DateTime2, value: windowEnd },
    }
  );
  return r.recordset;
}

/**
 * Has this Appointment+checkpoint already produced a NotificationLog row?
 * @param {number} appointmentId
 * @param {string} correlationId
 * @returns {Promise<boolean>}
 */
async function alreadySent(appointmentId, correlationId) {
  const r = await query(
    `SELECT TOP 1 1 AS Hit
       FROM dbo.NotificationLog
      WHERE EntityType = N'Appointment' AND EntityId = @appointmentId AND CorrelationId = @correlationId`,
    {
      appointmentId: { type: sql.Int, value: appointmentId },
      correlationId: { type: sql.NVarChar(200), value: correlationId },
    }
  );
  return r.recordset.length > 0;
}

export default async function appointmentReminderJob(_job) {
  const now = new Date();
  let itemsProcessed = 0;

  for (const checkpoint of CHECKPOINTS) {
    const windowStart = new Date(now.getTime() + checkpoint.windowStartMs);
    const windowEnd = new Date(now.getTime() + checkpoint.windowEndMs);

    // eslint-disable-next-line no-await-in-loop
    const appointments = await findApptsInWindow(windowStart, windowEnd);

    for (const appt of appointments) {
      const correlationId = `APT_REMINDER_${checkpoint.key}_${appt.AppointmentId}`;

      // eslint-disable-next-line no-await-in-loop
      const skip = await alreadySent(appt.AppointmentId, correlationId);
      if (skip) continue;

      const recipients = [];
      if (appt.StudentUserId || appt.StudentEmail || appt.StudentPhone) {
        recipients.push({ userId: appt.StudentUserId, email: appt.StudentEmail, phone: appt.StudentPhone });
      }
      if (appt.StaffUserId || appt.StaffEmail || appt.StaffPhone) {
        recipients.push({ userId: appt.StaffUserId, email: appt.StaffEmail, phone: appt.StaffPhone });
      }
      if (recipients.length === 0) continue;

      const appointmentDateStr =
        appt.AppointmentDate instanceof Date ? appt.AppointmentDate.toISOString().slice(0, 10) : String(appt.AppointmentDate);

      // eslint-disable-next-line no-await-in-loop
      await notify(checkpoint.eventCode, {
        recipients,
        data: {
          AppointmentNumber: appt.AppointmentNumber,
          StudentName: appt.StudentName,
          StaffName: appt.StaffName,
          AppointmentDate: appointmentDateStr,
          StartTime: appt.StartTime,
        },
        entityType: 'Appointment',
        entityId: appt.AppointmentId,
        correlationId,
      });

      itemsProcessed += 1;
    }
  }

  return { itemsProcessed };
}
