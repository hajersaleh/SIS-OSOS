/**
 * @file repositories/cashier.repository.js
 * @description Data access for the Cashier module (PRD Phase 6 §6): shift
 * open/close lifecycle and cash reconciliation. Payment RECORDING itself
 * stays in finance.repository.js#createReceiptTx (reused as-is) — this file
 * only owns the shift wrapper around it.
 */

import { query, sql } from '../infra/db.js';
import { AppError } from '../shared/errors.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv100 = P.str(100);

export async function findOpenShiftForUser(userId) {
  const r = await query(
    `SELECT ShiftId, CashierUserId, CampusId, OpeningFloat, OpenedDate, Status
       FROM dbo.CashierShift
      WHERE CashierUserId = @userId AND Status = N'Open' AND IsActive = 1`,
    { userId: P.int(userId) }
  );
  return r.recordset[0] ?? null;
}

export async function findShiftById(shiftId) {
  const r = await query(
    `SELECT s.ShiftId, s.CashierUserId, u.Username AS CashierUsername, s.CampusId, c.CampusName,
            s.OpeningFloat, s.OpenedDate, s.ClosedDate, s.ClosingCashCounted, s.ExpectedCash,
            s.Variance, s.Status, s.SignedBy
       FROM dbo.CashierShift s
       JOIN dbo.AppUser u ON u.UserId = s.CashierUserId
       JOIN dbo.Campus c ON c.CampusId = s.CampusId
      WHERE s.ShiftId = @id AND s.IsActive = 1`,
    { id: P.int(shiftId) }
  );
  return r.recordset[0] ?? null;
}

export async function openShift({ cashierUserId, campusId, openingFloat }, actor) {
  const existing = await findOpenShiftForUser(cashierUserId);
  if (existing) {
    throw AppError.conflict(`You already have an open shift (#${existing.ShiftId}) — close it before opening a new one`, {
      type: 'SHIFT_ALREADY_OPEN',
      shiftId: existing.ShiftId,
    });
  }
  const r = await query(
    `INSERT INTO dbo.CashierShift (CashierUserId, CampusId, OpeningFloat, CreatedBy)
     OUTPUT INSERTED.ShiftId
     VALUES (@cashierUserId, @campusId, @openingFloat, @actor)`,
    { cashierUserId: P.int(cashierUserId), campusId: P.int(campusId), openingFloat: P.dec(openingFloat ?? 0), actor: nv100(actor) }
  );
  return r.recordset[0].ShiftId;
}

/** Sum of Cash-method receipts recorded against this shift — the "expected cash" base. */
export async function sumCashReceiptsForShift(shiftId) {
  const r = await query(
    `SELECT ISNULL(SUM(Amount), 0) AS Total FROM dbo.Receipt
      WHERE CashierShiftId = @shiftId AND PaymentMethod = N'Cash' AND IsActive = 1`,
    { shiftId: P.int(shiftId) }
  );
  return Number(r.recordset[0].Total);
}

/** Receipt breakdown by payment method for a shift — feeds the reconciliation report. */
export async function getShiftReceiptBreakdown(shiftId) {
  const r = await query(
    `SELECT PaymentMethod, COUNT(*) AS ReceiptCount, SUM(Amount) AS Total
       FROM dbo.Receipt
      WHERE CashierShiftId = @shiftId AND IsActive = 1
      GROUP BY PaymentMethod
      ORDER BY PaymentMethod`,
    { shiftId: P.int(shiftId) }
  );
  return r.recordset;
}

export async function getShiftReceipts(shiftId) {
  const r = await query(
    `SELECT r.ReceiptId, r.ReceiptNumber, r.StudentId, st.StudentNumber, st.FullName AS StudentName,
            r.PaymentMethod, r.Amount, r.ReceiptDate
       FROM dbo.Receipt r
       JOIN dbo.Student st ON st.StudentId = r.StudentId
      WHERE r.CashierShiftId = @shiftId AND r.IsActive = 1
      ORDER BY r.ReceiptDate DESC`,
    { shiftId: P.int(shiftId) }
  );
  return r.recordset;
}

export async function closeShift(shiftId, { closingCashCounted, expectedCash, variance }, actor) {
  const r = await query(
    `UPDATE dbo.CashierShift
        SET Status = N'Closed', ClosedDate = GETUTCDATE(),
            ClosingCashCounted = @counted, ExpectedCash = @expected, Variance = @variance,
            SignedBy = @actor, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE ShiftId = @id AND Status = N'Open' AND IsActive = 1`,
    {
      id: P.int(shiftId),
      counted: P.dec(closingCashCounted),
      expected: P.dec(expectedCash),
      variance: P.dec(variance),
      actor: nv100(actor),
    }
  );
  return r.rowsAffected[0] > 0;
}

export async function listShifts({ cashierUserId, campusId, status, page, size, offset }) {
  const clauses = ['s.IsActive = 1'];
  const params = { size: P.int(size), offset: P.int(offset) };
  if (cashierUserId) { clauses.push('s.CashierUserId = @cashierUserId'); params.cashierUserId = P.int(cashierUserId); }
  if (campusId) { clauses.push('s.CampusId = @campusId'); params.campusId = P.int(campusId); }
  if (status) { clauses.push('s.Status = @status'); params.status = P.str(20)(status); }
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.CashierShift s ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT s.ShiftId, s.CashierUserId, u.Username AS CashierUsername, s.CampusId, c.CampusName,
              s.OpeningFloat, s.OpenedDate, s.ClosedDate, s.ClosingCashCounted, s.ExpectedCash,
              s.Variance, s.Status, s.SignedBy
         FROM dbo.CashierShift s
         JOIN dbo.AppUser u ON u.UserId = s.CashierUserId
         JOIN dbo.Campus c ON c.CampusId = s.CampusId
         ${where}
        ORDER BY s.OpenedDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count };
}

export default {
  findOpenShiftForUser,
  findShiftById,
  openShift,
  sumCashReceiptsForShift,
  getShiftReceiptBreakdown,
  getShiftReceipts,
  closeShift,
  listShifts,
};
