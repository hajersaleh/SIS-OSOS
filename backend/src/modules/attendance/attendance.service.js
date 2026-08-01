/**
 * @file modules/attendance/attendance.service.js
 * @description Business logic for the Attendance module. Orchestrates the repository,
 * QR token lifecycle, warning policy, notifications, and audit. Contains no SQL and no
 * HTTP concerns.
 */

import repo from './attendance.repository.js';
import qr from './attendance.qr.js';
import { notify } from './attendance.notify.js';
import { AppError, ErrorCodes } from '../../shared/errors.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { assertStudentActive } from '../../shared/student-status-guard.js';
import { query, sql } from '../../infra/db.js';
// WP-4.3 Policy Scope-Cascade Resolver (Program override > Campus override >
// global SystemPolicy > caller fallback). Read-only import; no circular
// dependency (system-config.service.js only imports repo/errors/audit/upload).
import { resolvePolicies } from '../../services/system-config.service.js';
import { MAX_SESSION_MINUTES } from './attendance.schemas.js';

const MODULE = 'Attendance';

/**
 * Minutes-since-midnight for a TIME value that may arrive either as a request-body
 * string ("HH:mm"/"HH:mm:ss") or as the raw value the mssql driver returns for a
 * SQL `time` column (a Date anchored at 1970-01-01, in UTC).
 */
function timeToMinutes(t) {
  if (t instanceof Date) return t.getUTCHours() * 60 + t.getUTCMinutes();
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
}

/**
 * Warning thresholds expressed as attendance-percent floors (SectionAttendance brief):
 *   attendance% < L1 → level 1, < L2 → level 2, < L3 → level 3 (most severe).
 * Defaults are overridable via dbo.SystemPolicy rows (seeded in
 * Database/Seeds/20_AttendancePolicyDefaults.sql) and per-Program/Campus via
 * dbo.SystemPolicyOverride; failures fall back to these defaults.
 */
const DEFAULT_POLICY = Object.freeze({ level1: 85, level2: 75, level3: 65 });

/** SystemPolicy keys for the thresholds (same naming family as attendance.denial.appealDays). */
const POLICY_KEYS = Object.freeze({
  level1: 'attendance.warningLevel1Pct',
  level2: 'attendance.warningLevel2Pct',
  level3: 'attendance.warningLevel3Pct',
});

/** In-process cache for policy (short TTL, keyed by resolution scope);
 *  avoids a settings read per attendance write. */
const policyCache = new Map(); // scopeKey → { value, expires }
const POLICY_TTL_MS = 60_000;

/**
 * Load warning-threshold policy through the WP-4.3 scope cascade, cache-first,
 * with a safe fallback to defaults if the policy store is unreadable.
 * @param {{campusId?:number|null, programId?:number|null}} [scope]
 * @returns {Promise<{level1:number, level2:number, level3:number}>}
 */
async function getPolicy(scope = {}) {
  const scopeKey = `${scope.campusId ?? ''}|${scope.programId ?? ''}`;
  const hit = policyCache.get(scopeKey);
  if (hit && hit.expires > Date.now()) return hit.value;
  const policy = { ...DEFAULT_POLICY };
  try {
    const resolved = await resolvePolicies(Object.values(POLICY_KEYS), scope, {
      [POLICY_KEYS.level1]: DEFAULT_POLICY.level1,
      [POLICY_KEYS.level2]: DEFAULT_POLICY.level2,
      [POLICY_KEYS.level3]: DEFAULT_POLICY.level3,
    });
    for (const [level, key] of Object.entries(POLICY_KEYS)) {
      const num = Number(resolved[key]);
      if (Number.isFinite(num) && num > 0 && num <= 100) policy[level] = num;
    }
  } catch {
    // Policy store unreadable → defaults already in place.
  }
  policyCache.set(scopeKey, { value: policy, expires: Date.now() + POLICY_TTL_MS });
  return policy;
}

// Named export so the policy read-path is testable/inspectable without going
// through a full warning evaluation (getPolicy stays otherwise internal).
export { getPolicy as getWarningPolicy };

/**
 * WP-3.4 Attendance Denial Workflow — appeal-window length (days), read from the real
 * dbo.SystemPolicy table (see backend/src/assessment/services/grading.service.js's
 * repo.getPolicies() for the reference pattern this mirrors). Cache-first with a safe
 * fallback default so a missing/unreadable policy row never blocks the workflow.
 */
const DEFAULT_APPEAL_DAYS = 14;
let appealDaysCache = { value: null, expires: 0 };

/**
 * @returns {Promise<number>} number of days a student has to appeal a Confirmed denial
 */
