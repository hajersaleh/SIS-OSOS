/**
 * @file api/public/public.routes.js
 * @description Router for the anonymous public admissions portal (/apply).
 * Every route here is genuinely public — no `authenticate` anywhere in this
 * file, by design (mirrors the documented precedent in
 * system-config.routes.js's `/branding` route). OTP request/verify are
 * tightly rate-limited since they're the one endpoint that can spam a real
 * inbox or be brute-forced.
 *
 * Mount at: app.use('/api/v1/public', publicRouter)
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { asyncHandler } from '../../shared/errors.js';
import { validate, validateAll } from '../../shared/validation.js';
import { documentUpload } from '../../shared/upload.js';
import { AppError, ErrorCodes } from '../../shared/errors.js';
import * as ctrl from './public.controller.js';
import {
  programIdParam,
  otpRequestSchema,
  otpVerifySchema,
  applicationCreateSchema,
  applicationIdParam,
  documentUploadBody,
  statusOtpRequestSchema,
  statusOtpVerifySchema,
  statusRefreshSchema,
  offerRespondSchema,
  verifyTranscriptParam,
} from './public.schemas.js';

const router = Router();
const applicantDocUpload = documentUpload('admissions', 'doc');

// Same shape as auth.routes.js's loginLimiter — an OTP endpoint is the exact
// same class of abuse surface (can spam/brute-force a real email address).
const otpLimiter = rateLimit({
  windowMs: Number(process.env.OTP_RATE_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.OTP_RATE_MAX) || 8,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(429, ErrorCodes.RATE_LIMITED, 'Too many attempts, please try again later')),
});

router.get('/programs', asyncHandler(ctrl.listPrograms));
router.get('/programs/:id', validate(programIdParam, 'params'), asyncHandler(ctrl.getProgram));
router.get('/stats', asyncHandler(ctrl.getStats));
router.get('/lookups', asyncHandler(ctrl.getLookups));
router.get('/captcha', asyncHandler(ctrl.getCaptcha));

router.post('/otp/request', otpLimiter, validate(otpRequestSchema, 'body'), asyncHandler(ctrl.requestOtp));
router.post('/otp/verify', otpLimiter, validate(otpVerifySchema, 'body'), asyncHandler(ctrl.verifyOtp));

router.post('/applications', validate(applicationCreateSchema, 'body'), asyncHandler(ctrl.submitApplication));

router.post(
  '/applications/:id/documents',
  applicantDocUpload.single('file'),
  validateAll({ params: applicationIdParam, body: documentUploadBody }),
  asyncHandler(ctrl.uploadDocument),
);

/* ------------------------- Self-service status/offer ------------------------- */

router.post('/status/otp/request', otpLimiter, validate(statusOtpRequestSchema, 'body'), asyncHandler(ctrl.requestStatusOtp));
router.post('/status/otp/verify', otpLimiter, validate(statusOtpVerifySchema, 'body'), asyncHandler(ctrl.verifyStatusOtp));
router.post('/status/refresh', validate(statusRefreshSchema, 'body'), asyncHandler(ctrl.refreshStatus));
router.post('/offers/respond', validate(offerRespondSchema, 'body'), asyncHandler(ctrl.respondToOffer));

/* ------------------------- Transcript QR verification (STU-A-04) ------------------------- */

router.get('/verify/:code', validate(verifyTranscriptParam, 'params'), asyncHandler(ctrl.verifyTranscript));

export default router;
