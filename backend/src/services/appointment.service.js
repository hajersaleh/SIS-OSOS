/**
 * @file services/appointment.service.js
 * @description Business logic for Appointment Management: recurring schedule
 * definition, slot materialization, booking, and lifecycle transitions.
 *
 * Slot generation is deliberately explicit (a staff/admin action, not a
 * background job) — `generateSlots` walks EffectiveFrom..dateTo, matches
 * DayOfWeek, and inserts one AppointmentSlot per occurrence, skipping any
 * that already exist (UQ StaffId+SlotDate+StartTime is the safety net).
 *
 * W7-7: generateSlots is now holiday- and timetable-aware — it skips any
 * date that falls on an institution-wide dbo.Holiday, and skips any
 * candidate slot that overlaps a real teaching commitment the staff member
 * has on the published timetable (dbo.Lecturer -> dbo.TimetableSlot).
 */

import repo from '../repositories/appointment.repository.js';
import advisoryRepo from '../repositories/advisory.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { getNextNumber } from './numbering.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { assertStudentActive } from '../shared/student-status-guard.js';
import { notify } from '../engine/notification/notification.engine.js';
import { startWorkflow, syncDecision, onEntityDecided } from '../shared/workflow-link.js';

const MODULE = 'Appointments';

function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const { default: registrationService } = await import('./registration.service.js');
    return registrationService.resolveStudentId(ctx, requestedStudentId);
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

/** Mirrors advisory.service.resolveStaffId — a Faculty caller may only act as themselves. */
export async function resolveStaffId(ctx, requestedStaffId) {
  if (ctx.userType === 'Staff') {
    const own = await advisoryRepo.findStaffIdByUserId(ctx.actorId);
    if (!own) throw AppError.notFound('Staff record for the current user');
    if (requestedStaffId && Number(requestedStaffId) !== own) {
      throw AppError.forbidden('You may only act as yourself');
    }
    return own;
  }
  if (!requestedStaffId) throw AppError.badRequest('staffId is required');
  return Number(requestedStaffId);
}

