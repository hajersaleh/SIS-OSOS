/**
 * @file api/refunds/refund.schemas.js
 * @description Zod request schemas for the Refunds + Dunning router.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const requestRefundSchema = z
  .object({
    receiptId: z.coerce.number().int().positive(),
    invoiceId: z.coerce.number().int().positive().nullish(),
    amount: z.coerce.number().positive(),
    refundReasonId: z.coerce.number().int().positive().nullish(),
    refundMethod: z.enum(['Gateway', 'BankTransfer', 'Cash']),
  })
  .strict();

export const rejectSchema = z
  .object({
    reason: z.string().trim().min(1, 'A reason is required to reject a refund').max(500),
  })
  .strict();

export const listQuery = z
  .object({
    status: z.enum(['Requested', 'ManagerApproved', 'CFOApproved', 'Rejected', 'Processed']).optional(),
    receiptId: z.coerce.number().int().positive().optional(),
    invoiceId: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(100).default(20),
  })
  .passthrough();

export const dunningQueueQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(100).default(20),
  })
  .passthrough();

export default { idParam, requestRefundSchema, rejectSchema, listQuery, dunningQueueQuery };
