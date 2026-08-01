/**
 * @file repositories/appointment.repository.js
 * @description Data-access layer for Appointment Management. All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLES (18_Notifications_Advisory_Appointments.sql, section 3):
 *   AppointmentSchedule, AppointmentSlot, Appointment.
 *   Holiday (53_HolidayCalendar.sql, W7-7) — institution/campus calendar
 *   consulted by generateSlots(); not yet used by any other module.
 */

import { query, sql, transaction } from '../infra/db.js';

/* ------------------------------ Schedules ------------------------------ */

export async function createSchedule(data) {
  const r = await query(
    `INSERT INTO dbo.AppointmentSchedule
       (StaffId, SemesterId, DayOfWeek, StartTime, EndTime, SlotDuration, Location, Mode, IsRecurring, EffectiveFrom, EffectiveTo, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.ScheduleId
     VALUES
       (@staffId, @semesterId, @dayOfWeek, @startTime, @endTime, @slotDuration, @location, @mode, @isRecurring, @effectiveFrom, @effectiveTo, @createdBy, GETUTCDATE(), 1)`,
    {
      staffId: { type: sql.Int, value: data.staffId },
      semesterId: { type: sql.Int, value: data.semesterId },
      dayOfWeek: { type: sql.Int, value: data.dayOfWeek },
      startTime: { type: sql.VarChar(8), value: data.startTime },
      endTime: { type: sql.VarChar(8), value: data.endTime },
      slotDuration: { type: sql.Int, value: data.slotDuration },
      location: { type: sql.NVarChar(200), value: data.location ?? null },
      mode: { type: sql.NVarChar(20), value: data.mode },
      isRecurring: { type: sql.Bit, value: data.isRecurring ?? true },
      effectiveFrom: { type: sql.Date, value: data.effectiveFrom },
      effectiveTo: { type: sql.Date, value: data.effectiveTo ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].ScheduleId;
}

export async function findScheduleById(scheduleId) {
  const r = await query(
    `SELECT ScheduleId, StaffId, SemesterId, DayOfWeek,
            CONVERT(VARCHAR(5), StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), EndTime, 108) AS EndTime,
            SlotDuration, Location, Mode, IsRecurring, EffectiveFrom, EffectiveTo
       FROM dbo.AppointmentSchedule WHERE ScheduleId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: scheduleId } }
  );
  return r.recordset[0] ?? null;
}

export async function listSchedules(staffId) {
  const r = await query(
    `SELECT ScheduleId, StaffId, SemesterId, DayOfWeek,
            CONVERT(VARCHAR(5), StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), EndTime, 108) AS EndTime,
            SlotDuration, Location, Mode, IsRecurring, EffectiveFrom, EffectiveTo
       FROM dbo.AppointmentSchedule
      WHERE StaffId = @staffId AND IsActive = 1
      ORDER BY DayOfWeek, StartTime`,
    { staffId: { type: sql.Int, value: staffId } }
  );
  return r.recordset;
}

/* ------------------------------ Slots ------------------------------ */

export async function insertSlotIfAbsent(slot) {
  await query(
    `IF NOT EXISTS (SELECT 1 FROM dbo.AppointmentSlot WHERE StaffId = @staffId AND SlotDate = @slotDate AND StartTime = @startTime)
       INSERT INTO dbo.AppointmentSlot (ScheduleId, StaffId, SlotDate, StartTime, EndTime, IsAvailable, IsBlocked)
       VALUES (@scheduleId, @staffId, @slotDate, @startTime, @endTime, 1, 0)`,
    {
      scheduleId: { type: sql.Int, value: slot.scheduleId },
      staffId: { type: sql.Int, value: slot.staffId },
      slotDate: { type: sql.Date, value: slot.slotDate },
      startTime: { type: sql.VarChar(8), value: slot.startTime },
      endTime: { type: sql.VarChar(8), value: slot.endTime },
    }
  );
}

export async function listAvailableSlots({ staffId, dateFrom, dateTo }) {
  const r = await query(
    `SELECT SlotId, ScheduleId, StaffId, SlotDate,
            CONVERT(VARCHAR(5), StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), EndTime, 108) AS EndTime
       FROM dbo.AppointmentSlot
      WHERE StaffId = @staffId AND IsAvailable = 1 AND IsBlocked = 0
        AND SlotDate BETWEEN @dateFrom AND @dateTo
      ORDER BY SlotDate, StartTime`,
    {
      staffId: { type: sql.Int, value: staffId },
      dateFrom: { type: sql.Date, value: dateFrom },
      dateTo: { type: sql.Date, value: dateTo },
    }
  );
  return r.recordset;
}

export async function findSlotById(slotId) {
  const r = await query(
    `SELECT SlotId, ScheduleId, StaffId, SlotDate,
            CONVERT(VARCHAR(5), StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), EndTime, 108) AS EndTime,
            IsAvailable, IsBlocked
       FROM dbo.AppointmentSlot WHERE SlotId = @id`,
    { id: { type: sql.Int, value: slotId } }
  );
  return r.recordset[0] ?? null;
}

/**
 * Conditionally claim a slot: flips IsAvailable 1 -> 0 only if it is still 1.
 * Returns whether the caller actually won the claim (Affected > 0). Guards
 * against the check-then-act race where two requests both read IsAvailable=1
 * before either writes (PRD APT-A-01) — callers that need this guard together
 * with an Appointment insert MUST use `claimSlotAndCreateAppointment` instead
 * so both statements commit/rollback atomically.
 */
export async function markSlotUnavailable(slotId) {
  const r = await query(
    `UPDATE dbo.AppointmentSlot SET IsAvailable = 0 WHERE SlotId = @id AND IsAvailable = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: slotId } }
  );
  return r.recordset[0].Affected > 0;
}

