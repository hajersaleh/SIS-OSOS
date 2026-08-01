/**
 * @file api/checkout/checkout.schemas.js
 * @description Zod request schemas for the Payment Gateway Checkout module.
 */

import { z } from 'zod';

export const checkoutInitiate = z.object({
  invoiceId: z.coerce.number().int().positive(),
}).strict();

export const webhookPayload = z.object({
  providerEventId: z.string().trim().min(1).max(200),
  transactionId: z.coerce.number().int().positive(),
  status: z.enum(['Success', 'Failed']),
}).passthrough();

export const transactionIdParam = z.object({
  transactionId: z.coerce.number().int().positive(),
});

export default { checkoutInitiate, webhookPayload, transactionIdParam };
