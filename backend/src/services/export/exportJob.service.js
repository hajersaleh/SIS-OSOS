/**
 * @file services/export/exportJob.service.js
 * @description Business logic for the async Download Center (W8-1). Requesting
 * an export only creates a Queued `ExportJob` row and enqueues a BullMQ job —
 * the actual dataset query + file generation happens in the worker process
 * (`processExportJob`, dispatched from jobs/worker.js) so a large export never
 * blocks the requesting HTTP call. Generated files live under a PRIVATE
 * directory (never under app.js's public `/uploads` static mount) — an export
 * can contain full-institution PII, unlike the single-image/document uploads
 * that mount already serves, so it is downloaded only via the authenticated,
 * ownership-checked `downloadJob` path below.
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import repo from '../../repositories/exportJob.repository.js';
import userRepo from '../../repositories/user.repository.js';
import { getDataset, listDatasets } from './datasets.js';
import { toCsv, toExcelXml } from './fileWriters.js';
import { exportQueue } from '../../infra/queue.js';
import { AppError } from '../../shared/errors.js';
import { emitAudit } from '../../shared/audit/audit.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const EXPORTS_ROOT = path.join(__dirname, '../../../exports-private');
fs.mkdirSync(EXPORTS_ROOT, { recursive: true });

const MODULE = 'Reports';

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'ExportJob',
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

export function getAvailableDatasets() {
  return listDatasets();
}

export async function requestExport(dto, ctx) {
  getDataset(dto.datasetCode); // throws AppError.badRequest if unknown

  const exportJobId = await repo.createJob({
    datasetCode: dto.datasetCode,
    format: dto.format,
    parameters: dto.parameters ?? {},
    requestedBy: ctx.actorId,
    requestedByName: ctx.actorName,
    createdBy: ctx.actorName,
  });

  await exportQueue.add('export', { exportJobId }, { jobId: `export-${exportJobId}` });
  await audit(ctx, 'Create', exportJobId, { after: { datasetCode: dto.datasetCode, format: dto.format } });

  return { exportJobId };
}

export async function listMyExports(ctx) {
  return repo.listForUser(ctx.actorId);
}

async function assertOwnedJob(exportJobId, ctx) {
  const job = await repo.findById(exportJobId);
  if (!job) throw AppError.notFound('ExportJob', exportJobId);
  // ctx.actorId traces back to the JWT `sub` claim, which the JWT spec (and
  // jsonwebtoken) always carries as a STRING even though it was signed from a
  // numeric UserId — job.RequestedBy comes back from mssql as a real Number.
  // Compare numerically or every ownership check here 403s its own owner.
  if (Number(job.RequestedBy) !== Number(ctx.actorId)) throw AppError.forbidden('You may only access your own exports');
  return job;
}

export async function getJobStatus(exportJobId, ctx) {
  return assertOwnedJob(exportJobId, ctx);
}

/** Resolves a completed job's absolute file path after an ownership + status check. */
export async function resolveDownload(exportJobId, ctx) {
  const job = await assertOwnedJob(exportJobId, ctx);
  if (job.Status !== 'Completed' || !job.FileName) {
    throw AppError.conflict(`Export is ${job.Status.toLowerCase()}, not ready for download`);
  }
  const absPath = path.join(EXPORTS_ROOT, job.FileName);
  if (!fs.existsSync(absPath)) throw AppError.notFound('Export file');
  await audit(ctx, 'Download', exportJobId, {});
  return { absPath, fileName: job.FileName };
}

/**
 * Worker-side processor (called from jobs/worker.js's export queue Worker).
 * Not permission-gated by itself — the request that created the Queued row
 * already went through `requestExport`'s ctx-based auth; this only ever runs
 * against a job that was legitimately enqueued.
 * @param {number} exportJobId
 */
export async function processExportJob(exportJobId) {
  const job = await repo.findById(exportJobId);
  if (!job) throw new Error(`ExportJob ${exportJobId} not found`);

  await repo.markProcessing(exportJobId);

  const dataset = getDataset(job.DatasetCode);
  const params = JSON.parse(job.Parameters || '{}');
  // Row-level campus scoping is a property of the CALLER, not the HTTP
  // request that enqueued the job — re-fetch the requester's LIVE
  // UserCampusScope rows (rather than snapshotting them at request time) so
  // a campus reassignment that happens while the job sits queued is honored.
  const campusScope = await userRepo.getUserCampusScope(job.RequestedBy);
  const ctx = { actorId: job.RequestedBy, userId: job.RequestedBy, id: job.RequestedBy, campusScope };
  const rows = await dataset.fetch(params, ctx);

  const ext = job.Format === 'Excel' ? 'xls' : 'csv';
  const fileName = `${job.DatasetCode}-${exportJobId}-${Date.now()}.${ext}`;
  const absPath = path.join(EXPORTS_ROOT, fileName);
  const content = job.Format === 'Excel' ? toExcelXml(dataset.columns, rows, dataset.label) : toCsv(dataset.columns, rows);
  fs.writeFileSync(absPath, content, 'utf8');

  const { size } = fs.statSync(absPath);
  await repo.markCompleted(exportJobId, { recordCount: rows.length, fileName, fileSizeBytes: size });
}

export default {
  getAvailableDatasets,
  requestExport,
  listMyExports,
  getJobStatus,
  resolveDownload,
  processExportJob,
  EXPORTS_ROOT,
};
