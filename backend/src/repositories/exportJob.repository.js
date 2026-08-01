/**
 * @file repositories/exportJob.repository.js
 * @description Data-access layer for async Download Center exports
 * (54_ExportJob.sql). All SQL is parameterized via `infra/db.js`.
 */

import { query, sql } from '../infra/db.js';

export async function createJob(data) {
  const r = await query(
    `INSERT INTO dbo.ExportJob
       (DatasetCode, Format, Parameters, Status, RequestedBy, RequestedByName, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.ExportJobId
     VALUES
       (@datasetCode, @format, @parameters, N'Queued', @requestedBy, @requestedByName, @createdBy, GETUTCDATE(), 1)`,
    {
      datasetCode: { type: sql.NVarChar(50), value: data.datasetCode },
      format: { type: sql.NVarChar(10), value: data.format },
      parameters: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(data.parameters ?? {}) },
      requestedBy: { type: sql.Int, value: data.requestedBy },
      requestedByName: { type: sql.NVarChar(200), value: data.requestedByName },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].ExportJobId;
}

export async function findById(exportJobId) {
  const r = await query(
    `SELECT ExportJobId, DatasetCode, Format, Parameters, Status, RecordCount, FileName, FileSizeBytes,
            ErrorMessage, RequestedBy, RequestedByName, StartedDate, CompletedDate, CreatedDate
       FROM dbo.ExportJob WHERE ExportJobId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: exportJobId } }
  );
  return r.recordset[0] ?? null;
}

export async function listForUser(userId, limit = 50) {
  const r = await query(
    `SELECT TOP (@limit) ExportJobId, DatasetCode, Format, Status, RecordCount, FileName, FileSizeBytes,
            ErrorMessage, StartedDate, CompletedDate, CreatedDate
       FROM dbo.ExportJob
      WHERE RequestedBy = @userId AND IsActive = 1
      ORDER BY CreatedDate DESC`,
    { userId: { type: sql.Int, value: userId }, limit: { type: sql.Int, value: limit } }
  );
  return r.recordset;
}

export async function markProcessing(exportJobId) {
  await query(
    `UPDATE dbo.ExportJob SET Status = N'Processing', StartedDate = GETUTCDATE() WHERE ExportJobId = @id`,
    { id: { type: sql.Int, value: exportJobId } }
  );
}

export async function markCompleted(exportJobId, { recordCount, fileName, fileSizeBytes }) {
  await query(
    `UPDATE dbo.ExportJob
        SET Status = N'Completed', CompletedDate = GETUTCDATE(),
            RecordCount = @recordCount, FileName = @fileName, FileSizeBytes = @fileSizeBytes
      WHERE ExportJobId = @id`,
    {
      id: { type: sql.Int, value: exportJobId },
      recordCount: { type: sql.Int, value: recordCount },
      fileName: { type: sql.NVarChar(260), value: fileName },
      fileSizeBytes: { type: sql.BigInt, value: fileSizeBytes },
    }
  );
}

export async function markFailed(exportJobId, errorMessage) {
  await query(
    `UPDATE dbo.ExportJob SET Status = N'Failed', CompletedDate = GETUTCDATE(), ErrorMessage = @err WHERE ExportJobId = @id`,
    { id: { type: sql.Int, value: exportJobId }, err: { type: sql.NVarChar(1000), value: String(errorMessage).slice(0, 1000) } }
  );
}

export default {
  createJob,
  findById,
  listForUser,
  markProcessing,
  markCompleted,
  markFailed,
};
