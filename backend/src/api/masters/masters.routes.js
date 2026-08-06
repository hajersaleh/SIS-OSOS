/**
 * @file api/masters/masters.routes.js
 * @description Masters module router (mounted at /api/v1/masters).
 *
 * Sections: org structure (campuses/faculties/departments/staff), lookups
 * (countries/cities/nationalities/lookup categories+values), and academic
 * structure (programs/majors/courses/study-plans/years/semesters/batches/
 * grading-scales). Guarded per PRD permission catalogue; every dropdown source
 * is a master table behind a READ endpoint here.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import * as s from './masters.schemas.js';
import * as org from './masters.org.controller.js';
import * as aca from './masters.academic.controller.js';

const router = Router();
router.use(authenticate);

/* ------------------------- Org structure -------------------------------- */

router.get('/campuses', requirePermission('CAMPUS', 'READ'), validate(s.listQuery, 'query'), org.campuses.list);
router.get('/campuses/:id', requirePermission('CAMPUS', 'READ'), validate(s.idParam, 'params'), org.campuses.get);
router.post('/campuses', requirePermission('CAMPUS', 'CREATE'), validate(s.campusCreate), org.campuses.create);
router.put('/campuses/:id', requirePermission('CAMPUS', 'UPDATE'), validateAll({ params: s.idParam, body: s.campusUpdate }), org.campuses.update);
router.delete('/campuses/:id', requirePermission('CAMPUS', 'DELETE'), validate(s.idParam, 'params'), org.campuses.deactivate);

router.get('/faculties', requirePermission('FACULTY', 'READ'), validate(s.listQuery, 'query'), org.faculties.list);
router.get('/faculties/:id', requirePermission('FACULTY', 'READ'), validate(s.idParam, 'params'), org.faculties.get);
router.post('/faculties', requirePermission('FACULTY', 'CREATE'), validate(s.facultyCreate), org.faculties.create);
router.put('/faculties/:id', requirePermission('FACULTY', 'UPDATE'), validateAll({ params: s.idParam, body: s.facultyUpdate }), org.faculties.update);
router.delete('/faculties/:id', requirePermission('FACULTY', 'DELETE'), validate(s.idParam, 'params'), org.faculties.deactivate);

router.get('/departments', requirePermission('DEPARTMENT', 'READ'), validate(s.listQuery, 'query'), org.departments.list);
router.get('/departments/:id', requirePermission('DEPARTMENT', 'READ'), validate(s.idParam, 'params'), org.departments.get);
router.post('/departments', requirePermission('DEPARTMENT', 'CREATE'), validate(s.departmentCreate), org.departments.create);
router.put('/departments/:id', requirePermission('DEPARTMENT', 'UPDATE'), validateAll({ params: s.idParam, body: s.departmentUpdate }), org.departments.update);
router.delete('/departments/:id', requirePermission('DEPARTMENT', 'DELETE'), validate(s.idParam, 'params'), org.departments.deactivate);

router.get('/staff', requirePermission('MASTERS', 'READ'), validate(s.listQuery, 'query'), org.staff.list);
router.get('/staff/:id', requirePermission('MASTERS', 'READ'), validate(s.idParam, 'params'), org.staff.get);
router.post('/staff', requirePermission('MASTERS', 'CREATE'), validate(s.staffCreate), org.staff.create);
router.put('/staff/:id', requirePermission('MASTERS', 'UPDATE'), validateAll({ params: s.idParam, body: s.staffUpdate }), org.staff.update);
router.delete('/staff/:id', requirePermission('MASTERS', 'DELETE'), validate(s.idParam, 'params'), org.staff.deactivate);

/* ------------------------------ Lookups --------------------------------- */

