/**
 * @file repositories/finance.repository.js
 * @description Data access for Finance & Billing (PRD Phase 6): fee structure
 * resolution, invoices/lines, receipts/allocations, sponsorship coverage and
 * the sponsor billing accrual/batch-run tables. All writes are parameterised;
 * invoices are treated as append-only after issue (no UPDATE of line amounts).
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';
import { AppError } from '../shared/errors.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
};
const nv50 = P.str(50);
const nv100 = P.str(100);
const nv300 = P.str(300);
const nv500 = P.str(500);

export async function findStudentEmail(studentId) {
  const r = await query(`SELECT Email FROM dbo.Student WHERE StudentId = @id`, { id: P.int(studentId) });
  return r.recordset[0]?.Email ?? null;
}

/* ========================================================================= */
/* FEE STRUCTURE RESOLUTION                                                  */
/* ========================================================================= */

/** Resolve the fee structure for a student's program/year/campus (Domestic default). */
export async function findFeeStructureForStudent(studentId) {
  const r = await query(
    `SELECT fs.FeeStructureId, fs.StructureCode
       FROM dbo.Student s
       JOIN dbo.Batch b ON b.BatchId = s.BatchId
       JOIN dbo.FeeStructure fs ON fs.ProgramId = s.ProgramId
                                AND fs.AcademicYearId = b.AcademicYearId
                                AND fs.CampusId = s.CampusId
                                AND fs.StudentCategory = N'Domestic'
      WHERE s.StudentId = @studentId AND fs.IsActive = 1`,
    { studentId: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

export async function getFeeItem(feeStructureId, feeCategoryCode, basis) {
  const r = await query(
    `SELECT fsi.FeeStructureItemId, fsi.Amount, fsi.Basis, fc.FeeCategoryId, fc.FeeCategoryCode,
            fc.IsSponsorCoverable, fc.IsDiscountable
       FROM dbo.FeeStructureItem fsi
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = fsi.FeeCategoryId
      WHERE fsi.FeeStructureId = @id AND fc.FeeCategoryCode = @code AND fsi.Basis = @basis AND fsi.IsActive = 1`,
    { id: P.int(feeStructureId), code: nv50(feeCategoryCode), basis: nv50(basis) }
  );
  return r.recordset[0] ?? null;
}

/* ========================================================================= */
/* SPONSORSHIP                                                               */
/* ========================================================================= */

export async function findActiveSponsorship(studentId, semesterId) {
  const r = await query(
    `SELECT ss.StudentSponsorshipId, ss.CoverageType, ss.CoveragePercent, ss.CoverageAmount,
            ss.SponsorContractId, sc.MaxAmount, sc.SponsorId, sp.SponsorName
       FROM dbo.StudentSponsorship ss
       JOIN dbo.SponsorContract sc ON sc.SponsorContractId = ss.SponsorContractId
       JOIN dbo.Sponsor sp ON sp.SponsorId = sc.SponsorId
      WHERE ss.StudentId = @studentId AND ss.Status = N'Active' AND ss.IsActive = 1
        AND ss.StartSemesterId <= @semesterId
        AND (ss.EndSemesterId IS NULL OR ss.EndSemesterId >= @semesterId)`,
    { studentId: P.int(studentId), semesterId: P.int(semesterId) }
  );
  return r.recordset[0] ?? null;
}

/** Sum of all billing-item amounts ever accrued against a contract (headroom consumption). */
export async function getContractConsumedAmount(sponsorContractId) {
  const r = await query(
    `SELECT COALESCE(SUM(sbi.Amount), 0) AS Consumed
       FROM dbo.SponsorBillingItem sbi
       JOIN dbo.StudentSponsorship ss ON ss.StudentSponsorshipId = sbi.StudentSponsorshipId
      WHERE ss.SponsorContractId = @contractId AND sbi.IsActive = 1`,
    { contractId: P.int(sponsorContractId) }
  );
  return Number(r.recordset[0].Consumed);
}

export async function findSponsorByNameLike(name) {
  const r = await query(
    `SELECT TOP 1 SponsorId, SponsorName FROM dbo.Sponsor
      WHERE SponsorName LIKE @name AND Status = N'Active' AND IsActive = 1`,
    { name: nv300(`%${name}%`) }
  );
  return r.recordset[0] ?? null;
}

export async function findActiveContractForSponsor(sponsorId) {
  const r = await query(
    `SELECT TOP 1 SponsorContractId, MaxAmount, MaxStudents FROM dbo.SponsorContract
      WHERE SponsorId = @sponsorId AND Status = N'Active' AND IsActive = 1
        AND CAST(GETUTCDATE() AS DATE) BETWEEN StartDate AND EndDate
      ORDER BY EndDate DESC`,
    { sponsorId: P.int(sponsorId) }
  );
  return r.recordset[0] ?? null;
}

/** All sponsor contracts with their sponsor name and headroom-relevant totals (admin dropdown/register). */
export async function listSponsorContracts() {
  const r = await query(
    `SELECT sc.SponsorContractId, sc.ContractNumber, sc.StartDate, sc.EndDate, sc.MaxStudents,
            sc.MaxAmount, sc.BillingFrequency, sc.Status, sp.SponsorId, sp.SponsorName,
            COALESCE(consumed.Total, 0) AS ConsumedAmount,
            COALESCE(pending.Total, 0) AS PendingAmount,
            (SELECT COUNT(DISTINCT ss.StudentId) FROM dbo.StudentSponsorship ss
              WHERE ss.SponsorContractId = sc.SponsorContractId AND ss.Status = N'Active' AND ss.IsActive = 1) AS ActiveStudentCount
       FROM dbo.SponsorContract sc
       JOIN dbo.Sponsor sp ON sp.SponsorId = sc.SponsorId
       OUTER APPLY (
         SELECT SUM(sbi.Amount) AS Total
           FROM dbo.SponsorBillingItem sbi
           JOIN dbo.StudentSponsorship ss2 ON ss2.StudentSponsorshipId = sbi.StudentSponsorshipId
          WHERE ss2.SponsorContractId = sc.SponsorContractId AND sbi.IsActive = 1
       ) consumed
       OUTER APPLY (
         SELECT SUM(sbi.Amount) AS Total
           FROM dbo.SponsorBillingItem sbi
           JOIN dbo.StudentSponsorship ss3 ON ss3.StudentSponsorshipId = sbi.StudentSponsorshipId
          WHERE ss3.SponsorContractId = sc.SponsorContractId AND sbi.IsActive = 1 AND sbi.BillingStatus = N'Pending'
       ) pending
      WHERE sc.IsActive = 1
      ORDER BY sp.SponsorName, sc.ContractNumber`
  );
  return r.recordset;
}

/* ------------------------------ Sponsor / SponsorContract CRUD (Sponsorship Management) ------------------------------ */

export async function listSponsors() {
  const r = await query(
    `SELECT SponsorId, SponsorCode, SponsorName, SponsorType, ContactPerson, Email, Phone,
            BillingAddress, CreditLimit, Status
       FROM dbo.Sponsor
      WHERE IsActive = 1
      ORDER BY SponsorName`
  );
  return r.recordset;
}

export async function findSponsorById(sponsorId) {
  const r = await query(
    `SELECT SponsorId, SponsorCode, SponsorName, SponsorType, ContactPerson, Email, Phone,
            BillingAddress, CreditLimit, Status
       FROM dbo.Sponsor WHERE SponsorId = @id AND IsActive = 1`,
    { id: P.int(sponsorId) }
  );
  return r.recordset[0] ?? null;
}

export async function createSponsor(data, actor) {
  const r = await query(
    `INSERT INTO dbo.Sponsor
       (SponsorCode, SponsorName, SponsorType, ContactPerson, Email, Phone, BillingAddress, CreditLimit, CreatedBy)
     OUTPUT INSERTED.SponsorId
     VALUES (@code, @name, @type, @contact, @email, @phone, @address, @creditLimit, @actor)`,
    {
      code: nv100(data.sponsorCode),
      name: nv500(data.sponsorName),
      type: nv50(data.sponsorType ?? 'Corporate'),
      contact: nv500(data.contactPerson),
      email: nv500(data.email),
      phone: nv100(data.phone),
      address: nv500(data.billingAddress),
      creditLimit: P.dec(data.creditLimit),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].SponsorId;
}

export async function createSponsorContract(data, actor) {
  const r = await query(
    `INSERT INTO dbo.SponsorContract
       (SponsorId, ContractNumber, StartDate, EndDate, MaxStudents, MaxAmount, BillingFrequency, CreatedBy)
     OUTPUT INSERTED.SponsorContractId
     VALUES (@sponsorId, @contractNumber, @startDate, @endDate, @maxStudents, @maxAmount, @billingFrequency, @actor)`,
    {
      sponsorId: P.int(data.sponsorId),
      contractNumber: nv50(data.contractNumber),
      startDate: P.date(data.startDate),
      endDate: P.date(data.endDate),
      maxStudents: P.int(data.maxStudents),
      maxAmount: P.dec(data.maxAmount),
      billingFrequency: nv50(data.billingFrequency ?? 'Term'),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].SponsorContractId;
}

export async function createStudentSponsorship({ studentId, sponsorContractId, coverageType, coveragePercent, coverageAmount, startSemesterId }, actor) {
  const r = await query(
    `INSERT INTO dbo.StudentSponsorship
       (StudentId, SponsorContractId, CoverageType, CoveragePercent, CoverageAmount, StartSemesterId, Status, CreatedBy)
     OUTPUT INSERTED.StudentSponsorshipId
     VALUES (@studentId, @contractId, @coverageType, @coveragePercent, @coverageAmount, @startSemesterId, N'Active', @actor)`,
    {
      studentId: P.int(studentId),
      contractId: P.int(sponsorContractId),
      coverageType: nv50(coverageType),
      coveragePercent: { type: sql.Decimal(5, 2), value: coveragePercent ?? null },
      coverageAmount: P.dec(coverageAmount),
      startSemesterId: P.int(startSemesterId),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].StudentSponsorshipId;
}

/* ========================================================================= */
/* INVOICES                                                                  */
/* ========================================================================= */

export async function findOpenInvoiceForTerm(studentId, semesterId) {
  const r = await query(
    `SELECT TOP 1 InvoiceId, InvoiceNumber, TotalAmount, PaidAmount, Status
       FROM dbo.Invoice
      WHERE StudentId = @studentId AND SemesterId = @semesterId
        AND Status NOT IN (N'Cancelled') AND IsActive = 1
      ORDER BY InvoiceId DESC`,
    { studentId: P.int(studentId), semesterId: P.int(semesterId) }
  );
  return r.recordset[0] ?? null;
}

/** Create the invoice header + first line(s) atomically inside a caller-supplied transaction. */
export async function createInvoiceTx(makeRequest, { invoiceNumber, studentId, semesterId, dueDate }, actor) {
  const r = await makeRequest()
    .input('number', sql.NVarChar(50), invoiceNumber)
    .input('studentId', sql.Int, studentId)
    .input('semesterId', sql.Int, semesterId)
    .input('dueDate', sql.Date, dueDate)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.Invoice (InvoiceNumber, StudentId, SemesterId, DueDate, Status, CreatedBy)
       OUTPUT INSERTED.InvoiceId
       VALUES (@number, @studentId, @semesterId, @dueDate, N'Issued', @actor)`
    );
  return r.recordset[0].InvoiceId;
}

export async function addInvoiceLineTx(makeRequest, { invoiceId, feeCategoryId, description, sourceSectionId, quantity, unitAmount, grossAmount, discountAmount, sponsorCoveredAmount, netAmount }, actor) {
  const r = await makeRequest()
    .input('invoiceId', sql.Int, invoiceId)
    .input('feeCategoryId', sql.Int, feeCategoryId)
    .input('description', sql.NVarChar(300), description)
    .input('sourceSectionId', sql.Int, sourceSectionId ?? null)
    .input('quantity', sql.Decimal(10, 2), quantity)
    .input('unitAmount', sql.Decimal(18, 2), unitAmount)
    .input('grossAmount', sql.Decimal(18, 2), grossAmount)
    .input('discountAmount', sql.Decimal(18, 2), discountAmount ?? 0)
    .input('sponsorCoveredAmount', sql.Decimal(18, 2), sponsorCoveredAmount ?? 0)
    .input('netAmount', sql.Decimal(18, 2), netAmount)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.InvoiceLine
         (InvoiceId, FeeCategoryId, Description, SourceSectionId, Quantity, UnitAmount,
          GrossAmount, DiscountAmount, SponsorCoveredAmount, NetAmount, CreatedBy)
       OUTPUT INSERTED.InvoiceLineId
       VALUES (@invoiceId, @feeCategoryId, @description, @sourceSectionId, @quantity, @unitAmount,
               @grossAmount, @discountAmount, @sponsorCoveredAmount, @netAmount, @actor)`
    );
  const lineId = r.recordset[0].InvoiceLineId;

  // Appending a charge can un-pay a previously Paid/PartiallyPaid invoice
  // (e.g. a second enrollment billed after the first was settled in full) —
  // recompute Status from the new TotalAmount vs the existing PaidAmount in
  // the same statement so it never drifts from the numbers (bug-022).
  //
  // The same class of bug exists for the ERP posting fields: if the invoice
  // had already been Posted, the ERP still only has the OLD total — the new
  // line was never communicated. Reset PostingStatus/ERPIntegrationStatus so
  // the next posting batch run picks this invoice back up, and clear the
  // stale ERPReferenceNumber since it no longer represents the full document
  // (bug-115). A Failed invoice is left as Failed — it was never actually
  // Unposted in the first place, and a real retry path for those is a
  // separate concern from this line-append path.
  await makeRequest()
    .input('invoiceId', sql.Int, invoiceId)
    .input('netAmount', sql.Decimal(18, 2), netAmount)
    .query(
      `UPDATE dbo.Invoice
          SET TotalAmount = TotalAmount + @netAmount,
              Status = CASE
                         WHEN Status = N'Cancelled' THEN Status
                         WHEN PaidAmount >= (TotalAmount + @netAmount) AND (TotalAmount + @netAmount) > 0 THEN N'Paid'
                         WHEN PaidAmount > 0 THEN N'PartiallyPaid'
                         ELSE N'Issued'
                       END,
              PostingStatus = CASE WHEN PostingStatus = N'Posted' THEN N'Unposted' ELSE PostingStatus END,
              ERPIntegrationStatus = CASE WHEN PostingStatus = N'Posted' THEN N'Pending' ELSE ERPIntegrationStatus END,
              ERPReferenceNumber = CASE WHEN PostingStatus = N'Posted' THEN NULL ELSE ERPReferenceNumber END,
              ModifiedDate = GETUTCDATE()
        WHERE InvoiceId = @invoiceId`
    );

  return lineId;
}

export async function createSponsorBillingItemTx(makeRequest, { studentSponsorshipId, invoiceLineId, amount }, actor) {
  await makeRequest()
    .input('sponsorshipId', sql.Int, studentSponsorshipId)
    .input('lineId', sql.Int, invoiceLineId)
    .input('amount', sql.Decimal(18, 2), amount)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.SponsorBillingItem (StudentSponsorshipId, InvoiceLineId, Amount, BillingStatus, CreatedBy)
       VALUES (@sponsorshipId, @lineId, @amount, N'Pending', @actor)`
    );
}

export async function hasLineForCategory(invoiceId, feeCategoryCode) {
  const r = await query(
    `SELECT TOP 1 il.InvoiceLineId
       FROM dbo.InvoiceLine il
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = il.FeeCategoryId
      WHERE il.InvoiceId = @invoiceId AND fc.FeeCategoryCode = @code AND il.IsActive = 1`,
    { invoiceId: P.int(invoiceId), code: nv50(feeCategoryCode) }
  );
  return Boolean(r.recordset[0]);
}

export async function findInvoiceById(id) {
  const r = await query(
    `SELECT i.*, s.FullName AS StudentName, s.StudentNumber, sem.SemesterName
       FROM dbo.Invoice i
       JOIN dbo.Student s ON s.StudentId = i.StudentId
       JOIN dbo.Semester sem ON sem.SemesterId = i.SemesterId
      WHERE i.InvoiceId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function getInvoiceLines(invoiceId) {
  const r = await query(
    `SELECT il.InvoiceLineId, il.FeeCategoryId, fc.FeeCategoryName, fc.GLAccountCode, il.Description, il.SourceSectionId,
            il.Quantity, il.UnitAmount, il.GrossAmount, il.DiscountAmount, il.SponsorCoveredAmount, il.NetAmount
       FROM dbo.InvoiceLine il
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = il.FeeCategoryId
      WHERE il.InvoiceId = @invoiceId AND il.IsActive = 1
      ORDER BY il.InvoiceLineId`,
    { invoiceId: P.int(invoiceId) }
  );
  return r.recordset;
}

export async function listInvoices({ studentId, semesterId, status, page, size, offset }) {
  const clauses = ['i.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('i.StudentId = @studentId'); params.studentId = P.int(studentId); }
  if (semesterId) { clauses.push('i.SemesterId = @semesterId'); params.semesterId = P.int(semesterId); }
  if (status) { clauses.push('i.Status = @status'); params.status = nv50(status); }

  const baseFrom = `FROM dbo.Invoice i JOIN dbo.Student s ON s.StudentId = i.StudentId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT i.InvoiceId, i.InvoiceNumber, i.StudentId, s.StudentNumber, s.FullName AS StudentName,
              i.SemesterId, i.IssueDate, i.DueDate, i.Status, i.TotalAmount, i.PaidAmount,
              (i.TotalAmount - i.PaidAmount) AS Balance
         ${baseFrom} ${where}
        ORDER BY i.IssueDate DESC, i.InvoiceId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/**
 * Apply a payment allocation to an Invoice (PaidAmount/Status), guarded by
 * optimistic concurrency on RowVersion. The caller must pass back the
 * RowVersion it last read (e.g. from findInvoiceById) — if another
 * transaction has since mutated the same Invoice, RowVersion will no longer
 * match, the WHERE clause matches zero rows, and this throws a conflict
 * instead of silently losing or double-applying an update.
 * @param {number} invoiceId
 * @param {number} newPaidAmount
 * @param {string} newStatus
 * @param {Buffer} expectedRowVersion - RowVersion value read before computing newPaidAmount/newStatus.
 */
export async function updateInvoiceAfterPayment(invoiceId, newPaidAmount, newStatus, expectedRowVersion) {
  const r = await query(
    `UPDATE dbo.Invoice SET PaidAmount = @paid, Status = @status, ModifiedDate = GETUTCDATE()
      WHERE InvoiceId = @id AND RowVersion = @expectedRowVersion`,
    {
      id: P.int(invoiceId),
      paid: P.dec(newPaidAmount),
      status: nv50(newStatus),
      expectedRowVersion: { type: sql.VarBinary(8), value: expectedRowVersion },
    }
  );
  if (r.rowsAffected[0] === 0) {
    throw AppError.conflict(
      'Invoice was modified by another transaction since it was last read. Reload the invoice and retry the payment.'
    );
  }
  return r;
}

/* ========================================================================= */
/* RECEIPTS                                                                  */
/* ========================================================================= */

export async function createReceiptTx(makeRequest, { receiptNumber, studentId, paymentMethod, amount, gatewayReference, cashierShiftId }, actor) {
  const r = await makeRequest()
    .input('number', sql.NVarChar(50), receiptNumber)
    .input('studentId', sql.Int, studentId)
    .input('method', sql.NVarChar(20), paymentMethod)
    .input('amount', sql.Decimal(18, 2), amount)
    .input('gatewayRef', sql.NVarChar(200), gatewayReference ?? null)
    .input('shiftId', sql.Int, cashierShiftId ?? null)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.Receipt (ReceiptNumber, StudentId, PaymentMethod, Amount, GatewayReference, CashierShiftId, CreatedBy)
       OUTPUT INSERTED.ReceiptId
       VALUES (@number, @studentId, @method, @amount, @gatewayRef, @shiftId, @actor)`
    );
  return r.recordset[0].ReceiptId;
}

export async function createReceiptAllocationTx(makeRequest, { receiptId, invoiceId, amount }, actor) {
  await makeRequest()
    .input('receiptId', sql.Int, receiptId)
    .input('invoiceId', sql.Int, invoiceId)
    .input('amount', sql.Decimal(18, 2), amount)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.ReceiptAllocation (ReceiptId, InvoiceId, Amount, CreatedBy)
       VALUES (@receiptId, @invoiceId, @amount, @actor)`
    );
}

export async function listReceipts({ studentId, page, size, offset }) {
  const clauses = ['r.IsActive = 1'];
  const params = {};
  if (studentId) { clauses.push('r.StudentId = @studentId'); params.studentId = P.int(studentId); }
  const baseFrom = `FROM dbo.Receipt r JOIN dbo.Student s ON s.StudentId = r.StudentId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT r.ReceiptId, r.ReceiptNumber, r.StudentId, s.StudentNumber, s.FullName AS StudentName,
              r.PaymentMethod, r.Amount, r.ReceiptDate
         ${baseFrom} ${where}
        ORDER BY r.ReceiptDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/* ========================================================================= */
/* SPONSOR INVOICE BATCH RUN                                                 */
/* ========================================================================= */

export async function getPendingSponsorBillingItems(sponsorContractId) {
  const r = await query(
    `SELECT sbi.SponsorBillingItemId, sbi.Amount
       FROM dbo.SponsorBillingItem sbi
       JOIN dbo.StudentSponsorship ss ON ss.StudentSponsorshipId = sbi.StudentSponsorshipId
      WHERE ss.SponsorContractId = @contractId AND sbi.BillingStatus = N'Pending' AND sbi.IsActive = 1`,
    { contractId: P.int(sponsorContractId) }
  );
  return r.recordset;
}

export async function createSponsorInvoiceTx(makeRequest, { sponsorInvoiceNumber, sponsorContractId, periodStart, periodEnd, totalAmount }, actor) {
  const r = await makeRequest()
    .input('number', sql.NVarChar(50), sponsorInvoiceNumber)
    .input('contractId', sql.Int, sponsorContractId)
    .input('periodStart', sql.Date, periodStart)
    .input('periodEnd', sql.Date, periodEnd)
    .input('totalAmount', sql.Decimal(18, 2), totalAmount)
    .input('actor', sql.NVarChar(100), actor)
    .query(
      `INSERT INTO dbo.SponsorInvoice (SponsorInvoiceNumber, SponsorContractId, PeriodStart, PeriodEnd, TotalAmount, CreatedBy)
       OUTPUT INSERTED.SponsorInvoiceId
       VALUES (@number, @contractId, @periodStart, @periodEnd, @totalAmount, @actor)`
    );
  return r.recordset[0].SponsorInvoiceId;
}

export async function markBillingItemsInvoicedTx(makeRequest, itemIds, sponsorInvoiceId, actor) {
  for (const id of itemIds) {
    // eslint-disable-next-line no-await-in-loop
    await makeRequest()
      .input('id', sql.Int, id)
      .input('sponsorInvoiceId', sql.Int, sponsorInvoiceId)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE dbo.SponsorBillingItem
            SET BillingStatus = N'Invoiced', SponsorInvoiceId = @sponsorInvoiceId,
                ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE SponsorBillingItemId = @id`
      );
  }
}

export async function listSponsorInvoices({ sponsorContractId, page, size, offset }) {
  const clauses = ['si.IsActive = 1'];
  const params = {};
  if (sponsorContractId) { clauses.push('si.SponsorContractId = @contractId'); params.contractId = P.int(sponsorContractId); }
  const baseFrom = `
    FROM dbo.SponsorInvoice si
    JOIN dbo.SponsorContract sc ON sc.SponsorContractId = si.SponsorContractId
    JOIN dbo.Sponsor sp ON sp.SponsorId = sc.SponsorId`;
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT si.SponsorInvoiceId, si.SponsorInvoiceNumber, sp.SponsorName, sc.ContractNumber,
              si.PeriodStart, si.PeriodEnd, si.TotalAmount, si.Status
         ${baseFrom} ${where}
        ORDER BY si.SponsorInvoiceId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export { transaction };

export default {
  findStudentEmail,
  findFeeStructureForStudent,
  getFeeItem,
  findActiveSponsorship,
  getContractConsumedAmount,
  findSponsorByNameLike,
  findActiveContractForSponsor,
  listSponsorContracts,
  listSponsors,
  findSponsorById,
  createSponsor,
  createSponsorContract,
  createStudentSponsorship,
  findOpenInvoiceForTerm,
  createInvoiceTx,
  addInvoiceLineTx,
  createSponsorBillingItemTx,
  hasLineForCategory,
  findInvoiceById,
  getInvoiceLines,
  listInvoices,
  updateInvoiceAfterPayment,
  createReceiptTx,
  createReceiptAllocationTx,
  listReceipts,
  getPendingSponsorBillingItems,
  createSponsorInvoiceTx,
  markBillingItemsInvoicedTx,
  listSponsorInvoices,
  transaction,
};
