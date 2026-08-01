/**
 * @file repositories/reportSubscription.repository.js
 * @description Data-access layer for scheduled report subscriptions
 * (55_ReportSubscription.sql, W8-2). All SQL is parameterized via `infra/db.js`.
 */

import { query, sql } from '../infra/db.js';

export async function createSubscription(data) {
  const r = await query(
    `INSERT INTO dbo.ReportSubscription
       (UserId, DatasetCode, Format, Parameters, Frequency, DayOfWeek, DayOfMonth, TimeOfDay, NextRunDate, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.SubscriptionId
     VALUES
       (@userId, @datasetCode, @format, @parameters, @frequency, @dayOfWeek, @dayOfMonth, @timeOfDay, @nextRunDate, @createdBy, GETUTCDATE(), 1)`,
    {
      userId: { type: sql.Int, value: data.userId },
      datasetCode: { type: sql.NVarChar(50), value: data.datasetCode },
      format: { type: sql.NVarChar(10), value: data.format },
      parameters: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(data.parameters ?? {}) },
      frequency: { type: sql.NVarChar(10), value: data.frequency },
      dayOfWeek: { type: sql.Int, value: data.dayOfWeek ?? null },
      dayOfMonth: { type: sql.Int, value: data.dayOfMonth ?? null },
      timeOfDay: { type: sql.VarChar(8), value: data.timeOfDay },
      nextRunDate: { type: sql.DateTime2, value: data.nextRunDate },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].SubscriptionId;
}

export async function findById(subscriptionId) {
  const r = await query(
    `SELECT SubscriptionId, UserId, DatasetCode, Format, Parameters, Frequency, DayOfWeek, DayOfMonth,
            CONVERT(VARCHAR(5), TimeOfDay, 108) AS TimeOfDay, LastRunDate, NextRunDate, IsActive
       FROM dbo.ReportSubscription WHERE SubscriptionId = @id`,
    { id: { type: sql.Int, value: subscriptionId } }
  );
  return r.recordset[0] ?? null;
}

export async function listForUser(userId) {
  const r = await query(
    `SELECT SubscriptionId, DatasetCode, Format, Frequency, DayOfWeek, DayOfMonth,
            CONVERT(VARCHAR(5), TimeOfDay, 108) AS TimeOfDay, LastRunDate, NextRunDate
       FROM dbo.ReportSubscription
      WHERE UserId = @userId AND IsActive = 1
      ORDER BY CreatedDate DESC`,
    { userId: { type: sql.Int, value: userId } }
  );
  return r.recordset;
}

export async function deactivate(subscriptionId, actor) {
  const r = await query(
    `UPDATE dbo.ReportSubscription SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE SubscriptionId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    { id: { type: sql.Int, value: subscriptionId }, actor: { type: sql.NVarChar(100), value: actor } }
  );
  return r.recordset[0].Affected > 0;
}

/** Active subscriptions whose NextRunDate has arrived, with owner contact info for the ready-notification. */
export async function findDue(now) {
  const r = await query(
    `SELECT s.SubscriptionId, s.UserId, s.DatasetCode, s.Format, s.Parameters, s.Frequency, s.DayOfWeek, s.DayOfMonth,
            CONVERT(VARCHAR(5), s.TimeOfDay, 108) AS TimeOfDay, s.NextRunDate,
            u.Email AS OwnerEmail
       FROM dbo.ReportSubscription s
       JOIN dbo.AppUser u ON u.UserId = s.UserId
      WHERE s.IsActive = 1 AND s.NextRunDate <= @now`,
    { now: { type: sql.DateTime2, value: now } }
  );
  return r.recordset;
}

export async function advance(subscriptionId, { lastRunDate, nextRunDate }) {
  await query(
    `UPDATE dbo.ReportSubscription SET LastRunDate = @lastRunDate, NextRunDate = @nextRunDate WHERE SubscriptionId = @id`,
    {
      id: { type: sql.Int, value: subscriptionId },
      lastRunDate: { type: sql.DateTime2, value: lastRunDate },
      nextRunDate: { type: sql.DateTime2, value: nextRunDate },
    }
  );
}

export default {
  createSubscription,
  findById,
  listForUser,
  deactivate,
  findDue,
  advance,
};
