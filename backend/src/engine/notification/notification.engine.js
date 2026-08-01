/**
 * @file engine/notification/notification.engine.js
 * @description Template-driven, rule-subscribed notification engine (PRD Phase 2 §8).
 *
 * Flow:  service emits `notify(eventCode, payload)`
 *        → NotificationRule rows for the event decide template + channels + recipients
 *        → templates render `{{Placeholder}}` merge fields
 *        → InSystem: UserNotification inbox row written immediately
 *        → Email/SMS: NotificationLog row (Queued) + BullMQ job for the channel worker
 *
 * Nothing is hardcoded: adding a notification to a new event is a NotificationRule
 * + NotificationTemplate data change, not a code change.
 */

import { emailQueue, smsQueue } from '../../infra/queue.js';
import notifRepo from './notification.repository.js';

/** How long an enqueue may take before we declare the queue unavailable. */
const ENQUEUE_TIMEOUT_MS = Number(process.env.QUEUE_ENQUEUE_TIMEOUT_MS) || 3000;

/**
 * Enqueue with a hard timeout. BullMQ's `add` awaits Redis readiness and can
 * block indefinitely when Redis is down (bug-016) — a notification must never
 * hang the business request, so we race it against a timer and let the caller
 * mark the delivery log Failed.
 * @param {import('bullmq').Queue} queue
 * @param {string} name
 * @param {object} payload
 */
function enqueueBounded(queue, name, payload) {
  return Promise.race([
    queue.add(name, payload),
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error(`queue '${queue.name}' unavailable (enqueue timed out)`)), ENQUEUE_TIMEOUT_MS).unref?.()
    ),
  ]);
}

/**
 * Render `{{Placeholder}}` merge fields. Unknown placeholders render as '' so a
 * template change never crashes delivery; extra data keys are ignored.
 * @param {string} text
 * @param {Record<string, any>} data
 * @returns {string}
 */
export function renderTemplate(text, data = {}) {
  if (!text) return '';
  return text.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, key) => {
    const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), data);
    return value == null ? '' : String(value);
  });
}

/**
 * @typedef {object} Recipient
 * @property {number} [userId] - required for InSystem delivery
 * @property {string} [email]
 * @property {string} [phone]
 * @property {string} [language]
 */

/**
 * Resolve a rule's recipients.
 * @param {object} rule - NotificationRule row
 * @param {{ recipients?: Recipient[] }} payload
 * @returns {Promise<Recipient[]>}
 */
async function resolveRecipients(rule, payload) {
  switch (rule.RecipientResolver) {
    case 'EntityOwner':
    case 'ExplicitList':
      return payload.recipients ?? [];
    case 'RoleMembers': {
      if (!rule.RecipientRoleCode) return [];
      const users = await notifRepo.getUsersByRole(rule.RecipientRoleCode);
      return users.map((u) => ({ userId: u.UserId, email: u.Email }));
    }
    case 'PositionHolder':
      // Position resolution lands with the Org/Position module (Phase 3 masters).
      // eslint-disable-next-line no-console
      console.warn(`[notify] PositionHolder resolver not yet supported (rule ${rule.RuleId})`);
      return [];
    default:
      return [];
  }
}

/**
 * Deliver one rendered message to one recipient over one channel.
 * @param {object} args
 * @returns {Promise<void>}
 */
