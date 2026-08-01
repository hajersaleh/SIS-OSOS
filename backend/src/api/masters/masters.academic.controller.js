/**
 * @file api/masters/masters.academic.controller.js
 * @description Controllers over the existing academicService: programs, majors,
 * courses (+prerequisites), study plans (+categories/courses/clone/validate),
 * academic years, semesters (+registration windows, calendar), batches, and
 * grading scales.
 */

import { asyncHandler } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { actorContext, ok, toInt, toBool } from '../_helpers.js';
import academicService from '../../services/academic.service.js';
import { PROGRAM_SORT, COURSE_SORT, STUDYPLAN_SORT } from '../../repositories/academic.repository.js';

function pagedFilters(req, allowedSort, extra = {}) {
  const pg = parsePagination(req.query, { allowedSort });
  return {
    page: pg.page,
    size: pg.size,
    offset: pg.offset,
    sort: pg.sort,
    search: req.query.search,
    isActive: toBool(req.query.isActive),
    ...extra,
  };
}

/* ------------------------------ Programs -------------------------------- */

export const listPrograms = asyncHandler(async (req, res) => {
  const { data, meta } = await academicService.listPrograms(
    pagedFilters(req, PROGRAM_SORT, {
      programType: req.query.programType,
      facultyId: toInt(req.query.facultyId),
      departmentId: toInt(req.query.departmentId),
    })
  );
  ok(res, data, meta);
});
export const getProgram = asyncHandler(async (req, res) => ok(res, await academicService.getProgramDetail(req.params.id)));
export const createProgram = asyncHandler(async (req, res) =>
  ok(res, await academicService.createProgram(req.body, actorContext(req)), null, 201)
);
export const updateProgram = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateProgram(req.params.id, req.body, actorContext(req)))
);
export const deleteProgram = asyncHandler(async (req, res) => {
  await academicService.deleteProgram(req.params.id, actorContext(req));
  ok(res, { deactivated: true });
});
export const listMajors = asyncHandler(async (req, res) => ok(res, await academicService.listMajors(req.params.id)));
export const addMajor = asyncHandler(async (req, res) =>
  ok(res, await academicService.addMajor(req.params.id, req.body, actorContext(req)), null, 201)
);
export const listRequirements = asyncHandler(async (req, res) =>
  ok(res, await academicService.listRequirements(req.params.id))
);
export const addRequirement = asyncHandler(async (req, res) =>
  ok(res, await academicService.addRequirement(req.params.id, req.body, actorContext(req)), null, 201)
);
export const updateRequirement = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateRequirement(req.params.id, req.params.reqId, req.body, actorContext(req)))
);
export const removeRequirement = asyncHandler(async (req, res) => {
  await academicService.removeRequirement(req.params.id, req.params.reqId, actorContext(req));
  ok(res, { deactivated: true });
});

/* ------------------------------- Courses -------------------------------- */

export const listCourses = asyncHandler(async (req, res) => {
  const { data, meta } = await academicService.listCourses(
    pagedFilters(req, COURSE_SORT, {
      departmentId: toInt(req.query.departmentId),
      courseType: req.query.courseType,
      courseLevel: toInt(req.query.courseLevel),
      creditHours: toInt(req.query.creditHours),
    })
  );
  ok(res, data, meta);
});
export const getCourse = asyncHandler(async (req, res) => ok(res, await academicService.getCourseDetail(req.params.id)));
export const createCourse = asyncHandler(async (req, res) =>
  ok(res, await academicService.createCourse(req.body, actorContext(req)), null, 201)
);
export const updateCourse = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateCourse(req.params.id, req.body, actorContext(req)))
);
export const deleteCourse = asyncHandler(async (req, res) => {
  await academicService.deleteCourse(req.params.id, actorContext(req));
  ok(res, { deactivated: true });
});
export const listPrerequisites = asyncHandler(async (req, res) =>
  ok(res, await academicService.listPrerequisites(req.params.id))
);
export const addPrerequisite = asyncHandler(async (req, res) =>
  ok(res, await academicService.addPrerequisite(req.params.id, req.body, actorContext(req)), null, 201)
);
export const removePrerequisite = asyncHandler(async (req, res) => {
  await academicService.removePrerequisite(req.params.id, req.params.prereqId, actorContext(req));
  ok(res, { removed: true });
});

/* ----------------------------- Study plans ------------------------------- */

