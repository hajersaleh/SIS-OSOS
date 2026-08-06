/**
 * @file api/masters/masters.schemas.js
 * @description Zod request schemas for the Masters module (org structure,
 * lookups, and academic-structure entities).
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const categoryIdParam = z.object({
  id: z.coerce.number().int().positive(),
  categoryId: z.coerce.number().int().positive(),
});
export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
    search: z.string().trim().max(200).optional(),
    isActive: z.coerce.boolean().optional(),
  })
  .passthrough();

/* ------------------------------- Org ------------------------------------ */

export const campusCreate = z.object({
  campusCode: z.string().trim().min(1).max(20),
  campusName: z.string().trim().min(1).max(200),
  campusNameAr: z.string().trim().max(200).nullish(),
  address: z.string().trim().max(500).nullish(),
  cityId: z.coerce.number().int().positive(),
  phone: z.string().trim().max(50).nullish(),
  email: z.string().trim().email().max(200).nullish(),
  isDefault: z.boolean().optional(),
}).strict();
export const campusUpdate = campusCreate.omit({ campusCode: true, isDefault: true });

export const nationalityCreate = z.object({
  nationalityCode: z.string().trim().min(1).max(3),
  nationalityName: z.string().trim().min(1).max(150),
}).strict();
export const nationalityUpdate = nationalityCreate.omit({ nationalityCode: true });

export const countryCreate = z.object({
  countryCode: z.string().trim().min(1).max(3),
  countryName: z.string().trim().min(1).max(150),
}).strict();
export const countryUpdate = countryCreate.omit({ countryCode: true });

export const facultyCreate = z.object({
  facultyCode: z.string().trim().min(1).max(20),
  facultyName: z.string().trim().min(1).max(200),
  facultyNameAr: z.string().trim().max(200).nullish(),
  deanName: z.string().trim().max(200).nullish(),
  email: z.string().trim().email().max(200).nullish(),
}).strict();
export const facultyUpdate = facultyCreate.omit({ facultyCode: true });

export const departmentCreate = z.object({
  facultyId: z.coerce.number().int().positive(),
  departmentCode: z.string().trim().min(1).max(20),
  departmentName: z.string().trim().min(1).max(200),
  departmentNameAr: z.string().trim().max(200).nullish(),
  headName: z.string().trim().max(200).nullish(),
  email: z.string().trim().email().max(200).nullish(),
}).strict();
export const departmentUpdate = departmentCreate.omit({ departmentCode: true });

export const staffCreate = z.object({
  departmentId: z.coerce.number().int().positive(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(50).nullish(),
  staffType: z.enum(['Academic', 'Administrative', 'Technical']),
  isLecturer: z.boolean().optional(),
  joinDate: z.coerce.date(),
}).strict();
export const staffUpdate = staffCreate;

/* ------------------------------ Lookups --------------------------------- */

export const cityCreate = z.object({
  countryId: z.coerce.number().int().positive(),
  cityName: z.string().trim().min(1).max(150),
}).strict();

export const lookupValueCreate = z.object({
  lookupCode: z.string().trim().min(1).max(50),
  lookupValue: z.string().trim().min(1).max(200),
  displayOrder: z.coerce.number().int().min(0).default(0),
  parentLookupId: z.coerce.number().int().positive().nullish(),
}).strict();
export const lookupValueUpdate = lookupValueCreate.omit({ lookupCode: true });
export const categoryCodeParam = z.object({ categoryCode: z.string().trim().min(1).max(50) });

/* ----------------------------- Academic ---------------------------------- */

export const programCreate = z.object({
  programCode: z.string().trim().min(1).max(20),
  programName: z.string().trim().min(1).max(200),
  programNameAr: z.string().trim().max(200).nullish(),
  departmentId: z.coerce.number().int().positive(),
  facultyId: z.coerce.number().int().positive(),
  programType: z.enum(['Undergraduate', 'Postgraduate', 'Diploma', 'Certificate', 'Professional']),
  durationYears: z.coerce.number().positive().max(15),
  creditHoursRequired: z.coerce.number().int().positive().max(400),
  minGPA: z.coerce.number().min(0).max(5).nullish(),
  maxCreditHoursPerSem: z.coerce.number().int().positive().max(40).default(18),
  minCreditHoursPerSem: z.coerce.number().int().positive().max(40).default(12),
  isMultiCampus: z.boolean().optional(),
}).strict();
export const programUpdate = programCreate.omit({ programCode: true });

export const majorCreate = z.object({
  majorCode: z.string().trim().min(1).max(20),
  majorName: z.string().trim().min(1).max(200),
  majorNameAr: z.string().trim().max(200).nullish(),
  creditHoursRequired: z.coerce.number().int().positive().max(400),
}).strict();

export const requirementCreate = z.object({
  requirementType: z.enum(['MinGPA', 'MinAge', 'RequiredDocument', 'EnglishScore', 'Interview', 'General']),
  requirementValue: z.coerce.number().min(0).max(999).nullish(),
  documentType: z.string().trim().max(100).nullish(),
  description: z.string().trim().min(1).max(300),
  isMandatory: z.boolean().default(true),
}).strict().superRefine((d, ctx) => {
  if (['MinGPA', 'MinAge', 'EnglishScore'].includes(d.requirementType) && d.requirementValue == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['requirementValue'], message: 'requirementValue is required for this requirement type' });
  }
  if (d.requirementType === 'RequiredDocument' && !d.documentType) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['documentType'], message: 'documentType is required for RequiredDocument' });
  }
});
export const requirementUpdate = requirementCreate;

