/**
 * @file services/timetable.service.js
 * @description Timetable Management business logic (PRD module 7):
 * versioned publication of section slots. Slot CRUD itself already lives in
 * registration.service.js (addSlot/getSectionDetail, built alongside
 * Registration since a section's slots are entered at the same time as the
 * section) — this module owns only the piece that never existed: marking a
 * semester's working timetable version as the officially published one.
 */

import registrationRepo from '../repositories/registration.repository.js';
import registrationService from './registration.service.js';
import { getPolicyMap } from '../repositories/system-config.repository.js';
import { resolvePolicies } from './system-config.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'Timetable';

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

export async function listVersions(semesterId) {
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  return registrationRepo.listTimetableVersions(semesterId);
}

export async function publishVersion(versionId, ctx) {
  const updated = await registrationRepo.publishTimetableVersion(versionId, ctx.actorName);
  if (!updated) throw AppError.notFound('TimetableVersion', versionId);
  await audit(ctx, 'Update', 'TimetableVersion', versionId, { after: { published: true } });

  // PRD TTB-A-02: every student enrolled in, and every lecturer assigned to,
  // a section under this version's semester/campus gets notified the
  // official schedule is live — best-effort, mirrors every other
  // notify() call in this codebase (a delivery hiccup never blocks the
  // publish action itself).
  const { students, staff } = await registrationRepo.getTimetableVersionRecipients(versionId);
  const recipients = [...students, ...staff].map((r) => ({ email: r.Email }));
  if (recipients.length > 0) {
    await notify('TTB_PUBLISHED', {
      data: { VersionName: updated.VersionName },
      recipients,
      entityType: 'TimetableVersion',
      entityId: versionId,
      correlationId: ctx?.correlationId,
    });
  }

  return updated;
}

export async function getSectionSlots(sectionId) {
  const detail = await registrationService.getSectionDetail(sectionId);
  const lecturers = await registrationRepo.getSectionLecturers(sectionId);
  return { ...detail, lecturers };
}

export async function addSlot(sectionId, dto, ctx) {
  return registrationService.addSlot(sectionId, dto, ctx);
}

/**
 * Assisted auto-placement (PRD Phase 7 §7): try to find one conflict-free
 * day/time/room combination for a section that has no slots yet, honoring
 * every hard constraint addSlot() itself enforces. Never overwrites existing
 * slots — the officer must clear them first if they want to re-place.
 */
export async function autoPlaceSection(sectionId, ctx) {
  const section = await registrationRepo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);

  const existing = await registrationRepo.getSectionSlots(sectionId);
  if (existing.length > 0) {
    throw AppError.conflict('This section already has scheduled slots — remove them first to re-run auto-placement');
  }

  const versionId = await registrationRepo.getWorkingTimetableVersion(section.SemesterId, ctx.actorName);
  const result = await registrationRepo.autoPlaceSection(sectionId, versionId, ctx.actorName);

  if (result.placed) {
    await audit(ctx, 'Create', 'TimetableSlot', sectionId, {
      after: { sectionId, roomId: result.room?.RoomId ?? null, days: result.days, startTime: result.startTime, endTime: result.endTime },
    });
  }
  return { ...result, slots: await registrationRepo.getSectionSlots(sectionId) };
}

/**
 * Change a section's seat capacity (PRD TTB-B-03: increase always allowed
 * room permitting; decrease never below EnrolledCount) under optimistic
 * concurrency — RowVersion is read fresh in THIS call and passed straight
 * into the repo's WHERE clause, so a concurrent enrollment or another
 * capacity edit landing between the read and the write is caught as a 409
 * rather than silently lost.
 */
export async function updateSectionCapacity(sectionId, { maxCapacity }, ctx) {
  const section = await registrationRepo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);

  if (maxCapacity < section.EnrolledCount) {
    throw AppError.badRequest(
      `Capacity cannot be reduced to ${maxCapacity} — ${section.EnrolledCount} students are already enrolled in this section`
    );
  }

  const updated = await registrationRepo.updateSectionCapacity(sectionId, maxCapacity, section.RowVersion, ctx.actorName);
  await audit(ctx, 'Update', 'CourseSection', sectionId, {
    before: { maxCapacity: section.MaxCapacity },
    after: { maxCapacity },
  });
  return updated;
}

/* ------------------------- Lecturer / Teaching Load ------------------------ */
// PRD Phase 7 depth (WP-3.3): lecturer<->section assignment plus a teaching-load
// cap enforced against the load.standardCredits / load.maxOverloadCredits
// SystemPolicy thresholds. The load-cap check runs AFTER the assignment write
// (so the projected total reflects the new assignment) and is rolled back if
// it would exceed the cap and the caller hasn't cleared it via approveOverload
// + TIMETABLE:APPROVE (checked by the route, passed in as ctx.canApprove).

/**
 * @param {number} sectionId
 * @param {{staffId:number, approveOverload?:boolean}} dto
 * @param {object} ctx - actorContext + { canApprove:boolean }
 */
