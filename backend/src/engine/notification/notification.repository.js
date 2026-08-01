/**
 * @file engine/notification/notification.repository.js
 * @description Data access for the notification engine: rules, templates,
 * delivery log, and the per-user in-system inbox (script 18 tables).
 */

import { query, sql } from '../../infra/db.js';

/**
 * Active rules subscribed to a business event.
 * @param {string} eventCode
 * @returns {Promise<object[]>}
 */
export async function getRulesForEvent(eventCode) {
  const res = await query(
    `SELECT RuleId, EventCode, TemplateCode, Channels, RecipientResolver, RecipientRoleCode, Category
       FROM NotificationRule
      WHERE EventCode = @eventCode AND IsActive = 1`,
    { eventCode: { type: sql.NVarChar(100), value: eventCode } }
  );
  return res.recordset;
}

/**
 * Latest active template for (code, channel, language) with 'en' fallback.
 * @param {string} templateCode
 * @param {'Email'|'SMS'|'InSystem'} channel
 * @param {string} [language='en']
 * @returns {Promise<object|null>}
 */
export async function getTemplate(templateCode, channel, language = 'en') {
  const res = await query(
    `SELECT TOP 1 TemplateId, TemplateCode, Channel, Language, Subject, Body, Version
       FROM NotificationTemplate
      WHERE TemplateCode = @code AND Channel = @channel
        AND Language IN (@language, N'en') AND IsActive = 1
      ORDER BY CASE WHEN Language = @language THEN 0 ELSE 1 END, Version DESC`,
    {
      code: { type: sql.NVarChar(100), value: templateCode },
      channel: { type: sql.NVarChar(20), value: channel },
      language: { type: sql.NVarChar(10), value: language },
    }
  );
  return res.recordset[0] ?? null;
}

/**
 * Users holding a role (recipient resolver 'RoleMembers').
 * @param {string} roleCode
 * @returns {Promise<Array<{ UserId: number, Email: string, Username: string }>>}
 */
export async function getUsersByRole(roleCode) {
  const res = await query(
    `SELECT u.UserId, u.Email, u.Username
       FROM AppUser u
       JOIN UserRole ur ON ur.UserId = u.UserId AND ur.IsActive = 1
       JOIN Role r ON r.RoleId = ur.RoleId AND r.IsActive = 1
      WHERE r.RoleCode = @roleCode AND u.IsActive = 1`,
    { roleCode: { type: sql.NVarChar(50), value: roleCode } }
  );
  return res.recordset;
}

/**
 * Insert a delivery-log row; returns LogId.
 * @param {object} entry
 * @returns {Promise<number>}
 */
export async function createLog(entry) {
  const res = await query(
    `INSERT INTO NotificationLog
       (TemplateCode, Channel, RecipientUserId, RecipientEmail, RecipientPhone,
        Subject, BodyPreview, Status, CorrelationId, EntityType, EntityId)
     OUTPUT inserted.LogId
     VALUES
       (@templateCode, @channel, @recipientUserId, @recipientEmail, @recipientPhone,
        @subject, @bodyPreview, @status, @correlationId, @entityType, @entityId)`,
    {
      templateCode: { type: sql.NVarChar(100), value: entry.templateCode ?? null },
      channel: { type: sql.NVarChar(20), value: entry.channel },
      recipientUserId: { type: sql.Int, value: entry.recipientUserId ?? null },
      recipientEmail: { type: sql.NVarChar(200), value: entry.recipientEmail ?? null },
      recipientPhone: { type: sql.NVarChar(50), value: entry.recipientPhone ?? null },
      subject: { type: sql.NVarChar(500), value: entry.subject ?? null },
      bodyPreview: { type: sql.NVarChar(1000), value: entry.bodyPreview ?? null },
      status: { type: sql.NVarChar(20), value: entry.status },
      correlationId: { type: sql.NVarChar(200), value: entry.correlationId ?? null },
      entityType: { type: sql.NVarChar(100), value: entry.entityType ?? null },
      entityId: { type: sql.Int, value: entry.entityId ?? null },
    }
  );
  return res.recordset[0].LogId;
}

/**
 * Update a delivery-log row after a send attempt.
 * @param {number} logId
 * @param {{ status: string, errorMessage?: string, incrementRetry?: boolean }} outcome
 * @returns {Promise<void>}
 */