export const listStudyPlans = asyncHandler(async (req, res) => {
  const { data, meta } = await academicService.listStudyPlans(
    pagedFilters(req, STUDYPLAN_SORT, { programId: toInt(req.query.programId) })
  );
  ok(res, data, meta);
});
export const getStudyPlan = asyncHandler(async (req, res) => ok(res, await academicService.getStudyPlanDetail(req.params.id)));
export const createStudyPlan = asyncHandler(async (req, res) =>
  ok(res, await academicService.createStudyPlan(req.body, actorContext(req)), null, 201)
);
export const updateStudyPlan = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateStudyPlan(req.params.id, req.body, actorContext(req)))
);
export const cloneStudyPlan = asyncHandler(async (req, res) =>
  ok(res, await academicService.cloneStudyPlanVersion(req.params.id, actorContext(req)), null, 201)
);
export const validateStudyPlan = asyncHandler(async (req, res) =>
  ok(res, await academicService.validateStudyPlan(req.params.id))
);
export const addPlanCategory = asyncHandler(async (req, res) =>
  ok(res, await academicService.addCategory(req.params.id, req.body, actorContext(req)), null, 201)
);
export const updatePlanCategory = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateCategory(req.params.id, req.params.categoryId, req.body, actorContext(req)))
);
export const deletePlanCategory = asyncHandler(async (req, res) => {
  await academicService.deleteCategory(req.params.id, req.params.categoryId, actorContext(req));
  ok(res, { deleted: true });
});
export const addPlanCourse = asyncHandler(async (req, res) =>
  ok(res, await academicService.addCourseToStudyPlan(req.params.id, req.params.categoryId, req.body, actorContext(req)), null, 201)
);
export const removePlanCourse = asyncHandler(async (req, res) => {
  await academicService.removeCourseFromStudyPlan(req.params.id, req.params.planCourseId, actorContext(req));
  ok(res, { removed: true });
});

/* --------------------------- Years & semesters --------------------------- */

export const listYears = asyncHandler(async (_req, res) => ok(res, await academicService.listAcademicYears()));
export const createYear = asyncHandler(async (req, res) =>
  ok(res, await academicService.createAcademicYear(req.body, actorContext(req)), null, 201)
);
export const setCurrentYear = asyncHandler(async (req, res) =>
  ok(res, await academicService.setCurrentAcademicYear(req.params.id, actorContext(req)))
);

export const listSemesters = asyncHandler(async (req, res) =>
  ok(res, await academicService.listSemesters(toInt(req.query.yearId)))
);
export const currentSemester = asyncHandler(async (_req, res) => ok(res, await academicService.getCurrentSemester()));
export const getSemester = asyncHandler(async (req, res) => ok(res, await academicService.getSemesterDetail(req.params.id)));
export const createSemester = asyncHandler(async (req, res) =>
  ok(res, await academicService.createSemester(req.body, actorContext(req)), null, 201)
);
export const updateSemester = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateSemester(req.params.id, req.body, actorContext(req)))
);
export const setCurrentSemester = asyncHandler(async (req, res) =>
  ok(res, await academicService.setCurrentSemester(req.params.id, actorContext(req)))
);
export const openRegistration = asyncHandler(async (req, res) =>
  ok(res, await academicService.openRegistration(req.params.id, req.body?.openDate ?? new Date(), actorContext(req)))
);
export const closeRegistration = asyncHandler(async (req, res) =>
  ok(res, await academicService.closeRegistration(req.params.id, req.body?.closeDate ?? new Date(), actorContext(req)))
);
export const getCalendar = asyncHandler(async (req, res) => ok(res, await academicService.getAcademicCalendar(req.params.id)));
export const addCalendarEvent = asyncHandler(async (req, res) =>
  ok(res, await academicService.addCalendarEvent(req.params.id, req.body, actorContext(req)), null, 201)
);

/* ------------------------------- Batches --------------------------------- */

export const listBatches = asyncHandler(async (req, res) =>
  ok(res, await academicService.listBatches(toInt(req.query.programId)))
);
export const createBatch = asyncHandler(async (req, res) =>
  ok(res, await academicService.createBatch(req.body, actorContext(req)), null, 201)
);
export const updateBatch = asyncHandler(async (req, res) =>
  ok(res, await academicService.updateBatch(req.params.id, req.body, actorContext(req)))
);

/* ---------------------------- Grading scales ----------------------------- */

export const listGradingScales = asyncHandler(async (_req, res) => ok(res, await academicService.listGradingScales()));
export const getGradingScale = asyncHandler(async (req, res) => ok(res, await academicService.getGradingScale(req.params.id)));
export const createGradingScale = asyncHandler(async (req, res) =>
  ok(res, await academicService.createGradingScale(req.body, actorContext(req)), null, 201)
);
export const cloneGradingScale = asyncHandler(async (req, res) =>
  ok(res, await academicService.cloneGradingScale(req.params.id, actorContext(req)), null, 201)
);