export async function markSlotAvailable(slotId) {
  await query(`UPDATE dbo.AppointmentSlot SET IsAvailable = 1 WHERE SlotId = @id`, {
    id: { type: sql.Int, value: slotId },
  });
}

/* ------------------------------ Appointments ------------------------------ */

/**
 * Atomically claim an AppointmentSlot and insert its Appointment row in one
 * transaction (PRD APT-A-01: "two students racing for the last slot -> exactly
 * one succeeds"). The slot-claim UPDATE is guarded by `AND IsAvailable = 1`;
 * only the request whose UPDATE affects a row proceeds to INSERT and commit.
 * A concurrent request that loses the race sees Affected = 0, the transaction
 * returns `{ claimed: false }` with nothing written, and the caller (service
 * layer) turns that into a 409 conflict instead of creating a duplicate
 * Appointment for the same slot.
 *
 * @param {object} data
 * @returns {Promise<{claimed:boolean, appointmentId?:number}>}
 */
export async function claimSlotAndCreateAppointment(data) {
  return transaction(async (_tx, makeRequest) => {
    const claimReq = makeRequest();
    claimReq.input('id', sql.Int, data.slotId);
    const claim = await claimReq.query(
      `UPDATE dbo.AppointmentSlot SET IsAvailable = 0 WHERE SlotId = @id AND IsAvailable = 1;
       SELECT @@ROWCOUNT AS Affected;`
    );
    if (claim.recordset[0].Affected === 0) {
      return { claimed: false };
    }

    const insertReq = makeRequest();
    insertReq.input('appointmentNumber', sql.NVarChar(30), data.appointmentNumber);
    insertReq.input('slotId', sql.Int, data.slotId);
    insertReq.input('studentId', sql.Int, data.studentId);
    insertReq.input('staffId', sql.Int, data.staffId);
    insertReq.input('appointmentDate', sql.Date, data.appointmentDate);
    insertReq.input('startTime', sql.VarChar(8), data.startTime);
    insertReq.input('endTime', sql.VarChar(8), data.endTime);
    insertReq.input('mode', sql.NVarChar(20), data.mode);
    insertReq.input('purpose', sql.NVarChar(500), data.purpose ?? null);
    insertReq.input('createdBy', sql.NVarChar(100), data.createdBy);
    const insert = await insertReq.query(
      `INSERT INTO dbo.Appointment
         (AppointmentNumber, SlotId, StudentId, StaffId, AppointmentDate, StartTime, EndTime, Mode, Purpose, Status, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.AppointmentId
       VALUES
         (@appointmentNumber, @slotId, @studentId, @staffId, @appointmentDate, @startTime, @endTime, @mode, @purpose, N'Pending', @createdBy, GETUTCDATE(), 1)`
    );
    return { claimed: true, appointmentId: insert.recordset[0].AppointmentId };
  });
}

