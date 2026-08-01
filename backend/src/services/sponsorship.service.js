/**
 * @file services/sponsorship.service.js
 * @description Sponsorship Management business logic (PRD module 14):
 * sponsor organization + contract CRUD. Billing (sponsor invoice batch run,
 * sponsor invoice register, the coverage-split-on-enrollment logic) already
 * lives in finance.service.js — this module delegates to it rather than
 * duplicating the accrual/batch-run implementation, and only owns what
 * Finance never exposed: creating a new Sponsor and a new SponsorContract.
 */

import financeRepo from '../repositories/finance.repository.js';
import financeService from './finance.service.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'Sponsorship';

function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

export async function listSponsors() {
  return financeRepo.listSponsors();
}

export async function getSponsor(sponsorId) {
  const sponsor = await financeRepo.findSponsorById(sponsorId);
  if (!sponsor) throw AppError.notFound('Sponsor', sponsorId);
  return sponsor;
}

export async function createSponsor(dto, ctx) {
  const sponsorId = await financeRepo.createSponsor(dto, ctx.actorName);
  await audit(ctx, 'Create', 'Sponsor', sponsorId, { after: dto });
  return getSponsor(sponsorId);
}

export async function createContract(dto, ctx) {
  await getSponsor(dto.sponsorId);
  const contractId = await financeRepo.createSponsorContract(dto, ctx.actorName);
  await audit(ctx, 'Create', 'SponsorContract', contractId, { after: dto });
  return contractId;
}

export async function listContracts() {
  return financeRepo.listSponsorContracts();
}

export async function runBatch(sponsorContractId, ctx) {
  return financeService.runSponsorInvoiceBatch(sponsorContractId, ctx);
}

export async function listBatchInvoices(filters) {
  return financeService.listSponsorInvoices(filters);
}

export default {
  listSponsors,
  getSponsor,
  createSponsor,
  createContract,
  listContracts,
  runBatch,
  listBatchInvoices,
};
