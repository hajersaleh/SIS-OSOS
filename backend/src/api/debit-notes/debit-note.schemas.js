/**
 * @file api/debit-notes/debit-note.schemas.js
 * @description Zod request schemas for the DebitNotes router.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const createDebitNoteSchema = z
  .object({
    studentId: z.coerce.number().int().positive().optional(),
    invoiceId: z.coerce.number().int().positive().nullish(),
    amount: z.coerce.number().positive(),
    reason: z.string().trim().min(1, 'A reason is required').max(200),
    description: z.string().trim().max(500).nullish(),
  })
  .strict();

export const listQuery = z
  .object({
    studentId: z.coerce.number().int().positive().optional(),
    status: z.enum(['Draft', 'Issued', 'Cancelled']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(100).default(20),
  })
  .passthrough();

export default { idParam, createDebitNoteSchema, listQuery };
