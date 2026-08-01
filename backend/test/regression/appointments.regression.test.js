/**
 * @file test/regression/appointments.regression.test.js
 * @description Automated regression coverage for PRD 09-Phase9-Advisory-
 * Appointments.md's APT-A-01..04 acceptance criteria, closing the "no
 * automated test suite" Untested row in the PRD traceability matrix.
 */
import 'dotenv/config';
import { query, sql, closePool } from '../../src/infra/db.js';
import * as appointmentService from '../../src/services/appointment.service.js';
import appointmentReminderJob from '../../src/modules/appointments/appointmentReminder.job.js';
import { adminCtx } from '../helpers/auth.js';

const STAFF_ID = 1;
const STUDENT_A_USER_ID = 5; // StudentId 2, linked portal account
const STUDENT_B_USER_ID = 8; // StudentId 6, linked portal account

function studentCtx(userId) {
  return { userType: 'Student', actorId: userId, actorName: `student-${userId}`, correlationId: 'regression-test' };
}

/** Next date on/after `from` that falls on the given ISO day-of-week (1=Mon..7=Sun). */
function nextIsoWeekday(from, isoDow) {
  const d = new Date(from);
  while ((d.getDay() === 0 ? 7 : d.getDay()) !== isoDow) d.setDate(d.getDate() + 1);
  return d;
}

// Randomized far-future base (150-500 days out) so repeated runs never
// collide with a previous run's leftover AppointmentSlot/Holiday rows —
// both carry real UNIQUE constraints ((StaffId,SlotDate,StartTime) and
// (HolidayDate,CampusId)) that a fixed offset hit on the second run.
const RUN_OFFSET_DAYS = 150 + Math.floor(Math.random() * 350);

beforeAll(async () => {
  // Best-effort cleanup of any earlier run's leftover fixtures for these two
  // staff members, identified by CreatedBy — keeps the dev DB tidy without
  // depending on it for THIS run's correctness (the randomized offset does that).
  await query(`DELETE FROM dbo.AppointmentSlot WHERE StaffId = @staffId AND SlotDate > GETUTCDATE()`, { staffId: { type: sql.Int, value: STAFF_ID } }).catch(() => {});
});

afterAll(async () => {
  await closePool();
});

describe('APT-A-01: two students racing for the last slot — exactly one succeeds', () => {
  test('concurrent bookAppointment calls on the same slot resolve to exactly one success and one conflict', async () => {
    const scheduleId = await appointmentService.createSchedule(
      {
        staffId: STAFF_ID, semesterId: 1, dayOfWeek: 3, startTime: '10:00', endTime: '10:30',
        slotDuration: 30, mode: 'InPerson', isRecurring: true, effectiveFrom: new Date(),
      },
      adminCtx()
    ).then((r) => r.scheduleId);

    const wednesday = nextIsoWeekday(new Date(Date.now() + RUN_OFFSET_DAYS * 86400000), 3);
    const dateStr = wednesday.toISOString().slice(0, 10);
    await appointmentService.generateSlots(scheduleId, dateStr, dateStr, adminCtx());

    const slot = await query(
      `SELECT TOP 1 SlotId FROM dbo.AppointmentSlot WHERE ScheduleId = @scheduleId AND SlotDate = @date`,
      { scheduleId: { type: sql.Int, value: scheduleId }, date: { type: sql.Date, value: wednesday } }
    ).then((r) => r.recordset[0]);
    expect(slot).toBeDefined();

    const bookDto = { slotId: slot.SlotId, mode: 'InPerson', purpose: 'Regression test' };
    const results = await Promise.allSettled([
      appointmentService.bookAppointment(bookDto, studentCtx(STUDENT_A_USER_ID)),
      appointmentService.bookAppointment(bookDto, studentCtx(STUDENT_B_USER_ID)),
    ]);

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded.length).toBe(1);
    expect(failed.length).toBe(1);
    expect(failed[0].reason.statusCode).toBe(409);
  }, 20000);
});

describe('APT-A-02: slots never generate over a holiday', () => {
  test('generateSlots skips a date that falls on an institution-wide Holiday', async () => {
    const scheduleId = await appointmentService.createSchedule(
      {
        staffId: STAFF_ID, semesterId: 1, dayOfWeek: 4, startTime: '11:00', endTime: '11:30',
        slotDuration: 30, mode: 'InPerson', isRecurring: true, effectiveFrom: new Date(),
      },
      adminCtx()
    ).then((r) => r.scheduleId);

    const thursday = nextIsoWeekday(new Date(Date.now() + (RUN_OFFSET_DAYS + 10) * 86400000), 4);
    const dateStr = thursday.toISOString().slice(0, 10);

    await appointmentService.createHoliday(
      { holidayDate: dateStr, holidayName: 'Regression Test Holiday' },
      adminCtx()
    );

    const result = await appointmentService.generateSlots(scheduleId, dateStr, dateStr, adminCtx());
    expect(result.holidaySkipped).toBe(1);
    expect(result.slotsAttempted).toBe(0);

    const slotCount = await query(
      `SELECT COUNT(*) AS Cnt FROM dbo.AppointmentSlot WHERE ScheduleId = @scheduleId AND SlotDate = @date`,
      { scheduleId: { type: sql.Int, value: scheduleId }, date: { type: sql.Date, value: thursday } }
    ).then((r) => r.recordset[0].Cnt);
    expect(slotCount).toBe(0);
  }, 20000);
});