export async function assignLecturer(sectionId, dto, ctx) {
  const { staffId, approveOverload = false } = dto;
  const section = await registrationRepo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);
  const staff = await registrationRepo.findStaffById(staffId);
  if (!staff) throw AppError.notFound('StaffMember', staffId);

  await registrationRepo.assignLecturer(sectionId, staffId, ctx.actorName);

  // WP-4.3: resolved through the Policy Scope-Cascade — a Campus-scoped
  // override of load.maxOverloadCredits (if one exists for this section's
  // CampusId) takes precedence over the global SystemPolicy value; falls
  // back to the same 21 default as before when neither resolves.
  const policies = await resolvePolicies(['load.maxOverloadCredits'], { campusId: section.CampusId ?? null }, {
    'load.maxOverloadCredits': 21,
  });
  const maxOverload = Number(policies['load.maxOverloadCredits'] ?? 21);

  const load = await registrationRepo.recalcTeachingLoad(staffId, section.SemesterId, ctx.actorName);

  if (Number(load.TotalCreditHours) > maxOverload) {
    const cleared = approveOverload && ctx.canApprove;
    if (!cleared) {
      // Roll back the assignment just written so the failed request has no side effect.
      await registrationRepo.removeLecturer(sectionId, staffId, ctx.actorName);
      await registrationRepo.recalcTeachingLoad(staffId, section.SemesterId, ctx.actorName);
      throw AppError.conflict(
        `Assigning ${staff.FullName} to this section would raise their teaching load to ` +
          `${load.TotalCreditHours} credit hours, exceeding the maximum overload cap of ${maxOverload}. ` +
          `Re-submit with approveOverload=true (requires TIMETABLE:APPROVE) to proceed anyway.`,
        {
          type: 'TEACHING_LOAD_OVERLOAD',
          staffId,
          sectionId,
          projectedCreditHours: load.TotalCreditHours,
          maxOverloadCredits: maxOverload,
        }
      );
    }
  }

  await audit(ctx, 'Create', 'Lecturer', sectionId, {
    after: { sectionId, staffId, approvedOverload: Number(load.TotalCreditHours) > maxOverload },
  });

  return { lecturers: await registrationRepo.getSectionLecturers(sectionId), load };
}

export async function removeLecturer(sectionId, staffId, ctx) {
  const section = await registrationRepo.findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);

  const removed = await registrationRepo.removeLecturer(sectionId, staffId, ctx.actorName);
  if (!removed) throw AppError.notFound('Lecturer assignment');

  const load = await registrationRepo.recalcTeachingLoad(staffId, section.SemesterId, ctx.actorName);
  await audit(ctx, 'Delete', 'Lecturer', sectionId, { before: { sectionId, staffId } });

  return { lecturers: await registrationRepo.getSectionLecturers(sectionId), load };
}

/* ----------------------- Lecturer availability blocks ---------------------- */
// PRD Phase 7 §6/§7: per-staff weekly UNAVAILABILITY windows. Slot placement
// (registration.repository.addSlot) rejects any slot overlapping an active
// block for a lecturer assigned to the section (409 LECTURER_AVAILABILITY_BLOCK).

export async function getStaffAvailability(staffId) {
  const staff = await registrationRepo.findStaffById(staffId);
  if (!staff) throw AppError.notFound('StaffMember', staffId);
  return registrationRepo.listStaffAvailability(staffId);
}

/**
 * @param {number} staffId
 * @param {{semesterId?:number|null, dayOfWeek:number, startTime:string, endTime:string, reason?:string|null}} dto
 */
export async function addStaffAvailability(staffId, dto, ctx) {
  const staff = await registrationRepo.findStaffById(staffId);
  if (!staff) throw AppError.notFound('StaffMember', staffId);
  if (dto.startTime >= dto.endTime) {
    throw AppError.badRequest('startTime must precede endTime');
  }
  const availabilityId = await registrationRepo.addStaffAvailability(
    { ...dto, staffId },
    ctx.actorName
  );
  await audit(ctx, 'Create', 'LecturerAvailability', availabilityId, {
    after: { staffId, ...dto },
  });
  return { availabilityId, blocks: await registrationRepo.listStaffAvailability(staffId) };
}

export async function removeStaffAvailability(staffId, availabilityId, ctx) {
  const removed = await registrationRepo.removeStaffAvailability(staffId, availabilityId, ctx.actorName);
  if (!removed) throw AppError.notFound('LecturerAvailability', availabilityId);
  await audit(ctx, 'Delete', 'LecturerAvailability', availabilityId, {
    before: { staffId, availabilityId },
  });
  return { blocks: await registrationRepo.listStaffAvailability(staffId) };
}

/**
 * Teaching-load report for a semester, plus the two policy thresholds it is
 * classified against — returned alongside the rows (rather than making the
 * frontend hit the SYSTEM_CONFIG-gated /admin/system/policies endpoint) so any
 * TIMETABLE:READ holder can see the standard/cap context without needing
 * Super-Admin-only SYSTEM_CONFIG access.
 */
export async function getLoadReport(semesterId) {
  if (!semesterId) throw AppError.badRequest('semesterId is required');
  const policies = await getPolicyMap(['load.standardCredits', 'load.maxOverloadCredits']);
  const standardCredits = Number(policies['load.standardCredits'] ?? 15);
  const maxOverloadCredits = Number(policies['load.maxOverloadCredits'] ?? 21);
  const rows = await registrationRepo.getLoadReport(semesterId);
  return { standardCredits, maxOverloadCredits, rows };
}

export default {
  listVersions,
  publishVersion,
  getSectionSlots,
  addSlot,
  autoPlaceSection,
  updateSectionCapacity,
  assignLecturer,
  removeLecturer,
  getStaffAvailability,
  addStaffAvailability,
  removeStaffAvailability,
  getLoadReport,
};
