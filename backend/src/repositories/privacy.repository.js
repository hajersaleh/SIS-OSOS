/**
 * @file repositories/privacy.repository.js
 * @description Data access for consent capture and the right-to-erasure
 * workflow (W5-2). The erasure UPDATE is built from dbo.SensitiveColumn rather
 * than hardcoded, so adding a PII column is a seed change, not a code change.
 */

import { query, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  bit: (v) => ({ type: sql.Bit, value: v == null ? null : v ? 1 : 0 }),
};
const nv20 = P.str(20);
const nv100 = P.str(100);

/** Only these tables may ever be targeted by a generated erasure UPDATE. */
const ERASABLE = Object.freeze({
  Student: 'StudentId',
  Applicant: 'ApplicantId',
});

/* ------------------------------- Consent -------------------------------- */

export async function recordConsent(dto, actor) {
  const r = await query(
    `MERGE dbo.DataConsent WITH (HOLDLOCK) AS tgt
     USING (SELECT @subjectType AS SubjectType, @subjectId AS SubjectId, @consentType AS ConsentType) AS src
        ON tgt.SubjectType = src.SubjectType AND tgt.SubjectId = src.SubjectId
       AND tgt.ConsentType = src.ConsentType AND tgt.IsActive = 1
     WHEN MATCHED THEN
       UPDATE SET IsGranted = @isGranted,
                  PolicyVersion = @policyVersion,
                  SourceIp = @sourceIp,
                  RecordedVia = @recordedVia,
                  GrantedDate   = CASE WHEN @isGranted = 1 THEN GETUTCDATE() ELSE GrantedDate END,
                  WithdrawnDate = CASE WHEN @isGranted = 0 THEN GETUTCDATE() ELSE NULL END,
                  ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHEN NOT MATCHED THEN
       INSERT (SubjectType, SubjectId, ConsentType, IsGranted, PolicyVersion, SourceIp,
               RecordedVia, GrantedDate, WithdrawnDate, CreatedBy)
       VALUES (@subjectType, @subjectId, @consentType, @isGranted, @policyVersion, @sourceIp,
               @recordedVia,
               CASE WHEN @isGranted = 1 THEN GETUTCDATE() END,
               CASE WHEN @isGranted = 0 THEN GETUTCDATE() END,
               @actor)
     OUTPUT INSERTED.ConsentId;`,
    {
      subjectType: nv20(dto.subjectType),
      subjectId: P.int(dto.subjectId),
      consentType: P.str(50)(dto.consentType),
      isGranted: P.bit(dto.isGranted),
      policyVersion: nv20(dto.policyVersion),
      sourceIp: P.str(45)(dto.sourceIp),
      recordedVia: P.str(30)(dto.recordedVia),
      actor: nv100(actor),
    }
  );
  return r.recordset[0]?.ConsentId ?? null;
}

export async function listConsents(subjectType, subjectId) {
  const r = await query(
    `SELECT ConsentId, SubjectType, SubjectId, ConsentType, IsGranted, PolicyVersion,
            RecordedVia, GrantedDate, WithdrawnDate, CreatedDate, ModifiedDate
       FROM dbo.DataConsent
      WHERE SubjectType = @subjectType AND SubjectId = @subjectId AND IsActive = 1
      ORDER BY ConsentType`,
    { subjectType: nv20(subjectType), subjectId: P.int(subjectId) }
  );
  return r.recordset;
}

/* ------------------------------- Erasure -------------------------------- */

