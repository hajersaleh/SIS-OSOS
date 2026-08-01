/**
 * @file services/degree-audit.service.js
 * @description Degree Audit business logic (WP-3.1): a live, computed-on-read
 * "what's left to graduate" report. No caching table, no schema changes —
 * every call recomputes from the current StudentCourseEnrollment/
 * CreditTransferRequest/StudyPlan* state.
 */

import repo from '../repositories/degree-audit.repository.js';
import { AppError } from '../shared/errors.js';

/**
 * Resolve a student's id from context — mirrors registration.service's
 * resolveStudentId (students hard-scoped to self; staff must pass studentId).
 */
export async function resolveStudentId(ctx, requestedStudentId) {
  if (ctx.userType === 'Student') {
    const { default: registrationService } = await import('./registration.service.js');
    return registrationService.resolveStudentId(ctx, requestedStudentId);
  }
  if (!requestedStudentId) throw AppError.badRequest('studentId is required');
  return requestedStudentId;
}

function buildGradeMap(scaleRows) {
  const m = new Map();
  for (const g of scaleRows) m.set(g.LetterGrade, Number(g.GradePoints));
  return m;
}

/**
 * Reduce a student's raw (possibly multi-attempt, e.g. a retake) enrollment
 * rows down to one best-status-per-course: a passed attempt always wins, an
 * in-progress (ungraded) attempt beats a failed one, so a student currently
 * retaking a previously-failed course shows as in-progress, not failed.
 */
function reduceCourseAttempts(rows) {
  const byCourse = new Map();
  for (const r of rows) {
    const passed = r.IsPassed === true || r.IsPassed === 1;
    const inProgress = r.GradePoints === null || r.GradePoints === undefined;
    const rank = passed ? 3 : inProgress ? 2 : 1; // passed > in-progress > failed
    const existing = byCourse.get(r.CourseId);
    if (!existing || rank > existing._rank) {
      byCourse.set(r.CourseId, { ...r, _rank: rank, passed, inProgress });
    }
  }
  return byCourse;
}

/**
 * Build the full degree audit for a student: per-category credit progress
 * (required/earned/in-progress/remaining) plus a course checklist, and a
 * cross-referenced list of unmet prerequisites for anything not yet completed.
 */
