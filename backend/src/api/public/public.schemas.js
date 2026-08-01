/**
 * @file api/public/public.schemas.js
 * @description Zod validation for the anonymous public admissions portal.
 * Mirrors admissions.schemas.js's applicantSchema exactly (same downstream
 * admissionService.createApplication call) so the two never drift apart.
 */
import { z } from 'zod';

export const programIdParam = z.object({
  id: z.coerce.number().int().positive(),
});

export const otpRequestSchema = z.object({
  email: z.string().trim().email().max(200),
}).strict();

export const otpVerifySchema = z.object({
  email: z.string().trim().email().max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits'),
}).strict();

const applicantSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  firstNameAr: z.string().trim().max(100).nullish(),
  lastNameAr: z.string().trim().max(100).nullish(),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().min(5).max(50),
  dateOfBirth: z.coerce.date(),
  gender: z.enum(['Male', 'Female']),
  nationalityId: z.coerce.number().int().positive(),
  countryId: z.coerce.number().int().positive(),
  cityId: z.coerce.number().int().positive().nullish(),
  nationalId: z.string().trim().max(50).nullish(),
  passportNumber: z.string().trim().max(50).nullish(),
  address: z.string().trim().max(500).nullish(),
}).strict();

export const applicationCreateSchema = z.object({
  applicant: applicantSchema,
  programId: z.coerce.number().int().positive(),
  majorId: z.coerce.number().int().positive().nullish(),
  verificationToken: z.string().trim().min(1),
  captchaToken: z.string().trim().min(1),
  captchaAnswer: z.coerce.number(),
}).strict();

export const applicationIdParam = z.object({
  id: z.coerce.number().int().positive(),
});

export const documentUploadBody = z.object({
  applicationToken: z.string().trim().min(1),
  documentType: z.string().trim().min(1).max(100),
}).passthrough(); // multipart bodies carry the file under a separate field multer parses

export const statusOtpRequestSchema = z.object({
  applicationNumber: z.string().trim().min(1).max(50),
  email: z.string().trim().email().max(200),
}).strict();

export const statusOtpVerifySchema = z.object({
  applicationNumber: z.string().trim().min(1).max(50),
  email: z.string().trim().email().max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits'),
}).strict();

export const statusRefreshSchema = z.object({
  applicationId: z.coerce.number().int().positive(),
  applicationToken: z.string().trim().min(1),
}).strict();

export const offerRespondSchema = z.object({
  applicationId: z.coerce.number().int().positive(),
  applicationToken: z.string().trim().min(1),
  action: z.enum(['Accept', 'Decline']),
}).strict();

export const verifyTranscriptParam = z.object({
  code: z.string().trim().min(1).max(40),
}).strict();

export default {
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
};