export async function updateLogStatus(logId, { status, errorMessage, incrementRetry = false }) {
  await query(
    `UPDATE NotificationLog
        SET Status = @status,
            SentDate = CASE WHEN @status = N'Sent' THEN GETUTCDATE() ELSE SentDate END,
            ErrorMessage = @errorMessage,
            RetryCount = RetryCount + CASE WHEN @increment = 1 THEN 1 ELSE 0 END,
            ModifiedDate = GETUTCDATE()
      WHERE LogId = @logId`,
    {
      logId: { type: sql.BigInt, value: logId },
      status: { type: sql.NVarChar(20), value: status },
      errorMessage: { type: sql.NVarChar(sql.MAX), value: errorMessage ?? null },
      increment: { type: sql.Bit, value: incrementRetry ? 1 : 0 },
    }
  );
}

/**
 * Insert an in-system inbox item.
 * @param {object} item
 * @returns {Promise<number>} NotificationId
 */
export async function createUserNotification(item) {
  const res = await query(
    `INSERT INTO UserNotification (UserId, Title, Body, Category, EntityType, EntityId, ActionUrl)
     OUTPUT inserted.NotificationId
     VALUES (@userId, @title, @body, @category, @entityType, @entityId, @actionUrl)`,
    {
      userId: { type: sql.Int, value: item.userId },
      title: { type: sql.NVarChar(500), value: item.title },
      body: { type: sql.NVarChar(sql.MAX), value: item.body ?? null },
      category: { type: sql.NVarChar(50), value: item.category ?? 'General' },
      entityType: { type: sql.NVarChar(100), value: item.entityType ?? null },
      entityId: { type: sql.Int, value: item.entityId ?? null },
      actionUrl: { type: sql.NVarChar(500), value: item.actionUrl ?? null },
    }
  );
  return res.recordset[0].NotificationId;
}

/**
 * A user's inbox, newest first.
 * @param {{ userId: number, offset: number, size: number, unreadOnly?: boolean }} args
 * @returns {Promise<{ rows: object[], total: number }>}
 */
export async function listUserNotifications({ userId, offset, size, unreadOnly = false }) {
  const params = {
    userId: { type: sql.Int, value: userId },
    offset: { type: sql.Int, value: offset },
    size: { type: sql.Int, value: size },
    unreadOnly: { type: sql.Bit, value: unreadOnly ? 1 : 0 },
  };
  const where = `WHERE UserId = @userId AND (@unreadOnly = 0 OR IsRead = 0)`;

  const [rows, total] = await Promise.all([
    query(
      `SELECT NotificationId, Title, Body, IsRead, ReadDate, Category, EntityType, EntityId, ActionUrl, CreatedDate
         FROM UserNotification ${where}
        ORDER BY CreatedDate DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
    query(`SELECT COUNT(*) AS total FROM UserNotification ${where}`, params).then(
      (r) => r.recordset[0].total
    ),
  ]);
  return { rows, total };
}

/**
 * Unread badge count.
 * @param {number} userId
 * @returns {Promise<number>}
 */
export async function countUnread(userId) {
  const res = await query(
    `SELECT COUNT(*) AS total FROM UserNotification WHERE UserId = @userId AND IsRead = 0`,
    { userId: { type: sql.Int, value: userId } }
  );
  return res.recordset[0].total;
}

/**
 * Mark one (or all) notifications read for a user. Scoped to the owner — a user
 * can never mark another user's items.
 * @param {number} userId
 * @param {number|null} notificationId - null = all
 * @returns {Promise<number>} rows affected
 */
export async function markRead(userId, notificationId = null) {
  const res = await query(
    `UPDATE UserNotification
        SET IsRead = 1, ReadDate = GETUTCDATE()
      WHERE UserId = @userId AND IsRead = 0
        AND (@notificationId IS NULL OR NotificationId = @notificationId)`,
    {
      userId: { type: sql.Int, value: userId },
      notificationId: { type: sql.BigInt, value: notificationId },
    }
  );
  return res.rowsAffected?.[0] ?? 0;
}

export default {
  getRulesForEvent,
  getTemplate,
  getUsersByRole,
  createLog,
  updateLogStatus,
  createUserNotification,
  listUserNotifications,
  countUnread,
  markRead,
};
