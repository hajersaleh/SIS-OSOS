/**
 * @file api/credit-notes/credit-note.schemas.js
 * @description Zod request schemas for the read-only CreditNotes router.
 */

import { z } from 'zod';

export const listQuery = z
  .object({
    studentId: z.coerce.number().int().positive().optional(),
    invoiceId: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(100).default(20),
  })
  .passthrough();

export default { listQuery };
