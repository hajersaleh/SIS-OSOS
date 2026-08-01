/**
 * @file api/students/student.controller.js
 * @description Thin HTTP layer for the Student Management API. Each handler
 * extracts validated inputs (populated by the `validate` middleware), delegates
 * to the service, and returns the standard `{ data, error, meta }` envelope.
 * No business logic lives here.
 */

import studentService from '../../services/student.service.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';
import { actorContext } from '../_helpers.js';
import { removeUploadedFile } from '../../shared/upload.js';

/**
 * Build a success envelope.
 * @param {any} data
 * @param {object|null} [meta]
 */
function ok(data, meta = null) {
  return { data, error: null, meta };
}

/**
 * Resolve a stable actor identifier for audit + audit columns.
 * @param {import('express').Request} req
 * @returns {string}
 */
function actorOf(req) {
  return req.user?.username ?? String(req.user?.sub ?? 'system');
}

/** GET /api/v1/students */
export async function listStudents(req, res) {
  const { page, size, sort } = parsePagination(req.query);
  const filters = {
    status: req.query.status,
    campusId: req.query.campusId,
    programId: req.query.programId,
    batchId: req.query.batchId,
    semesterId: req.query.semesterId,
    search: req.query.search,
  };

  const { rows, total } = await studentService.getStudents({ page, size, sort, filters }, req.user);
  res.json(ok(rows, buildMetaResponse(total, page, size)));
}

/** POST /api/v1/students */
export async function createStudent(req, res) {
  const student = await studentService.createStudent(req.body, actorOf(req), { actorCtx: actorContext(req) });
  res.status(201).json(ok(student));
}

/** GET /api/v1/students/search?q= */
export async function searchStudents(req, res) {
  const results = await studentService.searchStudents(req.query.q);
  res.json(ok(results));
}

/** GET /api/v1/students/stats */
export async function getStats(req, res) {
  const stats = await studentService.getStats();
  res.json(ok(stats));
}

/** GET /api/v1/students/dashboard (self-service) */
export async function getOwnDashboard(req, res) {
  const student = await studentService.getOwnProfileByUserId(req.user.sub);
  const dashboard = await studentService.getStudentDashboard(student.StudentId);
  res.json(ok(dashboard));
}

/** GET /api/v1/students/:id */
export async function getStudent(req, res) {
  const student = await studentService.getStudentProfile(req.params.id);
  res.json(ok(student));
}

/** PUT /api/v1/students/:id */
export async function updateStudent(req, res) {
  const student = await studentService.updateStudent(req.params.id, req.body, actorOf(req));
  res.json(ok(student));
}

/** DELETE /api/v1/students/:id */
export async function deleteStudent(req, res) {
  await studentService.deleteStudent(req.params.id, actorOf(req));
  res.status(204).send();
}

/** POST /api/v1/students/:id/photo */
export async function updatePhoto(req, res) {
  if (!req.file) {
    return res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'file is required' }, meta: null });
  }
  const before = await studentService.getStudentProfile(req.params.id);
  const photoUrl = `/uploads/students/${req.file.filename}`;
  const student = await studentService.updateStudent(req.params.id, { photo: photoUrl }, actorOf(req));
  if (before?.Photo) removeUploadedFile(before.Photo);
  res.json(ok(student));
}

/** POST /api/v1/students/:id/card/renew */
export async function renewCard(req, res) {
  const student = await studentService.renewCard(req.params.id, actorOf(req));
  res.json(ok(student));
}

/** PUT /api/v1/students/:id/status */
export async function changeStatus(req, res) {
  const { newStatus, reason, workflowInstanceId } = req.body;
  const student = await studentService.changeStudentStatus(
    req.params.id,
    newStatus,
    reason,
    actorOf(req),
    workflowInstanceId ?? null,
  );
  res.json(ok(student));
}

/** GET /api/v1/students/:id/transcript */
export async function getTranscript(req, res) {
  const transcript = await studentService.getTranscript(req.params.id);
  res.json(ok(transcript));
}

/** POST /api/v1/students/:id/transcript/issue */
export async function issueTranscript(req, res) {
  const log = await studentService.issueTranscript(req.params.id, req.body, actorOf(req));
  res.status(201).json(ok(log));
}

/** GET /api/v1/students/:id/enrollments */
export async function getEnrollments(req, res) {
  const enrollments = await studentService.getEnrollments(req.params.id, req.query.semesterId);
  res.json(ok(enrollments));
}

/** GET /api/v1/students/:id/holds */
export async function getHolds(req, res) {
  const holds = await studentService.getHolds(req.params.id);
  res.json(ok(holds));
}

/** POST /api/v1/students/:id/holds */
export async function placeHold(req, res) {
  const hold = await studentService.placeHold(req.params.id, req.body, actorOf(req));
  res.status(201).json(ok(hold));
}

/** PUT /api/v1/students/:id/holds/:holdId/release */
export async function releaseHold(req, res) {
  const hold = await studentService.releaseHold(req.params.holdId, actorOf(req));
  res.json(ok(hold));
}

/** GET /api/v1/students/:id/term-records */
export async function getTermRecords(req, res) {
  const records = await studentService.getTermRecords(req.params.id);
  res.json(ok(records));
}

export default {
  listStudents,
  createStudent,
  searchStudents,
  getStats,
  getOwnDashboard,
  getStudent,
  updateStudent,
  deleteStudent,
  updatePhoto,
  renewCard,
  changeStatus,
  getTranscript,
  issueTranscript,
  getEnrollments,
  getHolds,
  placeHold,
  releaseHold,
  getTermRecords,
};