export async function getDegreeAudit(studentId) {
  const planCtx = await repo.getStudentPlanContext(studentId);
  if (!planCtx) throw AppError.notFound('Student', studentId);

  const [categories, planCourses, attempts, transfers, gradeScaleRows] = await Promise.all([
    repo.getCategories(planCtx.StudyPlanId),
    repo.getPlanCourses(planCtx.StudyPlanId),
    repo.getStudentCourseAttempts(studentId),
    repo.getApprovedTransfers(studentId),
    repo.getDefaultGradeScaleMap(),
  ]);

  const gradeMap = buildGradeMap(gradeScaleRows);
  const courseStatus = reduceCourseAttempts(attempts);

  const transfersByCourse = new Map();
  for (const t of transfers) {
    if (t.TargetCourseId != null) transfersByCourse.set(t.TargetCourseId, t);
  }

  // Prerequisite satisfaction lookup spans BOTH live passed enrollments AND
  // approved transfer credit (an approved transfer counts as clearing the
  // prerequisite by definition — the registrar already validated equivalence).
  const passedCourseIds = new Set();
  const gradePointsByCourse = new Map();
  for (const [courseId, st] of courseStatus.entries()) {
    if (st.passed) {
      passedCourseIds.add(courseId);
      gradePointsByCourse.set(courseId, Number(st.GradePoints));
    }
  }
  for (const courseId of transfersByCourse.keys()) passedCourseIds.add(courseId);

  const planCourseIds = planCourses.map((c) => c.CourseId);
  const prereqRows = await repo.getPrerequisitesForCourses(planCourseIds);
  const prereqsByCourse = new Map();
  for (const p of prereqRows) {
    if (!prereqsByCourse.has(p.CourseId)) prereqsByCourse.set(p.CourseId, []);
    prereqsByCourse.get(p.CourseId).push(p);
  }

  const categoryMap = new Map(
    categories.map((c) => [
      c.CategoryId,
      {
        categoryId: c.CategoryId,
        categoryName: c.CategoryName,
        categoryType: c.CategoryType,
        requiredCredits: Number(c.RequiredCreditHours),
        earnedCredits: 0,
        inProgressCredits: 0,
        remainingCredits: 0,
        courses: [],
      },
    ])
  );

  const unmetPrerequisites = [];

  for (const pc of planCourses) {
    const cat = categoryMap.get(pc.CategoryId);
    if (!cat) continue; // defensive: category was deactivated after the course mapping was made

    const transfer = transfersByCourse.get(pc.CourseId);
    const status = courseStatus.get(pc.CourseId);
    const creditHours = Number(pc.CreditHours);

    let courseState = 'notTaken';
    let earnedCredits = 0;
    let grade = null;
    let semesterName = null;

    if (transfer) {
      courseState = 'transferred';
      earnedCredits = Number(transfer.EquivalentCredits ?? creditHours);
      grade = transfer.SourceInstitution ? `Transfer — ${transfer.SourceInstitution}` : 'Transfer';
    } else if (status?.passed) {
      courseState = 'completed';
      earnedCredits = creditHours;
      grade = status.FinalGrade;
      semesterName = status.SemesterName;
    } else if (status?.inProgress) {
      courseState = 'inProgress';
      semesterName = status.SemesterName;
    } else if (status) {
      courseState = 'failed';
      grade = status.FinalGrade;
      semesterName = status.SemesterName;
    }

    if (courseState === 'completed' || courseState === 'transferred') {
      cat.earnedCredits += earnedCredits;
    } else if (courseState === 'inProgress') {
      cat.inProgressCredits += creditHours;
    }

    // A course already completed or covered by transfer credit clears its own
    // prerequisite requirement trivially — only flag gaps for courses the
    // student still needs to take (or is currently failing/retaking).
    if (courseState !== 'completed' && courseState !== 'transferred') {
      for (const p of prereqsByCourse.get(pc.CourseId) ?? []) {
        const prereqPassed = passedCourseIds.has(p.PrerequisiteCourseId);
        let minGradeMet = true;
        if (prereqPassed && p.MinGrade) {
          const required = gradeMap.get(p.MinGrade);
          const earned = gradePointsByCourse.get(p.PrerequisiteCourseId);
          if (required != null && earned != null) minGradeMet = earned >= required;
        }
        if (!prereqPassed || !minGradeMet) {
          unmetPrerequisites.push({
            courseId: pc.CourseId,
            courseCode: pc.CourseCode,
            courseName: pc.CourseName,
            prerequisiteCourseId: p.PrerequisiteCourseId,
            prerequisiteCourseCode: p.PrereqCourseCode,
            prerequisiteCourseName: p.PrereqCourseName,
            minGrade: p.MinGrade ?? null,
            reason: !prereqPassed ? 'NotYetPassed' : 'MinGradeNotMet',
          });
        }
      }
    }

    cat.courses.push({
      courseId: pc.CourseId,
      courseCode: pc.CourseCode,
      courseName: pc.CourseName,
      creditHours,
      isCore: Boolean(pc.IsCore),
      suggestedSemester: pc.SuggestedSemester,
      status: courseState,
      grade,
      semesterName,
    });
  }

  for (const cat of categoryMap.values()) {
    cat.remainingCredits = Math.max(0, cat.requiredCredits - cat.earnedCredits - cat.inProgressCredits);
  }

  const categoriesOut = [...categoryMap.values()];
  const totals = categoriesOut.reduce(
    (acc, c) => ({
      requiredCredits: acc.requiredCredits + c.requiredCredits,
      earnedCredits: acc.earnedCredits + c.earnedCredits,
      inProgressCredits: acc.inProgressCredits + c.inProgressCredits,
      remainingCredits: acc.remainingCredits + c.remainingCredits,
    }),
    { requiredCredits: 0, earnedCredits: 0, inProgressCredits: 0, remainingCredits: 0 }
  );

  return {
    studentId,
    studentNumber: planCtx.StudentNumber,
    studentName: planCtx.FullName,
    programId: planCtx.ProgramId,
    programName: planCtx.ProgramName,
    programCode: planCtx.ProgramCode,
    programCreditHoursRequired: planCtx.CreditHoursRequired != null ? Number(planCtx.CreditHoursRequired) : null,
    studyPlanId: planCtx.StudyPlanId,
    planCode: planCtx.PlanCode,
    planName: planCtx.PlanName,
    totals,
    categories: categoriesOut,
    unmetPrerequisites,
  };
}

export default { resolveStudentId, getDegreeAudit };
