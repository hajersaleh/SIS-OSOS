/**
 * @file api/payment-plans/payment-plan.schemas.js
 * @description Zod request schemas for the Payment Plans module (WP-2.2).
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const studentIdParam = z.object({ studentId: z.coerce.number().int().positive() });

const installmentSchema = z
  .object({
    seqNo: z.coerce.number().int().positive(),
    percentOrAmount: z.coerce.number().positive(),
    isPercent: z.coerce.boolean().default(true),
    offsetDaysFromTermStart: z.coerce.number().int().default(0),
  })
  .strict();

export const createPlanSchema = z
  .object({
    code: z.string().trim().min(1).max(30),
    nameEn: z.string().trim().min(1).max(150),
    downPaymentPercent: z.coerce.number().min(0).max(100).default(0),
    requiresApproval: z.coerce.boolean().default(true),
    installments: z.array(installmentSchema).min(1),
  })
  .strict();

export const listQuery = z
  .object({
    isActive: z.coerce.boolean().optional(),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
  })
  .passthrough();

export const grantSchema = z
  .object({
    invoiceId: z.coerce.number().int().positive(),
    paymentPlanId: z.coerce.number().int().positive(),
  })
  .strict();

export const payInstallmentSchema = z
  .object({
    paymentMethod: z.enum(['Cash', 'Card', 'BankTransfer', 'Cheque', 'Gateway']),
    amount: z.coerce.number().positive(),
  })
  .strict();

export default { idParam, studentIdParam, createPlanSchema, listQuery, grantSchema, payInstallmentSchema };
