/**
 * @file api/sponsorship/sponsorship.routes.js
 * @description Sponsorship Management router (mounted at /api/v1/sponsorship).
 *
 * Sponsor/SponsorContract CRUD is owned here. Billing (contract register with
 * headroom, batch invoice run, sponsor invoice register) delegates to
 * finance.service.js, which already implements the accrual/batch-run logic
 * built for Phase 6 — this router re-exposes it under the module's own path
 * rather than duplicating the implementation.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination } from '../../shared/pagination.js';
import { actorContext, ok, toInt } from '../_helpers.js';
import sponsorshipService from '../../services/sponsorship.service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const sponsorSchema = z.object({
  sponsorCode: z.string().trim().min(1).max(20),
  sponsorName: z.string().trim().min(1).max(200),
  sponsorType: z.enum(['Government', 'Corporate', 'NGO', 'Individual']).default('Corporate'),
  contactPerson: z.string().trim().max(200).nullish(),
  email: z.string().trim().email().max(200).nullish(),
  phone: z.string().trim().max(50).nullish(),
  billingAddress: z.string().trim().max(500).nullish(),
  creditLimit: z.coerce.number().positive().nullish(),
}).strict();

const contractSchema = z.object({
  sponsorId: z.coerce.number().int().positive(),
  contractNumber: z.string().trim().min(1).max(50),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  maxStudents: z.coerce.number().int().positive().nullish(),
  maxAmount: z.coerce.number().positive().nullish(),
  billingFrequency: z.enum(['Monthly', 'Term']).default('Term'),
}).strict();

const invoiceListQuery = z.object({
  sponsorContractId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).optional(),
  size: z.coerce.number().int().min(1).max(100).optional(),
}).passthrough();

const contractIdParam = z.object({ contractId: z.coerce.number().int().positive() });

const router = Router();
router.use(authenticate);

/* ------------------------------ Sponsors ------------------------------ */

router.get(
  '/sponsors',
  requirePermission('SPONSORS', 'READ'),
  asyncHandler(async (req, res) => ok(res, await sponsorshipService.listSponsors()))
);

router.get(
  '/sponsors/:id',
  requirePermission('SPONSORS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await sponsorshipService.getSponsor(req.params.id)))
);

router.post(
  '/sponsors',
  requirePermission('SPONSORS', 'CREATE'),
  validate(sponsorSchema),
  asyncHandler(async (req, res) => ok(res, await sponsorshipService.createSponsor(req.body, actorContext(req)), null, 201))
);

/* ------------------------------ Contracts ------------------------------ */

router.get(
  '/contracts',
  requirePermission('SPONSORSHIP', 'READ'),
  asyncHandler(async (req, res) => ok(res, await sponsorshipService.listContracts()))
);

router.post(
  '/contracts',
  requirePermission('SPONSORSHIP', 'CREATE'),
  validate(contractSchema),
  asyncHandler(async (req, res) => ok(res, { sponsorContractId: await sponsorshipService.createContract(req.body, actorContext(req)) }, null, 201))
);

/* ------------------------------ Billing (delegates to Finance) ------------------------------ */

router.get(
  '/invoices',
  requirePermission('SPONSORSHIP', 'READ'),
  validate(invoiceListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, meta } = await sponsorshipService.listBatchInvoices({
      sponsorContractId: toInt(req.query.sponsorContractId),
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    });
    ok(res, rows, meta);
  })
);

router.post(
  '/contracts/:contractId/run-billing',
  requirePermission('SPONSORSHIP', 'APPROVE'),
  validate(contractIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await sponsorshipService.runBatch(req.params.contractId, actorContext(req)), null, 201))
);

export default router;
