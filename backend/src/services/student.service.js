/**
 * @file services/student.service.js
 * @description Business logic for the Student Management module. Orchestrates the
 * repository, enforces the status state machine, composes cross-cutting reads
 * (transcript, dashboard), and emits audit events. Contains no SQL and no HTTP.
 *
 * Cross-module integrations (user provisioning, notifications, finance, workflow,
 * advisory) are injected as optional collaborators so this module stays decoupled
 * and independently testable. When a collaborator is absent the corresponding
 * side effect is skipped (and, for reads, an empty result is returned).
 */

import studentRepository from '../repositories/student.repository.js';
import studentProvisioning from './student-provisioning.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { getEffectiveCampusIds } from '../shared/rbac/campusScope.js';

/**
 * Canonical student lifecycle states.
 * @readonly
 */
export const StudentStatus = Object.freeze({
  ACTIVE: 'Active',
  ON_LEAVE: 'OnLeave',
  SUSPENDED: 'Suspended',
  WITHDRAWN: 'Withdrawn',
  DISMISSED: 'Dismissed',
  GRADUATION_PENDING: 'GraduationPending',
  GRADUATED: 'Graduated',
  ALUMNI: 'Alumni',
});

/**
 * Allowed transitions per the Phase-5 state machine (§8). Any transition not
 * listed here is rejected (STU-B-07).
 * @type {Record<string, string[]>}
 */
const STATUS_TRANSITIONS = Object.freeze({
  [StudentStatus.ACTIVE]: [
    StudentStatus.ON_LEAVE,
    StudentStatus.SUSPENDED,
    StudentStatus.WITHDRAWN,
    StudentStatus.DISMISSED,
    StudentStatus.GRADUATION_PENDING,
  ],
  [StudentStatus.ON_LEAVE]: [StudentStatus.ACTIVE, StudentStatus.WITHDRAWN],
  [StudentStatus.SUSPENDED]: [StudentStatus.ACTIVE, StudentStatus.DISMISSED, StudentStatus.WITHDRAWN],
  [StudentStatus.GRADUATION_PENDING]: [StudentStatus.GRADUATED, StudentStatus.ACTIVE],
  [StudentStatus.GRADUATED]: [StudentStatus.ALUMNI],
  [StudentStatus.WITHDRAWN]: [StudentStatus.ACTIVE],
  [StudentStatus.DISMISSED]: [StudentStatus.ACTIVE],
  [StudentStatus.ALUMNI]: [],
});

/** Statuses whose entry triggers a student notification. */
const NOTIFY_ON_STATUS = new Set([StudentStatus.SUSPENDED, StudentStatus.WITHDRAWN, StudentStatus.DISMISSED]);

export class StudentService {
  /**
   * @param {object} [deps]
   * @param {typeof studentRepository} [deps.repository]
   * @param {{ provisionForStudent: (input: object) => Promise<number> }} [deps.userProvisioner]
   * @param {{ notify: (input: object) => Promise<void> }} [deps.notifier]
   * @param {{ getPendingPayments: (studentId: number) => Promise<object[]> }} [deps.financeService]
   * @param {{ getPendingApprovals: (studentId: number) => Promise<object[]> }} [deps.workflowService]
   * @param {{ getUpcomingAppointments: (studentId: number) => Promise<object[]> }} [deps.advisoryService]
   */
  constructor(deps = {}) {
    this.repository = deps.repository ?? studentRepository;
    this.userProvisioner = deps.userProvisioner === undefined ? studentProvisioning : deps.userProvisioner;
    this.notifier = deps.notifier ?? null;
    this.financeService = deps.financeService ?? null;
    this.workflowService = deps.workflowService ?? null;
    this.advisoryService = deps.advisoryService ?? null;
  }

  /**
   * Paginated, filtered student list, row-level scoped to the caller's
   * authorized campuses (WP-1.3).
   * @param {object} params - { page, size, sort, filters }
   * @param {object} [ctx] - authenticated caller, e.g. `req.user`
   *   (`{ id, campusScope }`); omitted/absent resolves to unscoped, so
   *   internal callers with no request context keep prior behavior.
   * @returns {Promise<{ rows: object[], total: number }>}
   */
  async getStudents(params, ctx = null) {
    const effectiveCampusIds = await getEffectiveCampusIds(ctx);
    return this.repository.findAll({ ...params, effectiveCampusIds });
  }

  /**
   * Full profile, or 404 if absent.
   * @param {number} studentId
   * @returns {Promise<object>}
   */
  async getStudentProfile(studentId) {
    const student = await this.repository.findById(studentId);
    if (!student) throw AppError.notFound('Student', studentId);
    return student;
  }

