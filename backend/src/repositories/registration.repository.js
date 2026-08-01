/**
 * @file repositories/registration.repository.js
 * @description Data access for course registration (PRD Phase 5 §6 + Phase 7
 * supply side): offerings, sections, timetable slots, the section catalog with
 * live seat counts, and the student schedule. The enrollment/drop hot paths go
 * through stored procedures (usp_Registration_EnrollStudent / _DropCourse) per
 * the interface contracts — never inline SQL.
 */

import { query, execute, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';
import { campusInClause } from '../shared/rbac/campusScope.js';
import { AppError } from '../shared/errors.js';
import { getPolicyMap } from './system-config.repository.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  time: (v) => ({ type: sql.VarChar(8), value: v ?? null }),
};
const nv20 = P.str(20);
const nv100 = P.str(100);

/* ========================================================================= */
/* OFFERINGS & SECTIONS                                                      */
/* ========================================================================= */

export async function findOffering(courseId, semesterId, campusId) {
  const r = await query(
    `SELECT OfferingId FROM dbo.CourseOffering
      WHERE CourseId = @courseId AND SemesterId = @semesterId AND CampusId = @campusId`,
    { courseId: P.int(courseId), semesterId: P.int(semesterId), campusId: P.int(campusId) }
  );
  return r.recordset[0] ?? null;
}

