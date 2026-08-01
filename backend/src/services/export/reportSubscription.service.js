/**
 * @file services/export/reportSubscription.service.js
 * @description Business logic for scheduled report subscriptions (W8-2).
 * `dispatchDueSubscriptions` is called by the scheduled job
 * (modules/reports/reportSubscriptionDispatch.job.js) — everything else is
 * the CRUD surface behind /exports/subscriptions.
 *
 * All scheduling runs in UTC (no per-user timezone concept exists anywhere
 * else in this app either — every other scheduled job in jobs/registry.js is
 * a plain UTC cron expression), so TimeOfDay is a UTC time-of-day.
 */

import repo from '../../repositories/exportJob.repository.js';
import subRepo from '../../repositories/reportSubscription.repository.js';
import { getDataset } from './datasets.js';
import { processExportJob } from './exportJob.service.js';
import { AppError } from '../../shared/errors.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { notify } from '../../engine/notification/notification.engine.js';

const MODULE = 'Reports';

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'ReportSubscription',
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

function atUtcTime(date, timeOfDay) {
  const [h, m] = timeOfDay.split(':').map(Number);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), h, m, 0));
}

function isoDayOfWeek(date) {
  const d = date.getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * Next UTC run date strictly after `fromDate`.
 * @param {{frequency:'Daily'|'Weekly'|'Monthly', dayOfWeek?:number, dayOfMonth?:number, timeOfDay:string}} spec
 * @param {Date} [fromDate]
 * @returns {Date}
 */
export function computeNextRunDate({ frequency, dayOfWeek, dayOfMonth, timeOfDay }, fromDate = new Date()) {
  const DAY_MS = 24 * 60 * 60 * 1000;

  if (frequency === 'Daily') {
    let candidate = atUtcTime(fromDate, timeOfDay);
    if (candidate <= fromDate) candidate = new Date(candidate.getTime() + DAY_MS);
    return candidate;
  }

  if (frequency === 'Weekly') {
    let candidate = atUtcTime(fromDate, timeOfDay);
    const daysToAdd = (dayOfWeek - isoDayOfWeek(candidate) + 7) % 7;
    candidate = new Date(candidate.getTime() + daysToAdd * DAY_MS);
    if (candidate <= fromDate) candidate = new Date(candidate.getTime() + 7 * DAY_MS);
    return candidate;
  }

  if (frequency === 'Monthly') {
    const [h, m] = timeOfDay.split(':').map(Number);
    let candidate = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), dayOfMonth, h, m, 0));
    if (candidate <= fromDate) {
      candidate = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth() + 1, dayOfMonth, h, m, 0));
    }
    return candidate;
  }

  throw AppError.badRequest(`Unknown frequency "${frequency}"`);
}

export async function createSubscription(dto, ctx) {
  getDataset(dto.datasetCode); // throws AppError.badRequest if unknown
  if (dto.frequency === 'Weekly' && !dto.dayOfWeek) throw AppError.badRequest('dayOfWeek is required for Weekly subscriptions');
  if (dto.frequency === 'Monthly' && !dto.dayOfMonth) throw AppError.badRequest('dayOfMonth is required for Monthly subscriptions');

  const nextRunDate = computeNextRunDate(dto);
  const subscriptionId = await subRepo.createSubscription({
    userId: ctx.actorId,
    datasetCode: dto.datasetCode,
    format: dto.format,
    parameters: dto.parameters ?? {},
    frequency: dto.frequency,
    dayOfWeek: dto.dayOfWeek,
    dayOfMonth: dto.dayOfMonth,
    timeOfDay: dto.timeOfDay,
    nextRunDate,
    createdBy: ctx.actorName,
  });

  await audit(ctx, 'Create', subscriptionId, { after: { datasetCode: dto.datasetCode, frequency: dto.frequency } });
  return { subscriptionId, nextRunDate };
}

export async function listMySubscriptions(ctx) {
  return subRepo.listForUser(ctx.actorId);
}

export async function deleteSubscription(subscriptionId, ctx) {
  const sub = await subRepo.findById(subscriptionId);
  if (!sub) throw AppError.notFound('ReportSubscription', subscriptionId);
  if (Number(sub.UserId) !== Number(ctx.actorId)) throw AppError.forbidden('You may only manage your own subscriptions');

  const removed = await subRepo.deactivate(subscriptionId, ctx.actorName);
  if (!removed) throw AppError.notFound('ReportSubscription', subscriptionId);
  await audit(ctx, 'Delete', subscriptionId, {});
  return { subscriptionId };
}

/**
 * Generates the export for one due subscription (same dataset registry +
 * file writers as an on-demand W8-1 request) as a completed ExportJob
 * attributed to the subscription's owner, then notifies them.
 * @param {object} sub - a row from reportSubscription.repository.js#findDue
 */
async function fulfillSubscription(sub) {
  const dataset = getDataset(sub.DatasetCode);
  const params = JSON.parse(sub.Parameters || '{}');

  const exportJobId = await repo.createJob({
    datasetCode: sub.DatasetCode,
    format: sub.Format,
    parameters: params,
    requestedBy: sub.UserId,
    requestedByName: 'report-subscription',
    createdBy: 'report-subscription',
  });

  try {
    await processExportJob(exportJobId);
  } catch (err) {
    // processExportJob already marks the job Failed on error; still advance
    // the subscription so one bad run doesn't wedge it forever, and skip
    // the "ready" notification since nothing is actually ready.
    // eslint-disable-next-line no-console
    console.error(`[report-subscription] job ${exportJobId} failed:`, err.message);
    return;
  }

  await notify('REPORT_SUBSCRIPTION_READY', {
    recipients: [{ userId: sub.UserId, email: sub.OwnerEmail }],
    data: { DatasetLabel: dataset.label, Format: sub.Format },
    entityType: 'ReportSubscription',
    entityId: sub.SubscriptionId,
  });
}

/**
 * Scheduled-job entry point (called from the REPORT_SUBSCRIPTION_DISPATCH
 * cron handler). Fulfills every due subscription and advances its NextRunDate.
 * @returns {Promise<{itemsProcessed:number}>}
 */
export async function dispatchDueSubscriptions() {
  const now = new Date();
  const due = await subRepo.findDue(now);

  let itemsProcessed = 0;
  for (const sub of due) {
    // eslint-disable-next-line no-await-in-loop
    await fulfillSubscription(sub);
    const nextRunDate = computeNextRunDate(
      { frequency: sub.Frequency, dayOfWeek: sub.DayOfWeek, dayOfMonth: sub.DayOfMonth, timeOfDay: sub.TimeOfDay },
      now
    );
    // eslint-disable-next-line no-await-in-loop
    await subRepo.advance(sub.SubscriptionId, { lastRunDate: now, nextRunDate });
    itemsProcessed += 1;
  }

  return { itemsProcessed };
}

export default {
  computeNextRunDate,
  createSubscription,
  listMySubscriptions,
  deleteSubscription,
  dispatchDueSubscriptions,
};