export async function createErasureRequest(dto, actor) {
  const r = await query(
    `INSERT INTO dbo.DataErasureRequest
       (SubjectType, SubjectId, Status, RequestReason, RequestedBy, CreatedBy)
     OUTPUT INSERTED.ErasureId
     VALUES (@subjectType, @subjectId, N'Requested', @reason, @actor, @actor)`,
    {
      subjectType: nv20(dto.subjectType),
      subjectId: P.int(dto.subjectId),
      reason: P.str(1000)(dto.reason),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].ErasureId;
}

export async function findErasureRequest(erasureId) {
  const r = await query(
    `SELECT ErasureId, SubjectType, SubjectId, Status, RequestReason, RequestedBy,
            RequestedDate, ReviewedBy, ReviewedDate, DecisionNotes, RetentionBlockers,
            ExecutedDate, ColumnsCleared
       FROM dbo.DataErasureRequest WHERE ErasureId = @id AND IsActive = 1`,
    { id: P.int(erasureId) }
  );
  return r.recordset[0] ?? null;
}

export async function listErasureRequests({ status, page = 1, size = 20, offset = 0 }) {
  const where = status ? 'WHERE IsActive = 1 AND Status = @status' : 'WHERE IsActive = 1';
  const params = { status: nv20(status), offset: P.int(offset), size: P.int(size) };
  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.DataErasureRequest ${where}`, params)
      .then((r) => r.recordset[0].Total),
    query(
      `SELECT ErasureId, SubjectType, SubjectId, Status, RequestReason, RequestedBy,
              RequestedDate, ReviewedBy, ReviewedDate, ExecutedDate, ColumnsCleared
         FROM dbo.DataErasureRequest ${where}
        ORDER BY RequestedDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export async function updateErasureStatus(erasureId, status, fields, actor) {
  await query(
    `UPDATE dbo.DataErasureRequest
        SET Status = @status,
            ReviewedBy = COALESCE(@reviewedBy, ReviewedBy),
            ReviewedDate = CASE WHEN @reviewedBy IS NOT NULL THEN GETUTCDATE() ELSE ReviewedDate END,
            DecisionNotes = COALESCE(@notes, DecisionNotes),
            RetentionBlockers = COALESCE(@blockers, RetentionBlockers),
            ExecutedDate = COALESCE(@executedDate, ExecutedDate),
            ColumnsCleared = COALESCE(@columnsCleared, ColumnsCleared),
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ErasureId = @id`,
    {
      id: P.int(erasureId),
      status: nv20(status),
      reviewedBy: nv100(fields.reviewedBy ?? null),
      notes: P.str(1000)(fields.notes ?? null),
      blockers: { type: sql.NVarChar(sql.MAX), value: fields.blockers ?? null },
      executedDate: { type: sql.DateTime2, value: fields.executedDate ?? null },
      columnsCleared: P.int(fields.columnsCleared ?? null),
      actor: nv100(actor),
    }
  );
}

/**
 * Statutory-retention blockers for a student. Erasure is refused while any of
 * these hold: the institution is legally required to keep an identifiable
 * record until the relationship is closed out.
 * @returns {Promise<string[]>} human-readable blocker descriptions (empty = clear)
 */
export async function getStudentRetentionBlockers(studentId) {
  const r = await query(
    `SELECT
       (SELECT COUNT(*) FROM dbo.StudentCourseEnrollment
         WHERE StudentId = @id AND IsActive = 1 AND Status = N'Enrolled') AS ActiveEnrollments,
       (SELECT COUNT(*) FROM dbo.Invoice
         WHERE StudentId = @id AND IsActive = 1
           AND Status <> N'Cancelled' AND (TotalAmount - PaidAmount) > 0) AS UnpaidInvoices,
       (SELECT COUNT(*) FROM dbo.StudentHold
         WHERE StudentId = @id AND IsActive = 1 AND ReleasedDate IS NULL) AS ActiveHolds,
       (SELECT CurrentStatus FROM dbo.Student WHERE StudentId = @id) AS CurrentStatus`,
    { id: P.int(studentId) }
  );
  const row = r.recordset[0];
  if (!row) return ['Student not found'];

  const blockers = [];
  if (row.ActiveEnrollments > 0) {
    blockers.push(`${row.ActiveEnrollments} active enrolment(s) - the student is still studying`);
  }
  if (row.UnpaidInvoices > 0) {
    blockers.push(`${row.UnpaidInvoices} invoice(s) with an outstanding balance`);
  }
  if (row.ActiveHolds > 0) {
    blockers.push(`${row.ActiveHolds} unreleased hold(s) on the record`);
  }
  if (row.CurrentStatus === 'Active') {
    blockers.push("Student status is still 'Active'; close the record before erasing it");
  }
  return blockers;
}

/** PII columns for a table, as seeded in dbo.SensitiveColumn. */
export async function getSensitiveColumns(tableName) {
  const r = await query(
    `SELECT ColumnName, Classification, ErasureAction, ErasureValue
       FROM dbo.SensitiveColumn
      WHERE TableName = @tableName AND IsActive = 1 AND ErasureAction <> N'Retain'
      ORDER BY ColumnName`,
    { tableName: P.str(128)(tableName) }
  );
  return r.recordset;
}

/**
 * Overwrite every registered PII column for one subject.
 *
 * The SET list is generated from the registry, so this is the one place in the
 * codebase that builds SQL from data. Two things keep that safe: the table and
 * its key column are looked up in the ERASABLE allow-list (never taken from the
 * caller), and each column name is validated against sys.columns before it can
 * reach the statement. Values are always bound as parameters.
 *
 * @param {'Student'|'Applicant'} subjectType
 * @param {number} subjectId
 * @param {Array<{ColumnName:string, ErasureAction:string, ErasureValue:string|null}>} columns
 * @param {string} actor
 * @returns {Promise<number>} number of columns cleared
 */
export async function anonymiseSubject(subjectType, subjectId, columns, actor) {
  const keyColumn = ERASABLE[subjectType];
  if (!keyColumn) throw new Error(`Refusing to erase unknown subject type '${subjectType}'`);

  // Validate every column actually exists on the target table and is writable
  // (computed columns such as FullName must never appear in a SET list).
  const real = await query(
    `SELECT c.name
       FROM sys.columns c
      WHERE c.object_id = OBJECT_ID(@tableName)
        AND c.is_computed = 0`,
    { tableName: P.str(128)(`dbo.${subjectType}`) }
  );
  const writable = new Set(real.recordset.map((x) => x.name));

  const assignments = [];
  const params = { id: P.int(subjectId), actor: nv100(actor) };
  columns.forEach((col, i) => {
    if (!writable.has(col.ColumnName)) return;
    if (col.ErasureAction === 'Null') {
      assignments.push(`[${col.ColumnName}] = NULL`);
    } else if (col.ErasureAction === 'Overwrite') {
      assignments.push(`[${col.ColumnName}] = @v${i}`);
      params[`v${i}`] = { type: sql.NVarChar(200), value: col.ErasureValue };
    }
  });
  if (assignments.length === 0) return 0;

  await query(
    `UPDATE dbo.${subjectType}
        SET ${assignments.join(', ')},
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ${keyColumn} = @id`,
    params
  );
  return assignments.length;
}

/** Deactivate the subject's login so an erased record cannot be signed into. */
export async function disableSubjectLogin(subjectType, subjectId, actor) {
  if (subjectType !== 'Student') return false;
  const r = await query(
    `UPDATE u
        SET u.IsActive = 0, u.ModifiedBy = @actor, u.ModifiedDate = GETUTCDATE()
       FROM dbo.AppUser u
       JOIN dbo.Student s ON s.UserId = u.UserId
      WHERE s.StudentId = @id AND u.IsActive = 1;
      SELECT @@ROWCOUNT AS Affected;`,
    { id: P.int(subjectId), actor: nv100(actor) }
  );
  return (r.recordset?.[0]?.Affected ?? 0) > 0;
}

export default {
  recordConsent,
  listConsents,
  createErasureRequest,
  findErasureRequest,
  listErasureRequests,
  updateErasureStatus,
  getStudentRetentionBlockers,
  getSensitiveColumns,
  anonymiseSubject,
  disableSubjectLogin,
};
