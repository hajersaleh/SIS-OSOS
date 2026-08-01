/**
 * @file assessment/services/grading.service.js
 * @description Business logic for the Assessment & Grades domain: assessment-plan
 * setup, mark entry, final-grade computation, the grade-sheet approval workflow,
 * the GPA/CGPA engine (with configurable repeat policy), academic-standing
 * evaluation, grade-change requests, and batch GPA recalculation.
 *
 * Workflow triggering and notifications are injected collaborators. When they are
 * not wired (the workflow/notification modules are built by other agents) the
 * service still performs the real status transitions and writes an audit trail,
 * so grading is fully functional and the integrations can be attached later
 * without touching this file.
 */

import { assessmentRepository } from '../repositories/assessment.repository.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { AppError } from '../../shared/errors.js';
// Read-only cross-module dependency (Attendance owns excuses): used only to check
// makeup-exam eligibility. Never written to from this service.
import attendanceRepository from '../../modules/attendance/attendance.repository.js';
// WP-4.3: Policy Scope-Cascade Resolver — a Program-scoped SystemPolicyOverride
// (if one exists for the student's ProgramId) takes precedence over the global
// SystemPolicy value for the standing thresholds below. Read-only import; no
// circular dependency (system-config.service.js only imports repo/errors/audit/upload).
import { resolvePolicies } from '../../services/system-config.service.js';
import wfService from '../../engine/workflow/workflow.service.js';
import { notify as engineNotify } from '../../engine/notification/notification.engine.js';

const MODULE = 'Grading';