  /**
   * Enroll a confirmed admit as an active student. Generates the student number,
   * auto-provisions a locked STUDENT portal account (unless opted out or one is
   * already linked), and opens the current term record.
   * @param {object} data
   * @param {string} createdBy - acting user's identifier (for audit + audit columns)
   * @param {object} [opts]
   * @param {{actorId:number|null, actorName:string}} [opts.actorCtx] - full actor
   *   context, required for auto-provisioning (AppUser.CreatedBy needs a numeric id)
   * @param {boolean} [opts.skipAutoProvision] - set by admission.service.js, which
   *   provisions its own unlocked account with an immediately-revealed temp password
   * @returns {Promise<object>} created profile
   */
  async createStudent(data, createdBy, opts = {}) {
    const { actorCtx = null, skipAutoProvision = false } = opts;

    if (data.nationalId) {
      const existing = await this.#findByNationalId(data.nationalId);
      if (existing) {
        throw AppError.conflict(`A student with national id '${data.nationalId}' already exists`);
      }
    }

    const created = await this.repository.create(
      { ...data, userId: data.userId ?? null, currentStatus: StudentStatus.ACTIVE },
      createdBy,
    );

    // Auto-provision a locked STUDENT portal account (username = StudentNumber).
    // Locked by design — a staff member unlocks it from Admin -> Users once
    // payment formalities are confirmed complete (manual, not automatic).
    if (!data.userId && !skipAutoProvision && this.userProvisioner) {
      try {
        const userId = await this.userProvisioner.provisionForStudent({
          studentId: created.StudentId,
          studentNumber: created.StudentNumber,
          email: created.Email,
          actorCtx: actorCtx ?? { actorId: null, actorName: createdBy },
        });
        if (userId) {
          await this.repository.linkUserAccount(created.StudentId, userId, createdBy);
          created.UserId = userId;
        }
      } catch (err) {
        // Compensable: the student record stands; an admin can create the
        // portal account from the Users screen if auto-provisioning fails.
        // eslint-disable-next-line no-console
        console.error(`[students] portal account for ${created.StudentNumber} failed:`, err.message);
      }
    }

    if (created.CurrentSemesterId) {
      await this.repository.upsertTermRecord({
        studentId: created.StudentId,
        semesterId: created.CurrentSemesterId,
        isEnrolled: 1,
        actor: createdBy,
      });
    }

    await emitAudit({
      action: 'CREATE',
      entityType: 'Student',
      entityId: created.StudentId,
      actorId: createdBy,
      after: created,
    });

    return created;
  }

  /**
   * Update mutable student fields; audits before/after.
   * @param {number} studentId
   * @param {object} data
   * @param {string} updatedBy
   * @returns {Promise<object>}
   */
  async updateStudent(studentId, data, updatedBy) {
    const before = await this.repository.findById(studentId);
    if (!before) throw AppError.notFound('Student', studentId);

    const after = await this.repository.update(studentId, data, updatedBy);

    await emitAudit({
      action: 'UPDATE',
      entityType: 'Student',
      entityId: studentId,
      actorId: updatedBy,
      before,
      after,
    });

    return after;
  }

  /**
   * Renew a student's ID card — an explicit staff action (Registrar's Office),
   * not self-service. Resets the card's issue date to today, which pushes its
   * yearly expiry (computed client-side as issueDate + 1yr) out another year.
   * @param {number} studentId
   * @param {string} renewedBy
   * @returns {Promise<object>}
   */
  async renewCard(studentId, renewedBy) {
    const before = await this.repository.findById(studentId);
    if (!before) throw AppError.notFound('Student', studentId);

    const after = await this.repository.renewCard(studentId, renewedBy);

    await emitAudit({
      action: 'Renew',
      entityType: 'Student',
      entityId: studentId,
      actorId: renewedBy,
      before: { CardIssueDate: before.CardIssueDate, CardRenewalCount: before.CardRenewalCount },
      after: { CardIssueDate: after.CardIssueDate, CardRenewalCount: after.CardRenewalCount },
    });

    return after;
  }

  /**
   * Move a student to a new lifecycle status through the validated state machine.
   * @param {number} studentId
   * @param {string} newStatus
   * @param {string} reason
   * @param {string} changedBy
   * @param {number|null} [workflowInstanceId]
   * @returns {Promise<object>} updated profile
   */
  async changeStudentStatus(studentId, newStatus, reason, changedBy, workflowInstanceId = null) {
    const student = await this.repository.findById(studentId);
    if (!student) throw AppError.notFound('Student', studentId);

    this.#assertTransitionAllowed(student.CurrentStatus, newStatus);

    const { oldStatus } = await this.repository.updateStatus(
      studentId,
      newStatus,
      changedBy,
      reason,
      workflowInstanceId,
    );

    await emitAudit({
      action: 'STATUS_CHANGE',
      entityType: 'Student',
      entityId: studentId,
      actorId: changedBy,
      before: { CurrentStatus: oldStatus },
      after: { CurrentStatus: newStatus, Reason: reason },
    });

    if (this.notifier && NOTIFY_ON_STATUS.has(newStatus)) {
      await this.notifier.notify({
        template: `STUDENT_STATUS_${newStatus.toUpperCase()}`,
        studentId,
        channels: ['Email', 'InSystem'],
        placeholders: {
          StudentName: student.FullName,
          StudentNumber: student.StudentNumber,
          NewStatus: newStatus,
          Reason: reason,
        },
      });
    }

    return this.repository.findById(studentId);
  }

