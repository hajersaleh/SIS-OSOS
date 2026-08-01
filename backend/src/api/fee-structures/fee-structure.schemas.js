/**
 * @file api/fee-structures/fee-structure.schemas.js
 * @description Zod request schemas for the Fee Structure / Category Admin router (WP-2.6).
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const categoryIdParam = z.object({ categoryId: z.coerce.number().int().positive() });
export const itemIdParam = z.object({ id: z.coerce.number().int().positive(), itemId: z.coerce.number().int().positive() });

export const FEE_NATURES = ['Recurring', 'OneTime', 'PerService', 'Penalty'];
export const FEE_BASES = ['PerTerm', 'PerCreditHour', 'OneTime', 'PerService'];
export const FEE_TRIGGERS = ['Enrollment', 'Registration', 'ServiceRequest'];
export const STUDENT_CATEGORIES = ['Domestic', 'International'];
export const STRUCTURE_STATUSES = ['Draft', 'Published', 'Archived'];

export const listQuery = z.object({
  isActive: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

export const structureListQuery = z.object({
  programId: z.coerce.number().int().positive().optional(),
  academicYearId: z.coerce.number().int().positive().optional(),
  campusId: z.coerce.number().int().positive().optional(),
  status: z.enum(STRUCTURE_STATUSES).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
}).passthrough();

/* ------------------------------ FeeCategory ------------------------------ */

export const createFeeCategorySchema = z.object({
  feeCategoryCode: z.string().trim().min(1).max(20),
  feeCategoryName: z.string().trim().min(1).max(200),
  feeNature: z.enum(FEE_NATURES),
  glAccountCode: z.string().trim().min(1).max(30),
  isRefundable: z.coerce.boolean().default(true),
  isDiscountable: z.coerce.boolean().default(true),
  isSponsorCoverable: z.coerce.boolean().default(true),
}).strict();

export const updateFeeCategorySchema = z.object({
  feeCategoryName: z.string().trim().min(1).max(200),
  feeNature: z.enum(FEE_NATURES),
  glAccountCode: z.string().trim().min(1).max(30),
  isRefundable: z.coerce.boolean().default(true),
  isDiscountable: z.coerce.boolean().default(true),
  isSponsorCoverable: z.coerce.boolean().default(true),
  isActive: z.coerce.boolean().default(true),
}).strict();

/* ------------------------------ FeeStructure ------------------------------ */

export const createFeeStructureSchema = z.object({
  structureCode: z.string().trim().min(1).max(30).optional(),
  programId: z.coerce.number().int().positive(),
  academicYearId: z.coerce.number().int().positive(),
  campusId: z.coerce.number().int().positive(),
  studentCategory: z.enum(STUDENT_CATEGORIES).default('Domestic'),
}).strict();

export const updateFeeStructureSchema = z.object({
  structureCode: z.string().trim().min(1).max(30).optional(),
}).strict();

/* ------------------------------ FeeStructureItem ------------------------------ */

export const createFeeStructureItemSchema = z.object({
  feeCategoryId: z.coerce.number().int().positive(),
  basis: z.enum(FEE_BASES),
  amount: z.coerce.number().min(0),
  triggerEvent: z.enum(FEE_TRIGGERS).default('Registration'),
}).strict();

/* ------------------------------ GLAccount ------------------------------ */

export const GL_ACCOUNT_TYPES = ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'];
export const GL_NORMAL_BALANCES = ['Debit', 'Credit'];

export const glAccountIdParam = z.object({ glAccountId: z.coerce.number().int().positive() });

export const glAccountListQuery = z.object({
  isActive: z.coerce.boolean().optional(),
}).passthrough();

export const createGLAccountSchema = z.object({
  accountCode: z.string().trim().min(1).max(30),
  accountName: z.string().trim().min(1).max(200),
  accountType: z.enum(GL_ACCOUNT_TYPES),
  normalBalance: z.enum(GL_NORMAL_BALANCES),
  description: z.string().trim().max(500).optional(),
}).strict();

export const updateGLAccountSchema = z.object({
  accountName: z.string().trim().min(1).max(200),
  accountType: z.enum(GL_ACCOUNT_TYPES),
  normalBalance: z.enum(GL_NORMAL_BALANCES),
  description: z.string().trim().max(500).optional(),
  isActive: z.coerce.boolean().default(true),
}).strict();

export const updateFeeStructureItemSchema = z.object({
  amount: z.coerce.number().min(0),
  triggerEvent: z.enum(FEE_TRIGGERS).default('Registration'),
  isActive: z.coerce.boolean().default(true),
}).strict();
