/**
 * @file api/discounts/discount.schemas.js
 * @description Zod request schemas for the Organization + Discounts router.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const studentDiscountIdParam = z.object({ studentDiscountId: z.coerce.number().int().positive() });
export const organizationIdParam = z.object({ organizationId: z.coerce.number().int().positive() });
export const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

export const listQuery = z.object({
  status: z.enum(['Active', 'Inactive', 'Suspended']).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

export const discountListQuery = z.object({
  isActive: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

export const createOrganizationSchema = z.object({
  code: z.string().trim().min(1).max(30),
  nameEn: z.string().trim().min(1).max(200),
  nameLocal: z.string().trim().max(200).nullish(),
  organizationTypeId: z.coerce.number().int().positive().nullish(),
  contactPerson: z.string().trim().max(150).nullish(),
  email: z.string().trim().email().max(150).nullish(),
  phone: z.string().trim().max(30).nullish(),
  agreementRefNo: z.string().trim().max(50).nullish(),
  agreementStart: z.coerce.date().nullish(),
  agreementEnd: z.coerce.date().nullish(),
}).strict();

export const updateOrganizationSchema = z.object({
  nameEn: z.string().trim().min(1).max(200),
  nameLocal: z.string().trim().max(200).nullish(),
  organizationTypeId: z.coerce.number().int().positive().nullish(),
  contactPerson: z.string().trim().max(150).nullish(),
  email: z.string().trim().email().max(150).nullish(),
  phone: z.string().trim().max(30).nullish(),
  agreementRefNo: z.string().trim().max(50).nullish(),
  agreementStart: z.coerce.date().nullish(),
  agreementEnd: z.coerce.date().nullish(),
  status: z.enum(['Active', 'Inactive', 'Suspended']),
}).strict();

export const createDiscountSchema = z.object({
  code: z.string().trim().min(1).max(30),
  nameEn: z.string().trim().min(1).max(200),
  nameLocal: z.string().trim().max(200).nullish(),
  discountTypeId: z.coerce.number().int().positive().nullish(),
  value: z.coerce.number().min(0),
  appliesToFeeCategoryId: z.coerce.number().int().positive().nullish(),
  maxAmountPerTerm: z.coerce.number().positive().nullish(),
  requiresProofDocument: z.coerce.boolean().default(false),
  requiresApproval: z.coerce.boolean().default(true),
  validFrom: z.coerce.date().nullish(),
  validTo: z.coerce.date().nullish(),
  isStackable: z.coerce.boolean().default(false),
}).strict();
// Note: Value 0-100 for a PERCENTAGE discount is enforced in the service
// layer (discount.service.js), where the DiscountTypeId's lookup code is
// actually known — the schema alone can't tell PERCENTAGE from FIXED_AMOUNT.

export const updateDiscountSchema = z.object({
  nameEn: z.string().trim().min(1).max(200),
  nameLocal: z.string().trim().max(200).nullish(),
  discountTypeId: z.coerce.number().int().positive().nullish(),
  value: z.coerce.number().min(0),
  appliesToFeeCategoryId: z.coerce.number().int().positive().nullish(),
  maxAmountPerTerm: z.coerce.number().positive().nullish(),
  requiresProofDocument: z.coerce.boolean().default(false),
  requiresApproval: z.coerce.boolean().default(true),
  validFrom: z.coerce.date().nullish(),
  validTo: z.coerce.date().nullish(),
  isStackable: z.coerce.boolean().default(false),
  isActive: z.coerce.boolean().default(true),
}).strict();

export const createAgreementSchema = z.object({
  organizationId: z.coerce.number().int().positive(),
  discountId: z.coerce.number().int().positive(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date().nullish(),
  maxBeneficiaries: z.coerce.number().int().positive().nullish(),
}).strict();

export const grantSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  discountId: z.coerce.number().int().positive(),
  semesterId: z.coerce.number().int().positive(),
  proofDocumentId: z.coerce.number().int().positive().nullish(),
}).strict();

export const rejectSchema = z.object({
  reason: z.string().trim().max(500).optional(),
}).strict();