async function getDenialAppealDays() {
  if (appealDaysCache.value !== null && appealDaysCache.expires > Date.now()) return appealDaysCache.value;
  let days = DEFAULT_APPEAL_DAYS;
  try {
    const result = await query(
      `SELECT PolicyValue FROM dbo.SystemPolicy
        WHERE PolicyKey = N'attendance.denial.appealDays' AND IsActive = 1`
    );
    const num = Number(result.recordset[0]?.PolicyValue);
    if (Number.isFinite(num) && num > 0) days = num;
  } catch {
    // SystemPolicy row not present / unreadable → default retained.
  }
  appealDaysCache = { value: days, expires: Date.now() + POLICY_TTL_MS };
  return days;
}

/**
 * Map an attendance percentage to a warning level (0 = none).
 * @param {number} pct
 * @param {{level1:number, level2:number, level3:number}} policy
 * @returns {number}
 */
function levelForPercent(pct, policy) {
  if (pct < policy.level3) return 3;
  if (pct < policy.level2) return 2;
  if (pct < policy.level1) return 1;
  return 0;
}

/**
 * Render a token to a PNG data URL for QR display. Uses the optional `qrcode` dependency;
 * if it is not installed the token is still returned and the client may render it.
 * @param {string} token
 * @returns {Promise<string|null>}
 */