router.get('/lookups/countries', requirePermission('MASTERS', 'READ'), validate(s.listQuery, 'query'), org.countries.list);
router.post('/lookups/countries', requirePermission('MASTERS', 'CREATE'), validate(s.countryCreate), org.countries.create);
router.put('/lookups/countries/:id', requirePermission('MASTERS', 'UPDATE'), validateAll({ params: s.idParam, body: s.countryUpdate }), org.countries.update);
router.delete('/lookups/countries/:id', requirePermission('MASTERS', 'DELETE'), validate(s.idParam, 'params'), org.countries.deactivate);
router.get('/lookups/cities', requirePermission('MASTERS', 'READ'), org.cities);
router.post('/lookups/cities', requirePermission('MASTERS', 'CREATE'), validate(s.cityCreate), org.createCity);
router.get('/lookups/nationalities', requirePermission('MASTERS', 'READ'), validate(s.listQuery, 'query'), org.nationalities.list);
router.post('/lookups/nationalities', requirePermission('MASTERS', 'CREATE'), validate(s.nationalityCreate), org.nationalities.create);
router.put('/lookups/nationalities/:id', requirePermission('MASTERS', 'UPDATE'), validateAll({ params: s.idParam, body: s.nationalityUpdate }), org.nationalities.update);
router.delete('/lookups/nationalities/:id', requirePermission('MASTERS', 'DELETE'), validate(s.idParam, 'params'), org.nationalities.deactivate);
router.get('/lookups/categories', requirePermission('MASTERS', 'READ'), org.lookupCategories);
router.get('/lookups/:categoryCode/values', requirePermission('MASTERS', 'READ'), validate(s.categoryCodeParam, 'params'), org.lookupValues);
router.post('/lookups/:categoryCode/values', requirePermission('MASTERS', 'CREATE'), validateAll({ params: s.categoryCodeParam, body: s.lookupValueCreate }), org.createLookupValue);
router.put('/lookups/:categoryCode/values/:id', requirePermission('MASTERS', 'UPDATE'), validateAll({ params: s.categoryCodeParam.merge(s.idParam), body: s.lookupValueUpdate }), org.updateLookupValue);
router.delete('/lookups/:categoryCode/values/:id', requirePermission('MASTERS', 'DELETE'), validate(s.categoryCodeParam.merge(s.idParam), 'params'), org.deactivateLookupValue);

/* ------------------------------ Programs -------------------------------- */

router.get('/programs', requirePermission('PROGRAM', 'READ'), validate(s.listQuery, 'query'), aca.listPrograms);
router.get('/programs/:id', requirePermission('PROGRAM', 'READ'), validate(s.idParam, 'params'), aca.getProgram);
router.post('/programs', requirePermission('PROGRAM', 'CREATE'), validate(s.programCreate), aca.createProgram);
router.put('/programs/:id', requirePermission('PROGRAM', 'UPDATE'), validateAll({ params: s.idParam, body: s.programUpdate }), aca.updateProgram);
router.delete('/programs/:id', requirePermission('PROGRAM', 'DELETE'), validate(s.idParam, 'params'), aca.deleteProgram);
router.get('/programs/:id/majors', requirePermission('PROGRAM', 'READ'), validate(s.idParam, 'params'), aca.listMajors);
router.post('/programs/:id/majors', requirePermission('PROGRAM', 'UPDATE'), validateAll({ params: s.idParam, body: s.majorCreate }), aca.addMajor);
router.get('/programs/:id/requirements', requirePermission('PROGRAM', 'READ'), validate(s.idParam, 'params'), aca.listRequirements);
router.post('/programs/:id/requirements', requirePermission('PROGRAM', 'UPDATE'), validateAll({ params: s.idParam, body: s.requirementCreate }), aca.addRequirement);
router.put('/programs/:id/requirements/:reqId', requirePermission('PROGRAM', 'UPDATE'), validate(s.requirementUpdate), aca.updateRequirement);
router.delete('/programs/:id/requirements/:reqId', requirePermission('PROGRAM', 'UPDATE'), aca.removeRequirement);

/* ------------------------------- Courses -------------------------------- */

router.get('/courses', requirePermission('COURSE', 'READ'), validate(s.listQuery, 'query'), aca.listCourses);
router.get('/courses/:id', requirePermission('COURSE', 'READ'), validate(s.idParam, 'params'), aca.getCourse);
router.post('/courses', requirePermission('COURSE', 'CREATE'), validate(s.courseCreate), aca.createCourse);
router.put('/courses/:id', requirePermission('COURSE', 'UPDATE'), validateAll({ params: s.idParam, body: s.courseUpdate }), aca.updateCourse);
router.delete('/courses/:id', requirePermission('COURSE', 'DELETE'), validate(s.idParam, 'params'), aca.deleteCourse);
router.get('/courses/:id/prerequisites', requirePermission('COURSE', 'READ'), validate(s.idParam, 'params'), aca.listPrerequisites);
router.post('/courses/:id/prerequisites', requirePermission('COURSE', 'UPDATE'), validateAll({ params: s.idParam, body: s.prerequisiteCreate }), aca.addPrerequisite);
router.delete('/courses/:id/prerequisites/:prereqId', requirePermission('COURSE', 'UPDATE'), aca.removePrerequisite);

/* ----------------------------- Study plans ------------------------------- */

