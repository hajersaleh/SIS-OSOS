/**
 * @file repositories/financial-period.repository.js
 * @description Data access for the FinancialPeriod master table (script 27,
 * WP-1.2 scaffolding — table only, no service/route logic until now). Backs
 * the WP-2.5 period-open/close workflow.
 */

import { query, sql } from '../infra/db.js';
import { buildMetaResponse } from '../shared/pagination.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
  date: (v) => ({ type: sql.Date, value: v ?? null }),
};
const nv20 = P.str(20);
const nv100 = P.str(100);

export async function findByCode(periodCode) {
  const r = await query(`SELECT FinancialPeriodId FROM dbo.FinancialPeriod WHERE PeriodCode = @code`, {
    code: P.str(20)(periodCode),
  });
  return r.recordset[0] ?? null;
}

export async function findById(id) {
  const r = await query(
    `SELECT FinancialPeriodId, PeriodCode, StartDate, EndDate, Status, ClosedBy, ClosedDate
       FROM dbo.FinancialPeriod WHERE FinancialPeriodId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

export async function createPeriod({ periodCode, startDate, endDate }, actor) {
  const r = await query(
    `INSERT INTO dbo.FinancialPeriod (PeriodCode, StartDate, EndDate, Status, CreatedBy)
     OUTPUT INSERTED.FinancialPeriodId
     VALUES (@periodCode, @startDate, @endDate, N'Open', @actor)`,
    { periodCode: nv20(periodCode), startDate: P.date(startDate), endDate: P.date(endDate), actor: nv100(actor) }
  );
  return r.recordset[0].FinancialPeriodId;
}

export async function listPeriods({ status, page, size, offset }) {
  const clauses = [];
  const params = {};
  if (status) {
    clauses.push('Status = @status');
    params.status = nv20(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.FinancialPeriod ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT FinancialPeriodId, PeriodCode, StartDate, EndDate, Status, ClosedBy, ClosedDate
         FROM dbo.FinancialPeriod ${where}
        ORDER BY StartDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: P.int(offset), size: P.int(size) }
    ).then((r) => r.recordset),
  ]);
  return { rows, meta: buildMetaResponse(count, page, size) };
}

/**
 * Find the (at most one, by convention) FinancialPeriod whose date range
 * covers `date` and is Closed — backs isDateInClosedPeriod().
 * @param {Date|string} date
 */
export async function findClosedPeriodCovering(date) {
  const r = await query(
    `SELECT TOP 1 FinancialPeriodId, PeriodCode
       FROM dbo.FinancialPeriod
      WHERE Status = N'Closed' AND IsActive = 1 AND @date BETWEEN StartDate AND EndDate`,
    { date: P.date(date) }
  );
  return r.recordset[0] ?? null;
}

export async function closePeriod(id, actor) {
  await query(
    `UPDATE dbo.FinancialPeriod
        SET Status = N'Closed', ClosedBy = @actor, ClosedDate = GETUTCDATE(),
            ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE FinancialPeriodId = @id`,
    { id: P.int(id), actor: nv100(actor) }
  );
}

export default {
  findByCode,
  findById,
  createPeriod,
  listPeriods,
  findClosedPeriodCovering,
  closePeriod,
};
