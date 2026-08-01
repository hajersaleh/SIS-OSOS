import { z } from 'zod';

export const shiftOpen = z.object({
  campusId: z.coerce.number().int().positive(),
  openingFloat: z.coerce.number().min(0).optional(),
}).strict();

export const shiftClose = z.object({
  closingCashCounted: z.coerce.number().min(0),
}).strict();

export const shiftListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  cashierUserId: z.coerce.number().int().positive().optional(),
  campusId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Open', 'Closed']).optional(),
}).passthrough();
