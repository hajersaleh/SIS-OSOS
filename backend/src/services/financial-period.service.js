/**
 * @file services/financial-period.service.js
 * @description Financial Period open/close workflow (WP-2.5), built on top of
 * the FinancialPeriod master table scaffolded in WP-1.2 (script 27).
 *
 * Close gate: a period cannot move to Closed while any Invoice/Receipt with
 * PostingStatus='Unposted' is dated on/before the period's EndDate — those
 * documents must be posted to the ERP (see erp-posting.service.js) or
 * otherwise resolved first. The blocking count is returned in a 409 so the
 * caller/UI knows exactly how many documents are outstanding.
 *
 * assertPeriodOpen() is the shared write-path guard: every money-writing
 * finance service path (payments, billing, credit/debit notes, refund
 * processing, sponsor invoice batches) calls it with the posting date
 * (today, GETUTCDATE-based, unless the caller has an explicit date) and gets
 * a 422 when that date falls inside a Closed FinancialPeriod. Fail-open by
 * design when NO period covers the date — deployments that never configured
 * financial periods keep working; only an explicitly Closed covering period
 * hard-blocks.
 */

import repo from '../repositories/financial-period.repository.js';
import erpRepo from '../repositories/erp-posting.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'FinancialPeriod';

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

/**
 * Open (create) a new FinancialPeriod. PeriodCode must be unique;
 * StartDate must precede EndDate.
 * @param {{periodCode:string, startDate:string, endDate:string}} dto
 * @param {object} ctx
 */
export async function openPeriod(dto, ctx) {
  const { periodCode, startDate, endDate } = dto;

  if (new Date(startDate) >= new Date(endDate)) {
    throw AppError.badRequest('startDate must be before endDate');
  }

  const existing = await repo.findByCode(periodCode);
  if (existing) throw AppError.conflict(`Financial period code '${periodCode}' is already in use`);

  const financialPeriodId = await repo.createPeriod({ periodCode, startDate, endDate }, ctx.actorName);

  await audit(ctx, 'Create', 'FinancialPeriod', financialPeriodId, {
    after: { periodCode, startDate, endDate, status: 'Open' },
  });

  return repo.findById(financialPeriodId);
}

/**
 * List financial periods, optionally filtered by status.
 * @param {{status?:string, page:number, size:number}} filters
 */
export async function listPeriods(filters) {
  return repo.listPeriods({ ...filters, offset: (filters.page - 1) * filters.size });
}

export async function getPeriod(id) {
  const period = await repo.findById(id);
  if (!period) throw AppError.notFound('FinancialPeriod', id);
  return period;
}

/**
 * Close a FinancialPeriod. Rejects (409) with the blocking document count
 * when Unposted Invoice/Receipt rows exist dated on/before the period's
 * EndDate.
 * @param {number} id
 * @param {object} ctx
 */
export async function closePeriod(id, ctx) {
  const period = await repo.findById(id);
  if (!period) throw AppError.notFound('FinancialPeriod', id);
  if (period.Status === 'Closed') {
    throw AppError.conflict('This financial period is already closed');
  }

  const blockingCount = await erpRepo.countUnpostedThroughDate(period.EndDate);
  if (blockingCount > 0) {
    throw AppError.conflict(
      `Cannot close period '${period.PeriodCode}': ${blockingCount} document(s) with PostingStatus='Unposted' are dated on/before ${
        new Date(period.EndDate).toISOString().slice(0, 10)
      }. Post them via POST /erp/postings/run first.`,
      { blockingCount }
    );
  }

  await repo.closePeriod(id, ctx.actorName);

  await audit(ctx, 'Approve', 'FinancialPeriod', id, {
    before: { status: period.Status },
    after: { status: 'Closed' },
  });

  return repo.findById(id);
}

/**
 * Read-only guard: true if `date` falls within a Closed FinancialPeriod.
 * NOT wired into finance.service.js by this work package (see file header) —
 * exposed for a future integration point / for callers of this module.
 * @param {Date|string} date
 * @returns {Promise<boolean>}
 */
export async function isDateInClosedPeriod(date) {
  const period = await repo.findClosedPeriodCovering(date);
  return period != null;
}

/**
 * Hard guard for money-writing service paths: throws 422 (unprocessable)
 * when the posting date falls inside a Closed FinancialPeriod. Fail-open
 * when no FinancialPeriod covers the date (periods may not be configured in
 * every deployment) — only a Closed covering period blocks.
 * @param {Date|string} [date] - posting date; defaults to now (UTC "today").
 * @throws {AppError} 422 when the covering period is Closed.
 */
export async function assertPeriodOpen(date = new Date()) {
  const period = await repo.findClosedPeriodCovering(date);
  if (period) {
    const d = (date instanceof Date ? date : new Date(date)).toISOString().slice(0, 10);
    throw AppError.unprocessable(
      `Financial period '${period.PeriodCode}' is closed — financial postings dated ${d} are not permitted. Post the transaction in an open period or contact Finance to reopen the period.`,
      { financialPeriodId: period.FinancialPeriodId, periodCode: period.PeriodCode }
    );
  }
}

export default { openPeriod, listPeriods, getPeriod, closePeriod, isDateInClosedPeriod, assertPeriodOpen };