async function tokenToDataUrl(token) {
  try {
    const { default: QRCode } = await import('qrcode');
    return QRCode.toDataURL(token, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
  } catch {
    return null;
  }
}

export class AttendanceService {
  // ==========================================================================
  // SESSIONS
  // ==========================================================================

  /**
   * Open a live attendance session: create it, mint the first QR token, and pre-create
   * Absent records for all enrolled students.
   * @param {number} sectionId
   * @param {object} sessionData - { sessionDate, startTime, endTime, sessionType, notes }
   * @param {{userId:string|number, username:string, userType?:string}} actor
   * @returns {Promise<object>} session with { qr: { token, dataUrl, expiresAt, stepSeconds } }
   */
  /**
   * Create the session row, mint its QR token, and seed Absent records for the
   * roster. Shared by openSession (one at a time, individually audited) and
   * generateRosterSessions (bulk, one summary audit row for the whole batch).
   * @param {number} sectionId
   * @param {object} sessionData
   * @param {string} createdBy
   * @returns {Promise<{session:object, token:string, expiresAt:Date, stepSeconds:number, seeded:number}>}
   */
  async #createSessionRow(sectionId, sessionData, createdBy) {
    const created = await repo.createSession({
      sectionId,
      sessionDate: sessionData.sessionDate,
      startTime: sessionData.startTime,
      endTime: sessionData.endTime,
      sessionType: sessionData.sessionType,
      notes: sessionData.notes ?? null,
      createdBy,
    });

    const { token, expiresAt, stepSeconds } = qr.generateToken(created.SessionId);
    await repo.updateSessionQR(created.SessionId, token, expiresAt, createdBy);

    const seeded = await repo.seedAbsentRecords(created.SessionId, sectionId, createdBy);

    return { session: created, token, expiresAt, stepSeconds, seeded };
  }

  async openSession(sectionId, sessionData, actor) {
    const { session, token, expiresAt, stepSeconds, seeded } =
      await this.#createSessionRow(sectionId, sessionData, actor.username);

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSession',
      entityId: session.SessionId,
      action: 'Create',
      module: MODULE,
      after: { sectionId, ...sessionData, seededRecords: seeded },
    });

    const dataUrl = await tokenToDataUrl(token);
    return {
      ...session,
      QRCode: token,
      QRExpiry: expiresAt,
      SeededRecords: seeded,
      qr: { token, dataUrl, expiresAt, stepSeconds },
    };
  }

  /**
   * Bulk-generate sessions for a section from its CURRENT PUBLISHED timetable,
   * over a date range, so staff no longer open every session by hand (W6-4).
   *
   * Each candidate date is the section's own regular class day-of-week; dates
   * that already have a session, or that fall inside an institution/campus
   * holiday range, are skipped rather than erroring, so re-running over an
   * overlapping range is safe. The generated SessionType mirrors the section's
   * own SectionType when it is Lecture/Lab/Tutorial (the three values the two
   * enums share) and falls back to 'Lecture' for Online/Hybrid sections, since
   * AttendanceSession has no equivalent type for those delivery modes.
   *
   * @param {number} sectionId
   * @param {string} dateFrom - ISO date
   * @param {string} dateTo - ISO date
   * @param {object} actor
   * @returns {Promise<{created:object[], skippedExisting:string[], skippedHoliday:string[], slotsFound:number}>}
   */
  async generateRosterSessions(sectionId, dateFrom, dateTo, actor) {
    if (dateFrom > dateTo) throw AppError.badRequest('dateFrom must not be after dateTo');

    const ctx = await repo.getSectionContext(sectionId);
    if (!ctx) throw AppError.notFound('CourseSection', sectionId);

    const slots = await repo.getPublishedSlotsForSection(sectionId, ctx.CampusId);
    if (slots.length === 0) {
      throw AppError.badRequest(
        'This section has no slots on a published, current timetable for its campus — nothing to generate a roster from'
      );
    }
    // DB DayOfWeek convention (see frontend/src/utils/timetable.js DAY_NAMES):
    // 1=Sunday..7=Saturday, i.e. JS Date#getDay() (0=Sunday) + 1.
    const slotsByDay = new Map();
    for (const s of slots) {
      if (!slotsByDay.has(s.DayOfWeek)) slotsByDay.set(s.DayOfWeek, []);
      slotsByDay.get(s.DayOfWeek).push(s);
    }

    const SESSION_TYPE_BY_SECTION_TYPE = { Lecture: 'Lecture', Lab: 'Lab', Tutorial: 'Tutorial' };
    const sessionType = SESSION_TYPE_BY_SECTION_TYPE[ctx.SectionType] ?? 'Lecture';

    const [existingDates, holidayRanges] = await Promise.all([
      repo.getExistingSessionDates(sectionId, dateFrom, dateTo),
      // Holiday lookup is best-effort: an unreadable calendar must not block
      // generation, it should just generate every matching day instead.
      repo.getHolidayRanges(ctx.SemesterId, ctx.CampusId, dateFrom, dateTo).catch(() => []),
    ]);
    const isHoliday = (iso) => holidayRanges.some((h) => iso >= h.EventDate && iso <= h.EndDate);

    const created = [];
    const skippedExisting = [];
    const skippedHoliday = [];

    for (let d = new Date(`${dateFrom}T00:00:00Z`); d <= new Date(`${dateTo}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10);
      const dbDayOfWeek = d.getUTCDay() + 1;
      const daySlots = slotsByDay.get(dbDayOfWeek);
      if (!daySlots) continue; // not one of this section's regular class days

      if (existingDates.has(iso)) {
        skippedExisting.push(iso);
        continue;
      }
      if (isHoliday(iso)) {
        skippedHoliday.push(iso);
        continue;
      }

      // A section can meet more than once on the same day (e.g. a split lab);
      // generate one session per slot.
      for (const slot of daySlots) {
        const { session, seeded } = await this.#createSessionRow(
          sectionId,
          { sessionDate: iso, startTime: slot.StartTime, endTime: slot.EndTime, sessionType, notes: null },
          actor.username
        );
        created.push({ sessionId: session.SessionId, sessionDate: iso, seededRecords: seeded });
      }
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSession',
      entityId: sectionId,
      action: 'Create',
      module: MODULE,
      after: {
        rosterGeneration: true,
        sectionId,
        dateFrom,
        dateTo,
        createdCount: created.length,
        skippedExistingCount: skippedExisting.length,
        skippedHolidayCount: skippedHoliday.length,
      },
    });

    return { created, skippedExisting, skippedHoliday, slotsFound: slots.length };
  }

  /**
   * Fetch a session or throw 404.
   * @param {number} sessionId
   * @returns {Promise<object>}
   */
  async getSession(sessionId) {
    const session = await repo.findSessionById(sessionId);
    if (!session) throw AppError.notFound('AttendanceSession', sessionId);
    return session;
  }

  /**
   * List a section's sessions in an optional date window.
   * @param {number} sectionId
   * @param {string|null} dateFrom
   * @param {string|null} dateTo
   * @returns {Promise<object[]>}
   */
  async listSessions(sectionId, dateFrom = null, dateTo = null) {
    return repo.findSessionsBySection(sectionId, dateFrom, dateTo);
  }

  /**
   * Update a session (rejected once posted).
   * @param {number} sessionId
   * @param {object} data
   * @param {object} actor
   * @returns {Promise<object>}
   */
  async updateSession(sessionId, data, actor) {
    const existing = await this.getSession(sessionId);
    if (existing.IsPosted) {
      throw new AppError(409, ErrorCodes.CONFLICT, 'A posted session can no longer be edited');
    }
    // A single-field time update (e.g. only startTime) can't be schema-validated
    // against the OTHER time in isolation — merge with the stored row first.
    // This is the check that would have rejected the SectionId-11 garbage rows
    // (a 13-hour session, and an end-before-start session) at write time.
    if (data.startTime || data.endTime) {
      const effectiveStart = timeToMinutes(data.startTime ?? existing.StartTime);
      const effectiveEnd = timeToMinutes(data.endTime ?? existing.EndTime);
      if (effectiveEnd <= effectiveStart) {
        throw AppError.badRequest('endTime must be after startTime');
      }
      if (effectiveEnd - effectiveStart > MAX_SESSION_MINUTES) {
        throw AppError.badRequest(`A session cannot be longer than ${MAX_SESSION_MINUTES / 60} hours`);
      }
    }
    const updated = await repo.updateSession(sessionId, data, actor.username);
    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSession',
      entityId: sessionId,
      action: 'Update',
      module: MODULE,
      before: existing,
      after: updated,
    });
    return updated;
  }

  /**
   * Rotate the QR token for a live session.
   * @param {number} sessionId
   * @param {object} actor
   * @returns {Promise<{token:string, dataUrl:string|null, expiresAt:Date, stepSeconds:number}>}
   */
  async refreshQRCode(sessionId, actor) {
    const session = await this.getSession(sessionId);
    if (session.IsPosted) {
      throw new AppError(409, ErrorCodes.CONFLICT, 'Cannot refresh QR for a posted session');
    }
    const { token, expiresAt, stepSeconds } = qr.generateToken(sessionId);
    await repo.updateSessionQR(sessionId, token, expiresAt, actor.username);
    const dataUrl = await tokenToDataUrl(token);
    return { token, dataUrl, expiresAt, stepSeconds };
  }

  /**
   * Attendance sheet for a session.
   * @param {number} sessionId
   * @returns {Promise<{session:object, records:object[]}>}
   */
  async getSessionRecords(sessionId) {
    const session = await this.getSession(sessionId);
    const records = await repo.findRecordsBySession(sessionId);
    return { session, records };
  }

  // ==========================================================================
  // MARKING
  // ==========================================================================

  /**
   * Record a student's presence from a scanned rotating QR token (student self-service).
   * @param {string} qrToken - opaque token embedding the sessionId
   * @param {number} studentId
   * @returns {Promise<{status:string, sessionId:number}>}
   */
  async markPresentByQR(qrToken, studentId) {
    const verdict = qr.verifyToken(qrToken);
    if (!verdict.valid) {
      // Rejections are logged for abuse analytics (ATT-B-03).
      await emitAudit({
        entityType: 'AttendanceRecord',
        action: 'Update',
        module: MODULE,
        after: { qrRejected: true, reason: verdict.reason, studentId },
      });
      throw new AppError(422, ErrorCodes.UNPROCESSABLE, 'QR code is invalid or has expired');
    }

    const sessionId = Number(verdict.sessionId);
    const session = await repo.findSessionById(sessionId);
    if (!session) throw AppError.notFound('AttendanceSession', sessionId);
    if (session.IsPosted) {
      throw new AppError(409, ErrorCodes.CONFLICT, 'This session is closed for check-in');
    }

    const enrollment = await repo.findActiveEnrollment(studentId, session.SectionId);
    if (!enrollment) {
      throw AppError.forbidden('You are not enrolled in this section');
    }

    const existing = await repo.findRecord(sessionId, studentId);
    // Idempotent: an already-present student re-scanning is a no-op success.
    if (existing && existing.Status === 'Present') {
      return { status: 'Present', sessionId, alreadyMarked: true };
    }

    await repo.upsertRecord({
      sessionId,
      studentId,
      enrollmentId: enrollment.EnrollmentId,
      status: 'Present',
      markedMethod: 'QR',
      markedBy: `student:${studentId}`,
    });

    await this.recalcAndReconcileWarnings(studentId, session.SectionId, session.SemesterId ?? enrollment.SemesterId, 'Attendance mark updated');

    await emitAudit({
      userId: studentId,
      username: `student:${studentId}`,
      userType: 'Student',
      entityType: 'AttendanceRecord',
      entityId: sessionId,
      action: 'Update',
      module: MODULE,
      after: { studentId, status: 'Present', method: 'QR', sessionId },
    });

    return { status: 'Present', sessionId, alreadyMarked: false };
  }

  /**
   * Faculty bulk manual marking for a session.
   * @param {number} sessionId
   * @param {Array<{studentId:number, enrollmentId?:number, status:string}>} records
   * @param {object} actor
   * @returns {Promise<{updated:number}>}
   */
  async markAttendanceManual(sessionId, records, actor) {
    const session = await this.getSession(sessionId);
    if (session.IsPosted) {
      throw new AppError(409, ErrorCodes.CONFLICT, 'A posted session can no longer be marked');
    }

    await repo.bulkUpsertRecords(
      sessionId,
      records.map((r) => ({ ...r, markedMethod: 'Manual' })),
      actor.username
    );

    const semesterId = session.SemesterId;
    // Recalc each affected student's summary.
    for (const r of records) {
      await this.recalcAndReconcileWarnings(r.studentId, session.SectionId, semesterId, 'Attendance marks updated');
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSession',
      entityId: sessionId,
      action: 'Update',
      module: MODULE,
      after: { sessionId, markedCount: records.length, method: 'Manual' },
    });

    return { updated: records.length };
  }

  /**
   * Post a session and evaluate warnings for every enrolled student.
   * @param {number} sessionId
   * @param {object} actor
   * @returns {Promise<{sessionId:number, warningsIssued:number}>}
   */
  async postSession(sessionId, actor) {
    const session = await this.getSession(sessionId);
    if (session.IsPosted) {
      throw new AppError(409, ErrorCodes.CONFLICT, 'Session is already posted');
    }

    await repo.postSession(sessionId, actor.username);

    const enrolled = await repo.findEnrolledStudents(session.SectionId);
    let warningsIssued = 0;
    for (const student of enrolled) {
      const issued = await this.checkAndIssueWarnings(
        student.StudentId,
        session.SectionId,
        session.SemesterId,
        actor
      );
      warningsIssued += issued.length;
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSession',
      entityId: sessionId,
      action: 'Approve',
      module: MODULE,
      after: { sessionId, posted: true, warningsIssued },
    });

    return { sessionId, warningsIssued };
  }

  // ==========================================================================
  // WARNINGS
  // ==========================================================================

  /**
   * Evaluate a student's current attendance against policy and issue an escalating
   * warning if a new (higher) threshold has been crossed. Idempotent per level.
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {object} [actor]
   * @returns {Promise<object[]>} warnings issued (0 or 1 element)
   */
  /**
   * Resolve the student's ProgramId for policy scoping. Fail-open: a lookup
   * failure resolves globally rather than blocking the caller.
   * @param {number} studentId
   * @returns {Promise<number|null>}
   */
  async #programIdFor(studentId) {
    try {
      const prog = await query(
        `SELECT ProgramId FROM dbo.Student WHERE StudentId = @studentId AND IsActive = 1`,
        { studentId }
      );
      return prog.recordset[0]?.ProgramId ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Recalculate a summary with the scope-resolved Late->Absence ratio, then lift
   * any warning the new percentage now clears (W6-2 + W6-3).
   *
   * Every caller that recalculates must go through here rather than calling
   * repo.recalcSummary directly, otherwise an excuse approval would still
   * leave stale warnings standing — the exact bug this replaces.
   *
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {string} [reason] - recorded on any warning that gets lifted
   * @returns {Promise<{summary: object|null, liftedWarningIds: number[]}>}
   */
  async recalcAndReconcileWarnings(studentId, sectionId, semesterId, reason = 'Attendance recalculated') {
    const programId = await this.#programIdFor(studentId);
    const [policy, ratioMap] = await Promise.all([
      getPolicy({ programId }),
      resolvePolicies(['attendance.lateToAbsenceRatio'], { programId }, { 'attendance.lateToAbsenceRatio': 3 }),
    ]);
    const lateToAbsenceRatio = Number(ratioMap['attendance.lateToAbsenceRatio']) || 3;

    const summary = await repo.recalcSummary(studentId, sectionId, semesterId, { lateToAbsenceRatio });

    let liftedWarningIds = [];
    if (summary) {
      liftedWarningIds = await repo.liftClearedWarnings(
        studentId,
        sectionId,
        semesterId,
        Number(summary.AttendancePercent),
        [policy.level1, policy.level2, policy.level3],
        reason
      );
    }
    return { summary, liftedWarningIds };
  }

  async checkAndIssueWarnings(studentId, sectionId, semesterId, actor = { username: 'system' }) {
    const summary = await repo.getSummaryRow(studentId, sectionId, semesterId);
    if (!summary || summary.TotalSessions === 0) return [];

    // Resolve the student's ProgramId so a Program-scoped SystemPolicyOverride
    // (WP-4.3) can take precedence over the global thresholds. Fail-open: a
    // lookup failure just resolves globally, same as before the override wiring.
    let programId = null;
    try {
      const prog = await query(
        `SELECT ProgramId FROM dbo.Student WHERE StudentId = @studentId AND IsActive = 1`,
        { studentId }
      );
      programId = prog.recordset[0]?.ProgramId ?? null;
    } catch {
      // Scope lookup failed → resolve with global scope only.
    }
    const policy = await getPolicy({ programId });
    const pct = Number(summary.AttendancePercent);
    const newLevel = levelForPercent(pct, policy);

    let issued = [];
    if (newLevel > 0) {
      const existingLevel = await repo.getMaxWarningLevel(studentId, sectionId, semesterId);
      if (newLevel > existingLevel) {
        // A new (higher) level has been crossed — issue it. If not, we still fall
        // through below to the denial-candidacy check (no `return` here anymore).
        const warning = await repo.createWarning({
          studentId,
          sectionId,
          semesterId,
          warningLevel: newLevel,
          attendancePercent: pct,
          issuedBy: actor.username,
        });

        await emitAudit({
          userId: actor.userId,
          username: actor.username,
          userType: actor.userType,
          entityType: 'AttendanceWarning',
          entityId: warning.WarningId,
          action: 'Create',
          module: MODULE,
          after: warning,
        });

        // Notify the student (guardian flag at level 2+ handled by Communication policy).
        const contact = await repo.findStudentContact(studentId);
        await notify('ATT_WARNING', {
          recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
          data: {
            StudentId: studentId,
            SectionId: sectionId,
            WarningLevel: newLevel,
            AttendancePercent: pct,
          },
          entityType: 'AttendanceWarning',
          entityId: warning.WarningId,
        });
        await repo.markNotificationSent(warning.WarningId);

        issued = [warning];
      }
    }

    // WP-3.4: denial candidacy is evaluated at the module's existing most-severe
    // threshold (policy.level3 — the "confirmed absence threshold"), independent of
    // whether a *new* warning fired this pass (a student already at max warning level
    // can still cross into denial territory on a later posted session).
    if (pct < policy.level3) {
      await this.evaluateDenialCandidate(
        studentId,
        sectionId,
        semesterId,
        pct,
        issued[0]?.WarningId ?? null,
        actor
      );
    }

    return issued;
  }

  // ==========================================================================
  // DENIALS (WP-3.4 Attendance Denial Workflow)
  // ==========================================================================

  /**
   * Create a Candidate AttendanceDenial for a student who has crossed the
   * most-severe warning threshold, unless one is already live (Candidate/Confirmed/
   * Appealed/Final) for the same student+section+semester — idempotent per the DB's
   * filtered unique index (UX_AttendanceDenial_LivePerStudentSection).
   * @param {number} studentId
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {number} pct - attendance percentage at time of evaluation
   * @param {number|null} warningId - the warning issued in the same pass, if any
   * @param {object} actor
   * @returns {Promise<object|null>} the candidate row, or the existing live one, or null on race
   */
  async evaluateDenialCandidate(studentId, sectionId, semesterId, pct, warningId, actor) {
    const existing = await repo.findActiveDenial(studentId, sectionId, semesterId);
    if (existing) return existing;

    let denial;
    try {
      denial = await repo.createDenialCandidate({
        warningId,
        studentId,
        sectionId,
        semesterId,
        attendancePercentAtIssue: pct,
        createdBy: actor.username,
      });
    } catch (err) {
      // Concurrent posts for the same student/section can race past the findActiveDenial
      // check; the DB's filtered unique index is the real guard — swallow the resulting
      // conflict and return whatever is now on record instead of failing the caller
      // (e.g. postSession's warning-evaluation loop).
      const raceRow = await repo.findActiveDenial(studentId, sectionId, semesterId);
      if (raceRow) return raceRow;
      throw err;
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceDenial',
      entityId: denial.DenialId,
      action: 'Create',
      module: MODULE,
      after: denial,
    });

    return denial;
  }

  /**
   * Denials for a section+semester (staff Denial Management view).
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getSectionDenials(sectionId, semesterId) {
    return repo.getDenialsBySection(sectionId, semesterId);
  }

  /**
   * Confirm a Candidate denial: bars the student from the exam and stamps an appeal
   * deadline. Blocked while a Pending excuse still covers one of the absences that
   * contributed to the threshold breach — the excuse must be reviewed first.
   * @param {number} denialId
   * @param {object} actor
   * @param {string} [reviewNotes]
   * @returns {Promise<object>}
   */
  async confirmDenial(denialId, actor, reviewNotes = null) {
    const denial = await repo.findDenialById(denialId);
    if (!denial) throw AppError.notFound('AttendanceDenial', denialId);
    if (denial.Status !== 'Candidate') {
      throw new AppError(409, ErrorCodes.CONFLICT, `Denial is already ${denial.Status}; only a Candidate denial can be confirmed`);
    }

    const blocked = await repo.hasPendingExcuseCoveringAbsences(denial.StudentId, denial.SectionId);
    if (blocked) {
      throw new AppError(
        409,
        ErrorCodes.CONFLICT,
        'Cannot confirm: the student has a pending (unreviewed) excuse covering one of the absences behind this denial. Review the excuse first.'
      );
    }

    const appealDays = await getDenialAppealDays();
    const updated = await repo.confirmDenial(denialId, actor.username, reviewNotes, appealDays);

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceDenial',
      entityId: denialId,
      action: 'Update',
      module: MODULE,
      before: denial,
      after: updated,
    });

    const contact = await repo.findStudentContact(denial.StudentId);
    await notify('ATT_DENIAL_CONFIRMED', {
      recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
      data: {
        StudentId: denial.StudentId,
        SectionId: denial.SectionId,
        AttendancePercent: denial.AttendancePercentAtIssue,
        AppealDeadline: updated.AppealDeadline,
      },
      entityType: 'AttendanceDenial',
      entityId: denialId,
    });

    return updated;
  }

  /**
   * Overturn a Candidate or Confirmed denial: dismisses it and lifts any exam bar.
   * @param {number} denialId
   * @param {object} actor
   * @param {string} [reviewNotes]
   * @returns {Promise<object>}
   */
  async overturnDenial(denialId, actor, reviewNotes = null) {
    const denial = await repo.findDenialById(denialId);
    if (!denial) throw AppError.notFound('AttendanceDenial', denialId);
    if (!['Candidate', 'Confirmed'].includes(denial.Status)) {
      throw new AppError(409, ErrorCodes.CONFLICT, `Denial cannot be overturned from status ${denial.Status}`);
    }

    const updated = await repo.overturnDenial(denialId, actor.username, reviewNotes);

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceDenial',
      entityId: denialId,
      action: 'Update',
      module: MODULE,
      before: denial,
      after: updated,
    });

    const contact = await repo.findStudentContact(denial.StudentId);
    await notify('ATT_DENIAL_OVERTURNED', {
      recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
      data: { StudentId: denial.StudentId, SectionId: denial.SectionId },
      entityType: 'AttendanceDenial',
      entityId: denialId,
    });

    return updated;
  }

  /**
   * Whether a student is currently barred from exams in a section by a Confirmed
   * attendance denial. Thin passthrough kept on the service for callers that already
   * hold a service instance; sibling modules may also call repo.isStudentBarred
   * directly (it is exported on the repository singleton).
   * @param {number} studentId
   * @param {number} sectionId
   * @returns {Promise<boolean>}
   */
  async isStudentBarred(studentId, sectionId) {
    return repo.isStudentBarred(studentId, sectionId);
  }

  /**
   * Warnings for a section+semester.
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getSectionWarnings(sectionId, semesterId) {
    return repo.getWarningsBySection(sectionId, semesterId);
  }

  /**
   * A student's warnings.
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getStudentWarnings(studentId) {
    return repo.getStudentWarnings(studentId);
  }

  // ==========================================================================
  // EXCUSES
  // ==========================================================================

  /**
   * Submit an attendance excuse.
   * @param {object} excuseData
   * @param {object} actor
   * @returns {Promise<object>}
   */
  async submitExcuse(excuseData, actor) {
    if (new Date(excuseData.dateFrom) > new Date(excuseData.dateTo)) {
      throw AppError.badRequest('dateFrom must not be after dateTo');
    }
    await assertStudentActive(excuseData.studentId);
    const excuse = await repo.createExcuse({
      studentId: excuseData.studentId,
      sessionId: excuseData.sessionId ?? null,
      dateFrom: excuseData.dateFrom,
      dateTo: excuseData.dateTo,
      excuseType: excuseData.excuseType,
      documentPath: excuseData.documentPath ?? null,
      createdBy: actor.username,
    });

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceExcuse',
      entityId: excuse.ExcuseId,
      action: 'Create',
      module: MODULE,
      after: excuse,
    });

    // Confirmation receipt to the submitting student.
    const contact = await repo.findStudentContact(excuse.StudentId);
    await notify('ATT_EXCUSE_SUBMITTED', {
      recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
      data: { ExcuseId: excuse.ExcuseId, ExcuseType: excuse.ExcuseType },
      entityType: 'AttendanceExcuse',
      entityId: excuse.ExcuseId,
    });

    return excuse;
  }

  /**
   * List excuses. Student scope → own excuses; staff scope → review queue.
   * @param {{studentId?:number, sectionId?:number, status?:string}} filters
   * @returns {Promise<object[]>}
   */
  async listExcuses(filters) {
    if (filters.studentId) {
      return repo.getStudentExcuses(filters.studentId, { status: filters.status });
    }
    return repo.getPendingExcuses({ sectionId: filters.sectionId, status: filters.status });
  }

  /**
   * Approve or reject an excuse. Approval converts the linked session record to Excused
   * and recalculates the summary (ATT §5).
   * @param {number} excuseId
   * @param {'Approve'|'Reject'} action
   * @param {object} actor
   * @returns {Promise<object>}
   */
  async reviewExcuse(excuseId, action, actor) {
    const excuse = await repo.findExcuseById(excuseId);
    if (!excuse) throw AppError.notFound('AttendanceExcuse', excuseId);
    if (excuse.Status !== 'Pending') {
      throw new AppError(409, ErrorCodes.CONFLICT, `Excuse already ${excuse.Status.toLowerCase()}`);
    }

    const status = action === 'Approve' ? 'Approved' : 'Rejected';
    const updated = await repo.updateExcuseStatus(excuseId, status, actor.username);

    if (status === 'Approved' && excuse.SessionId) {
      const session = await repo.findSessionById(excuse.SessionId);
      if (session) {
        await repo.upsertRecord({
          sessionId: session.SessionId,
          studentId: excuse.StudentId,
          status: 'Excused',
          markedMethod: 'System',
          markedBy: actor.username,
          excuseId,
        });
        await this.recalcAndReconcileWarnings(excuse.StudentId, session.SectionId, session.SemesterId, `Excuse #${excuseId} approved`);
      }
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceExcuse',
      entityId: excuseId,
      action: status === 'Approved' ? 'Approve' : 'Reject',
      module: MODULE,
      before: excuse,
      after: updated,
    });

    const contact = await repo.findStudentContact(excuse.StudentId);
    await notify('ATT_EXCUSE_DECISION', {
      recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
      data: { ExcuseId: excuseId, Decision: status },
      entityType: 'AttendanceExcuse',
      entityId: excuseId,
    });

    return updated;
  }

  // ==========================================================================
  // SUMMARY / REPORTS / ANALYTICS
  // ==========================================================================

  /**
   * Full section summary for staff views.
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getSectionSummary(sectionId, semesterId) {
    return repo.getSummaryBySection(sectionId, semesterId);
  }

  /**
   * A student's attendance across sections in a semester.
   * @param {number} studentId
   * @param {number} semesterId
   * @returns {Promise<object[]>}
   */
  async getStudentSummary(studentId, semesterId) {
    return repo.getSummaryForStudent(studentId, semesterId);
  }

  /**
   * Post all unposted sessions for a section and re-evaluate warnings
   * (usp_Attendance_PostBatch equivalent).
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {object} actor
   * @returns {Promise<{sessionsPosted:number, warningsIssued:number}>}
   */
  async batchPostAttendance(sectionId, semesterId, actor) {
    const unposted = await repo.findUnpostedSessions(sectionId);
    for (const s of unposted) {
      await repo.postSession(s.SessionId, actor.username);
    }

    const enrolled = await repo.findEnrolledStudents(sectionId);
    let warningsIssued = 0;
    for (const student of enrolled) {
      await this.recalcAndReconcileWarnings(student.StudentId, sectionId, semesterId, 'Section attendance recalculated');
      const issued = await this.checkAndIssueWarnings(student.StudentId, sectionId, semesterId, actor);
      warningsIssued += issued.length;
    }

    await emitAudit({
      userId: actor.userId,
      username: actor.username,
      userType: actor.userType,
      entityType: 'AttendanceSection',
      entityId: sectionId,
      action: 'Approve',
      module: MODULE,
      after: { sectionId, semesterId, sessionsPosted: unposted.length, warningsIssued },
    });

    return { sessionsPosted: unposted.length, warningsIssued };
  }

  /**
   * Build the attendance matrix report: sessions as columns, students as rows.
   * @param {number} sectionId
   * @param {number} semesterId
   * @returns {Promise<{sessions:object[], rows:object[]}>}
   */
  async getAttendanceReport(sectionId, semesterId) {
    const sessions = await repo.findSessionsBySection(sectionId, null, null);
    const summary = await repo.getSummaryBySection(sectionId, semesterId);

    // Assemble per-student status maps keyed by SessionId.
    const rows = [];
    for (const student of summary) {
      const records = await repo.findRecordsByStudent(student.StudentId, sectionId);
      const bySession = {};
      for (const r of records) bySession[r.SessionId] = r.Status;
      rows.push({
        studentId: student.StudentId,
        studentNumber: student.StudentNumber,
        fullName: student.FullName,
        cells: bySession,
        totals: {
          total: student.TotalSessions,
          present: student.PresentCount,
          absent: student.AbsentCount,
          late: student.LateCount,
          excused: student.ExcusedCount,
          attendancePercent: student.AttendancePercent,
          warningLevel: student.WarningLevel,
        },
      });
    }

    return {
      sessions: sessions.map((s) => ({
        sessionId: s.SessionId,
        sessionDate: s.SessionDate,
        sessionType: s.SessionType,
        isPosted: s.IsPosted,
      })),
      rows,
    };
  }

  /**
   * At-risk students for a section below a threshold.
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {number} threshold
   * @returns {Promise<object[]>}
   */
  async getAtRiskStudents(sectionId, semesterId, threshold) {
    return repo.getAtRiskStudents(sectionId, semesterId, threshold);
  }

  /**
   * Dashboard analytics bundle for a semester.
   * @param {number} semesterId
   * @param {{threshold?:number, atRiskLimit?:number, trendSectionId?:number, trendWeeks?:number}} [opts]
   * @returns {Promise<object>}
   */
  async getAnalytics(semesterId, opts = {}) {
    const threshold = opts.threshold ?? 75;
    const [rate, atRisk, warningCounts, postedToday] = await Promise.all([
      repo.getAttendanceRateBySemester(semesterId),
      repo.getAtRiskStudentsBySemester(semesterId, threshold, opts.atRiskLimit ?? 20),
      repo.getWarningCountsByLevel(semesterId),
      repo.countSessionsPostedOn(new Date().toISOString().slice(0, 10)),
    ]);

    let trend = [];
    if (opts.trendSectionId) {
      trend = await repo.getAttendanceTrend(opts.trendSectionId, opts.trendWeeks ?? 12);
    }

    return {
      avgAttendancePercent: rate.AvgAttendancePercent,
      studentSectionCount: rate.StudentSectionCount,
      atRiskCount: atRisk.length,
      atRiskStudents: atRisk,
      sessionsPostedToday: postedToday,
      warningsByLevel: warningCounts,
      trend,
    };
  }
}

export default new AttendanceService();