export async function createAppointment(data) {
  const r = await query(
    `INSERT INTO dbo.Appointment
       (AppointmentNumber, SlotId, StudentId, StaffId, AppointmentDate, StartTime, EndTime, Mode, Purpose, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.AppointmentId
     VALUES
       (@appointmentNumber, @slotId, @studentId, @staffId, @appointmentDate, @startTime, @endTime, @mode, @purpose, N'Pending', @createdBy, GETUTCDATE(), 1)`,
    {
      appointmentNumber: { type: sql.NVarChar(30), value: data.appointmentNumber },
      slotId: { type: sql.Int, value: data.slotId },
      studentId: { type: sql.Int, value: data.studentId },
      staffId: { type: sql.Int, value: data.staffId },
      appointmentDate: { type: sql.Date, value: data.appointmentDate },
      startTime: { type: sql.VarChar(8), value: data.startTime },
      endTime: { type: sql.VarChar(8), value: data.endTime },
      mode: { type: sql.NVarChar(20), value: data.mode },
      purpose: { type: sql.NVarChar(500), value: data.purpose ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findAppointmentById(r.recordset[0].AppointmentId);
}

export async function findAppointmentById(appointmentId) {
  const r = await query(
    `SELECT a.AppointmentId, a.AppointmentNumber, a.SlotId, a.StudentId, a.StaffId, a.AppointmentDate,
            CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), a.EndTime, 108) AS EndTime,
            a.Mode, a.Purpose, a.Status, a.ConfirmedDate, a.CancelledDate,
            a.CancellationReason, a.SessionId, a.WorkflowInstanceId,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS StaffName
       FROM dbo.Appointment a
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = a.StaffId
      WHERE a.AppointmentId = @id AND a.IsActive = 1`,
    { id: { type: sql.Int, value: appointmentId } }
  );
  return r.recordset[0] ?? null;
}

export async function listAppointments({ studentId, staffId, status }) {
  const clauses = ['a.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('a.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (staffId) { clauses.push('a.StaffId = @staffId'); params.staffId = { type: sql.Int, value: staffId }; }
  if (status) { clauses.push('a.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }

  const r = await query(
    `SELECT a.AppointmentId, a.AppointmentNumber, a.SlotId, a.StudentId, a.StaffId, a.AppointmentDate,
            CONVERT(VARCHAR(5), a.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), a.EndTime, 108) AS EndTime,
            a.Mode, a.Purpose, a.Status, a.ConfirmedDate, a.CancelledDate,
            a.CancellationReason, a.SessionId, a.WorkflowInstanceId,
            st.StudentNumber, st.FullName AS StudentName, staff.FullName AS StaffName
       FROM dbo.Appointment a
       JOIN dbo.Student st ON st.StudentId = a.StudentId
       JOIN dbo.StaffMember staff ON staff.StaffId = a.StaffId
      WHERE ${clauses.join(' AND ')}
      ORDER BY a.AppointmentDate DESC, a.StartTime DESC`,
    params
  );
  return r.recordset;
}

/** Link an appointment to its mirrored Workflow Engine instance (FIX-7). */
export async function setAppointmentWorkflowInstance(appointmentId, instanceId, actor) {
  await query(
    `UPDATE dbo.Appointment
        SET WorkflowInstanceId = @instanceId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE AppointmentId = @id`,
    {
      id: { type: sql.Int, value: appointmentId },
      instanceId: { type: sql.Int, value: instanceId ?? null },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
}

export async function updateAppointmentStatus(appointmentId, status, extra = {}) {
  const r = await query(
    `UPDATE dbo.Appointment
        SET Status = @status,
            ConfirmedDate = CASE WHEN @status = N'Confirmed' THEN GETUTCDATE() ELSE ConfirmedDate END,
            CancelledDate = CASE WHEN @status = N'Cancelled' THEN GETUTCDATE() ELSE CancelledDate END,
            CancellationReason = COALESCE(@cancellationReason, CancellationReason),
            SessionId = COALESCE(@sessionId, SessionId),
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE AppointmentId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    {
      id: { type: sql.Int, value: appointmentId },
      status: { type: sql.NVarChar(20), value: status },
      cancellationReason: { type: sql.NVarChar(500), value: extra.cancellationReason ?? null },
      sessionId: { type: sql.Int, value: extra.sessionId ?? null },
      by: { type: sql.NVarChar(100), value: extra.by },
    }
  );
  return r.recordset[0].Affected > 0;
}

export async function findStaffContact(staffId) {
  const r = await query(
    `SELECT StaffId, UserId, Email, Phone FROM dbo.StaffMember WHERE StaffId = @id`,
    { id: { type: sql.Int, value: staffId } }
  );
  return r.recordset[0] ?? null;
}

/* ------------------------------ Holiday calendar (W7-7) ------------------------------ */

export async function createHoliday(data) {
  const r = await query(
    `INSERT INTO dbo.Holiday (HolidayDate, HolidayName, CampusId, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.HolidayId
     VALUES (@holidayDate, @holidayName, @campusId, @createdBy, GETUTCDATE(), 1)`,
    {
      holidayDate: { type: sql.Date, value: data.holidayDate },
      holidayName: { type: sql.NVarChar(200), value: data.holidayName },
      campusId: { type: sql.Int, value: data.campusId ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].HolidayId;
}

export async function listHolidays({ dateFrom, dateTo } = {}) {
  const clauses = ['IsActive = 1'];
  const params = {};
  if (dateFrom) { clauses.push('HolidayDate >= @dateFrom'); params.dateFrom = { type: sql.Date, value: dateFrom }; }
  if (dateTo) { clauses.push('HolidayDate <= @dateTo'); params.dateTo = { type: sql.Date, value: dateTo }; }

  const r = await query(
    `SELECT HolidayId, HolidayDate, HolidayName, CampusId
       FROM dbo.Holiday
      WHERE ${clauses.join(' AND ')}
      ORDER BY HolidayDate`,
    params
  );
  return r.recordset;
}

export async function deleteHoliday(holidayId, actor) {
  const r = await query(
    `UPDATE dbo.Holiday SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE HolidayId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: holidayId }, actor: { type: sql.NVarChar(100), value: actor } }
  );
  return r.recordset[0].Affected > 0;
}

/**
 * All active TimetableSlot occurrences for sections this staff member
 * lectures, restricted to a PUBLISHED, active timetable version — mirrors
 * the lecturer-conflict join in registration.repository.js#findSlotConflicts.
 * Fetched once per generateSlots() call and matched in JS against each
 * candidate appointment slot, rather than one query per candidate.
 */
export async function getTeachingCommitments(staffId) {
  const r = await query(
    `SELECT DISTINCT ts.DayOfWeek,
            CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
            cs.SectionCode, c.CourseCode
       FROM dbo.Lecturer l
       JOIN dbo.TimetableSlot ts ON ts.SectionId = l.SectionId AND ts.IsActive = 1
       JOIN dbo.TimetableVersion tv ON tv.VersionId = ts.TimetableVersionId AND tv.IsPublished = 1 AND tv.IsActive = 1
       JOIN dbo.CourseSection cs ON cs.SectionId = ts.SectionId
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      WHERE l.StaffId = @staffId AND l.IsActive = 1`,
    { staffId: { type: sql.Int, value: staffId } }
  );
  return r.recordset;
}

export default {
  createSchedule,
  findScheduleById,
  listSchedules,
  insertSlotIfAbsent,
  listAvailableSlots,
  findSlotById,
  markSlotUnavailable,
  markSlotAvailable,
  claimSlotAndCreateAppointment,
  createAppointment,
  findAppointmentById,
  listAppointments,
  setAppointmentWorkflowInstance,
  updateAppointmentStatus,
  findStaffContact,
  createHoliday,
  listHolidays,
  deleteHoliday,
  getTeachingCommitments,
};