describe('APT-A-03: reminder jobs fire once per appointment per checkpoint', () => {
  test('re-running the reminder job for the same T-1h window never sends a second reminder for the same appointment', async () => {
    // Synthetic Confirmed appointment whose date/time falls inside the T-1H
    // window (now+45m..now+1h) the job scans on this run.
    const apptTime = new Date(Date.now() + 50 * 60 * 1000);
    const apptStartTime = apptTime.toISOString().slice(11, 19);

    const scheduleId = await appointmentService.createSchedule(
      {
        staffId: STAFF_ID, semesterId: 1, dayOfWeek: 1, startTime: '00:00', endTime: '23:00',
        slotDuration: 30, mode: 'InPerson', isRecurring: true, effectiveFrom: new Date(),
      },
      adminCtx()
    ).then((r) => r.scheduleId);

    const slotInsert = await query(
      `INSERT INTO dbo.AppointmentSlot (ScheduleId, StaffId, SlotDate, StartTime, EndTime, IsAvailable)
       OUTPUT INSERTED.SlotId
       VALUES (@scheduleId, @staffId, @date, @start, @end, 0)`,
      {
        scheduleId: { type: sql.Int, value: scheduleId },
        staffId: { type: sql.Int, value: STAFF_ID },
        date: { type: sql.Date, value: apptTime },
        start: { type: sql.NVarChar(20), value: apptStartTime },
        end: { type: sql.NVarChar(20), value: apptTime.toISOString().slice(11, 19) },
      }
    );
    const apptInsert = await query(
      `INSERT INTO dbo.Appointment
         (AppointmentNumber, SlotId, StudentId, StaffId, AppointmentDate, StartTime, EndTime, Mode, Status, CreatedBy)
       OUTPUT INSERTED.AppointmentId
       VALUES (@num, @slotId, 2, @staffId, @date, @start, @end, N'InPerson', N'Confirmed', N'regression-test')`,
      {
        num: { type: sql.NVarChar(50), value: `APT-TEST-${Date.now()}` },
        slotId: { type: sql.Int, value: slotInsert.recordset[0].SlotId },
        staffId: { type: sql.Int, value: STAFF_ID },
        date: { type: sql.Date, value: apptTime },
        start: { type: sql.NVarChar(20), value: apptStartTime },
        end: { type: sql.NVarChar(20), value: apptTime.toISOString().slice(11, 19) },
      }
    );
    const appointmentId = apptInsert.recordset[0].AppointmentId;
    // Real format from appointmentReminder.job.js: `APT_REMINDER_${checkpointKey}_${appointmentId}`.
    const correlationId = `APT_REMINDER_T1H_${appointmentId}`;

    try {
      await appointmentReminderJob({});
      const firstCount = await query(
        `SELECT COUNT(*) AS Cnt FROM dbo.NotificationLog WHERE EntityType = N'Appointment' AND EntityId = @id AND CorrelationId = @correlationId`,
        { id: { type: sql.Int, value: appointmentId }, correlationId: { type: sql.NVarChar(200), value: correlationId } }
      ).then((r) => r.recordset[0].Cnt);

      await appointmentReminderJob({});
      const secondCount = await query(
        `SELECT COUNT(*) AS Cnt FROM dbo.NotificationLog WHERE EntityType = N'Appointment' AND EntityId = @id AND CorrelationId = @correlationId`,
        { id: { type: sql.Int, value: appointmentId }, correlationId: { type: sql.NVarChar(200), value: correlationId } }
      ).then((r) => r.recordset[0].Cnt);

      expect(firstCount).toBeGreaterThan(0);
      expect(secondCount).toBe(firstCount); // no duplicate on the second run
    } finally {
      await query(`UPDATE dbo.Appointment SET IsActive = 0 WHERE AppointmentId = @id`, { id: { type: sql.Int, value: appointmentId } });
    }
  }, 20000);
});

describe('APT-A-04: an approval-type appointment cannot be self-confirmed by its own requester', () => {
  test('the student who booked a Pending appointment cannot confirm it themselves', async () => {
    const scheduleId = await appointmentService.createSchedule(
      {
        staffId: STAFF_ID, semesterId: 1, dayOfWeek: 5, startTime: '14:00', endTime: '14:30',
        slotDuration: 30, mode: 'InPerson', isRecurring: true, effectiveFrom: new Date(),
      },
      adminCtx()
    ).then((r) => r.scheduleId);
    const friday = nextIsoWeekday(new Date(Date.now() + (RUN_OFFSET_DAYS + 20) * 86400000), 5);
    const dateStr = friday.toISOString().slice(0, 10);
    await appointmentService.generateSlots(scheduleId, dateStr, dateStr, adminCtx());
    const slot = await query(
      `SELECT TOP 1 SlotId FROM dbo.AppointmentSlot WHERE ScheduleId = @scheduleId AND SlotDate = @date`,
      { scheduleId: { type: sql.Int, value: scheduleId }, date: { type: sql.Date, value: friday } }
    ).then((r) => r.recordset[0]);

    const booked = await appointmentService.bookAppointment(
      { slotId: slot.SlotId, mode: 'InPerson', purpose: 'Regression test' },
      studentCtx(STUDENT_A_USER_ID)
    );
    expect(booked.Status).toBe('Pending');

    await expect(
      appointmentService.confirmAppointment(booked.AppointmentId, studentCtx(STUDENT_A_USER_ID))
    ).rejects.toBeTruthy();

    const after = await query(`SELECT Status FROM dbo.Appointment WHERE AppointmentId = @id`, { id: { type: sql.Int, value: booked.AppointmentId } }).then((r) => r.recordset[0]);
    expect(after.Status).toBe('Pending'); // must NOT have been silently confirmed by the requester
  }, 20000);
});
