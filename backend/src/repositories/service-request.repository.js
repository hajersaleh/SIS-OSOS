/**
 * @file repositories/service-request.repository.js
 * @description Data-access layer for Student Services (PRD Phase 5 §12 —
 * closes a gap found by the 2026-07-29 PRD traceability review). All SQL is
 * parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED/EXTENDED TABLES: dbo.ServiceType (new, 60_StudentServices.sql),
 * dbo.ServiceRequest (pre-existing since 05_Student.sql, extended with
 * ServiceTypeId/FeeInvoiceId/FulfilledDocumentRef/SLADueAt by 60_StudentServices.sql).
 */

import { query, transaction, sql } from '../infra/db.js';

/* ===================================================================== */
/* SERVICE TYPE CATALOGUE                                                */
/* ===================================================================== */

export async function listServiceTypes({ isActive = true } = {}) {
  const clauses = [];
  const params = {};
  if (isActive !== null) { clauses.push('IsActive = @isActive'); params.isActive = { type: sql.Bit, value: isActive }; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const r = await query(
    `SELECT ServiceTypeId, Code, Name, Description, HasFee, FeeCategoryId, Amount,
            RequiredDocumentsNote, SLADays, DisplayOrder, IsActive
       FROM dbo.ServiceType
       ${where}
      ORDER BY DisplayOrder, Name`,
    params
  );
  return r.recordset;
}

export async function findServiceTypeById(serviceTypeId) {
  const r = await query(
    `SELECT ServiceTypeId, Code, Name, Description, HasFee, FeeCategoryId, Amount,
            RequiredDocumentsNote, SLADays, DisplayOrder, IsActive
       FROM dbo.ServiceType WHERE ServiceTypeId = @id`,
    { id: { type: sql.Int, value: serviceTypeId } }
  );
  return r.recordset[0] ?? null;
}

/* ===================================================================== */
/* SERVICE REQUESTS                                                      */
/* ===================================================================== */

const SELECT_COLUMNS = `
  r.ServiceRequestId, r.RequestNumber, r.StudentId, r.ServiceTypeId, r.Status, r.Priority,
  r.RequestDate, r.RequiredDate, r.ClosedDate, r.HandledBy, r.Notes,
  r.FeeInvoiceId, r.FulfilledDocumentRef, r.SLADueAt,
  st.StudentNumber, st.FullName AS StudentName,
  svc.Code AS ServiceTypeCode, svc.Name AS ServiceTypeName, svc.HasFee, svc.Amount,
  inv.InvoiceNumber, inv.Status AS InvoiceStatus`;

const FROM_JOINS = `
   FROM dbo.ServiceRequest r
   JOIN dbo.Student st ON st.StudentId = r.StudentId
   LEFT JOIN dbo.ServiceType svc ON svc.ServiceTypeId = r.ServiceTypeId
   LEFT JOIN dbo.Invoice inv ON inv.InvoiceId = r.FeeInvoiceId`;

export async function listRequests({ studentId, status, page = 1, size = 20 }) {
  const clauses = ['r.IsActive = 1'];
  const params = { offset: { type: sql.Int, value: (page - 1) * size }, size: { type: sql.Int, value: size } };
  if (studentId) { clauses.push('r.StudentId = @studentId'); params.studentId = { type: sql.Int, value: studentId }; }
  if (status) { clauses.push('r.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  const where = clauses.join(' AND ');

  const [rows, count] = await Promise.all([
    query(
      `SELECT ${SELECT_COLUMNS} ${FROM_JOINS}
        WHERE ${where}
        ORDER BY r.ServiceRequestId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ),
    query(`SELECT COUNT(*) AS Total ${FROM_JOINS} WHERE ${where}`, params),
  ]);
  return { rows: rows.recordset, total: count.recordset[0].Total, page, size };
}

export async function findById(serviceRequestId) {
  const r = await query(
    `SELECT ${SELECT_COLUMNS} ${FROM_JOINS} WHERE r.ServiceRequestId = @id AND r.IsActive = 1`,
    { id: { type: sql.Int, value: serviceRequestId } }
  );
  return r.recordset[0] ?? null;
}

/**
 * Create a ServiceRequest, and — when the ServiceType carries a fee — a
 * matching one-line Invoice in the same transaction (fee-bearing requests
 * stay Open but a Draft invoice is attached from the start; the student
 * pays through the existing Finance checkout, same as any other invoice).
 */
export async function createRequestTx({ requestNumber, studentId, serviceType, requiredDate, notes, createdBy, invoice }) {
  return transaction(async (_tx, makeRequest) => {
    let invoiceId = null;
    if (invoice) {
      const r1 = makeRequest();
      r1.input('invoiceNumber', sql.NVarChar(50), invoice.invoiceNumber);
      r1.input('studentId', sql.Int, studentId);
      r1.input('semesterId', sql.Int, invoice.semesterId);
      r1.input('dueDate', sql.Date, invoice.dueDate);
      r1.input('amount', sql.Decimal(18, 2), invoice.amount);
      r1.input('createdBy', sql.NVarChar(100), createdBy);
      const invResult = await r1.query(
        `INSERT INTO dbo.Invoice
           (InvoiceNumber, StudentId, SemesterId, IssueDate, DueDate, Status, TotalAmount, PaidAmount,
            PostingStatus, ERPIntegrationStatus, CreatedBy, CreatedDate, IsActive)
         OUTPUT INSERTED.InvoiceId
         VALUES
           (@invoiceNumber, @studentId, @semesterId, CAST(GETUTCDATE() AS DATE), @dueDate, N'Issued', @amount, 0,
            N'Unposted', N'NotSent', @createdBy, GETUTCDATE(), 1)`
      );
      invoiceId = invResult.recordset[0].InvoiceId;

      const r2 = makeRequest();
      r2.input('invoiceId', sql.Int, invoiceId);
      r2.input('feeCategoryId', sql.Int, invoice.feeCategoryId);
      r2.input('description', sql.NVarChar(300), invoice.description);
      r2.input('amount', sql.Decimal(18, 2), invoice.amount);
      r2.input('createdBy', sql.NVarChar(100), createdBy);
      await r2.query(
        `INSERT INTO dbo.InvoiceLine
           (InvoiceId, FeeCategoryId, Description, Quantity, UnitAmount, GrossAmount,
            DiscountAmount, SponsorCoveredAmount, NetAmount, CreatedBy, CreatedDate, IsActive)
         VALUES
           (@invoiceId, @feeCategoryId, @description, 1, @amount, @amount, 0, 0, @amount, @createdBy, GETUTCDATE(), 1)`
      );
    }

    const r3 = makeRequest();
    r3.input('requestNumber', sql.NVarChar(50), requestNumber);
    r3.input('studentId', sql.Int, studentId);
    r3.input('serviceTypeId', sql.Int, serviceType.ServiceTypeId);
    r3.input('requestType', sql.NVarChar(100), serviceType.Name);
    r3.input('requiredDate', sql.Date, requiredDate ?? null);
    r3.input('notes', sql.NVarChar(sql.MAX), notes ?? null);
    r3.input('feeInvoiceId', sql.Int, invoiceId);
    r3.input('slaDueAt', sql.DateTime2, new Date(Date.now() + serviceType.SLADays * 86_400_000));
    r3.input('createdBy', sql.NVarChar(100), createdBy);
    const result = await r3.query(
      `INSERT INTO dbo.ServiceRequest
         (RequestNumber, StudentId, ServiceTypeId, RequestType, Status, Priority, RequestDate,
          RequiredDate, Notes, FeeInvoiceId, SLADueAt, CreatedBy, CreatedDate, IsActive)
       OUTPUT INSERTED.ServiceRequestId
       VALUES
         (@requestNumber, @studentId, @serviceTypeId, @requestType, N'Open', N'Normal', GETUTCDATE(),
          @requiredDate, @notes, @feeInvoiceId, @slaDueAt, @createdBy, GETUTCDATE(), 1)`
    );
    return result.recordset[0].ServiceRequestId;
  }).then((id) => findById(id));
}

export async function updateStatus(serviceRequestId, { status, fulfilledDocumentRef, handledBy }) {
  await query(
    `UPDATE dbo.ServiceRequest
        SET Status = @status,
            FulfilledDocumentRef = COALESCE(@fulfilledDocumentRef, FulfilledDocumentRef),
            HandledBy = @handledBy,
            ClosedDate = CASE WHEN @status IN (N'Completed', N'Cancelled') THEN GETUTCDATE() ELSE ClosedDate END,
            ModifiedBy = @handledBy,
            ModifiedDate = GETUTCDATE()
      WHERE ServiceRequestId = @id AND IsActive = 1`,
    {
      id: { type: sql.Int, value: serviceRequestId },
      status: { type: sql.NVarChar(20), value: status },
      fulfilledDocumentRef: { type: sql.NVarChar(500), value: fulfilledDocumentRef ?? null },
      handledBy: { type: sql.NVarChar(100), value: handledBy },
    }
  );
  return findById(serviceRequestId);
}

export default {
  listServiceTypes,
  findServiceTypeById,
  listRequests,
  findById,
  createRequestTx,
  updateStatus,
};