async function deliver({ rule, template, recipient, data, meta }) {
  const subject = renderTemplate(template.Subject ?? '', data);
  const body = renderTemplate(template.Body, data);

  if (template.Channel === 'InSystem') {
    if (!recipient.userId) return; // inbox needs an account
    await notifRepo.createUserNotification({
      userId: recipient.userId,
      title: subject || rule.EventCode,
      body,
      category: rule.Category,
      entityType: meta.entityType,
      entityId: meta.entityId,
      actionUrl: data.ActionUrl ?? null,
    });
    await notifRepo.createLog({
      templateCode: template.TemplateCode,
      channel: 'InSystem',
      recipientUserId: recipient.userId,
      subject,
      bodyPreview: body.slice(0, 1000),
      status: 'Sent',
      correlationId: meta.correlationId,
      entityType: meta.entityType,
      entityId: meta.entityId,
    });
    return;
  }

  // Email/SMS: log first (Queued), then enqueue with the LogId so the worker
  // can update the same row — delivery is observable end-to-end.
  const target = template.Channel === 'Email' ? recipient.email : recipient.phone;
  if (!target) return; // nothing to send to

  const logId = await notifRepo.createLog({
    templateCode: template.TemplateCode,
    channel: template.Channel,
    recipientUserId: recipient.userId ?? null,
    recipientEmail: template.Channel === 'Email' ? target : null,
    recipientPhone: template.Channel === 'SMS' ? target : null,
    subject,
    bodyPreview: body.slice(0, 1000),
    status: 'Queued',
    correlationId: meta.correlationId,
    entityType: meta.entityType,
    entityId: meta.entityId,
  });

  const queue = template.Channel === 'Email' ? emailQueue : smsQueue;
  try {
    await enqueueBounded(queue, template.Channel.toLowerCase(), { logId, to: target, subject, body });
  } catch (err) {
    await notifRepo.updateLogStatus(logId, { status: 'Failed', errorMessage: err.message });
    throw err; // caller's per-recipient catch logs it; business flow continues
  }
}

/**
 * Emit a business event to the notification engine.
 * Failures are contained per-rule/per-recipient — a notification problem must
 * never fail the business transaction that raised the event.
 *
 * @param {string} eventCode - e.g. 'ADM_APPLICATION_SUBMITTED'
 * @param {object} payload
 * @param {Record<string, any>} [payload.data] - merge-field values ({{StudentName}}, …)
 * @param {Recipient[]} [payload.recipients] - for EntityOwner/ExplicitList rules
 * @param {string} [payload.entityType]
 * @param {number} [payload.entityId]
 * @param {string} [payload.correlationId]
 * @returns {Promise<{ matchedRules: number, deliveries: number }>}
 */
export async function notify(eventCode, payload = {}) {
  const meta = {
    entityType: payload.entityType ?? null,
    entityId: payload.entityId ?? null,
    correlationId: payload.correlationId ?? null,
  };

  let deliveries = 0;
  let rules = [];
  try {
    rules = await notifRepo.getRulesForEvent(eventCode);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[notify] failed to load rules for '${eventCode}':`, err.message);
    return { matchedRules: 0, deliveries: 0 };
  }

  for (const rule of rules) {
    try {
      const channels = JSON.parse(rule.Channels ?? '[]');
      // eslint-disable-next-line no-await-in-loop
      const recipients = await resolveRecipients(rule, payload);

      for (const channel of channels) {
        // eslint-disable-next-line no-await-in-loop
        const template = await notifRepo.getTemplate(rule.TemplateCode, channel);
        if (!template) {
          // eslint-disable-next-line no-console
          console.warn(`[notify] no '${channel}' template for '${rule.TemplateCode}' (event ${eventCode})`);
          continue;
        }
        for (const recipient of recipients) {
          try {
            // eslint-disable-next-line no-await-in-loop
            await deliver({ rule, template, recipient, data: payload.data ?? {}, meta });
            deliveries += 1;
          } catch (err) {
            // eslint-disable-next-line no-console
            console.error(`[notify] delivery failed (event ${eventCode}, channel ${channel}):`, err.message);
          }
        }
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[notify] rule ${rule.RuleId} failed for '${eventCode}':`, err.message);
    }
  }

  return { matchedRules: rules.length, deliveries };
}

/**
 * Direct in-system notification (no event/rule indirection) — for system
 * messages like "workflow step assigned to you".
 * @param {number} userId
 * @param {{ title: string, body?: string, category?: string, entityType?: string, entityId?: number, actionUrl?: string }} item
 * @returns {Promise<void>}
 */
export async function notifyUserDirect(userId, item) {
  try {
    await notifRepo.createUserNotification({ userId, ...item });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[notify] direct notification to user ${userId} failed:`, err.message);
  }
}

export default { notify, notifyUserDirect, renderTemplate };