  /**
   * Soft-delete a student.
   * @param {number} studentId
   * @param {string} deletedBy
   * @returns {Promise<void>}
   */
  async deleteStudent(studentId, deletedBy) {
    const before = await this.repository.findById(studentId);
    if (!before) throw AppError.notFound('Student', studentId);

    await this.repository.softDelete(studentId, deletedBy);

    await emitAudit({
      action: 'DELETE',
      entityType: 'Student',
      entityId: studentId,
      actorId: deletedBy,
      before,
    });
  }

  // ---- Holds --------------------------------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getHolds(studentId) {
    await this.#assertExists(studentId);
    return this.repository.getHolds(studentId);
  }

  /**
   * @param {number} studentId
   * @param {object} holdData
   * @param {string} placedBy
   * @returns {Promise<object>}
   */
  async placeHold(studentId, holdData, placedBy) {
    await this.#assertExists(studentId);
    const hold = await this.repository.placeHold({ ...holdData, studentId, placedBy });

    await emitAudit({
      action: 'CREATE',
      entityType: 'StudentHold',
      entityId: hold.HoldId,
      actorId: placedBy,
      after: hold,
    });

    return hold;
  }

  /**
   * @param {number} holdId
   * @param {string} releasedBy
   * @returns {Promise<object>}
   */
  async releaseHold(holdId, releasedBy) {
    const existing = await this.repository.getHoldById(holdId);
    if (!existing) throw AppError.notFound('Hold', holdId);
    if (existing.ReleasedDate) {
      throw AppError.conflict('Hold has already been released');
    }

    const released = await this.repository.releaseHold(holdId, releasedBy);

    await emitAudit({
      action: 'UPDATE',
      entityType: 'StudentHold',
      entityId: holdId,
      actorId: releasedBy,
      before: existing,
      after: released,
    });

    return released;
  }

  // ---- Term records / enrollments ----------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<object[]>}
   */
  async getTermRecords(studentId) {
    await this.#assertExists(studentId);
    return this.repository.getTermRecords(studentId);
  }

  /**
   * @param {number} studentId
   * @param {number} [semesterId]
   * @returns {Promise<object[]>}
   */
  async getEnrollments(studentId, semesterId) {
    await this.#assertExists(studentId);
    return this.repository.getEnrollments(studentId, semesterId);
  }

  // ---- Transcript ---------------------------------------------------------

  /**
   * Assemble a complete academic transcript: term records with their per-term
   * course enrollments, GPAs, and a cumulative summary.
   * @param {number} studentId
   * @returns {Promise<object>}
   */
  async getTranscript(studentId) {
    const student = await this.repository.findById(studentId);
    if (!student) throw AppError.notFound('Student', studentId);

    const [termRecords, allEnrollments] = await Promise.all([
      this.repository.getTermRecords(studentId),
      this.repository.getEnrollments(studentId),
    ]);

    const enrollmentsBySemester = new Map();
    for (const e of allEnrollments) {
      if (!enrollmentsBySemester.has(e.SemesterId)) enrollmentsBySemester.set(e.SemesterId, []);
      enrollmentsBySemester.get(e.SemesterId).push(e);
    }

    const terms = termRecords.map((term) => ({
      semesterId: term.SemesterId,
      creditHoursAttempted: term.CreditHoursAttempted,
      creditHoursEarned: term.CreditHoursEarned,
      termGpa: term.TermGPA,
      cumulativeGpa: term.CumulativeGPA,
      academicStanding: term.AcademicStanding,
      courses: (enrollmentsBySemester.get(term.SemesterId) ?? []).map((c) => ({
        courseSectionId: c.CourseSectionId,
        status: c.Status,
        finalGrade: c.FinalGrade,
        gradePoints: c.GradePoints,
        isPassed: c.IsPassed,
        isCountedInGpa: c.IsCountedInGPA,
      })),
    }));

    return {
      student: {
        studentId: student.StudentId,
        studentNumber: student.StudentNumber,
        fullName: student.FullName,
        programName: student.ProgramName,
        majorName: student.MajorName,
        campusName: student.CampusName,
      },
      terms,
      summary: {
        cumulativeGpa: student.CumulativeGPA,
        totalCreditHoursEarned: student.TotalCreditHoursEarned,
        totalCreditHoursAttempted: student.TotalCreditHoursAttempted,
      },
    };
  }

  /**
   * Record an official/unofficial transcript issuance.
   * @param {number} studentId
   * @param {object} options - { purpose, isOfficial, deliveryMethod, fee }
   * @param {string} issuedBy
   * @returns {Promise<object>}
   */
  async issueTranscript(studentId, options, issuedBy) {
    const student = await this.repository.findById(studentId);
    if (!student) throw AppError.notFound('Student', studentId);

    if (options.isOfficial) {
      const holds = await this.repository.getActiveHolds(studentId);
      const blocking = holds.find((h) => h.PreventTranscript);
      if (blocking) {
        throw AppError.conflict('An active hold prevents transcript issuance', {
          holdType: blocking.HoldType,
        });
      }
    }

    const log = await this.repository.logTranscriptIssue({ ...options, studentId, issuedBy });

    await emitAudit({
      action: 'CREATE',
      entityType: 'TranscriptIssueLog',
      entityId: log.LogId,
      actorId: issuedBy,
      after: log,
    });

    return log;
  }

  // ---- Dashboard / search -------------------------------------------------

  /**
   * Self-service dashboard composite. Cross-module sections are populated only
   * when the corresponding collaborator is injected; otherwise they are empty.
   * @param {number} studentId
   * @returns {Promise<object>}
   */
  async getStudentDashboard(studentId) {
    const profile = await this.repository.findById(studentId);
    if (!profile) throw AppError.notFound('Student', studentId);

    const semesterId = profile.CurrentSemesterId;

    const [currentTermRecord, currentEnrollments, activeHolds, pendingPayments, pendingApprovals, upcomingAppointments] =
      await Promise.all([
        semesterId ? this.repository.getCurrentTermRecord(studentId, semesterId) : Promise.resolve(null),
        semesterId ? this.repository.getEnrollments(studentId, semesterId) : Promise.resolve([]),
        this.repository.getActiveHolds(studentId),
        this.financeService ? this.financeService.getPendingPayments(studentId) : Promise.resolve([]),
        this.workflowService ? this.workflowService.getPendingApprovals(studentId) : Promise.resolve([]),
        this.advisoryService ? this.advisoryService.getUpcomingAppointments(studentId) : Promise.resolve([]),
      ]);

    return {
      profile,
      currentTermRecord,
      currentEnrollments,
      activeHolds,
      pendingPayments,
      pendingApprovals,
      upcomingAppointments,
    };
  }

  /**
   * Quick typeahead search.
   * @param {string} query
   * @returns {Promise<object[]>}
   */
  async searchStudents(query) {
    if (!query || query.trim().length < 2) return [];
    return this.repository.search(query.trim());
  }

  // ---- Stats --------------------------------------------------------------

  /**
   * @returns {Promise<{ byStatus: object, byCampus: object[], byProgram: object[] }>}
   */
  async getStats() {
    const [byStatus, byCampus, byProgram] = await Promise.all([
      this.repository.countByStatus(),
      this.repository.countByCampus(),
      this.repository.countByProgram(),
    ]);
    return { byStatus, byCampus, byProgram };
  }

  /**
   * Resolve the student id owned by the authenticated user (self-service).
   * @param {number} userId
   * @returns {Promise<object>}
   */
  async getOwnProfileByUserId(userId) {
    const student = await this.repository.findByUserId(userId);
    if (!student) throw AppError.notFound('Student record for the current user');
    return student;
  }

  // ---- Internal helpers ---------------------------------------------------

  /**
   * @param {number} studentId
   * @returns {Promise<void>}
   */
  async #assertExists(studentId) {
    const student = await this.repository.findById(studentId);
    if (!student) throw AppError.notFound('Student', studentId);
  }

  /**
   * @param {string} nationalId
   * @returns {Promise<object|null>}
   */
  async #findByNationalId(nationalId) {
    const { rows } = await this.repository.findAll({
      page: 1,
      size: 1,
      filters: { search: nationalId },
    });
    return rows.find((r) => r.NationalId === nationalId) ?? null;
  }

  /**
   * @param {string} from
   * @param {string} to
   */
  #assertTransitionAllowed(from, to) {
    if (from === to) {
      throw AppError.unprocessable(`Student is already in status '${to}'`);
    }
    const allowed = STATUS_TRANSITIONS[from] ?? [];
    if (!allowed.includes(to)) {
      throw AppError.unprocessable(`Invalid status transition: '${from}' → '${to}'`, {
        from,
        to,
        allowed,
      });
    }
  }
}

export default new StudentService();
