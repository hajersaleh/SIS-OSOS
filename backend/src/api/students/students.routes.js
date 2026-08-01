/**
 * @file api/students/students.routes.js
 * @description Express router for the Student Management module. Every route is
 * authenticated; write routes and reports are additionally permission-guarded
 * (RBAC resource `STUDENTS` / `REPORTS`). Static sub-paths are declared before
 * the `/:id` parameter route so they are not shadowed by it.
 *
 * Mount at: app.use('/api/v1/students', studentRouter)
 */

import { Router } from 'express';
import { asyncHandler } from '../../shared/errors.js';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { imageUpload } from '../../shared/upload.js';
import * as controller from './student.controller.js';
import {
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
} from './student.schemas.js';

const photoUpload = imageUpload('students', 'photo');

const router = Router();

// All student endpoints require an authenticated principal.
router.use(authenticate);

// ---- Static / collection routes (declare before "/:id") -------------------

router.get(
  '/search',
  requirePermission('STUDENTS', 'READ'),
  validate(searchQuerySchema, 'query'),
  asyncHandler(controller.searchStudents),
);

router.get(
  '/stats',
  requirePermission('REPORTS', 'READ'),
  asyncHandler(controller.getStats),
);

// Student self-service: resolves the caller's own record from the JWT subject.
router.get('/dashboard', asyncHandler(controller.getOwnDashboard));

router.get(
  '/',
  requirePermission('STUDENTS', 'READ'),
  validate(listStudentsQuerySchema, 'query'),
  asyncHandler(controller.listStudents),
);

router.post(
  '/',
  requirePermission('STUDENTS', 'CREATE'),
  validate(createStudentSchema, 'body'),
  asyncHandler(controller.createStudent),
);

// ---- Single-resource routes ----------------------------------------------

router.get(
  '/:id',
  requirePermission('STUDENTS', 'READ'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.getStudent),
);

router.put(
  '/:id',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  validate(updateStudentSchema, 'body'),
  asyncHandler(controller.updateStudent),
);

router.delete(
  '/:id',
  requirePermission('STUDENTS', 'DELETE'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.deleteStudent),
);

router.post(
  '/:id/photo',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  photoUpload.single('file'),
  asyncHandler(controller.updatePhoto),
);

router.post(
  '/:id/card/renew',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.renewCard),
);

router.put(
  '/:id/status',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  validate(changeStatusSchema, 'body'),
  asyncHandler(controller.changeStatus),
);

// ---- Transcript -----------------------------------------------------------

router.get(
  '/:id/transcript',
  requirePermission('STUDENTS', 'READ'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.getTranscript),
);

router.post(
  '/:id/transcript/issue',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  validate(issueTranscriptSchema, 'body'),
  asyncHandler(controller.issueTranscript),
);

// ---- Enrollments / term records ------------------------------------------

router.get(
  '/:id/enrollments',
  requirePermission('STUDENTS', 'READ'),
  validate(studentIdParamSchema, 'params'),
  validate(enrollmentsQuerySchema, 'query'),
  asyncHandler(controller.getEnrollments),
);

router.get(
  '/:id/term-records',
  requirePermission('STUDENTS', 'READ'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.getTermRecords),
);

// ---- Holds ----------------------------------------------------------------

router.get(
  '/:id/holds',
  requirePermission('STUDENTS', 'READ'),
  validate(studentIdParamSchema, 'params'),
  asyncHandler(controller.getHolds),
);

router.post(
  '/:id/holds',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(studentIdParamSchema, 'params'),
  validate(placeHoldSchema, 'body'),
  asyncHandler(controller.placeHold),
);

router.put(
  '/:id/holds/:holdId/release',
  requirePermission('STUDENTS', 'UPDATE'),
  validate(holdParamSchema, 'params'),
  asyncHandler(controller.releaseHold),
);

export default router;