function addMinutes(time, minutes) {
  const [h, m, s = 0] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}:${String(s).padStart(2, '0')}`;
}

/**
 * Normalize a TIME(0) value to "HH:MM:SS". The mssql driver returns SQL TIME
 * columns as a JS Date on the 1970-01-01 epoch (not a string), so a plain
 * string is only ever seen when the caller passed one straight through.
 */
function toTimeString(t) {
  if (t instanceof Date) return t.toISOString().slice(11, 19);
  return t.length === 5 ? `${t}:00` : t;
}

export async function createSchedule(dto, ctx) {
  const staffId = await resolveStaffId(ctx, dto.staffId);
  const scheduleId = await repo.createSchedule({ ...dto, staffId, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'AppointmentSchedule', scheduleId, { after: dto });
  return { scheduleId };
}

export async function listSchedules(ctx, requestedStaffId) {
  const staffId = await resolveStaffId(ctx, requestedStaffId);
  return repo.listSchedules(staffId);
}

/**
 * Materialize AppointmentSlot rows for every occurrence of a schedule's
 * DayOfWeek between dateFrom and dateTo (inclusive), split into SlotDuration
 * increments. Idempotent — existing slots are left untouched.
 */
export async function generateSlots(scheduleId, dateFrom, dateTo, ctx) {
  const schedule = await repo.findScheduleById(scheduleId);
  if (!schedule) throw AppError.notFound('AppointmentSchedule', scheduleId);

  const start = new Date(dateFrom);
  const end = new Date(dateTo);
  if (start > end) throw AppError.badRequest('dateFrom must be on or before dateTo');

  // Institution-wide holidays only (CampusId IS NULL) — AppointmentSchedule/
  // StaffMember carry no reliable single-campus signal to match a
  // campus-specific Holiday row against, so those rows are excluded here
  // rather than risk skipping a working day for the wrong campus.
  const holidays = await repo.listHolidays({ dateFrom, dateTo });
  const holidayDates = new Set(
    holidays.filter((h) => h.CampusId === null).map((h) => new Date(h.HolidayDate).toISOString().slice(0, 10))
  );

  const commitments = await repo.getTeachingCommitments(schedule.StaffId);

  let created = 0;
  let holidaySkipped = 0;
  let commitmentSkipped = 0;
  const startTime = toTimeString(schedule.StartTime);
  const endTime = toTimeString(schedule.EndTime);

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const isoDayOfWeek = d.getDay() === 0 ? 7 : d.getDay(); // Mon=1..Sun=7 to match CHECK 1-7
    if (isoDayOfWeek !== schedule.DayOfWeek) continue;

    const dateStr = d.toISOString().slice(0, 10);
    if (holidayDates.has(dateStr)) {
      holidaySkipped += 1;
      continue;
    }

    const dayCommitments = commitments.filter((c) => c.DayOfWeek === isoDayOfWeek);

    let cursor = startTime;
    // eslint-disable-next-line no-await-in-loop
    while (cursor < endTime) {
      const slotEnd = addMinutes(cursor, schedule.SlotDuration);
      if (slotEnd > endTime) break;

      const teachingClash = dayCommitments.some((c) => {
        const cStart = toTimeString(c.StartTime);
        const cEnd = toTimeString(c.EndTime);
        return cursor < cEnd && slotEnd > cStart;
      });
      if (teachingClash) {
        commitmentSkipped += 1;
        cursor = slotEnd;
        continue;
      }

      // eslint-disable-next-line no-await-in-loop
      await repo.insertSlotIfAbsent({
        scheduleId,
        staffId: schedule.StaffId,
        slotDate: dateStr,
        startTime: cursor,
        endTime: slotEnd,
      });
      created += 1;
      cursor = slotEnd;
    }
  }

  await audit(ctx, 'Create', 'AppointmentSlot', scheduleId, {
    after: { dateFrom, dateTo, attempted: created, holidaySkipped, commitmentSkipped },
  });
  return { scheduleId, slotsAttempted: created, holidaySkipped, commitmentSkipped };
}

/* ------------------------------ Holiday calendar (W7-7) ------------------------------ */

export async function createHoliday(dto, ctx) {
  const holidayId = await repo.createHoliday({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'Holiday', holidayId, { after: dto });
  return { holidayId };
}

export async function listHolidays(filters) {
  return repo.listHolidays(filters);
}

export async function deleteHoliday(holidayId, ctx) {
  const removed = await repo.deleteHoliday(holidayId, ctx.actorName);
  if (!removed) throw AppError.notFound('Holiday', holidayId);
  await audit(ctx, 'Delete', 'Holiday', holidayId, {});
  return { holidayId };
}

export async function getAvailableSlots(requestedStaffId, dateFrom, dateTo) {
  const staffId = requestedStaffId ? Number(requestedStaffId) : null;
  if (!staffId) throw AppError.badRequest('staffId is required');
  return repo.listAvailableSlots({ staffId, dateFrom, dateTo });
}

export async function bookAppointment(dto, ctx) {
  const studentId = await resolveStudentId(ctx, dto.studentId);
  await assertStudentActive(studentId);
  const slot = await repo.findSlotById(dto.slotId);
  if (!slot) throw AppError.notFound('AppointmentSlot', dto.slotId);
  if (!slot.IsAvailable || slot.IsBlocked) {
    throw AppError.conflict('This slot is no longer available');
  }

  const { number } = await getNextNumber('APPOINTMENT');

  // Atomic claim + insert: the slot-claim UPDATE only affects a row when
  // IsAvailable is still 1, and it commits/rolls back together with the
  // Appointment INSERT in a single transaction. The IsAvailable check above
  // is only an optimistic fast-path (avoids allocating a number for an
  // obviously-taken slot) — this call is the actual correctness guard that
  // closes the check-then-act race (PRD APT-A-01).
  const claim = await repo.claimSlotAndCreateAppointment({
    appointmentNumber: number,
    slotId: dto.slotId,
    studentId,
    staffId: slot.StaffId,
    appointmentDate: slot.SlotDate,
    startTime: toTimeString(slot.StartTime),
    endTime: toTimeString(slot.EndTime),
    mode: dto.mode,
    purpose: dto.purpose,
    createdBy: ctx.actorName,
  });

  if (!claim.claimed) {
    throw AppError.conflict('This slot is no longer available');
  }

  const appointment = await repo.findAppointmentById(claim.appointmentId);

  await audit(ctx, 'Create', 'Appointment', appointment.AppointmentId, { after: dto });

  const staffContact = await repo.findStaffContact(slot.StaffId);
  await notify('APPOINTMENT_BOOKED', {
    recipients: staffContact ? [{ userId: staffContact.UserId, email: staffContact.Email, phone: staffContact.Phone }] : [],
    data: { AppointmentNumber: appointment.AppointmentNumber, StudentName: appointment.StudentName, AppointmentDate: appointment.AppointmentDate },
    entityType: 'Appointment',
    entityId: appointment.AppointmentId,
  });

  // A booked appointment sits at Pending until staff confirm it. That decision
  // now runs through the Workflow Engine (WF-APT-APPROVAL) so it appears in the
  // approver inbox and leaves an auditable chain, instead of being a bare
  // status flip on the confirm endpoint.
  const instanceId = await startWorkflow('WF-APT-APPROVAL', 'Appointment', appointment.AppointmentId, {
    initiatedByUserId: ctx.actorId ?? null,
    context: {
      appointmentNumber: appointment.AppointmentNumber,
      studentId,
      staffId: slot.StaffId,
      appointmentDate: appointment.AppointmentDate,
    },
  });
  if (instanceId) {
    await repo.setAppointmentWorkflowInstance(appointment.AppointmentId, instanceId, ctx.actorName);
    return repo.findAppointmentById(appointment.AppointmentId);
  }

  return appointment;
}

export async function listAppointments(filters) {
  return repo.listAppointments(filters);
}

export async function getMyAppointments(ctx) {
  if (ctx.userType === 'Staff') {
    const staffId = await resolveStaffId(ctx, undefined);
    return repo.listAppointments({ staffId });
  }
  const studentId = await resolveStudentId(ctx, undefined);
  return repo.listAppointments({ studentId });
}

async function transition(appointmentId, nextStatus, allowedFrom, ctx, extra = {}) {
  const appointment = await repo.findAppointmentById(appointmentId);
  if (!appointment) throw AppError.notFound('Appointment', appointmentId);
  if (!allowedFrom.includes(appointment.Status)) {
    throw AppError.conflict(`Cannot move appointment from ${appointment.Status} to ${nextStatus}`);
  }

  await repo.updateAppointmentStatus(appointmentId, nextStatus, { ...extra, by: ctx.actorName });

  if (nextStatus === 'Cancelled') {
    await repo.markSlotAvailable(appointment.SlotId);
  }

  await audit(ctx, 'Update', 'Appointment', appointmentId, {
    before: { status: appointment.Status },
    after: { status: nextStatus },
  });

  const contact = await studentRepo.findById(appointment.StudentId);
  await notify(`APPOINTMENT_${nextStatus.toUpperCase()}`, {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { AppointmentNumber: appointment.AppointmentNumber, StaffName: appointment.StaffName },
    entityType: 'Appointment',
    entityId: appointmentId,
  });

  return { appointmentId, status: nextStatus, workflowInstanceId: appointment.WorkflowInstanceId ?? null };
}

export async function confirmAppointment(appointmentId, ctx) {
  // PRD APT-A-04: a Pending appointment is a request awaiting the STAFF
  // member's approval — the requester (student) may never confirm their own
  // booking. This must be enforced here, not left to workflow-link.js's
  // syncDecision(): that helper's own authority check would correctly reject
  // a student calling wfService.act() as a non-approver, but it then
  // silently RETRIES WITH override:true on any failure (a fallback meant for
  // syncing a decision already made through the owning module's own
  // business logic elsewhere), which defeats the authority check entirely.
  // Found via regression testing 2026-07-30 — a student's own ctx could
  // reach here and successfully self-confirm before this guard existed.
  const appointment = await repo.findAppointmentById(appointmentId);
  if (!appointment) throw AppError.notFound('Appointment', appointmentId);
  if (ctx.userType === 'Student') {
    const own = await resolveStudentId(ctx, undefined).catch(() => null);
    if (own === appointment.StudentId) {
      throw AppError.forbidden('You cannot confirm your own appointment request — a staff member must confirm it');
    }
  }

  const result = await transition(appointmentId, 'Confirmed', ['Pending'], ctx);
  await syncDecision(result.workflowInstanceId, 'Approve', { userId: ctx.actorId, by: ctx.actorName });
  return result;
}

export async function cancelAppointment(appointmentId, reason, ctx) {
  const result = await transition(appointmentId, 'Cancelled', ['Pending', 'Confirmed'], ctx, {
    cancellationReason: reason,
  });
  await syncDecision(result.workflowInstanceId, 'Reject', {
    userId: ctx.actorId,
    by: ctx.actorName,
    reason: reason ?? 'Appointment cancelled',
  });
  return result;
}

export async function completeAppointment(appointmentId, sessionId, ctx) {
  return transition(appointmentId, 'Completed', ['Confirmed'], ctx, { sessionId });
}

export async function markNoShow(appointmentId, ctx) {
  return transition(appointmentId, 'NoShow', ['Confirmed'], ctx);
}

/* Engine -> module: staff confirmed/declined from the /admin/workflows inbox.
 * Only a still-Pending appointment is actionable, which also makes this a no-op
 * when the module path already moved it and then synced the instance. */
onEntityDecided('Appointment', async ({ entityId, status }) => {
  const appointment = await repo.findAppointmentById(entityId);
  if (!appointment || appointment.Status !== 'Pending') return;

  const ctx = { actorId: null, actorName: 'workflow-engine', correlationId: null };
  if (status === 'Approved') {
    await transition(entityId, 'Confirmed', ['Pending'], ctx);
  } else if (status === 'Rejected' || status === 'Cancelled') {
    await transition(entityId, 'Cancelled', ['Pending'], ctx, {
      cancellationReason: `Workflow ${status.toLowerCase()}`,
    });
  }
});

export default {
  resolveStaffId,
  createSchedule,
  listSchedules,
  generateSlots,
  getAvailableSlots,
  bookAppointment,
  listAppointments,
  getMyAppointments,
  confirmAppointment,
  cancelAppointment,
  completeAppointment,
  markNoShow,
  createHoliday,
  listHolidays,
  deleteHoliday,
};
