/**
 * @file api/admissions/admissions.schemas.js
 * @description Zod request schemas for the Admissions module.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
    search: z.string().trim().max(200).optional(),
    status: z.enum(['Draft', 'Submitted', 'UnderReview', 'Approved', 'Rejected', 'Waitlisted', 'Cancelled', 'Enrolled']).optional(),
    academicYearId: z.coerce.number().int().positive().optional(),
    campusId: z.coerce.number().int().positive().optional(),
    admissionType: z.enum(['Regular', 'Transfer', 'International', 'Readmission']).optional(),
  })
  .passthrough();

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

const sponsorshipSchema = z.object({
  sponsorName: z.string().trim().max(200).nullish(),
  coverageType: z.enum(['Full', 'Percent', 'Amount', 'CategoryMatrix']),
  coveragePercent: z.coerce.number().positive().max(100).nullish(),
  coverageAmount: z.coerce.number().positive().nullish(),
  notes: z.string().max(2000).nullish(),
}).strict();

export const applicationCreate = z.object({
  applicant: applicantSchema,
  academicYearId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive().nullish(),
  campusId: z.coerce.number().int().positive(),
  admissionType: z.enum(['Regular', 'Transfer', 'International', 'Readmission']).default('Regular'),
  notes: z.string().max(4000).nullish(),
  choices: z.array(z.object({
    programId: z.coerce.number().int().positive(),
    majorId: z.coerce.number().int().positive().nullish(),
  })).min(1).max(3),
  sponsorship: sponsorshipSchema.nullish(),
}).strict();

// Multipart body — multer parses `file` separately (req.file), this only
// validates the accompanying text field.
export const documentAdd = z.object({
  documentType: z.string().trim().min(1).max(100),
}).passthrough();

export const documentReview = z.object({
  status: z.enum(['Verified', 'Rejected']),
  reason: z.string().trim().max(500).nullish(),
}).strict().refine((d) => d.status !== 'Rejected' || Boolean(d.reason?.length), {
  message: 'reason is required when rejecting a document',
  path: ['reason'],
});

export const offerListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  status: z.enum(['Issued', 'Accepted', 'Declined', 'Expired', 'Revoked']).optional(),
}).passthrough();

export const convertBody = z.object({
  batchId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive().nullish(),
}).strict();

export const waitlistQuery = z.object({
  programId: z.coerce.number().int().positive(),
  academicYearId: z.coerce.number().int().positive().optional(),
}).passthrough();

export const resolveConditionsBody = z.object({
  status: z.enum(['Met', 'NotMet']),
  notes: z.string().trim().max(1000).nullish(),
}).strict();

export const duplicateListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  status: z.enum(['Pending', 'Merged', 'Dismissed']).optional(),
}).passthrough();

export const duplicateDismissBody = z.object({
  notes: z.string().trim().max(500).nullish(),
}).strict();

export const duplicateMergeBody = z.object({
  keepApplicantId: z.coerce.number().int().positive(),
  notes: z.string().trim().max(500).nullish(),
}).strict();

export const bulkDecisionBody = z.object({
  applicationIds: z.array(z.coerce.number().int().positive()).min(1).max(200),
  action: z.enum(['Approve', 'Reject']),
  comment: z.string().trim().max(1000).nullish(),
}).strict().refine((d) => d.action !== 'Reject' || Boolean(d.comment?.length), {
  message: 'comment is required when bulk-rejecting',
  path: ['comment'],
});

export default {
  idParam, listQuery, applicationCreate, documentAdd, documentReview, offerListQuery, convertBody, waitlistQuery,
  bulkDecisionBody, resolveConditionsBody, duplicateListQuery, duplicateDismissBody, duplicateMergeBody,
};