/** Round to 2 decimals for DECIMAL(4,2) GPA precision. */
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Parse a numeric policy value with a fallback. */
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export class GradingService {
  /**
   * @param {object} [deps]
   * @param {typeof assessmentRepository} [deps.repository]
   * @param {{ start: Function, act: Function }} [deps.workflow] - optional workflow engine
   * @param {{ send: Function }} [deps.notifications] - optional notification service
   */
  constructor(deps = {}) {
    this.repo = deps.repository ?? assessmentRepository;
    this.workflow = deps.workflow ?? null;
    this.notifications = deps.notifications ?? null;
  }

  /** Build the shared audit envelope from an actor context. */
  #audit(actor, action, entityType, entityId, extra = {}) {
    return emitAudit({
      correlationId: actor?.correlationId,
      userId: actor?.userId,
      username: actor?.username,
      userType: actor?.userType,
      entityType,
      entityId,
      action,
      module: MODULE,
      clientIp: actor?.clientIp,
      userAgent: actor?.userAgent,
      ...extra,
    });
  }

  #actorName(actor) {
    return actor?.username ?? (actor?.userId != null ? String(actor.userId) : 'system');
  }

  async #startWorkflow(code, context) {
    if (!this.workflow?.start) return null;
    try {
      const instance = await this.workflow.start(code, context);
      return instance?.WorkflowInstanceId ?? instance?.instanceId ?? null;
    } catch (err) {
      // Workflow failure must not roll back a committed grade action; surface via audit.
      // eslint-disable-next-line no-console
      console.error(`[grading] workflow ${code} start failed:`, err.message);
      return null;
    }
  }

  async #notify(payload) {
    if (!this.notifications?.send) return;
    try {
      await this.notifications.send(payload);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[grading] notification failed:', err.message);
    }
  }

  // ==========================================================================
  // Assessment Plan
  // ==========================================================================

  /**
   * Create an assessment plan for a section. Component weights must sum to 100.
   * @param {number} sectionId
   * @param {number} semesterId
   * @param {object[]} components
   * @param {object} actor
   */
  async setupAssessmentPlan(sectionId, semesterId, components, actor) {
    if (!Array.isArray(components) || components.length === 0) {
      throw AppError.badRequest('At least one assessment component is required');
    }
    const totalWeight = round2(components.reduce((sum, c) => sum + Number(c.weight || 0), 0));
    if (totalWeight !== 100) {
      throw AppError.unprocessable('Component weights must sum to 100', [
        { field: 'components', message: `Weights sum to ${totalWeight}, expected 100` },
      ]);
    }
    for (const c of components) {
      if (Number(c.maxMark) <= 0) {
        throw AppError.badRequest(`Component '${c.componentName}' must have a positive MaxMark`);
      }
    }

    const existing = await this.repo.getAssessmentPlan(sectionId);
    if (existing) {
      throw AppError.conflict('An assessment plan already exists for this section');
    }

    const createdBy = this.#actorName(actor);
    const planId = await this.repo.createAssessmentPlan({
      sectionId,
      semesterId,
      totalWeight,
      createdBy,
      components,
    });
    await this.#audit(actor, 'Create', 'AssessmentPlan', planId, {
      after: { sectionId, semesterId, totalWeight, componentCount: components.length },
    });
    return this.repo.getAssessmentPlan(sectionId);
  }

  /** Publish a plan (Draft → Published) so marks may be entered. */
  async publishAssessmentPlan(planId, actor) {
    const plan = await this.repo.getPlanById(planId);
    if (!plan) throw AppError.notFound('AssessmentPlan', planId);
    if (plan.Status !== 'Draft') {
      throw AppError.conflict(`Only a Draft plan can be published (current: ${plan.Status})`);
    }
    await this.repo.updatePlanStatus(planId, 'Published', this.#actorName(actor));
    await this.#audit(actor, 'Update', 'AssessmentPlan', planId, {
      before: { status: 'Draft' },
      after: { status: 'Published' },
    });
    return this.repo.getPlanById(planId);
  }

  // ==========================================================================
  // Marks
  // ==========================================================================

  /**
   * Enter/update marks in bulk. Each mark must be ≤ its component MaxMark.
   * @param {number} planId
   * @param {Array<{componentId:number, studentId:number, enrollmentId:number, mark:number, isExcused?:boolean, notes?:string}>} marksData
   * @param {object} actor
   */
  async enterMarks(planId, marksData, actor) {
    const planDetail = await this.repo.getAssessmentPlan(
      (await this.#requirePlan(planId)).SectionId,
    );
    const maxByComponent = new Map(planDetail.components.map((c) => [c.ComponentId, Number(c.MaxMark)]));

    const errors = [];
    for (const m of marksData) {
      if (m.mark == null || m.isExcused) continue;
      const max = maxByComponent.get(m.componentId);
      if (max == null) {
        errors.push({ field: `component:${m.componentId}`, message: 'Component not in this plan' });
      } else if (Number(m.mark) < 0 || Number(m.mark) > max) {
        errors.push({
          field: `student:${m.studentId}/component:${m.componentId}`,
          message: `Mark ${m.mark} out of range 0..${max}`,
        });
      }
    }
    if (errors.length) throw AppError.unprocessable('One or more marks are invalid', errors);

    const affected = await this.repo.bulkUpsertMarks(marksData, this.#actorName(actor));
    await this.#audit(actor, 'Update', 'AssessmentPlan', planId, {
      after: { marksEntered: marksData.length, rowsAffected: affected },
    });
    return { rowsAffected: affected };
  }

  async #requirePlan(planId) {
    const plan = await this.repo.getPlanById(planId);
    if (!plan) throw AppError.notFound('AssessmentPlan', planId);
    return plan;
  }

  // ==========================================================================
  // Final grade computation
  // ==========================================================================

  /**
   * Compute weighted final grades for every enrolled student, map to letter grade
   * via the applicable grading scale, and persist to the section's grade sheet
   * (which is (re)created in Draft state).
   * @param {number} sectionId
   * @param {object} actor
   */
  async computeAndSaveFinalGrades(sectionId, actor) {
    const planDetail = await this.repo.getAssessmentPlan(sectionId);
    if (!planDetail) throw AppError.notFound('AssessmentPlan for section', sectionId);
    if (planDetail.plan.Status === 'Draft') {
      throw AppError.conflict('Publish the assessment plan before computing grades');
    }

    const scaleResult = await this.repo.getApplicableGradingScale({});
    if (!scaleResult || scaleResult.grades.length === 0) {
      throw AppError.unprocessable('No grading scale is configured');
    }
    const grades = scaleResult.grades;
    const resolve = (percent) =>
      grades.find((g) => percent >= Number(g.MinPercent) && percent <= Number(g.MaxPercent)) ?? null;

    const computed = await this.repo.computeSectionGrades(sectionId);
    const sheetId = await this.repo.getOrCreateGradeSheet({
      sectionId,
      semesterId: planDetail.plan.SemesterId,
      createdBy: this.#actorName(actor),
    });

    const entries = computed.map((row) => {
      const percent = round2(row.TotalPercent ?? 0);
      const g = resolve(percent);
      return {
        studentId: row.StudentId,
        enrollmentId: row.EnrollmentId,
        totalPercent: percent,
        letterGrade: g?.LetterGrade ?? null,
        gradePoints: g ? round2(g.GradePoints) : null,
        isPassed: g ? !!g.IsPassing : null,
        isAbsent: 0,
      };
    });

    await this.repo.bulkUpsertGradeEntries(sheetId, entries, this.#actorName(actor));
    await this.repo.updateGradeSheetStatus(sheetId, 'Draft', this.#actorName(actor));
    await this.#audit(actor, 'Update', 'SectionGradeSheet', sheetId, {
      after: { sectionId, computedCount: entries.length },
    });
    return this.repo.getGradeSheet(sectionId);
  }

  // ==========================================================================
  // Grade sheet workflow
  // ==========================================================================

  async #requireSheet(sheetId) {
    const sheet = await this.repo.getGradeSheetById(sheetId);
    if (!sheet) throw AppError.notFound('SectionGradeSheet', sheetId);
    return sheet;
  }

  /** Submit a grade sheet for approval (Draft → Submitted); starts WF-GRD-SUBMISSION. */
  async submitGradeSheet(sheetId, actor) {
    const sheet = await this.#requireSheet(sheetId);
    if (sheet.Status !== 'Draft') {
      throw AppError.conflict(`Only a Draft sheet can be submitted (current: ${sheet.Status})`);
    }
    const workflowInstanceId = await this.#startWorkflow('WF-GRD-SUBMISSION', {
      sheetId,
      sectionId: sheet.SectionId,
      semesterId: sheet.SemesterId,
      submittedBy: this.#actorName(actor),
      initiatedByUserId: actor?.userId ?? null,
    });
    await this.repo.updateGradeSheetStatus(sheetId, 'Submitted', this.#actorName(actor), workflowInstanceId);
    await this.#audit(actor, 'Update', 'SectionGradeSheet', sheetId, {
      before: { status: 'Draft' },
      after: { status: 'Submitted', workflowInstanceId },
    });
    await this.#notify({
      event: 'GRADE_SHEET_SUBMITTED',
      sectionId: sheet.SectionId,
      sheetId,
    });
    return this.repo.getGradeSheetById(sheetId);
  }

  /**
   * Approve a grade sheet (Submitted → Approved): propagate grades to enrollments
   * and trigger GPA recalculation for every affected student.
   * @param {number} sheetId
   * @param {object} actor
   */
  async approveGradeSheet(sheetId, actor) {
    const sheet = await this.#requireSheet(sheetId);
    if (sheet.Status !== 'Submitted') {
      throw AppError.conflict(`Only a Submitted sheet can be approved (current: ${sheet.Status})`);
    }
    const by = this.#actorName(actor);
    const affectedStudents = await this.repo.propagateApprovedGrades(sheetId, by);
    await this.repo.updateGradeSheetStatus(sheetId, 'Approved', by, sheet.WorkflowInstanceId);

    for (const studentId of affectedStudents) {
      await this.recalculateStudentGPA(studentId, sheet.SemesterId, actor);
    }

    if (this.workflow?.act && sheet.WorkflowInstanceId) {
      await this.workflow.act(sheet.WorkflowInstanceId, 'Approve', { by, userId: actor?.userId });
    }
    await this.#audit(actor, 'Approve', 'SectionGradeSheet', sheetId, {
      before: { status: 'Submitted' },
      after: { status: 'Approved', affectedStudents: affectedStudents.length },
    });
    return { sheetId, status: 'Approved', affectedStudents: affectedStudents.length };
  }

  /** Return a submitted sheet to Draft with a reason (workflow rejection). */
  async returnGradeSheet(sheetId, reason, actor) {
    const sheet = await this.#requireSheet(sheetId);
    if (sheet.Status !== 'Submitted') {
      throw AppError.conflict(`Only a Submitted sheet can be returned (current: ${sheet.Status})`);
    }
    const by = this.#actorName(actor);
    await this.repo.updateGradeSheetStatus(sheetId, 'Draft', by, sheet.WorkflowInstanceId);
    if (this.workflow?.act && sheet.WorkflowInstanceId) {
      await this.workflow.act(sheet.WorkflowInstanceId, 'Reject', { by, reason, userId: actor?.userId });
    }
    await this.#audit(actor, 'Reject', 'SectionGradeSheet', sheetId, {
      before: { status: 'Submitted' },
      after: { status: 'Draft', reason },
    });
    await this.#notify({ event: 'GRADE_SHEET_RETURNED', sheetId, reason });
    return this.repo.getGradeSheetById(sheetId);
  }

  /** Publish an approved grade sheet (Approved → Published) and notify students. */
  async publishGradeSheet(sheetId, actor) {
    const sheet = await this.#requireSheet(sheetId);
    if (sheet.Status !== 'Approved') {
      throw AppError.conflict(`Only an Approved sheet can be published (current: ${sheet.Status})`);
    }

    // Additive check (WP-3.5 Exam Management Depth): block publication while any
    // unresolved ExamIncident with GradeHold=1 affects a student in this section.
    const holds = await this.repo.getGradeHoldIncidentsForSection(sheet.SectionId);
    if (holds.length > 0) {
      throw AppError.conflict(
        `Grade-sheet publication blocked: ${holds.length} unresolved exam incident(s) with a grade hold affect this section`,
        holds.map((h) => ({
          field: `student:${h.StudentId}`,
          message: `Incident #${h.IncidentId} (${h.IncidentType}) on exam #${h.ExamId} is unresolved with a grade hold`,
        })),
      );
    }

    await this.repo.updateGradeSheetStatus(sheetId, 'Published', this.#actorName(actor));
    await this.#audit(actor, 'Update', 'SectionGradeSheet', sheetId, {
      before: { status: 'Approved' },
      after: { status: 'Published' },
    });
    await this.#notify({ event: 'GRADES_PUBLISHED', sectionId: sheet.SectionId, sheetId });
    return this.repo.getGradeSheetById(sheetId);
  }

  // ==========================================================================
  // GPA engine
  // ==========================================================================

  /**
   * Recompute a student's Term GPA and CGPA, apply the configured repeat policy,
   * persist term + aggregate records, then evaluate academic standing.
   * @param {number} studentId
   * @param {number} semesterId
   * @param {object} actor
   */
  async recalculateStudentGPA(studentId, semesterId, actor) {
    const by = this.#actorName(actor);
    const policies = await this.repo.getPolicies(['gpa.repeatPolicy']);
    const repeatPolicy = policies['gpa.repeatPolicy'] ?? 'ReplaceHighest';

    // ---- Term GPA (this semester's countable enrollments) ----
    const termEnr = (await this.repo.getSemesterEnrollmentsForGPA(studentId, semesterId)).filter(
      (e) => e.IsCountedInGPA,
    );
    const termCredits = termEnr.reduce((s, e) => s + Number(e.CreditHours), 0);
    const termQuality = termEnr.reduce((s, e) => s + Number(e.GradePoints) * Number(e.CreditHours), 0);
    const termGPA = termCredits > 0 ? round2(termQuality / termCredits) : 0;
    const termAttempted = termCredits;
    const termEarned = termEnr.filter((e) => e.IsPassed).reduce((s, e) => s + Number(e.CreditHours), 0);

    // ---- Cumulative GPA with repeat policy ----
    const allEnr = await this.repo.getAllEnrollmentsForGPA(studentId);
    const selected = this.#applyRepeatPolicy(allEnr, repeatPolicy);
    const cgpaCredits = selected.reduce((s, e) => s + Number(e.CreditHours), 0);
    const cgpaQuality = selected.reduce((s, e) => s + Number(e.GradePoints) * Number(e.CreditHours), 0);
    const cumulativeGPA = cgpaCredits > 0 ? round2(cgpaQuality / cgpaCredits) : 0;
    const totalEarned = selected.filter((e) => e.IsPassed).reduce((s, e) => s + Number(e.CreditHours), 0);

    await this.repo.upsertTermRecord({
      studentId,
      semesterId,
      termGPA,
      cumulativeGPA,
      attempted: termAttempted,
      earned: termEarned,
      by,
    });
    await this.repo.updateStudentAggregate(studentId, cumulativeGPA, totalEarned, by);

    const standing = await this.evaluateAcademicStanding(
      studentId,
      semesterId,
      { termGPA, cumulativeGPA, attempted: termAttempted, earned: termEarned },
      actor,
    );

    await this.#audit(actor, 'Update', 'Student', studentId, {
      after: { semesterId, termGPA, cumulativeGPA, totalEarned, standing: standing.AcademicStanding },
    });
    return { studentId, semesterId, termGPA, cumulativeGPA, totalEarned, standing };
  }

  /**
   * Select which attempts count toward CGPA per the repeat policy.
   * - ReplaceHighest: keep the highest-GradePoints attempt per course.
   * - ReplaceLatest : keep the latest (highest SemesterId) attempt per course.
   * - CountAll       : every attempt counts.
   * @param {object[]} enrollments
   * @param {string} policy
   */
  #applyRepeatPolicy(enrollments, policy) {
    if (policy === 'CountAll') return enrollments;
    const bestByCourse = new Map();
    for (const e of enrollments) {
      const current = bestByCourse.get(e.CourseId);
      if (!current) {
        bestByCourse.set(e.CourseId, e);
        continue;
      }
      const better =
        policy === 'ReplaceLatest'
          ? Number(e.SemesterId) > Number(current.SemesterId)
          : Number(e.GradePoints) > Number(current.GradePoints);
      if (better) bestByCourse.set(e.CourseId, e);
    }
    return [...bestByCourse.values()];
  }

  /**
   * Evaluate academic standing from CGPA and prior standing history, using
   * configurable thresholds from SystemPolicy. Persists a standing-history row
   * and notifies the student on a negative change.
   * @param {number} studentId
   * @param {number} semesterId
   * @param {{termGPA:number, cumulativeGPA:number, attempted:number, earned:number}} gpa
   * @param {object} actor
   */
  async evaluateAcademicStanding(studentId, semesterId, gpa, actor) {
    // WP-4.3: resolved through the Policy Scope-Cascade — a Program-scoped
    // SystemPolicyOverride (if one exists for this student's ProgramId) takes
    // precedence over the global SystemPolicy value for each threshold below;
    // falls back to the same global-only lookup (and same hardcoded defaults)
    // as before when no override applies, so behavior is unchanged absent an
    // admin-created override.
    const programId = await this.repo.getStudentProgramId(studentId);
    const p = await resolvePolicies(
      [
        'standing.probationCgpa',
        'standing.warningCgpa',
        'standing.suspensionAfter',
        'standing.dismissalAfter',
        'standing.honorsCgpa',
      ],
      { programId },
      {
        // Same hardcoded fallbacks num() below applied pre-WP-4.3, kept explicit
        // here so a key missing from SystemPolicy resolves identically to before
        // (resolvePolicies would otherwise fall back to `null`, and Number(null)
        // is 0 — a silent behavioral change num()'s own NaN-fallback never had).
        'standing.probationCgpa': 2.0,
        'standing.warningCgpa': 2.25,
        'standing.suspensionAfter': 2,
        'standing.dismissalAfter': 3,
        'standing.honorsCgpa': 3.5,
      },
    );
    const probationCgpa = num(p['standing.probationCgpa'], 2.0);
    const warningCgpa = num(p['standing.warningCgpa'], 2.25);
    const suspensionAfter = num(p['standing.suspensionAfter'], 2);
    const dismissalAfter = num(p['standing.dismissalAfter'], 3);
    const honorsCgpa = num(p['standing.honorsCgpa'], 3.5);

    const latest = await this.repo.getLatestStanding(studentId);
    const previousStanding = latest?.AcademicStanding ?? null;

    let standing;
    if (gpa.cumulativeGPA >= warningCgpa) {
      standing = gpa.cumulativeGPA >= honorsCgpa ? 'Honors' : 'GoodStanding';
    } else if (gpa.cumulativeGPA >= probationCgpa) {
      standing = 'Warning';
    } else {
      const priorConsecutive = await this.#countConsecutiveDifficulty(studentId, semesterId);
      const n = priorConsecutive + 1;
      if (n >= dismissalAfter) standing = 'Dismissal';
      else if (n >= suspensionAfter) standing = 'Suspension';
      else standing = 'Probation';
    }

    // Reinstated: a one-time transitional marker for the evaluation where a student
    // climbs back out of academic difficulty (Probation/Suspension/Dismissal) into
    // GoodStanding/Honors. The NEXT semester's evaluation, if still good, will
    // naturally compute as GoodStanding/Honors again since previousStanding will
    // then be 'Reinstated', which does not re-trigger this branch.
    const wasInDifficulty = ['Probation', 'Suspension', 'Dismissal'].includes(previousStanding);
    const climbedOut = standing === 'GoodStanding' || standing === 'Honors';
    if (wasInDifficulty && climbedOut) {
      standing = 'Reinstated';
    }

    await this.repo.upsertStandingHistory({
      studentId,
      semesterId,
      termGPA: gpa.termGPA,
      cumulativeGPA: gpa.cumulativeGPA,
      attempted: gpa.attempted,
      earned: gpa.earned,
      standing,
      previous: previousStanding,
      by: this.#actorName(actor),
    });

    // Honors and Reinstated are equal-or-better than GoodStanding — never a negative
    // (worsening) event — so both rank alongside GoodStanding at 0.
    const negativeRanks = {
      GoodStanding: 0, Honors: 0, Reinstated: 0, Warning: 1, Probation: 2, Suspension: 3, Dismissal: 4,
    };
    const worsened = (negativeRanks[standing] ?? 0) > (negativeRanks[previousStanding] ?? 0);
    // Improved: newly-earned Honors (wasn't already Honors) or any Reinstated
    // transition. Distinct from `worsened` by construction (Honors/Reinstated are
    // both rank 0, so `worsened` can never be true when `improved` is true).
    const improved = standing === 'Reinstated' || (standing === 'Honors' && previousStanding !== 'Honors');
    if (worsened) {
      await this.#notify({
        event: 'ACADEMIC_STANDING_CHANGED',
        studentId,
        semesterId,
        from: previousStanding,
        to: standing,
      });
      await this.#audit(actor, 'Update', 'StudentStandingHistory', studentId, {
        before: { standing: previousStanding },
        after: { standing, semesterId },
      });
    } else if (improved) {
      await this.#notify({
        event: 'ACADEMIC_STANDING_IMPROVED',
        studentId,
        semesterId,
        from: previousStanding,
        to: standing,
      });
      await this.#audit(actor, 'Update', 'StudentStandingHistory', studentId, {
        before: { standing: previousStanding },
        after: { standing, semesterId },
      });
    }
    return { AcademicStanding: standing, PreviousStanding: previousStanding };
  }

  /** Count trailing consecutive difficulty (Probation/Suspension) semesters before `semesterId`. */
  async #countConsecutiveDifficulty(studentId, semesterId) {
    const history = await this.repo.getStandingHistory(studentId);
    const prior = history
      .filter((h) => Number(h.SemesterId) < Number(semesterId))
      .sort((a, b) => Number(b.SemesterId) - Number(a.SemesterId));
    let count = 0;
    for (const row of prior) {
      if (row.AcademicStanding === 'Probation' || row.AcademicStanding === 'Suspension') count += 1;
      else break;
    }
    return count;
  }

  /**
   * Batch-recalculate GPA/standing for every student with countable enrollments
   * in a semester (run after a publication batch).
   * @param {number} semesterId
   * @param {object} actor
   */
  async batchGPARecalculation(semesterId, actor) {
    const studentIds = await this.repo.getStudentsInSemester(semesterId);
    let processed = 0;
    const failures = [];
    for (const studentId of studentIds) {
      try {
        await this.recalculateStudentGPA(studentId, semesterId, actor);
        processed += 1;
      } catch (err) {
        failures.push({ studentId, message: err.message });
      }
    }
    await this.#audit(actor, 'Update', 'Semester', semesterId, {
      after: { batchGpaRecalc: true, total: studentIds.length, processed, failed: failures.length },
    });
    return { semesterId, total: studentIds.length, processed, failures };
  }

  // ==========================================================================
  // Grade change requests
  // ==========================================================================

  /**
   * Raise a grade-change request. Requires an existing (published) grade on the
   * enrollment; the change is applied only after approval.
   * @param {object} data - {sectionId, studentId, enrollmentId, oldGrade, newGrade, reason, supportingDoc}
   * @param {object} actor
   */
  async requestGradeChange(data, actor) {
    if (!data.oldGrade) {
      throw AppError.unprocessable('A published grade must exist before requesting a change');
    }
    if (data.oldGrade === data.newGrade) {
      throw AppError.badRequest('New grade must differ from the current grade');
    }
    const created = await this.repo.createGradeChangeRequest({
      ...data,
      createdBy: this.#actorName(actor),
    });
    // Uses the workflow catalogue's canonical code for grade changes
    // (19_Workflow_Engine.sql seeds WF-ACA-GRADECHG, not WF-GRD-CHANGE).
    const workflowInstanceId = await this.#startWorkflow('WF-ACA-GRADECHG', {
      requestId: created.RequestId,
      requestNumber: created.RequestNumber,
      studentId: data.studentId,
      initiatedByUserId: actor?.userId ?? null,
    });
    if (workflowInstanceId) {
      await this.repo.updateGradeChangeStatus(
        created.RequestId,
        'Submitted',
        this.#actorName(actor),
        workflowInstanceId,
      );
    }
    await this.#audit(actor, 'Create', 'GradeChangeRequest', created.RequestId, {
      after: { ...data, requestNumber: created.RequestNumber },
    });
    return created;
  }

  /**
   * Approve a grade-change request: apply the new grade to entry + enrollment and
   * re-trigger GPA recalculation.
   * @param {number} requestId
   * @param {object} actor
   */
  async approveGradeChange(requestId, actor) {
    const req = await this.repo.getGradeChangeRequestById(requestId);
    if (!req) throw AppError.notFound('GradeChangeRequest', requestId);
    if (req.Status !== 'Submitted' && req.Status !== 'UnderReview') {
      throw AppError.conflict(`Request cannot be approved in status ${req.Status}`);
    }

    const scaleResult = await this.repo.getApplicableGradingScale({});
    if (!scaleResult) throw AppError.unprocessable('No grading scale is configured');
    const gradeRow = scaleResult.grades.find((g) => g.LetterGrade === req.NewGrade);
    if (!gradeRow) {
      throw AppError.unprocessable(`New grade '${req.NewGrade}' is not valid in the grading scale`);
    }

    await this.repo.applyGradeChange(
      req,
      round2(gradeRow.GradePoints),
      !!gradeRow.IsPassing,
      this.#actorName(actor),
    );
    await this.repo.updateGradeChangeStatus(requestId, 'Approved', this.#actorName(actor));

    // Re-trigger GPA recalc for the affected student across the change's semester.
    const sheet = await this.repo.getGradeSheet(req.SectionId);
    const semesterId = sheet?.sheet?.SemesterId;
    if (semesterId) await this.recalculateStudentGPA(req.StudentId, semesterId, actor);

    if (this.workflow?.act && req.WorkflowInstanceId) {
      await this.workflow.act(req.WorkflowInstanceId, 'Approve', { by: this.#actorName(actor), userId: actor?.userId });
    }
    await this.#audit(actor, 'Approve', 'GradeChangeRequest', requestId, {
      before: { grade: req.OldGrade },
      after: { grade: req.NewGrade },
    });
    await this.#notify({ event: 'GRADE_CHANGE_APPROVED', requestId, studentId: req.StudentId });
    return this.repo.getGradeChangeRequestById(requestId);
  }

  /** Reject a grade-change request with a reason. */
  async rejectGradeChange(requestId, reason, actor) {
    const req = await this.repo.getGradeChangeRequestById(requestId);
    if (!req) throw AppError.notFound('GradeChangeRequest', requestId);
    await this.repo.updateGradeChangeStatus(requestId, 'Rejected', this.#actorName(actor));
    if (this.workflow?.act && req.WorkflowInstanceId) {
      await this.workflow.act(req.WorkflowInstanceId, 'Reject', { by: this.#actorName(actor), reason, userId: actor?.userId });
    }
    await this.#audit(actor, 'Reject', 'GradeChangeRequest', requestId, { after: { reason } });
    return this.repo.getGradeChangeRequestById(requestId);
  }

  async listGradeChangeRequests(filters) {
    return this.repo.getGradeChangeRequests(filters);
  }

  // ==========================================================================
  // Reads (transcript, GPA, standing, exams)
  // ==========================================================================

  getAssessmentPlan(sectionId) {
    return this.repo.getAssessmentPlan(sectionId);
  }
  getSectionMarks(planId) {
    return this.repo.getSectionMarks(planId);
  }
  getGradeSheet(sectionId) {
    return this.repo.getGradeSheet(sectionId);
  }
  getGpaHistory(studentId) {
    return this.repo.getGpaHistory(studentId);
  }
  getStandingHistory(studentId) {
    return this.repo.getStandingHistory(studentId);
  }
  /** Students whose latest standing for a semester is Honors or Reinstated. */
  getHonorsList(semesterId) {
    return this.repo.getHonorsList(semesterId);
  }
  getTranscript(studentId) {
    return this.repo.getStudentTranscriptData(studentId);
  }

  // ---- Exams ----
  getExamSchedules(sectionId) {
    return this.repo.getExamSchedules(sectionId);
  }
  listExams(filters) {
    return this.repo.listExamSchedules(filters);
  }
  /**
   * Hard-constraint gate for a proposed exam slot (W6-1). The PRD specifies the
   * Phase-7 conflict engine be reused for exams; the concrete constraints differ
   * (exams are dated, not weekly-recurring), so this mirrors its shape rather
   * than its SQL. Throws on the first violation with a machine-readable
   * `details.type`, matching the timetable module's conflict-error style.
   */
  async #assertExamSlotFree(data, excludeExamId = null) {
    if (data.startTime >= data.endTime) {
      throw AppError.badRequest('Exam StartTime must be before EndTime');
    }

    // Per-day cap is a real policy, resolved through the scope cascade so a
    // faculty or program can tighten it (default 2, the common registrar rule).
    const { 'exams.maxPerDayPerStudent': maxRaw } = await resolvePolicies(
      ['exams.maxPerDayPerStudent'],
      { programId: data.programId ?? null, campusId: data.campusId ?? null },
      { 'exams.maxPerDayPerStudent': 2 },
    );
    const maxExamsPerDay = num(maxRaw, 2);

    const c = await this.repo.findExamConflicts({ ...data, excludeExamId, maxExamsPerDay });

    if (c.roomMissing) {
      throw AppError.unprocessable(`Room ${c.roomMissing.roomId} does not exist or is inactive`, [
        { field: 'roomId', message: 'Unknown room', type: 'ROOM_NOT_AVAILABLE' },
      ]);
    }
    if (c.roomNotBookable) {
      throw AppError.unprocessable(`Room ${c.roomNotBookable.RoomCode} is not bookable`, [
        { field: 'roomId', message: 'Room is not bookable', type: 'ROOM_NOT_BOOKABLE' },
      ]);
    }
    if (c.capacity) {
      throw AppError.unprocessable(
        `Room ${c.capacity.RoomCode} seats ${c.capacity.Capacity} but ${c.capacity.RosterSize} students are enrolled`,
        [{ field: 'roomId', message: 'Room capacity exceeded', type: 'ROOM_CAPACITY_EXCEEDED' }],
      );
    }
    if (c.room) {
      throw AppError.conflict(
        `Room is already booked for ${c.room.OtherCourseCode} from ${c.room.OtherStartTime} to ${c.room.OtherEndTime}`,
        [{ field: 'roomId', message: 'Room double-booked', type: 'EXAM_ROOM_CONFLICT', otherExamId: c.room.OtherExamId }],
      );
    }
    if (c.student) {
      throw AppError.conflict(
        `${c.student.StudentName} (${c.student.StudentNumber}) already sits ${c.student.OtherCourseCode} from ${c.student.OtherStartTime} to ${c.student.OtherEndTime}`,
        [{ field: 'startTime', message: 'Student exam clash', type: 'EXAM_STUDENT_CONFLICT', studentId: c.student.StudentId }],
      );
    }
    if (c.perDay) {
      throw AppError.unprocessable(
        `${c.perDay.StudentName} (${c.perDay.StudentNumber}) already has ${c.perDay.ExamCount} exam(s) that day; the limit is ${maxExamsPerDay}`,
        [{ field: 'examDate', message: 'Max exams per day exceeded', type: 'EXAM_MAX_PER_DAY', studentId: c.perDay.StudentId }],
      );
    }
    if (c.invigilator) {
      throw AppError.conflict(
        `Invigilator ${c.invigilator.StaffId} is already assigned to ${c.invigilator.OtherCourseCode} at this time`,
        [{ field: 'invigilatorIds', message: 'Invigilator double-booked', type: 'EXAM_INVIGILATOR_CONFLICT' }],
      );
    }
  }

  async createExam(data, actor) {
    await this.#assertExamSlotFree(data);
    const examId = await this.repo.createExamSchedule({ ...data, createdBy: this.#actorName(actor) });
    await this.#audit(actor, 'Create', 'ExamSchedule', examId, { after: data });
    return this.repo.getExamSchedules(data.sectionId);
  }
  async updateExam(id, data, actor) {
    // Re-validate a reschedule against everything except this exam's own row.
    const existing = await this.repo.getExamById(id);
    if (!existing) throw AppError.notFound('ExamSchedule', id);
    await this.#assertExamSlotFree(
      {
        sectionId: existing.SectionId,
        semesterId: existing.SemesterId,
        examDate: data.examDate,
        startTime: data.startTime,
        endTime: data.endTime,
        roomId: data.roomId ?? null,
        invigilatorIds: data.invigilatorIds ?? null,
      },
      id,
    );
    const ok = await this.repo.updateExamSchedule(id, { ...data, modifiedBy: this.#actorName(actor) });
    if (!ok) throw AppError.notFound('ExamSchedule', id);
    await this.#audit(actor, 'Update', 'ExamSchedule', id, { after: data });
    return { examId: id, updated: true };
  }
  async markExamAttendance(examId, records, actor) {
    const affected = await this.repo.upsertExamAttendance(examId, records, this.#actorName(actor));
    await this.#audit(actor, 'Update', 'ExamAttendance', examId, {
      after: { marked: records.length, rowsAffected: affected },
    });
    return { examId, rowsAffected: affected };
  }

  // ==========================================================================
  // Exam Depth — Make-up Exams, Seats, Invigilators, Roster, Incidents (WP-3.5)
  // ==========================================================================

  /**
   * Check whether a student has an Approved attendance excuse covering the
   * missed exam's date. Read-only lookup against the Attendance module (owns
   * AttendanceExcuse); returns false (never throws) if that lookup fails so a
   * transient dependency issue fails closed rather than crashing exam creation.
   * @param {number} studentId
   * @param {{ExamDate: string|Date}} parentExam
   */
  async #hasApprovedExcuseForExam(studentId, parentExam) {
    try {
      const excuses = await attendanceRepository.getStudentExcuses(studentId, { status: 'Approved' });
      const missed = new Date(parentExam.ExamDate);
      return excuses.some((ex) => {
        const from = new Date(ex.DateFrom);
        const to = new Date(ex.DateTo);
        return missed >= from && missed <= to;
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[grading] attendance-excuse eligibility lookup failed:', err.message);
      return false;
    }
  }

  /**
   * Create a make-up exam linked to a parent exam. Only permitted for a student
   * who holds an Approved attendance-excuse record covering the parent exam's date.
   * @param {number} parentExamId
   * @param {{studentId:number, examDate:string, startTime:string, endTime:string, roomId?:number|null, notes?:string|null}} data
   * @param {object} actor
   */
  async createMakeupExam(parentExamId, data, actor) {
    const parent = await this.repo.getExamById(parentExamId);
    if (!parent) throw AppError.notFound('ExamSchedule (parent)', parentExamId);
    if (data.startTime >= data.endTime) {
      throw AppError.badRequest('Exam StartTime must be before EndTime');
    }

    const eligible = await this.#hasApprovedExcuseForExam(data.studentId, parent);
    if (!eligible) {
      throw AppError.unprocessable(
        'Student has no Approved attendance excuse covering the missed exam date; a make-up exam cannot be created',
      );
    }

    const examId = await this.repo.createMakeupExam(parentExamId, data, { by: this.#actorName(actor) });
    await this.#audit(actor, 'Create', 'ExamSchedule', examId, {
      after: { parentExamId, studentId: data.studentId, examDate: data.examDate },
    });
    return this.repo.getExamById(examId);
  }

  /**
   * Assign exam seats in bulk. Rejects (409) if any room's capacity would be
   * exceeded — enforced in the repository against dbo.Room.Capacity.
   * @param {number} examId
   * @param {Array<{studentId:number, roomId?:number|null, seatNumber?:string|null}>} assignments
   * @param {object} actor
   */
  async assignSeats(examId, assignments, actor) {
    const exam = await this.repo.getExamById(examId);
    if (!exam) throw AppError.notFound('ExamSchedule', examId);
    const affected = await this.repo.assignSeats(examId, assignments, { by: this.#actorName(actor) });
    await this.#audit(actor, 'Update', 'ExamSeatAssignment', examId, {
      after: { assigned: assignments.length, rowsAffected: affected },
    });
    return { examId, rowsAffected: affected };
  }

  /**
   * Assign invigilators to an exam. At most one Chief per exam.
   * @param {number} examId
   * @param {Array<{staffId:number, role:'Chief'|'Assistant'}>} invigilators
   * @param {object} actor
   */
  async assignInvigilators(examId, invigilators, actor) {
    const exam = await this.repo.getExamById(examId);
    if (!exam) throw AppError.notFound('ExamSchedule', examId);
    const chiefCount = invigilators.filter((i) => i.role === 'Chief').length;
    if (chiefCount > 1) {
      throw AppError.unprocessable('At most one Chief invigilator may be assigned per exam');
    }
    const affected = await this.repo.assignInvigilators(examId, invigilators, { by: this.#actorName(actor) });
    await this.#audit(actor, 'Update', 'ExamInvigilator', examId, {
      after: { assigned: invigilators.length, rowsAffected: affected },
    });
    return { examId, rowsAffected: affected };
  }

  /**
   * Full roster for an exam: enrolled students with seat/attendance and a
   * read-only barred flag, plus seat/invigilator/incident detail for the UI.
   * @param {number} examId
   */
  async getExamRoster(examId) {
    const rosterData = await this.repo.getRosterWithBarredFlag(examId);
    if (!rosterData) throw AppError.notFound('ExamSchedule', examId);
    const [seatAssignments, invigilators, incidents] = await Promise.all([
      this.repo.getSeatAssignments(examId),
      this.repo.getInvigilators(examId),
      this.repo.getIncidents(examId),
    ]);
    return { ...rosterData, seatAssignments, invigilators, incidents };
  }

  /**
   * Report an exam incident, optionally flagging a grade hold for the student.
   * @param {number} examId
   * @param {{studentId?:number|null, incidentType:string, description?:string|null, gradeHold?:boolean}} data
   * @param {object} actor
   */
  async reportIncident(examId, data, actor) {
    const exam = await this.repo.getExamById(examId);
    if (!exam) throw AppError.notFound('ExamSchedule', examId);
    const incidentId = await this.repo.reportIncident(examId, data, { by: this.#actorName(actor) });
    await this.#audit(actor, 'Create', 'ExamIncident', incidentId, { after: { examId, ...data } });
    if (data.gradeHold) {
      await this.#notify({ event: 'EXAM_INCIDENT_GRADE_HOLD', examId, studentId: data.studentId ?? null, incidentId });
    }
    return { incidentId, examId };
  }
}

/* ----------------------------------------------------------------------------
 * Production wiring: adapt the class's injected-collaborator contracts
 * ({start, act} and {send}) onto the real data-driven engines. The class stays
 * DI-testable; only the singleton below is bound to live infrastructure.
 * ------------------------------------------------------------------------- */

const WF_ENTITY = {
  'WF-GRD-SUBMISSION': { entityType: 'SectionGradeSheet', idKey: 'sheetId' },
  'WF-ACA-GRADECHG': { entityType: 'GradeChangeRequest', idKey: 'requestId' },
};

const workflowAdapter = {
  async start(code, context) {
    const meta = WF_ENTITY[code];
    if (!meta) throw new Error(`Unknown grading workflow code '${code}'`);
    const { instanceId } = await wfService.submit(code, meta.entityType, context[meta.idKey], {
      initiatedByUserId: context.initiatedByUserId ?? null,
      context,
    });
    return { instanceId };
  },
  /**
   * Keep the mirrored workflow instance in sync with a module-side decision.
   * The actor already passed the grades API's own RBAC gate (GRADES:APPROVE /
   * GRADE_CHANGE:APPROVE); if they are not the workflow step's assigned
   * approver, fall back to the audited Override path rather than leaving a
   * permanently-open instance that would block resubmission.
   */
  async act(instanceId, action, { userId, by, reason } = {}) {
    const comment = reason ?? `${action} via Grades module by ${by ?? userId ?? 'system'}`;
    try {
      await wfService.act(instanceId, action, { userId, comment });
    } catch {
      try {
        await wfService.act(instanceId, action, { userId, comment, override: true });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[grading] workflow ${action} on instance #${instanceId} failed:`, err.message);
      }
    }
  },
};

/** Map each grading event to its notification recipients + entity anchor. */
async function resolveGradingDispatch(event, data) {
  const toRecipient = (c) => ({ userId: c.UserId ?? null, email: c.Email ?? null, phone: c.Phone ?? null });
  if (event === 'GRADES_PUBLISHED') {
    const contacts = await assessmentRepository.findSectionStudentContacts(data.sectionId);
    return { recipients: contacts.map(toRecipient), entityType: 'SectionGradeSheet', entityId: data.sheetId };
  }
  if (data.studentId != null) {
    const contact = await assessmentRepository.findStudentContact(data.studentId);
    return {
      recipients: contact ? [toRecipient(contact)] : [],
      entityType: data.requestId != null ? 'GradeChangeRequest' : data.incidentId != null ? 'ExamIncident' : 'Student',
      entityId: data.requestId ?? data.incidentId ?? data.studentId,
    };
  }
  // Staff-directed events (sheet submitted/returned, incident holds without a
  // student) resolve recipients from the rule's RoleMembers — none needed here.
  return {
    recipients: [],
    entityType: data.sheetId != null ? 'SectionGradeSheet' : data.incidentId != null ? 'ExamIncident' : null,
    entityId: data.sheetId ?? data.incidentId ?? null,
  };
}

const notificationAdapter = {
  async send({ event, ...data }) {
    const { recipients, entityType, entityId } = await resolveGradingDispatch(event, data);
    await engineNotify(event, { data, recipients, entityType, entityId });
  },
};

export const gradingService = new GradingService({
  workflow: workflowAdapter,
  notifications: notificationAdapter,
});
export default gradingService;
