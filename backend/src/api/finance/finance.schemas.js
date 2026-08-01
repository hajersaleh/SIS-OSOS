/**
 * @file api/finance/finance.schemas.js
 * @description Zod request schemas for the Finance & Sponsorship module.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const invoiceListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  studentId: z.coerce.number().int().positive().optional(),
  semesterId: z.coerce.number().int().positive().optional(),
  status: z.enum(['Draft', 'Issued', 'PartiallyPaid', 'Paid', 'Overdue', 'Cancelled']).optional(),
}).passthrough();

export const receiptListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  studentId: z.coerce.number().int().positive().optional(),
}).passthrough();

export const paymentCreate = z.object({
  studentId: z.coerce.number().int().positive().optional(), // omitted for student self-service
  invoiceId: z.coerce.number().int().positive(),
  paymentMethod: z.enum(['Cash', 'Card', 'BankTransfer', 'Cheque', 'Gateway']),
  amount: z.coerce.number().positive(),
  gatewayReference: z.string().trim().max(200).nullish(),
}).strict();

export const sponsorInvoiceListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(20),
  sponsorContractId: z.coerce.number().int().positive().optional(),
}).passthrough();

export const sponsorRunParam = z.object({ contractId: z.coerce.number().int().positive() });

export default { idParam, invoiceListQuery, receiptListQuery, paymentCreate, sponsorInvoiceListQuery, sponsorRunParam };
