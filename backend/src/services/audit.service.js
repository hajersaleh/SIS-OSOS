/**
 * @file services/audit.service.js
 * @description Audit & Compliance business logic — read/query only. The
 * AuditLog/LoginAudit tables are written exclusively by
 * shared/audit/audit.service.js's emitAudit/writeLoginEvent; this module
 * never mutates either table (append-only by design, per CLAUDE.md).
 */

import repo from '../repositories/audit.repository.js';

function parseJsonSafe(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function shapeEntry(entry) {
  if (!entry) return entry;
  return {
    ...entry,
    BeforeJson: undefined,
    AfterJson: undefined,
    MetadataJson: undefined,
    Before: parseJsonSafe(entry.BeforeJson),
    After: parseJsonSafe(entry.AfterJson),
    Metadata: parseJsonSafe(entry.MetadataJson),
  };
}

export async function listAuditLog(filters) {
  const { rows, total, page, size } = await repo.listAuditLog(filters);
  return { rows: rows.map(shapeEntry), total, page, size };
}

export async function getEntityHistory(entityType, entityId) {
  const rows = await repo.getEntityHistory(entityType, entityId);
  return rows.map(shapeEntry);
}

export async function listLoginAudit(filters) {
  return repo.listLoginAudit(filters);
}

export async function getModuleActivitySummary(dateFrom, dateTo) {
  return repo.getModuleActivitySummary(dateFrom, dateTo);
}

export default {
  listAuditLog,
  getEntityHistory,
  listLoginAudit,
  getModuleActivitySummary,
};
