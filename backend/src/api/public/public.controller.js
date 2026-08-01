/**
 * @file api/public/public.controller.js
 * @description Thin HTTP layer for the anonymous public admissions portal.
 */
import publicService from '../../services/public.service.js';
import { AppError } from '../../shared/errors.js';

function ok(data, meta = null) {
  return { data, error: null, meta };
}

export async function listPrograms(req, res) {
  res.json(ok(await publicService.listOpenPrograms()));
}

export async function getProgram(req, res) {
  res.json(ok(await publicService.getProgramDetail(req.params.id)));
}

export async function getStats(req, res) {
  res.json(ok(await publicService.getPublicStats()));
}

export async function getLookups(req, res) {
  res.json(ok(await publicService.getLookups()));
}

export async function getCaptcha(req, res) {
  res.json(ok(publicService.getCaptchaChallenge()));
}

export async function requestOtp(req, res) {
  res.json(ok(await publicService.requestOtp(req.body.email)));
}

export async function verifyOtp(req, res) {
  res.json(ok(await publicService.verifyOtp(req.body.email, req.body.code)));
}

export async function submitApplication(req, res) {
  const result = await publicService.submitPublicApplication(req.body);
  res.status(201).json(ok(result));
}

export async function uploadDocument(req, res) {
  if (!req.file) {
    throw AppError.badRequest('file is required');
  }
  const filePath = `/uploads/admissions/${req.file.filename}`;
  const result = await publicService.uploadApplicationDocument(
    req.params.id,
    req.body.applicationToken,
    {
      documentType: req.body.documentType,
      fileName: req.file.originalname,
      filePath,
      fileSize: req.file.size,
    },
  );
  res.status(201).json(ok(result));
}

export async function requestStatusOtp(req, res) {
  res.json(ok(await publicService.requestStatusOtp(req.body)));
}

export async function verifyStatusOtp(req, res) {
  res.json(ok(await publicService.verifyStatusOtp(req.body)));
}

export async function refreshStatus(req, res) {
  res.json(ok(await publicService.getApplicationStatus(req.body)));
}

export async function respondToOffer(req, res) {
  res.json(ok(await publicService.respondToApplicationOffer(req.body)));
}

/** GET /public/verify/:code — public QR verification of an issued transcript (STU-A-04). */
export async function verifyTranscript(req, res) {
  res.json(ok(await publicService.verifyTranscript(req.params.code)));
}

export default {
  listPrograms,
  getProgram,
  getStats,
  getLookups,
  requestOtp,
  verifyOtp,
  submitApplication,
  uploadDocument,
  requestStatusOtp,
  verifyStatusOtp,
  refreshStatus,
  respondToOffer,
  verifyTranscript,
};