export const courseCreate = z.object({
  courseCode: z.string().trim().min(1).max(20),
  courseName: z.string().trim().min(1).max(200),
  courseNameAr: z.string().trim().max(200).nullish(),
  departmentId: z.coerce.number().int().positive(),
  creditHours: z.coerce.number().int().min(0).max(12),
  contactHours: z.coerce.number().int().min(0).max(30).nullish(),
  lecHours: z.coerce.number().int().min(0).max(30).nullish(),
  labHours: z.coerce.number().int().min(0).max(30).nullish(),
  tutHours: z.coerce.number().int().min(0).max(30).nullish(),
  courseLevel: z.coerce.number().int().refine((v) => [100, 200, 300, 400, 500, 600].includes(v), {
    message: 'courseLevel must be one of 100, 200, 300, 400, 500, 600',
  }).nullish(),
  courseType: z.enum(['Core', 'Elective', 'Major', 'Service', 'Remedial']).nullish(),
  description: z.string().max(4000).nullish(),
  objectives: z.string().max(4000).nullish(),
  isGraduate: z.boolean().optional(),
  minGradeToPass: z.coerce.number().min(0).max(100).nullish(),
}).strict();
export const courseUpdate = courseCreate.omit({ courseCode: true });

export const prerequisiteCreate = z.object({
  prerequisiteCourseId: z.coerce.number().int().positive(),
  prerequisiteType: z.string().trim().max(50).default('Prerequisite'),
  minGrade: z.string().trim().max(10).nullish(),
}).strict();

export const studyPlanCreate = z.object({
  programId: z.coerce.number().int().positive(),
  majorId: z.coerce.number().int().positive().nullish(),
  planCode: z.string().trim().min(1).max(20),
  planName: z.string().trim().min(1).max(200),
  versionNumber: z.coerce.number().int().positive().default(1),
  effectiveYear: z.coerce.number().int().min(2000).max(2100),
  expiryYear: z.coerce.number().int().min(2000).max(2100).nullish(),
  totalCreditHours: z.coerce.number().int().positive().max(400),
  isCurrent: z.boolean().optional(),
}).strict();
export const studyPlanUpdate = studyPlanCreate.omit({ programId: true, planCode: true, versionNumber: true });

export const planCategoryCreate = z.object({
  categoryName: z.string().trim().min(1).max(200),
  categoryType: z.string().trim().min(1).max(50),
  requiredCreditHours: z.coerce.number().int().min(0).max(400),
  displayOrder: z.coerce.number().int().min(0).default(0),
}).strict();

export const planCourseAdd = z.object({
  courseId: z.coerce.number().int().positive(),
  suggestedSemester: z.coerce.number().int().min(1).max(20).nullish(),
  isCore: z.boolean().default(true),
  substitutableBy: z.coerce.number().int().positive().nullish(),
}).strict();

export const yearCreate = z.object({
  yearCode: z.string().trim().min(1).max(20),
  yearName: z.string().trim().min(1).max(200),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  isCurrent: z.boolean().optional(),
  campusId: z.coerce.number().int().positive().nullish(),
}).strict().refine((d) => d.startDate < d.endDate, { message: 'startDate must precede endDate', path: ['endDate'] });

const semesterBase = z.object({
  academicYearId: z.coerce.number().int().positive(),
  semesterCode: z.string().trim().min(1).max(20),
  semesterName: z.string().trim().min(1).max(200),
  semesterType: z.enum(['Fall', 'Spring', 'Summer', 'Intersession']),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  registrationOpenDate: z.coerce.date().nullish(),
  registrationCloseDate: z.coerce.date().nullish(),
  addDropDeadline: z.coerce.date().nullish(),
  withdrawalDeadline: z.coerce.date().nullish(),
  gradeDeadline: z.coerce.date().nullish(),
  attendanceDeadline: z.coerce.date().nullish(),
  isCurrent: z.boolean().optional(),
});
export const semesterCreate = semesterBase.strict().refine((d) => d.startDate < d.endDate, {
  message: 'startDate must precede endDate',
  path: ['endDate'],
});
export const semesterUpdate = semesterBase.omit({ academicYearId: true, semesterCode: true }).strict();

export const calendarEventCreate = z.object({
  campusId: z.coerce.number().int().positive().nullish(),
  eventType: z.string().trim().min(1).max(50),
  eventName: z.string().trim().min(1).max(200),
  eventDate: z.coerce.date(),
  endDate: z.coerce.date().nullish(),
  description: z.string().max(2000).nullish(),
}).strict();

export const batchCreate = z.object({
  programId: z.coerce.number().int().positive(),
  batchCode: z.string().trim().min(1).max(20),
  batchName: z.string().trim().min(1).max(200),
  academicYearId: z.coerce.number().int().positive(),
  studyPlanId: z.coerce.number().int().positive(),
  maxStudents: z.coerce.number().int().positive().nullish(),
  campusId: z.coerce.number().int().positive().nullish(),
}).strict();

export const gradingScaleCreate = z.object({
  scaleCode: z.string().trim().min(1).max(20),
  scaleName: z.string().trim().min(1).max(200),
  isDefault: z.boolean().optional(),
  grades: z.array(z.object({
    gradeCode: z.string().trim().min(1).max(10),
    minScore: z.coerce.number().min(0).max(100).nullish(),
    maxScore: z.coerce.number().min(0).max(100).nullish(),
    gradePoint: z.coerce.number().min(0).max(5).nullish(),
    isPassing: z.boolean().default(true),
    displayOrder: z.coerce.number().int().min(0).default(0),
  })).min(1),
}).strict();