router.get('/study-plans', requirePermission('STUDY_PLAN', 'READ'), validate(s.listQuery, 'query'), aca.listStudyPlans);
router.get('/study-plans/:id', requirePermission('STUDY_PLAN', 'READ'), validate(s.idParam, 'params'), aca.getStudyPlan);
router.post('/study-plans', requirePermission('STUDY_PLAN', 'CREATE'), validate(s.studyPlanCreate), aca.createStudyPlan);
router.put('/study-plans/:id', requirePermission('STUDY_PLAN', 'UPDATE'), validateAll({ params: s.idParam, body: s.studyPlanUpdate }), aca.updateStudyPlan);
router.post('/study-plans/:id/clone', requirePermission('STUDY_PLAN', 'CREATE'), validate(s.idParam, 'params'), aca.cloneStudyPlan);
router.get('/study-plans/:id/validate', requirePermission('STUDY_PLAN', 'READ'), validate(s.idParam, 'params'), aca.validateStudyPlan);
router.post('/study-plans/:id/categories', requirePermission('STUDY_PLAN', 'UPDATE'), validateAll({ params: s.idParam, body: s.planCategoryCreate }), aca.addPlanCategory);
router.put('/study-plans/:id/categories/:categoryId', requirePermission('STUDY_PLAN', 'UPDATE'), validateAll({ params: s.categoryIdParam, body: s.planCategoryCreate.partial() }), aca.updatePlanCategory);
router.delete('/study-plans/:id/categories/:categoryId', requirePermission('STUDY_PLAN', 'UPDATE'), validate(s.categoryIdParam, 'params'), aca.deletePlanCategory);
router.post('/study-plans/:id/categories/:categoryId/courses', requirePermission('STUDY_PLAN', 'UPDATE'), validateAll({ params: s.categoryIdParam, body: s.planCourseAdd }), aca.addPlanCourse);
router.delete('/study-plans/:id/courses/:planCourseId', requirePermission('STUDY_PLAN', 'UPDATE'), aca.removePlanCourse);

/* --------------------------- Years & semesters --------------------------- */

router.get('/academic-years', requirePermission('ACADEMIC_CALENDAR', 'READ'), aca.listYears);
router.post('/academic-years', requirePermission('ACADEMIC_CALENDAR', 'CREATE'), validate(s.yearCreate), aca.createYear);
router.post('/academic-years/:id/set-current', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validate(s.idParam, 'params'), aca.setCurrentYear);

router.get('/semesters', requirePermission('ACADEMIC_CALENDAR', 'READ'), aca.listSemesters);
router.get('/semesters/current', requirePermission('ACADEMIC_CALENDAR', 'READ'), aca.currentSemester);
router.get('/semesters/:id', requirePermission('ACADEMIC_CALENDAR', 'READ'), validate(s.idParam, 'params'), aca.getSemester);
router.post('/semesters', requirePermission('ACADEMIC_CALENDAR', 'CREATE'), validate(s.semesterCreate), aca.createSemester);
router.put('/semesters/:id', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validateAll({ params: s.idParam, body: s.semesterUpdate }), aca.updateSemester);
router.post('/semesters/:id/set-current', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validate(s.idParam, 'params'), aca.setCurrentSemester);
router.post('/semesters/:id/registration/open', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validate(s.idParam, 'params'), aca.openRegistration);
router.post('/semesters/:id/registration/close', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validate(s.idParam, 'params'), aca.closeRegistration);
router.get('/semesters/:id/calendar', requirePermission('ACADEMIC_CALENDAR', 'READ'), validate(s.idParam, 'params'), aca.getCalendar);
router.post('/semesters/:id/calendar', requirePermission('ACADEMIC_CALENDAR', 'UPDATE'), validateAll({ params: s.idParam, body: s.calendarEventCreate }), aca.addCalendarEvent);

/* ------------------------------- Batches --------------------------------- */

router.get('/batches', requirePermission('MASTERS', 'READ'), aca.listBatches);
router.post('/batches', requirePermission('MASTERS', 'CREATE'), validate(s.batchCreate), aca.createBatch);
router.put('/batches/:id', requirePermission('MASTERS', 'UPDATE'), validate(s.idParam, 'params'), aca.updateBatch);

/* ---------------------------- Grading scales ----------------------------- */

router.get('/grading-scales', requirePermission('MASTERS', 'READ'), aca.listGradingScales);
router.get('/grading-scales/:id', requirePermission('MASTERS', 'READ'), validate(s.idParam, 'params'), aca.getGradingScale);
router.post('/grading-scales', requirePermission('MASTERS', 'CREATE'), validate(s.gradingScaleCreate), aca.createGradingScale);
router.post('/grading-scales/:id/clone', requirePermission('MASTERS', 'CREATE'), validate(s.idParam, 'params'), aca.cloneGradingScale);

export default router;