export async function createOffering({ courseId, semesterId, campusId, departmentId }, actor) {
  const r = await query(
    `INSERT INTO dbo.CourseOffering (CourseId, SemesterId, CampusId, DepartmentId, IsOpen, CreatedBy)
     OUTPUT INSERTED.OfferingId
     VALUES (@courseId, @semesterId, @campusId, @departmentId, 1, @actor)`,
    {
      courseId: P.int(courseId),
      semesterId: P.int(semesterId),
      campusId: P.int(campusId),
      departmentId: P.int(departmentId),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].OfferingId;
}

export async function findOfferingById(id) {
  const r = await query(
    `SELECT co.OfferingId, co.CourseId, co.SemesterId, co.CampusId, co.DepartmentId, co.IsOpen,
            c.CourseCode, c.CourseName, c.CreditHours
       FROM dbo.CourseOffering co
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      WHERE co.OfferingId = @id AND co.IsActive = 1`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function setOfferingOpen(id, isOpen, actor) {
  await query(
    `UPDATE dbo.CourseOffering SET IsOpen = @isOpen, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE OfferingId = @id`,
    { id: P.int(id), isOpen: { type: sql.Bit, value: isOpen ? 1 : 0 }, actor: nv100(actor) }
  );
}

export async function createSection({ offeringId, sectionCode, sectionName, maxCapacity, sectionType, roomId }, actor) {
  const r = await query(
    `INSERT INTO dbo.CourseSection
       (OfferingId, SectionCode, SectionName, RoomId, MaxCapacity, EnrolledCount, WaitlistCount, SectionType, CreatedBy)
     OUTPUT INSERTED.SectionId
     VALUES (@offeringId, @code, @name, @roomId, @capacity, 0, 0, @type, @actor)`,
    {
      offeringId: P.int(offeringId),
      code: nv20(sectionCode),
      name: nv100(sectionName),
      roomId: P.int(roomId),
      capacity: P.int(maxCapacity),
      type: nv20(sectionType ?? 'Lecture'),
      actor: nv100(actor),
    }
  );
  return findSectionById(r.recordset[0].SectionId);
}

export async function findSectionById(id) {
  const r = await query(
    `SELECT cs.SectionId, cs.OfferingId, cs.SectionCode, cs.SectionName, cs.MaxCapacity,
            cs.EnrolledCount, cs.SectionType, cs.RoomId, cs.IsActive, cs.RowVersion,
            co.CourseId, co.SemesterId, co.CampusId, c.CourseCode, c.CourseName, c.CreditHours
       FROM dbo.CourseSection cs
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      WHERE cs.SectionId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Change a section's MaxCapacity under optimistic concurrency (PRD TTB-B-03 +
 * PRD 12 §3 RowVersion, extended here beyond Invoice to the other genuinely
 * high-contention entity in this system — a section's seat count is read and
 * written by every concurrent enrollment AND by whichever officer edits
 * capacity here). `expectedRowVersion` must come from a `findSectionById`
 * read taken immediately before this call, in the SAME request — if a
 * concurrent enrollment or another capacity edit has touched the row since,
 * the WHERE clause matches zero rows and this throws a conflict rather than
 * silently overwriting a seat count someone else just changed.
 */
export async function updateSectionCapacity(sectionId, maxCapacity, expectedRowVersion, actor) {
  const r = await query(
    `UPDATE dbo.CourseSection SET MaxCapacity = @maxCapacity, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE SectionId = @id AND RowVersion = @expectedRowVersion`,
    {
      id: P.int(sectionId),
      maxCapacity: P.int(maxCapacity),
      actor: nv100(actor),
      expectedRowVersion: { type: sql.VarBinary(8), value: expectedRowVersion },
    }
  );
  if (r.rowsAffected[0] === 0) {
    throw AppError.conflict(
      'This section was changed by someone else (a new enrollment or another capacity edit) since it was last read — reload and retry.',
      { type: 'ROWVERSION_MISMATCH', sectionId }
    );
  }
  return findSectionById(sectionId);
}

/* ========================================================================= */
/* TIMETABLE SLOTS (working version per semester)                            */
/* ========================================================================= */

/** Get (or lazily create) the working timetable version for a semester. */
export async function getWorkingTimetableVersion(semesterId, actor) {
  const existing = await query(
    `SELECT TOP 1 VersionId FROM dbo.TimetableVersion
      WHERE SemesterId = @semesterId AND IsActive = 1
      ORDER BY IsCurrent DESC, VersionId DESC`,
    { semesterId: P.int(semesterId) }
  );
  if (existing.recordset[0]) return existing.recordset[0].VersionId;

  const created = await query(
    `INSERT INTO dbo.TimetableVersion (SemesterId, VersionName, IsPublished, IsCurrent, CreatedBy)
     OUTPUT INSERTED.VersionId
     VALUES (@semesterId, N'v1 (working)', 0, 1, @actor)`,
    { semesterId: P.int(semesterId), actor: nv100(actor) }
  );
  return created.recordset[0].VersionId;
}

/** All timetable versions for a semester (currently always one — lazily created by getWorkingTimetableVersion). */
export async function listTimetableVersions(semesterId) {
  const r = await query(
    `SELECT VersionId, SemesterId, CampusId, VersionName, IsPublished, IsCurrent, PublishedDate, PublishedBy
       FROM dbo.TimetableVersion
      WHERE SemesterId = @semesterId AND IsActive = 1
      ORDER BY VersionId DESC`,
    { semesterId: P.int(semesterId) }
  );
  return r.recordset;
}

/** Mark a timetable version published (visible to students as the official schedule). */
export async function publishTimetableVersion(versionId, actor) {
  await query(
    `UPDATE dbo.TimetableVersion
        SET IsPublished = 1, PublishedDate = GETUTCDATE(), PublishedBy = @actor,
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE VersionId = @id AND IsActive = 1`,
    { id: P.int(versionId), actor: nv100(actor) }
  );
  const r = await query(
    `SELECT VersionId, SemesterId, CampusId, VersionName, IsPublished, IsCurrent, PublishedDate, PublishedBy
       FROM dbo.TimetableVersion WHERE VersionId = @id`,
    { id: P.int(versionId) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Room lookup for slot placement, carrying everything the room-suitability
 * hard constraints need (capacity, type, bookability) plus the campus the
 * room physically sits on (Building.CampusId) for the travel-gap check.
 */
export async function findRoomForBooking(roomId) {
  const r = await query(
    `SELECT r.RoomId, r.RoomCode, r.RoomName, r.RoomType, r.Capacity, r.IsBookable, r.IsActive,
            b.CampusId
       FROM dbo.Room r
       JOIN dbo.Building b ON b.BuildingId = r.BuildingId
      WHERE r.RoomId = @roomId`,
    { roomId: P.int(roomId) }
  );
  return r.recordset[0] ?? null;
}

/**
 * PRD Phase 7 §7 room-suitability hard constraints (block save, 422):
 *  - room must exist, be active and bookable;
 *  - room capacity must cover the section's MaxCapacity;
 *  - a Lab section may only be placed in a Lab room.
 * @param {object} section - row from findSectionById (SectionType, MaxCapacity)
 * @param {object|null} room - row from findRoomForBooking
 * @param {number} roomId
 */
function assertRoomSuitable(section, room, roomId) {
  if (!room || !room.IsActive) {
    throw AppError.unprocessable(`Room ${roomId} does not exist or is inactive`, {
      type: 'ROOM_NOT_AVAILABLE',
      roomId,
    });
  }
  if (!room.IsBookable) {
    throw AppError.unprocessable(
      `Room ${room.RoomCode} (${room.RoomName}) is not bookable for teaching`,
      { type: 'ROOM_NOT_BOOKABLE', roomId, roomCode: room.RoomCode }
    );
  }
  if (Number(room.Capacity) < Number(section.MaxCapacity)) {
    throw AppError.unprocessable(
      `Room ${room.RoomCode} seats ${room.Capacity} but section ${section.SectionCode} ` +
        `has a capacity of ${section.MaxCapacity}`,
      {
        type: 'ROOM_CAPACITY_EXCEEDED',
        roomId,
        roomCode: room.RoomCode,
        roomCapacity: room.Capacity,
        sectionId: section.SectionId,
        sectionCode: section.SectionCode,
        sectionMaxCapacity: section.MaxCapacity,
      }
    );
  }
  if (section.SectionType === 'Lab' && room.RoomType !== 'Lab') {
    throw AppError.unprocessable(
      `Section ${section.SectionCode} is a Lab section and cannot be scheduled in ` +
        `${room.RoomType} room ${room.RoomCode} - a Lab room is required`,
      {
        type: 'ROOM_TYPE_MISMATCH',
        roomId,
        roomCode: room.RoomCode,
        roomType: room.RoomType,
        sectionId: section.SectionId,
        sectionCode: section.SectionCode,
        sectionType: section.SectionType,
      }
    );
  }
}

/**
 * Interval-overlap helper shared by the room and lecturer conflict checks:
 * two slots on the same day clash iff NewStart < ExistingEnd AND NewEnd > ExistingStart.
 * Also evaluates the two lecturer-context hard constraints added for PRD §7
 * completeness: availability-block violation and cross-campus travel gap.
 * @param {{sectionId:number, versionId:number, dayOfWeek:number, startTime:string, endTime:string, roomId:number|null|undefined, slotCampusId?:number|null}} slot
 * @returns {Promise<{room?: object, lecturer?: object, availability?: object, travelGap?: object}>}
 */
async function findSlotConflicts({ sectionId, versionId, dayOfWeek, startTime, endTime, roomId, slotCampusId = null, courseId = null }) {
  const conflicts = {};
  const timeParams = {
    versionId: P.int(versionId),
    dayOfWeek: P.int(dayOfWeek),
    startTime: P.time(startTime),
    endTime: P.time(endTime),
  };

  // Room conflict: same working timetable version, same room, same day, overlapping
  // time — regardless of which section holds the other booking. Rooms with no
  // assigned RoomId (e.g. Online sections) are exempt; there is nothing to double-book.
  if (roomId) {
    const roomHit = await query(
      `SELECT TOP 1 ts.SlotId, ts.DayOfWeek,
              CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
              CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
              cs.SectionId, cs.SectionCode, c.CourseCode, c.CourseName
         FROM dbo.TimetableSlot ts
         JOIN dbo.CourseSection cs ON cs.SectionId = ts.SectionId
         JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
         JOIN dbo.Course c ON c.CourseId = co.CourseId
        WHERE ts.TimetableVersionId = @versionId
          AND ts.IsActive = 1
          AND ts.RoomId = @roomId
          AND ts.DayOfWeek = @dayOfWeek
          AND @startTime < ts.EndTime AND @endTime > ts.StartTime`,
      { ...timeParams, roomId: P.int(roomId) }
    );
    if (roomHit.recordset[0]) conflicts.room = roomHit.recordset[0];
  }

  // Lecturer conflict: dbo.Lecturer associates a StaffId with a whole CourseSection
  // (there is no per-slot lecturer column). A clash exists if a staff member
  // assigned to THIS section is also assigned (dbo.Lecturer) to a DIFFERENT
  // section that already has a slot on the same day/time in this timetable version.
  const lecturerHit = await query(
    `SELECT TOP 1 ts.SlotId, ts.DayOfWeek,
            CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
            cs.SectionId, cs.SectionCode, c.CourseCode, c.CourseName,
            sm.StaffId AS LecturerStaffId, sm.FullName AS LecturerName
       FROM dbo.Lecturer mine
       JOIN dbo.Lecturer other ON other.StaffId = mine.StaffId AND other.IsActive = 1 AND other.SectionId <> @sectionId
       JOIN dbo.TimetableSlot ts ON ts.SectionId = other.SectionId AND ts.IsActive = 1
       JOIN dbo.CourseSection cs ON cs.SectionId = ts.SectionId
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
       JOIN dbo.StaffMember sm ON sm.StaffId = mine.StaffId
      WHERE mine.SectionId = @sectionId
        AND mine.IsActive = 1
        AND ts.TimetableVersionId = @versionId
        AND ts.DayOfWeek = @dayOfWeek
        AND @startTime < ts.EndTime AND @endTime > ts.StartTime`,
    { ...timeParams, sectionId: P.int(sectionId) }
  );
  if (lecturerHit.recordset[0]) conflicts.lecturer = lecturerHit.recordset[0];

  // Availability-block violation: a lecturer assigned to THIS section has an
  // active dbo.LecturerAvailability block (semester-specific or global) that
  // overlaps the proposed slot window on the same day.
  const availabilityHit = await query(
    `SELECT TOP 1 la.AvailabilityId, la.DayOfWeek,
            CONVERT(VARCHAR(5), la.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), la.EndTime, 108) AS EndTime,
            la.Reason, sm.StaffId AS LecturerStaffId, sm.FullName AS LecturerName
       FROM dbo.Lecturer l
       JOIN dbo.LecturerAvailability la ON la.StaffId = l.StaffId AND la.IsActive = 1
       JOIN dbo.StaffMember sm ON sm.StaffId = l.StaffId
       JOIN dbo.TimetableVersion tv ON tv.VersionId = @versionId
      WHERE l.SectionId = @sectionId
        AND l.IsActive = 1
        AND la.DayOfWeek = @dayOfWeek
        AND (la.SemesterId IS NULL OR la.SemesterId = tv.SemesterId)
        AND @startTime < la.EndTime AND @endTime > la.StartTime`,
    { ...timeParams, sectionId: P.int(sectionId) }
  );
  if (availabilityHit.recordset[0]) conflicts.availability = availabilityHit.recordset[0];

  // Campus travel impossibility: same lecturer, same day, a NON-overlapping
  // slot on a DIFFERENT campus with less than travel.minGapMinutes between the
  // two (overlapping cross-section slots are already caught as
  // LECTURER_DOUBLE_BOOKING above). The other slot's campus is its room's
  // building campus, falling back to the section's offering campus for
  // room-less (e.g. Online) slots; the new slot's campus is resolved by the
  // caller the same way and passed in as slotCampusId.
  if (slotCampusId != null) {
    const policies = await getPolicyMap(['travel.minGapMinutes']);
    const minGapMinutes = Number(policies['travel.minGapMinutes'] ?? 30);

    const travelHit = await query(
      `SELECT TOP 1 ts.SlotId, ts.DayOfWeek,
              CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
              CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
              cs.SectionId, cs.SectionCode, c.CourseCode, c.CourseName,
              sm.StaffId AS LecturerStaffId, sm.FullName AS LecturerName,
              COALESCE(ob.CampusId, oco.CampusId) AS OtherCampusId,
              CASE WHEN ts.EndTime <= CAST(@startTime AS TIME)
                   THEN DATEDIFF(MINUTE, ts.EndTime, CAST(@startTime AS TIME))
                   ELSE DATEDIFF(MINUTE, CAST(@endTime AS TIME), ts.StartTime) END AS GapMinutes
         FROM dbo.Lecturer mine
         JOIN dbo.Lecturer other ON other.StaffId = mine.StaffId AND other.IsActive = 1 AND other.SectionId <> @sectionId
         JOIN dbo.TimetableSlot ts ON ts.SectionId = other.SectionId AND ts.IsActive = 1
         JOIN dbo.CourseSection cs ON cs.SectionId = ts.SectionId
         JOIN dbo.CourseOffering oco ON oco.OfferingId = cs.OfferingId
         JOIN dbo.Course c ON c.CourseId = oco.CourseId
         JOIN dbo.StaffMember sm ON sm.StaffId = mine.StaffId
         LEFT JOIN dbo.Room orm ON orm.RoomId = ts.RoomId
         LEFT JOIN dbo.Building ob ON ob.BuildingId = orm.BuildingId
        WHERE mine.SectionId = @sectionId
          AND mine.IsActive = 1
          AND ts.TimetableVersionId = @versionId
          AND ts.DayOfWeek = @dayOfWeek
          AND NOT (@startTime < ts.EndTime AND @endTime > ts.StartTime)
          AND COALESCE(ob.CampusId, oco.CampusId) <> @slotCampusId
          AND (CASE WHEN ts.EndTime <= CAST(@startTime AS TIME)
                    THEN DATEDIFF(MINUTE, ts.EndTime, CAST(@startTime AS TIME))
                    ELSE DATEDIFF(MINUTE, CAST(@endTime AS TIME), ts.StartTime) END) < @minGap`,
      {
        ...timeParams,
        sectionId: P.int(sectionId),
        slotCampusId: P.int(slotCampusId),
        minGap: P.int(minGapMinutes),
      }
    );
    if (travelHit.recordset[0]) {
      conflicts.travelGap = { ...travelHit.recordset[0], minGapMinutes };
    }
  }

  // Cohort core-course clash (W6-6): the per-student clash check at REGISTRATION
  // time (usp_Registration_EnrollStudent gate) only stops one student from
  // double-booking a section they already hold; it says nothing about whether
  // the TIMETABLE ITSELF is buildable for a whole cohort. Two courses that are
  // both IsCore=1 at the same SuggestedSemester in the same CURRENT StudyPlan
  // are courses every student on that plan is expected to take concurrently —
  // scheduling them at overlapping times makes the plan structurally
  // infeasible for the entire cohort, not just whichever student registers
  // first. Checked purely against curriculum structure (StudyPlan/
  // StudyPlanCourse), not against which real students are enrolled this term,
  // so the clash is caught while the timetable is being BUILT rather than
  // discovered piecemeal as individual students hit registration conflicts.
  if (courseId != null) {
    const cohortHit = await query(
      `SELECT TOP 1 ts.SlotId, ts.DayOfWeek,
              CONVERT(VARCHAR(5), ts.StartTime, 108) AS StartTime,
              CONVERT(VARCHAR(5), ts.EndTime, 108) AS EndTime,
              cs.SectionId, cs.SectionCode, oc.CourseCode, oc.CourseName,
              sp.StudyPlanId, sp.PlanName, spMine.SuggestedSemester
         FROM dbo.StudyPlanCourse spMine
         JOIN dbo.StudyPlanCourse spOther
              ON spOther.StudyPlanId = spMine.StudyPlanId
             AND spOther.SuggestedSemester = spMine.SuggestedSemester
             AND spOther.CourseId <> spMine.CourseId
             AND spOther.IsCore = 1 AND spOther.IsActive = 1
         JOIN dbo.StudyPlan sp ON sp.StudyPlanId = spMine.StudyPlanId AND sp.IsActive = 1 AND sp.IsCurrent = 1
         JOIN dbo.CourseOffering oco ON oco.CourseId = spOther.CourseId
         JOIN dbo.TimetableVersion tv ON tv.VersionId = @versionId AND tv.SemesterId = oco.SemesterId
         JOIN dbo.CourseSection cs ON cs.OfferingId = oco.OfferingId AND cs.IsActive = 1 AND cs.SectionId <> @sectionId
         JOIN dbo.TimetableSlot ts ON ts.SectionId = cs.SectionId AND ts.IsActive = 1 AND ts.TimetableVersionId = @versionId
         JOIN dbo.Course oc ON oc.CourseId = spOther.CourseId
        WHERE spMine.CourseId = @courseId
          AND spMine.IsCore = 1 AND spMine.IsActive = 1
          AND ts.DayOfWeek = @dayOfWeek
          AND @startTime < ts.EndTime AND @endTime > ts.StartTime`,
      { ...timeParams, sectionId: P.int(sectionId), courseId: P.int(courseId) }
    );
    if (cohortHit.recordset[0]) conflicts.cohortClash = cohortHit.recordset[0];
  }

  return conflicts;
}

/**
 * Non-throwing dry-run of addSlot()'s hard-constraint checks, for the
 * assisted auto-placement solver (PRD §7) to test many day/time/room
 * candidates without committing any of them. Returns the same conflict
 * shape addSlot() would throw on, or `null` when the candidate is clean.
 */
export async function previewSlotConflicts({ sectionId, versionId, dayOfWeek, startTime, endTime, roomId }) {
  const section = await findSectionById(sectionId);
  if (!section) return { type: 'SECTION_NOT_FOUND' };

  let room = null;
  if (roomId) {
    room = await findRoomForBooking(roomId);
    try {
      assertRoomSuitable(section, room, roomId);
    } catch (err) {
      return err.details ?? { type: 'ROOM_NOT_SUITABLE' };
    }
  }
  const slotCampusId = room?.CampusId ?? section.CampusId ?? null;

  const conflicts = await findSlotConflicts({
    sectionId, versionId, dayOfWeek, startTime, endTime, roomId, slotCampusId, courseId: section.CourseId,
  });
  const firstKey = Object.keys(conflicts)[0];
  return firstKey ? { type: firstKey.toUpperCase(), ...conflicts[firstKey] } : null;
}

export async function addSlot({ sectionId, versionId, dayOfWeek, startTime, endTime, roomId }, actor) {
  // PRD Phase 7 §7 hard constraints - all six block the save:
  //  1/2. room + lecturer double-booking, 5. availability block, 6. campus
  //  travel gap (findSlotConflicts); 3. room capacity, 4. room type mismatch
  //  (assertRoomSuitable). Section existence is validated by the service.
  const section = await findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);

  let room = null;
  if (roomId) {
    room = await findRoomForBooking(roomId);
    assertRoomSuitable(section, room, roomId);
  }
  // Where the lecturer will physically be for this slot: the room's campus,
  // falling back to the section's offering campus for room-less slots.
  const slotCampusId = room?.CampusId ?? section.CampusId ?? null;

  const conflicts = await findSlotConflicts({
    sectionId, versionId, dayOfWeek, startTime, endTime, roomId, slotCampusId, courseId: section.CourseId,
  });

  if (conflicts.room) {
    const rc = conflicts.room;
    throw AppError.conflict(
      `Room is already booked by ${rc.CourseCode} - ${rc.CourseName} (section ${rc.SectionCode}) ` +
        `on day ${rc.DayOfWeek} from ${rc.StartTime} to ${rc.EndTime}`,
      {
        type: 'ROOM_DOUBLE_BOOKING',
        roomId,
        conflictingSlotId: rc.SlotId,
        conflictingSectionId: rc.SectionId,
        conflictingSectionCode: rc.SectionCode,
        courseCode: rc.CourseCode,
        courseName: rc.CourseName,
        dayOfWeek: rc.DayOfWeek,
        startTime: rc.StartTime,
        endTime: rc.EndTime,
      }
    );
  }

  if (conflicts.lecturer) {
    const lc = conflicts.lecturer;
    throw AppError.conflict(
      `Lecturer ${lc.LecturerName} is already teaching ${lc.CourseCode} - ${lc.CourseName} ` +
        `(section ${lc.SectionCode}) on day ${lc.DayOfWeek} from ${lc.StartTime} to ${lc.EndTime}`,
      {
        type: 'LECTURER_DOUBLE_BOOKING',
        lecturerStaffId: lc.LecturerStaffId,
        conflictingSlotId: lc.SlotId,
        conflictingSectionId: lc.SectionId,
        conflictingSectionCode: lc.SectionCode,
        courseCode: lc.CourseCode,
        courseName: lc.CourseName,
        dayOfWeek: lc.DayOfWeek,
        startTime: lc.StartTime,
        endTime: lc.EndTime,
      }
    );
  }

  if (conflicts.availability) {
    const av = conflicts.availability;
    throw AppError.conflict(
      `Lecturer ${av.LecturerName} is unavailable on day ${av.DayOfWeek} ` +
        `from ${av.StartTime} to ${av.EndTime}` +
        (av.Reason ? ` (${av.Reason})` : ''),
      {
        type: 'LECTURER_AVAILABILITY_BLOCK',
        lecturerStaffId: av.LecturerStaffId,
        availabilityId: av.AvailabilityId,
        dayOfWeek: av.DayOfWeek,
        blockStartTime: av.StartTime,
        blockEndTime: av.EndTime,
        reason: av.Reason ?? null,
      }
    );
  }

  if (conflicts.travelGap) {
    const tg = conflicts.travelGap;
    throw AppError.conflict(
      `Lecturer ${tg.LecturerName} teaches ${tg.CourseCode} - ${tg.CourseName} ` +
        `(section ${tg.SectionCode}) on another campus from ${tg.StartTime} to ${tg.EndTime}; ` +
        `only ${tg.GapMinutes} minutes remain between the two slots, below the ` +
        `${tg.minGapMinutes}-minute campus travel minimum`,
      {
        type: 'CAMPUS_TRAVEL_GAP',
        lecturerStaffId: tg.LecturerStaffId,
        conflictingSlotId: tg.SlotId,
        conflictingSectionId: tg.SectionId,
        conflictingSectionCode: tg.SectionCode,
        courseCode: tg.CourseCode,
        courseName: tg.CourseName,
        otherCampusId: tg.OtherCampusId,
        dayOfWeek: tg.DayOfWeek,
        startTime: tg.StartTime,
        endTime: tg.EndTime,
        gapMinutes: tg.GapMinutes,
        minGapMinutes: tg.minGapMinutes,
      }
    );
  }

  if (conflicts.cohortClash) {
    const cc = conflicts.cohortClash;
    throw AppError.conflict(
      `This course and ${cc.CourseCode} - ${cc.CourseName} (section ${cc.SectionCode}) are both core ` +
        `courses at term ${cc.SuggestedSemester} of study plan "${cc.PlanName}"; scheduling them on day ` +
        `${cc.DayOfWeek} from ${cc.StartTime} to ${cc.EndTime} would make the plan impossible for any ` +
        `student following it concurrently`,
      {
        type: 'COHORT_CORE_CLASH',
        studyPlanId: cc.StudyPlanId,
        suggestedSemester: cc.SuggestedSemester,
        conflictingSlotId: cc.SlotId,
        conflictingSectionId: cc.SectionId,
        conflictingSectionCode: cc.SectionCode,
        courseCode: cc.CourseCode,
        courseName: cc.CourseName,
        dayOfWeek: cc.DayOfWeek,
        startTime: cc.StartTime,
        endTime: cc.EndTime,
      }
    );
  }

  const r = await query(
    `INSERT INTO dbo.TimetableSlot (SectionId, TimetableVersionId, DayOfWeek, StartTime, EndTime, RoomId, CreatedBy)
     OUTPUT INSERTED.SlotId
     VALUES (@sectionId, @versionId, @dayOfWeek, @startTime, @endTime, @roomId, @actor)`,
    {
      sectionId: P.int(sectionId),
      versionId: P.int(versionId),
      dayOfWeek: P.int(dayOfWeek),
      startTime: P.time(startTime),
      endTime: P.time(endTime),
      roomId: P.int(roomId),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].SlotId;
}

/**
 * Candidate rooms for auto-placement: suitable for the section's type/size,
 * on its campus (when set), ordered by capacity ascending — the cheapest
 * "least-waste" soft-constraint heuristic (smallest room that still fits).
 */
async function findCandidateRooms(section) {
  const roomType = section.SectionType === 'Lab' ? 'Lab' : null;
  const r = await query(
    `SELECT TOP 15 r.RoomId, r.RoomCode, r.RoomName, r.RoomType, r.Capacity, b.CampusId
       FROM dbo.Room r
       JOIN dbo.Building b ON b.BuildingId = r.BuildingId
      WHERE r.IsActive = 1 AND r.IsBookable = 1
        AND r.Capacity >= @minCapacity
        AND (@roomType IS NULL OR r.RoomType = @roomType)
        AND (@campusId IS NULL OR b.CampusId = @campusId)
      ORDER BY r.Capacity ASC, r.RoomCode ASC`,
    {
      minCapacity: P.int(section.MaxCapacity),
      roomType: roomType ? nv20(roomType) : { type: sql.NVarChar(20), value: null },
      campusId: P.int(section.CampusId),
    }
  );
  return r.recordset;
}

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Greedy meeting-pattern candidates, most conventional first (PRD §7 "assisted auto-placement"). */
function dayPatternCandidates(creditHours, sectionType) {
  if (sectionType === 'Lab') {
    const duration = Math.min(180, Math.max(100, Math.round((creditHours * 50) / 30) * 30));
    return [[1], [3], [5], [2], [4]].map((days) => ({ days, duration }));
  }
  const meetings = creditHours >= 3 ? 3 : creditHours === 2 ? 2 : 1;
  const duration = 50 + Math.round((Math.max(0, creditHours - meetings) * 50) / meetings);
  const daySets = {
    1: [[1], [3], [5], [2], [4]],
    2: [[1, 3], [3, 5], [1, 5], [2, 4]],
    3: [[1, 3, 5], [2, 4, 6]],
  }[meetings];
  return daySets.map((days) => ({ days, duration }));
}

const AUTO_PLACE_START_TIMES = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'];

/**
 * Assisted auto-placement (PRD Phase 7 §7): greedy + constraint-checking —
 * tries conventional day-patterns/times/rooms in priority order, previews
 * every hard constraint for a full candidate (all days at once) before
 * committing any slot, and stops at the first fully-clean candidate. The
 * officer reviews/adjusts the result afterward (never auto-publishes).
 * @returns {Promise<{placed:boolean, slotIds:number[], room?:object, days?:number[], startTime?:string, endTime?:string, attempts:number, reason?:string}>}
 */
export async function autoPlaceSection(sectionId, versionId, actor) {
  const section = await findSectionById(sectionId);
  if (!section) throw AppError.notFound('CourseSection', sectionId);

  const rooms = section.SectionType === 'Online' ? [null] : await findCandidateRooms(section);
  if (rooms.length === 0) {
    return { placed: false, slotIds: [], attempts: 0, reason: 'No suitable room exists for this section\'s type/capacity/campus' };
  }

  const patterns = dayPatternCandidates(Number(section.CreditHours) || 1, section.SectionType);
  let attempts = 0;

  for (const { days, duration } of patterns) {
    for (const startTime of AUTO_PLACE_START_TIMES) {
      const endTime = addMinutes(startTime, duration);
      for (const room of rooms) {
        attempts += 1;
        const roomId = room?.RoomId ?? null;
        // eslint-disable-next-line no-await-in-loop
        const dayConflicts = await Promise.all(
          days.map((dayOfWeek) => previewSlotConflicts({ sectionId, versionId, dayOfWeek, startTime, endTime, roomId }))
        );
        if (dayConflicts.every((c) => c === null)) {
          const slotIds = [];
          // eslint-disable-next-line no-await-in-loop
          for (const dayOfWeek of days) {
            // eslint-disable-next-line no-await-in-loop
            slotIds.push(await addSlot({ sectionId, versionId, dayOfWeek, startTime, endTime, roomId }, actor));
          }
          return { placed: true, slotIds, room: room ?? null, days, startTime, endTime, attempts };
        }
      }
    }
  }

  return { placed: false, slotIds: [], attempts, reason: 'No conflict-free day/time/room combination found among conventional patterns — try a manual placement or free up the lecturer\'s availability' };
}

export async function getSectionSlots(sectionId) {
  const r = await query(
    `SELECT SlotId, DayOfWeek, CONVERT(VARCHAR(5), StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), EndTime, 108) AS EndTime, RoomId
       FROM dbo.TimetableSlot
      WHERE SectionId = @sectionId AND IsActive = 1
      ORDER BY DayOfWeek, StartTime`,
    { sectionId: P.int(sectionId) }
  );
  return r.recordset;
}

/* ========================================================================= */
/* LECTURER ASSIGNMENT & TEACHING LOAD (WP-3.3)                              */
/* ========================================================================= */

export async function findStaffById(staffId) {
  const r = await query(
    `SELECT StaffId, StaffNumber, FullName, Email, DepartmentId, IsLecturer, IsActive
       FROM dbo.StaffMember
      WHERE StaffId = @staffId AND IsActive = 1`,
    { staffId: P.int(staffId) }
  );
  return r.recordset[0] ?? null;
}

/** Active lecturer assignments for a section, with staff display info. */
export async function getSectionLecturers(sectionId) {
  const r = await query(
    `SELECT l.LecturerId, l.StaffId, l.Role, l.IsPrimary,
            sm.StaffNumber, sm.FullName, sm.Email
       FROM dbo.Lecturer l
       JOIN dbo.StaffMember sm ON sm.StaffId = l.StaffId
      WHERE l.SectionId = @sectionId AND l.IsActive = 1
      ORDER BY l.IsPrimary DESC, sm.FullName`,
    { sectionId: P.int(sectionId) }
  );
  return r.recordset;
}

/**
 * Assign a staff member to a section (dbo.Lecturer). Reactivates a
 * previously-removed (soft-deleted) assignment rather than violating the
 * UQ_Lecturer(SectionId, StaffId) constraint with a second insert. The first
 * active lecturer on a section is marked Primary; subsequent ones Secondary.
 * @throws {AppError} 409 if already actively assigned.
 */
export async function assignLecturer(sectionId, staffId, actor) {
  const existing = await query(
    `SELECT LecturerId, IsActive FROM dbo.Lecturer WHERE SectionId = @sectionId AND StaffId = @staffId`,
    { sectionId: P.int(sectionId), staffId: P.int(staffId) }
  );
  const row = existing.recordset[0];

  if (row?.IsActive) {
    throw AppError.conflict('This staff member is already assigned to this section', {
      type: 'LECTURER_ALREADY_ASSIGNED',
      sectionId,
      staffId,
    });
  }

  if (row) {
    await query(
      `UPDATE dbo.Lecturer SET IsActive = 1, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
        WHERE LecturerId = @id`,
      { id: P.int(row.LecturerId), actor: nv100(actor) }
    );
    return row.LecturerId;
  }

  const primaryCheck = await query(
    `SELECT COUNT(*) AS Cnt FROM dbo.Lecturer WHERE SectionId = @sectionId AND IsActive = 1 AND IsPrimary = 1`,
    { sectionId: P.int(sectionId) }
  );
  const isPrimary = primaryCheck.recordset[0].Cnt === 0;

  const r = await query(
    `INSERT INTO dbo.Lecturer (SectionId, StaffId, Role, IsPrimary, CreatedBy)
     OUTPUT INSERTED.LecturerId
     VALUES (@sectionId, @staffId, @role, @isPrimary, @actor)`,
    {
      sectionId: P.int(sectionId),
      staffId: P.int(staffId),
      role: nv20(isPrimary ? 'Primary' : 'Secondary'),
      isPrimary: { type: sql.Bit, value: isPrimary ? 1 : 0 },
      actor: nv100(actor),
    }
  );
  return r.recordset[0].LecturerId;
}

/** Soft-remove a staff member's assignment to a section. @returns {Promise<boolean>} whether a row was affected. */
export async function removeLecturer(sectionId, staffId, actor) {
  const r = await query(
    `UPDATE dbo.Lecturer SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE SectionId = @sectionId AND StaffId = @staffId AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { sectionId: P.int(sectionId), staffId: P.int(staffId), actor: nv100(actor) }
  );
  return r.recordset[0].Affected > 0;
}

/* ------------------- Lecturer availability blocks (PRD §6/§7) ------------------- */

/** Active availability (unavailability) blocks for a staff member. */
export async function listStaffAvailability(staffId) {
  const r = await query(
    `SELECT la.AvailabilityId, la.StaffId, la.SemesterId, la.DayOfWeek,
            CONVERT(VARCHAR(5), la.StartTime, 108) AS StartTime,
            CONVERT(VARCHAR(5), la.EndTime, 108) AS EndTime,
            la.Reason, la.CreatedDate
       FROM dbo.LecturerAvailability la
      WHERE la.StaffId = @staffId AND la.IsActive = 1
      ORDER BY la.DayOfWeek, la.StartTime`,
    { staffId: P.int(staffId) }
  );
  return r.recordset;
}

export async function addStaffAvailability({ staffId, semesterId, dayOfWeek, startTime, endTime, reason }, actor) {
  const r = await query(
    `INSERT INTO dbo.LecturerAvailability (StaffId, SemesterId, DayOfWeek, StartTime, EndTime, Reason, CreatedBy)
     OUTPUT INSERTED.AvailabilityId
     VALUES (@staffId, @semesterId, @dayOfWeek, @startTime, @endTime, @reason, @actor)`,
    {
      staffId: P.int(staffId),
      semesterId: P.int(semesterId),
      dayOfWeek: P.int(dayOfWeek),
      startTime: P.time(startTime),
      endTime: P.time(endTime),
      reason: P.str(200)(reason),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].AvailabilityId;
}

/** Soft-remove an availability block. @returns {Promise<boolean>} whether a row was affected. */
export async function removeStaffAvailability(staffId, availabilityId, actor) {
  const r = await query(
    `UPDATE dbo.LecturerAvailability SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE AvailabilityId = @availabilityId AND StaffId = @staffId AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { availabilityId: P.int(availabilityId), staffId: P.int(staffId), actor: nv100(actor) }
  );
  return r.recordset[0].Affected > 0;
}

export async function getTeachingLoad(staffId, semesterId) {
  const r = await query(
    `SELECT tlr.LoadId, tlr.StaffId, sm.StaffNumber, sm.FullName, tlr.SemesterId,
            tlr.TotalSections, tlr.TotalCreditHours, tlr.TotalContactHours, tlr.Status,
            tlr.ModifiedDate, tlr.CreatedDate
       FROM dbo.TeachingLoadRecord tlr
       JOIN dbo.StaffMember sm ON sm.StaffId = tlr.StaffId
      WHERE tlr.StaffId = @staffId AND tlr.SemesterId = @semesterId AND tlr.IsActive = 1`,
    { staffId: P.int(staffId), semesterId: P.int(semesterId) }
  );
  return r.recordset[0] ?? null;
}

/** Full teaching-load report for a semester (all staff with a computed load record). */
export async function getLoadReport(semesterId) {
  const r = await query(
    `SELECT tlr.LoadId, tlr.StaffId, sm.StaffNumber, sm.FullName, tlr.SemesterId,
            tlr.TotalSections, tlr.TotalCreditHours, tlr.TotalContactHours, tlr.Status,
            tlr.ModifiedDate
       FROM dbo.TeachingLoadRecord tlr
       JOIN dbo.StaffMember sm ON sm.StaffId = tlr.StaffId
      WHERE tlr.SemesterId = @semesterId AND tlr.IsActive = 1
      ORDER BY tlr.Status DESC, sm.FullName`,
    { semesterId: P.int(semesterId) }
  );
  return r.recordset;
}

/**
 * Recompute a staff member's aggregated teaching load for a semester from
 * their live dbo.Lecturer assignments, classify Status against the
 * load.standardCredits / load.maxOverloadCredits SystemPolicy thresholds
 * (mirrors the read pattern assessment.repository.getPolicies /
 * grading.service.evaluateAcademicStanding use for standing.* keys), and
 * upsert dbo.TeachingLoadRecord.
 * @returns {Promise<object>} the refreshed TeachingLoadRecord (joined with staff info)
 */
export async function recalcTeachingLoad(staffId, semesterId, actor) {
  const agg = await query(
    `SELECT COUNT(DISTINCT cs.SectionId) AS TotalSections,
            ISNULL(SUM(c.CreditHours), 0) AS TotalCreditHours
       FROM dbo.Lecturer l
       JOIN dbo.CourseSection cs ON cs.SectionId = l.SectionId AND cs.IsActive = 1
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId AND co.IsActive = 1
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      WHERE l.StaffId = @staffId AND l.IsActive = 1 AND co.SemesterId = @semesterId`,
    { staffId: P.int(staffId), semesterId: P.int(semesterId) }
  );
  const { TotalSections, TotalCreditHours } = agg.recordset[0];

  const contact = await query(
    `SELECT ISNULL(SUM(DATEDIFF(MINUTE, ts.StartTime, ts.EndTime)), 0) AS Minutes
       FROM dbo.Lecturer l
       JOIN dbo.CourseSection cs ON cs.SectionId = l.SectionId AND cs.IsActive = 1
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId AND co.IsActive = 1
       JOIN dbo.TimetableSlot ts ON ts.SectionId = cs.SectionId AND ts.IsActive = 1
      WHERE l.StaffId = @staffId AND l.IsActive = 1 AND co.SemesterId = @semesterId`,
    { staffId: P.int(staffId), semesterId: P.int(semesterId) }
  );
  const totalContactHours = Math.round((contact.recordset[0].Minutes ?? 0) / 60);

  const policies = await getPolicyMap(['load.standardCredits', 'load.maxOverloadCredits']);
  const standard = Number(policies['load.standardCredits'] ?? 15);
  const maxOverload = Number(policies['load.maxOverloadCredits'] ?? 21);

  let status;
  if (TotalCreditHours < standard) status = 'Underload';
  else if (TotalCreditHours <= maxOverload) status = 'Normal';
  else status = 'Overload';

  await query(
    `MERGE dbo.TeachingLoadRecord AS tgt
     USING (SELECT @staffId AS StaffId, @semesterId AS SemesterId) AS src
        ON tgt.StaffId = src.StaffId AND tgt.SemesterId = src.SemesterId
      WHEN MATCHED THEN
        UPDATE SET TotalSections = @sections, TotalCreditHours = @credits,
                   TotalContactHours = @contact, Status = @status,
                   ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHEN NOT MATCHED THEN
        INSERT (StaffId, SemesterId, TotalSections, TotalCreditHours, TotalContactHours, Status, CreatedBy)
        VALUES (@staffId, @semesterId, @sections, @credits, @contact, @status, @actor);`,
    {
      staffId: P.int(staffId),
      semesterId: P.int(semesterId),
      sections: P.int(TotalSections),
      credits: P.int(TotalCreditHours),
      contact: P.int(totalContactHours),
      status: nv20(status),
      actor: nv100(actor),
    }
  );

  return getTeachingLoad(staffId, semesterId);
}

/* ========================================================================= */
/* CATALOG & SCHEDULE                                                        */
/* ========================================================================= */

/**
 * Section catalog for a semester with live seats and slot summaries.
 * @param {object} args
 * @param {number[]|null} [args.effectiveCampusIds] - row-level security scope from
 *   `shared/rbac/campusScope.js#getEffectiveCampusIds(req.user)`; `null` = unscoped.
 *   ANDed on top of the optional `campusId` UX filter, not a substitute for it.
 */
export async function listCatalog({ semesterId, campusId, search, page, size, offset, effectiveCampusIds = null }) {
  const clauses = ['co.SemesterId = @semesterId', 'co.IsActive = 1', 'cs.IsActive = 1'];
  const params = { semesterId: P.int(semesterId) };
  if (campusId) { clauses.push('co.CampusId = @campusId'); params.campusId = P.int(campusId); }
  if (search) {
    clauses.push('(c.CourseCode LIKE @search OR c.CourseName LIKE @search)');
    params.search = P.str(200)(`%${search}%`);
  }
  const scopeClause = campusInClause(effectiveCampusIds, params, { column: 'co.CampusId' });
  if (scopeClause) clauses.push(scopeClause);

  const baseFrom = `
    FROM dbo.CourseSection cs
    JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
    JOIN dbo.Course c ON c.CourseId = co.CourseId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT cs.SectionId, cs.SectionCode, cs.SectionType, cs.MaxCapacity, cs.EnrolledCount,
              (cs.MaxCapacity - cs.EnrolledCount) AS SeatsLeft,
              co.OfferingId, co.IsOpen, c.CourseId, c.CourseCode, c.CourseName, c.CreditHours,
              slots.SlotSummary, lect.LecturerNames
         ${baseFrom}
        OUTER APPLY (
          SELECT STRING_AGG(
                   CONCAT(ts.DayOfWeek, N' ', CONVERT(VARCHAR(5), ts.StartTime, 108), N'-',
                          CONVERT(VARCHAR(5), ts.EndTime, 108)), N'; ')
                 WITHIN GROUP (ORDER BY ts.DayOfWeek, ts.StartTime) AS SlotSummary
            FROM dbo.TimetableSlot ts
           WHERE ts.SectionId = cs.SectionId AND ts.IsActive = 1
        ) slots
        OUTER APPLY (
          SELECT STRING_AGG(sm.FullName, N', ') WITHIN GROUP (ORDER BY l.IsPrimary DESC, sm.FullName) AS LecturerNames
            FROM dbo.Lecturer l
            JOIN dbo.StaffMember sm ON sm.StaffId = l.StaffId
           WHERE l.SectionId = cs.SectionId AND l.IsActive = 1
        ) lect
        ${where}
        ORDER BY c.CourseCode, cs.SectionCode
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/** A student's enrollments for a semester (schedule view). */
export async function getStudentSchedule(studentId, semesterId) {
  const r = await query(
    `SELECT e.EnrollmentId, e.Status, e.EnrollmentDate, e.FinalGrade,
            cs.SectionId, cs.SectionCode, c.CourseId, c.CourseCode, c.CourseName, c.CreditHours,
            slots.SlotSummary
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.CourseSection cs ON cs.SectionId = e.CourseSectionId
       JOIN dbo.CourseOffering co ON co.OfferingId = cs.OfferingId
       JOIN dbo.Course c ON c.CourseId = co.CourseId
      OUTER APPLY (
        SELECT STRING_AGG(
                 CONCAT(ts.DayOfWeek, N' ', CONVERT(VARCHAR(5), ts.StartTime, 108), N'-',
                        CONVERT(VARCHAR(5), ts.EndTime, 108)), N'; ')
               WITHIN GROUP (ORDER BY ts.DayOfWeek, ts.StartTime) AS SlotSummary
          FROM dbo.TimetableSlot ts
         WHERE ts.SectionId = cs.SectionId AND ts.IsActive = 1
      ) slots
      WHERE e.StudentId = @studentId AND e.SemesterId = @semesterId AND e.IsActive = 1
      ORDER BY c.CourseCode`,
    { studentId: P.int(studentId), semesterId: P.int(semesterId) }
  );
  return r.recordset;
}

/* ========================================================================= */
/* ENROLL / DROP (stored-procedure hot paths)                                */
/* ========================================================================= */

/**
 * @returns {Promise<number>} EnrollmentId
 * @throws mssql RequestError whose message starts with REG-E-xxx
 */
export async function enroll(studentId, sectionId, actor) {
  const result = await execute(
    'usp_Registration_EnrollStudent',
    {
      StudentId: { type: sql.Int, value: studentId },
      SectionId: { type: sql.Int, value: sectionId },
      Actor: { type: sql.NVarChar(100), value: actor },
    },
    { EnrollmentId: sql.Int }
  );
  return result.output.EnrollmentId;
}

/**
 * @returns {Promise<'Dropped'|'Withdrawn'>}
 */
export async function drop(studentId, sectionId, actor) {
  const result = await execute(
    'usp_Registration_DropCourse',
    {
      StudentId: { type: sql.Int, value: studentId },
      SectionId: { type: sql.Int, value: sectionId },
      Actor: { type: sql.NVarChar(100), value: actor },
    },
    { Outcome: sql.NVarChar(20) }
  );
  return result.output.Outcome;
}

/**
 * Enrollments admitted on an in-progress prerequisite (W6-7) whose reliance
 * has since turned out to be misplaced — the prerequisite was graded and
 * failed. Each one is a genuine auto-drop candidate for
 * inProgressPrerequisiteAutoDrop.job.js.
 *
 * Naturally idempotent: once dropped, Status leaves 'Enrolled' and the row
 * stops matching this query on the next run — no separate throttle column
 * needed (unlike the attendance jobs, which reminded/digested for state that
 * doesn't change on its own).
 * @returns {Promise<Array<{EnrollmentId:number, StudentId:number, StudentEmail:string,
 *   StudentUserId:number|null, StudentPhone:string, CourseSectionId:number,
 *   DownstreamCourseCode:string, DownstreamCourseName:string,
 *   PrereqCourseCode:string, PrereqFinalGrade:string}>>}
 */
export async function getConcurrentPrerequisiteFailures() {
  const r = await query(
    `SELECT e.EnrollmentId, e.StudentId, st.Email AS StudentEmail, st.UserId AS StudentUserId,
            st.Phone AS StudentPhone, e.CourseSectionId,
            dc.CourseCode AS DownstreamCourseCode, dc.CourseName AS DownstreamCourseName,
            pc.CourseCode AS PrereqCourseCode, pe.FinalGrade AS PrereqFinalGrade
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.Student st ON st.StudentId = e.StudentId AND st.IsActive = 1
       JOIN dbo.CourseSection dcs ON dcs.SectionId = e.CourseSectionId
       JOIN dbo.CourseOffering dco ON dco.OfferingId = dcs.OfferingId
       JOIN dbo.Course dc ON dc.CourseId = dco.CourseId
       JOIN dbo.Course pc ON pc.CourseId = e.PrerequisiteOverrideCourseId
       JOIN dbo.StudentCourseEnrollment pe
            ON pe.StudentId = e.StudentId AND pe.IsActive = 1 AND pe.IsPassed = 0
       JOIN dbo.CourseSection pcs ON pcs.SectionId = pe.CourseSectionId
       JOIN dbo.CourseOffering pco ON pco.OfferingId = pcs.OfferingId AND pco.CourseId = e.PrerequisiteOverrideCourseId
      WHERE e.Status = N'Enrolled' AND e.IsActive = 1
        AND e.PrerequisiteOverrideCourseId IS NOT NULL`
  );
  return r.recordset;
}

export async function findStudentEmail(studentId) {
  const r = await query(`SELECT Email FROM dbo.Student WHERE StudentId = @id`, { id: P.int(studentId) });
  return r.recordset[0]?.Email ?? null;
}

/**
 * Every student enrolled in, and every lecturer assigned to, any section
 * scheduled under a given TimetableVersion (matched by SemesterId, and by
 * CampusId when the version is campus-scoped rather than institution-wide) —
 * the audience for a timetable-publish notification (PRD TTB-A-02).
 */
export async function getTimetableVersionRecipients(versionId) {
  const version = await query(
    `SELECT SemesterId, CampusId FROM dbo.TimetableVersion WHERE VersionId = @id`,
    { id: P.int(versionId) }
  );
  const v = version.recordset[0];
  if (!v) return { students: [], staff: [] };

  const students = await query(
    `SELECT DISTINCT st.StudentId, st.Email, st.FullName
       FROM dbo.StudentCourseEnrollment e
       JOIN dbo.Student st ON st.StudentId = e.StudentId AND st.IsActive = 1
       JOIN dbo.CourseSection sec ON sec.SectionId = e.CourseSectionId AND sec.IsActive = 1
       JOIN dbo.CourseOffering co ON co.OfferingId = sec.OfferingId AND co.IsActive = 1
      WHERE e.Status = N'Enrolled' AND e.IsActive = 1
        AND co.SemesterId = @semesterId
        AND (@campusId IS NULL OR co.CampusId = @campusId)
        AND st.Email IS NOT NULL`,
    { semesterId: P.int(v.SemesterId), campusId: P.int(v.CampusId) }
  );

  const staff = await query(
    `SELECT DISTINCT sm.StaffId, sm.Email, sm.FullName
       FROM dbo.Lecturer l
       JOIN dbo.StaffMember sm ON sm.StaffId = l.StaffId AND sm.IsActive = 1
       JOIN dbo.CourseSection sec ON sec.SectionId = l.SectionId AND sec.IsActive = 1
       JOIN dbo.CourseOffering co ON co.OfferingId = sec.OfferingId AND co.IsActive = 1
      WHERE l.IsActive = 1
        AND co.SemesterId = @semesterId
        AND (@campusId IS NULL OR co.CampusId = @campusId)
        AND sm.Email IS NOT NULL`,
    { semesterId: P.int(v.SemesterId), campusId: P.int(v.CampusId) }
  );

  return { students: students.recordset, staff: staff.recordset };
}

/** Resolve a student's id from their portal user account (self-service). */
export async function findStudentIdByUserId(userId) {
  const r = await query(
    `SELECT StudentId FROM dbo.Student WHERE UserId = @userId AND IsActive = 1`,
    { userId: P.int(userId) }
  );
  return r.recordset[0]?.StudentId ?? null;
}

export default {
  findStudentEmail,
  getTimetableVersionRecipients,
  findOffering,
  createOffering,
  findOfferingById,
  setOfferingOpen,
  createSection,
  findSectionById,
  updateSectionCapacity,
  getWorkingTimetableVersion,
  listTimetableVersions,
  publishTimetableVersion,
  addSlot,
  previewSlotConflicts,
  autoPlaceSection,
  getSectionSlots,
  findStaffById,
  findRoomForBooking,
  getSectionLecturers,
  assignLecturer,
  removeLecturer,
  listStaffAvailability,
  addStaffAvailability,
  removeStaffAvailability,
  getTeachingLoad,
  getLoadReport,
  recalcTeachingLoad,
  listCatalog,
  getStudentSchedule,
  enroll,
  drop,
  findStudentIdByUserId,
  getConcurrentPrerequisiteFailures,
};
