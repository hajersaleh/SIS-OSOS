/**
 * @file api/students/student.schemas.js
 * @description Zod request schemas for the Student Management API. Each schema
 * validates a single request source (body/query/params). The `validate`
 * middleware (shared/validation.js) applies these and throws a VALIDATION_ERROR
 * AppError with field details on failure.
 */

import { z } from 'zod';

const StudentStatusEnum = z.enum([
  'Active',
  'OnLeave',
  'Suspended',
  'Withdrawn',
  'Dismissed',
  'GraduationPending',
  'Graduated',
  'Alumni',
]);

/** Coerce a route/query numeric id into a positive integer. */
const idParam = z.coerce.number().int().positive();

/** :id path parameter. */
export const studentIdParamSchema = z.object({
  id: idParam,
});

/** :id + :holdId path parameters. */
export const holdParamSchema = z.object({
  id: idParam,
  holdId: idParam,
});

/** List query: pagination + filters. */
export const listStudentsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  size: z.coerce.number().int().positive().max(200).optional(),
  sort: z.string().max(60).optional(),
  status: z
    .union([StudentStatusEnum, z.array(StudentStatusEnum)])
    .optional(),
  campusId: z.coerce.number().int().positive().optional(),
  programId: z.coerce.number().int().positive().optional(),
  batchId: z.coerce.number().int().positive().optional(),
  semesterId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(200).optional(),
});

/** Quick-search query. */
export const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(200),
});

/** Enrollments query (optional semester scope). */
export const enrollmentsQuerySchema = z.object({
  semesterId: z.coerce.number().int().positive().optional(),
});

/** Create student. */
export const createStudentSchema = z.object({
  userId: z.number().int().positive().optional(),
  applicationId: z.number().int().positive().optional(),
  batchId: z.number().int().positive(),
  programId: z.number().int().positive(),
  majorId: z.number().int().positive().optional(),
  studyPlanId: z.number().int().positive(),
  campusId: z.number().int().positive(),
  nationalId: z.string().trim().max(50).optional(),
  passportNumber: z.string().trim().max(50).optional(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  firstNameAr: z.string().trim().max(100).optional(),
  lastNameAr: z.string().trim().max(100).optional(),
  dateOfBirth: z.coerce.date(),
  gender: z.enum(['Male', 'Female', 'Other']),
  nationalityId: z.number().int().positive(),
  email: z.string().trim().email().max(256),
  personalEmail: z.string().trim().email().max(256).optional(),
  phone: z.string().trim().max(30),
  photo: z.string().trim().max(500).optional(),
  enrollmentDate: z.coerce.date().optional(),
  expectedGraduationYear: z.number().int().min(1900).max(2200).optional(),
  currentSemesterId: z.number().int().positive().optional(),
  advisorId: z.number().int().positive().optional(),
  sponsorId: z.number().int().positive().optional(),
});

/** Update student — all fields optional, but at least one must be present. */
export const updateStudentSchema = createStudentSchema
  .partial()
  .omit({ userId: true, applicationId: true })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided',
  });

/** Change status. */
export const changeStatusSchema = z.object({
  newStatus: StudentStatusEnum,
  reason: z.string().trim().min(1).max(500),
  workflowInstanceId: z.number().int().positive().optional(),
});

/** Place hold. Values mirror CK_StudentHold_Type in 05_Student.sql. */
export const placeHoldSchema = z.object({
  holdType: z.enum(['Academic', 'Financial', 'Administrative', 'Library', 'Disciplinary']),
  holdDescription: z.string().trim().min(1).max(500),
  preventRegistration: z.boolean().optional(),
  preventTranscript: z.boolean().optional(),
  preventGraduation: z.boolean().optional(),
});

/** Issue transcript. */
export const issueTranscriptSchema = z.object({
  purpose: z.string().trim().min(1).max(200),
  isOfficial: z.boolean().optional(),
  deliveryMethod: z.enum(['Pickup', 'Email', 'Post', 'Portal']).optional(),
  fee: z.number().nonnegative().optional(),
});

export default {
  studentIdParamSchema,
  holdParamSchema,
  listStudentsQuerySchema,
  searchQuerySchema,
  enrollmentsQuerySchema,
  createStudentSchema,
  updateStudentSchema,
  changeStatusSchema,
  placeHoldSchema,
  issueTranscriptSchema,
};
