/**
 * @file api/erp/erp.schemas.js
 * @description Zod request schemas for the ERP Posting + Period Close module (WP-2.5).
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
  })
  .passthrough();

export const listPeriodsQuery = z
  .object({
    status: z.enum(['Open', 'Closing', 'Closed']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
  })
  .passthrough();

export const createPeriodSchema = z
  .object({
    periodCode: z.string().trim().min(1).max(20),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
  })
  .strict();

export default { idParam, listQuery, listPeriodsQuery, createPeriodSchema };
