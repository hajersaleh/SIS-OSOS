/**
 * @file repositories/audit.repository.js
 * @description Read-only data-access layer for Audit & Compliance. AuditLog
 * and LoginAudit are append-only (written exclusively by
 * shared/audit/audit.service.js) — this repository never writes either table.
 */

import { query, sql } from '../infra/db.js';

export async function listAuditLog(filters) {
  const {
    entityType, entityId, userId, module, action, correlationId,
    dateFrom, dateTo, page = 1, size = 50,
  } = filters;

  const clauses = ['1 = 1'];
  const params = { offset: { type: sql.Int, value: (page - 1) * size }, size: { type: sql.Int, value: size } };

  if (entityType) { clauses.push('EntityType = @entityType'); params.entityType = { type: sql.NVarChar(128), value: entityType }; }
  if (entityId) { clauses.push('EntityId = @entityId'); params.entityId = { type: sql.NVarChar(64), value: String(entityId) }; }
  if (userId) { clauses.push('UserId = @userId'); params.userId = { type: sql.BigInt, value: userId }; }
  if (module) { clauses.push('Module = @module'); params.module = { type: sql.NVarChar(50), value: module }; }
  if (action) { clauses.push('Action = @action'); params.action = { type: sql.NVarChar(32), value: action }; }
  if (correlationId) { clauses.push('CorrelationId = @correlationId'); params.correlationId = { type: sql.NVarChar(200), value: correlationId }; }
  if (dateFrom) { clauses.push('EventDate >= @dateFrom'); params.dateFrom = { type: sql.DateTime2, value: dateFrom }; }
  if (dateTo) { clauses.push('EventDate <= @dateTo'); params.dateTo = { type: sql.DateTime2, value: dateTo }; }
  const where = clauses.join(' AND ');

  const [rows, count] = await Promise.all([
    query(
      `SELECT AuditId, EventDate, CorrelationId, UserId, Username, UserType, EntityType, EntityId,
              Action, Module, BeforeJson, AfterJson, MetadataJson, ClientIp, UserAgent
         FROM dbo.AuditLog
        WHERE ${where}
        ORDER BY EventDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total FROM dbo.AuditLog WHERE ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total, page, size };
}

export async function findAuditEntry(auditId) {
  const r = await query(
    `SELECT AuditId, EventDate, CorrelationId, UserId, Username, UserType, EntityType, EntityId,
            Action, Module, BeforeJson, AfterJson, MetadataJson, ClientIp, UserAgent
       FROM dbo.AuditLog WHERE AuditId = @id`,
    { id: { type: sql.BigInt, value: auditId } }
  );
  return r.recordset[0] ?? null;
}

export async function getEntityHistory(entityType, entityId) {
  const r = await query(
    `SELECT AuditId, EventDate, Username, UserType, Action, Module, BeforeJson, AfterJson
       FROM dbo.AuditLog
      WHERE EntityType = @entityType AND EntityId = @entityId
      ORDER BY EventDate DESC`,
    { entityType: { type: sql.NVarChar(128), value: entityType }, entityId: { type: sql.NVarChar(64), value: String(entityId) } }
  );
  return r.recordset;
}

export async function listLoginAudit(filters) {
  const { userId, eventType, dateFrom, dateTo, page = 1, size = 50 } = filters;
  const clauses = ['1 = 1'];
  const params = { offset: { type: sql.Int, value: (page - 1) * size }, size: { type: sql.Int, value: size } };

  if (userId) { clauses.push('UserId = @userId'); params.userId = { type: sql.Int, value: userId }; }
  if (eventType) { clauses.push('EventType = @eventType'); params.eventType = { type: sql.NVarChar(50), value: eventType }; }
  if (dateFrom) { clauses.push('EventDate >= @dateFrom'); params.dateFrom = { type: sql.DateTime2, value: dateFrom }; }
  if (dateTo) { clauses.push('EventDate <= @dateTo'); params.dateTo = { type: sql.DateTime2, value: dateTo }; }
  const where = clauses.join(' AND ');

  const [rows, count] = await Promise.all([
    query(
      `SELECT AuditId, UserId, Username, EventType, ClientIp, UserAgent, SessionId, Details, EventDate
         FROM dbo.LoginAudit
        WHERE ${where}
        ORDER BY EventDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total FROM dbo.LoginAudit WHERE ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total, page, size };
}

export async function getModuleActivitySummary(dateFrom, dateTo) {
  const r = await query(
    `SELECT Module, Action, COUNT(*) AS EventCount
       FROM dbo.AuditLog
      WHERE EventDate >= @dateFrom AND EventDate <= @dateTo AND Module IS NOT NULL
      GROUP BY Module, Action
      ORDER BY Module, EventCount DESC`,
    { dateFrom: { type: sql.DateTime2, value: dateFrom }, dateTo: { type: sql.DateTime2, value: dateTo } }
  );
  return r.recordset;
}

export default {
  listAuditLog,
  findAuditEntry,
  getEntityHistory,
  listLoginAudit,
  getModuleActivitySummary,
};
