/**
 * @file repositories/payment-plan.repository.js
 * @description Data access for Payment Plans (WP-2.2): reusable installment
 * templates (PaymentPlan/PaymentPlanInstallmentTemplate) and their application
 * to a specific student invoice (StudentPaymentPlan/StudentPaymentPlanInstallment).
 * Reads a handful of Invoice/Semester/Student columns directly (read-only —
 * this module never writes to Finance's own tables; settlement is delegated
 * to finance.service.js's recordPayment from the service layer).
 */

import { query, transaction, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
  bit: (v) => ({ type: sql.Bit, value: v ?? null }),
};
const nv20 = P.str(20);
const nv30 = P.str(30);
const nv100 = P.str(100);
const nv150 = P.str(150);

/* ========================================================================= */
/* PaymentPlan (template header)                                            */
/* ========================================================================= */

export async function findPlanByCode(code) {
  const r = await query(`SELECT PaymentPlanId FROM dbo.PaymentPlan WHERE Code = @code AND IsActive = 1`, {
    code: nv30(code),
  });
  return r.recordset[0] ?? null;
}

export async function findPlanById(id) {
  const r = await query(
    `SELECT PaymentPlanId, Code, NameEn, InstallmentCount, DownPaymentPercent, RequiresApproval, IsActive
       FROM dbo.PaymentPlan WHERE PaymentPlanId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function listPlans({ isActive, page, size, offset }) {
  const clauses = [];
  const params = {};
  if (isActive !== undefined) {
    clauses.push('IsActive = @isActive');
    params.isActive = P.bit(isActive);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.PaymentPlan ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT PaymentPlanId, Code, NameEn, InstallmentCount, DownPaymentPercent, RequiresApproval, IsActive
         FROM dbo.PaymentPlan ${where}
        ORDER BY PaymentPlanId DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

export async function getPlanTemplates(planId) {
  const r = await query(
    `SELECT PaymentPlanInstallmentTemplateId, PaymentPlanId, SeqNo, PercentOrAmount, IsPercent, OffsetDaysFromTermStart
       FROM dbo.PaymentPlanInstallmentTemplate
      WHERE PaymentPlanId = @planId AND IsActive = 1
      ORDER BY SeqNo`,
    { planId: P.int(planId) }
  );
  return r.recordset;
}

/**
 * Create a PaymentPlan header plus its installment template rows atomically.
 * @returns {Promise<number>} the new PaymentPlanId
 */
export async function createPlanWithTemplates(
  { code, nameEn, installmentCount, downPaymentPercent, requiresApproval, installments },
  actor
) {
  return transaction(async (_tx, makeRequest) => {
    const header = await makeRequest()
      .input('code', sql.NVarChar(30), code)
      .input('nameEn', sql.NVarChar(150), nameEn)
      .input('installmentCount', sql.Int, installmentCount)
      .input('downPaymentPercent', sql.Decimal(5, 2), downPaymentPercent ?? 0)
      .input('requiresApproval', sql.Bit, requiresApproval ?? true)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO dbo.PaymentPlan (Code, NameEn, InstallmentCount, DownPaymentPercent, RequiresApproval, CreatedBy)
         OUTPUT INSERTED.PaymentPlanId
         VALUES (@code, @nameEn, @installmentCount, @downPaymentPercent, @requiresApproval, @actor)`
      );
    const paymentPlanId = header.recordset[0].PaymentPlanId;

    for (const item of installments) {
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('planId', sql.Int, paymentPlanId)
        .input('seqNo', sql.Int, item.seqNo)
        .input('percentOrAmount', sql.Decimal(18, 2), item.percentOrAmount)
        .input('isPercent', sql.Bit, item.isPercent ?? true)
        .input('offsetDays', sql.Int, item.offsetDaysFromTermStart ?? 0)
        .input('actor', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO dbo.PaymentPlanInstallmentTemplate
             (PaymentPlanId, SeqNo, PercentOrAmount, IsPercent, OffsetDaysFromTermStart, CreatedBy)
           VALUES (@planId, @seqNo, @percentOrAmount, @isPercent, @offsetDays, @actor)`
        );
    }

    return paymentPlanId;
  });
}

/* ========================================================================= */
/* Invoice / Semester lookups (read-only — owned by Finance, not written here) */
/* ========================================================================= */

export async function findInvoiceForPlan(invoiceId) {
  const r = await query(
    `SELECT InvoiceId, InvoiceNumber, StudentId, SemesterId, Status, TotalAmount, PaidAmount, DueDate, IssueDate
       FROM dbo.Invoice WHERE InvoiceId = @id AND IsActive = 1`,
    { id: P.int(invoiceId) }
  );
  return r.recordset[0] ?? null;
}

export async function findSemesterStartDate(semesterId) {
  const r = await query(`SELECT StartDate FROM dbo.Semester WHERE SemesterId = @id`, { id: P.int(semesterId) });
  return r.recordset[0]?.StartDate ?? null;
}

/* ========================================================================= */
/* StudentPaymentPlan (grant)                                               */
/* ========================================================================= */

export async function findExistingStudentPlanForInvoice(invoiceId) {
  const r = await query(
    `SELECT StudentPaymentPlanId, Status FROM dbo.StudentPaymentPlan WHERE InvoiceId = @invoiceId AND IsActive = 1`,
    { invoiceId: P.int(invoiceId) }
  );
  return r.recordset[0] ?? null;
}

export async function findStudentPlanById(id) {
  const r = await query(
    `SELECT StudentPaymentPlanId, StudentId, InvoiceId, PaymentPlanId, Status, GrantedDate
       FROM dbo.StudentPaymentPlan WHERE StudentPaymentPlanId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Grant a plan to an invoice: create the StudentPaymentPlan header and its
 * materialized installment rows in one transaction.
 * @param {{ studentId:number, invoiceId:number, paymentPlanId:number, status:string,
 *           installments: Array<{ seqNo:number, dueDate:Date, amount:number }> }} data
 * @returns {Promise<{ studentPaymentPlanId:number, installmentIds:number[] }>}
 */
export async function grantPlanTx(data, actor) {
  return transaction(async (_tx, makeRequest) => {
    const header = await makeRequest()
      .input('studentId', sql.Int, data.studentId)
      .input('invoiceId', sql.Int, data.invoiceId)
      .input('paymentPlanId', sql.Int, data.paymentPlanId)
      .input('status', sql.NVarChar(20), data.status)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO dbo.StudentPaymentPlan (StudentId, InvoiceId, PaymentPlanId, Status, GrantedDate, CreatedBy)
         OUTPUT INSERTED.StudentPaymentPlanId
         VALUES (@studentId, @invoiceId, @paymentPlanId, @status, GETUTCDATE(), @actor)`
      );
    const studentPaymentPlanId = header.recordset[0].StudentPaymentPlanId;

    const installmentIds = [];
    for (const inst of data.installments) {
      // eslint-disable-next-line no-await-in-loop
      const r = await makeRequest()
        .input('planId', sql.Int, studentPaymentPlanId)
        .input('seqNo', sql.Int, inst.seqNo)
        .input('dueDate', sql.Date, inst.dueDate)
        .input('amount', sql.Decimal(18, 2), inst.amount)
        .input('actor', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO dbo.StudentPaymentPlanInstallment (StudentPaymentPlanId, SeqNo, DueDate, Amount, Status, CreatedBy)
           OUTPUT INSERTED.StudentPaymentPlanInstallmentId
           VALUES (@planId, @seqNo, @dueDate, @amount, N'Pending', @actor)`
        );
      installmentIds.push(r.recordset[0].StudentPaymentPlanInstallmentId);
    }

    return { studentPaymentPlanId, installmentIds };
  });
}

/* ========================================================================= */
/* StudentPaymentPlanInstallment (pay)                                      */
/* ========================================================================= */

/** Contact row for notification recipients (read-only, mirrors debit-note.repository). */
export async function findStudentById(studentId) {
  const r = await query(
    `SELECT StudentId, StudentNumber, FullName, UserId, Email, Phone
       FROM dbo.Student WHERE StudentId = @id AND IsActive = 1`,
    { id: P.int(studentId) }
  );
  return r.recordset[0] ?? null;
}

export async function findInstallmentById(id) {
  const r = await query(
    `SELECT spi.StudentPaymentPlanInstallmentId, spi.StudentPaymentPlanId, spi.SeqNo, spi.DueDate,
            spi.Amount, spi.Status, spi.PaidReceiptId,
            sp.StudentId, sp.InvoiceId, sp.PaymentPlanId, sp.Status AS PlanStatus
       FROM dbo.StudentPaymentPlanInstallment spi
       JOIN dbo.StudentPaymentPlan sp ON sp.StudentPaymentPlanId = spi.StudentPaymentPlanId
      WHERE spi.StudentPaymentPlanInstallmentId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

/**
 * Concrete installments for one granted student plan. Without this the
 * pay-installment endpoint is unreachable from any UI, since nothing else
 * exposes StudentPaymentPlanInstallmentId.
 */
export async function getStudentPlanInstallments(studentPaymentPlanId) {
  const r = await query(
    `SELECT spi.StudentPaymentPlanInstallmentId, spi.StudentPaymentPlanId, spi.SeqNo,
            spi.DueDate, spi.Amount, spi.Status, spi.PaidReceiptId,
            i.InvoiceNumber, pp.Code AS PlanCode
       FROM dbo.StudentPaymentPlanInstallment spi
       JOIN dbo.StudentPaymentPlan sp ON sp.StudentPaymentPlanId = spi.StudentPaymentPlanId
       JOIN dbo.Invoice i ON i.InvoiceId = sp.InvoiceId
       JOIN dbo.PaymentPlan pp ON pp.PaymentPlanId = sp.PaymentPlanId
      WHERE spi.StudentPaymentPlanId = @id
      ORDER BY spi.SeqNo`,
    { id: P.int(studentPaymentPlanId) }
  );
  return r.recordset;
}

export async function markInstallmentPaid(installmentId, receiptId, actor) {
  await query(
    `UPDATE dbo.StudentPaymentPlanInstallment
        SET Status = N'Paid', PaidReceiptId = @receiptId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE StudentPaymentPlanInstallmentId = @id`,
    { id: P.int(installmentId), receiptId: P.int(receiptId), actor: nv100(actor) }
  );
}

export async function countUnpaidInstallments(studentPaymentPlanId) {
  const r = await query(
    `SELECT COUNT(*) AS Cnt FROM dbo.StudentPaymentPlanInstallment
      WHERE StudentPaymentPlanId = @id AND Status NOT IN (N'Paid', N'Waived') AND IsActive = 1`,
    { id: P.int(studentPaymentPlanId) }
  );
  return Number(r.recordset[0].Cnt);
}

export async function updateStudentPlanStatus(studentPaymentPlanId, status, actor) {
  await query(
    `UPDATE dbo.StudentPaymentPlan
        SET Status = @status, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE StudentPaymentPlanId = @id`,
    { id: P.int(studentPaymentPlanId), status: nv20(status), actor: nv100(actor) }
  );
}

/* ========================================================================= */
/* Self-service reads                                                       */
/* ========================================================================= */

export async function getStudentPlans(studentId) {
  const plans = await query(
    `SELECT sp.StudentPaymentPlanId, sp.InvoiceId, i.InvoiceNumber, sp.PaymentPlanId, pp.Code AS PlanCode,
            pp.NameEn AS PlanName, sp.Status, sp.GrantedDate
       FROM dbo.StudentPaymentPlan sp
       JOIN dbo.PaymentPlan pp ON pp.PaymentPlanId = sp.PaymentPlanId
       JOIN dbo.Invoice i ON i.InvoiceId = sp.InvoiceId
      WHERE sp.StudentId = @studentId AND sp.IsActive = 1
      ORDER BY sp.StudentPaymentPlanId DESC`,
    { studentId: P.int(studentId) }
  );
  if (!plans.recordset.length) return [];

  const ids = plans.recordset.map((p) => p.StudentPaymentPlanId);
  const installments = await query(
    `SELECT StudentPaymentPlanInstallmentId, StudentPaymentPlanId, SeqNo, DueDate, Amount, Status, PaidReceiptId
       FROM dbo.StudentPaymentPlanInstallment
      WHERE StudentPaymentPlanId IN (${ids.map((_, i) => `@id${i}`).join(',')}) AND IsActive = 1
      ORDER BY StudentPaymentPlanId, SeqNo`,
    Object.fromEntries(ids.map((id, i) => [`id${i}`, P.int(id)]))
  );

  return plans.recordset.map((plan) => ({
    ...plan,
    installments: installments.recordset.filter((i) => i.StudentPaymentPlanId === plan.StudentPaymentPlanId),
  }));
}

export default {
  findPlanByCode,
  findPlanById,
  listPlans,
  getPlanTemplates,
  createPlanWithTemplates,
  findInvoiceForPlan,
  findSemesterStartDate,
  findExistingStudentPlanForInvoice,
  findStudentPlanById,
  grantPlanTx,
  findStudentById,
  findInstallmentById,
  getStudentPlanInstallments,
  markInstallmentPaid,
  countUnpaidInstallments,
  updateStudentPlanStatus,
  getStudentPlans,
};
