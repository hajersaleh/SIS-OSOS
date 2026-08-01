/**
 * @file infra/queue.js
 * @description BullMQ queue definitions backed by the shared Redis connection.
 *
 * Queues:
 *   notificationQueue → fan-out jobs produced by the NotificationEngine (event → channels)
 *   emailQueue        → individual email delivery jobs (processed by email.worker)
 *   smsQueue          → individual SMS delivery jobs (processed by sms.worker)
 *   schedulerQueue    → time-based jobs (appointment reminders, slot generation, digests)
 *   exportQueue       → on-demand async export jobs (W8-1 Download Center)
 *
 * BullMQ requires an ioredis connection with `maxRetriesPerRequest: null`, which the
 * shared client (infra/redis.js) already sets. We reuse that single client so the
 * process holds one connection pool.
 *
 * Public API:
 *   notificationQueue, emailQueue, smsQueue, schedulerQueue  → Queue instances
 *   QUEUE_NAMES                                              → canonical name map
 *   defaultJobOptions                                        → shared job options
 *   closeQueues()                                            → graceful shutdown
 */

import { Queue } from 'bullmq';
import { getQueueClient } from './redis.js';

/** Canonical queue names — keep in sync with workers. */
export const QUEUE_NAMES = Object.freeze({
  NOTIFICATION: 'sis.notifications',
  EMAIL: 'sis.email',
  SMS: 'sis.sms',
  SCHEDULER: 'sis.scheduler',
  EXPORT: 'sis.exports',
});

/**
 * BullMQ key namespace (replaces the ioredis keyPrefix, which BullMQ rejects).
 * Keep in sync with the workers' `prefix` option.
 */
export const QUEUE_PREFIX = (process.env.REDIS_KEY_PREFIX || 'sis:').replace(/:+$/, '');

/**
 * Shared job options: retry 3x with exponential backoff, and keep a bounded
 * history so Redis memory stays flat under load.
 * @type {import('bullmq').DefaultJobOptions}
 */
export const defaultJobOptions = Object.freeze({
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: 100,
  removeOnFail: 500,
});

/**
 * BullMQ accepts an ioredis client directly as its `connection`. It must be the
 * dedicated queue client (no ioredis keyPrefix — bug-015); key namespacing is
 * done via BullMQ's own `prefix` option instead.
 * @returns {{ connection: import('ioredis').Redis, prefix: string }}
 */
function connectionOpts() {
  return { connection: getQueueClient(), prefix: QUEUE_PREFIX };
}

/** @type {Queue} */
export const notificationQueue = new Queue(QUEUE_NAMES.NOTIFICATION, {
  ...connectionOpts(),
  defaultJobOptions,
});

/** @type {Queue} */
export const emailQueue = new Queue(QUEUE_NAMES.EMAIL, {
  ...connectionOpts(),
  defaultJobOptions,
});

/** @type {Queue} */
export const smsQueue = new Queue(QUEUE_NAMES.SMS, {
  ...connectionOpts(),
  defaultJobOptions,
});

/** @type {Queue} */
export const schedulerQueue = new Queue(QUEUE_NAMES.SCHEDULER, {
  ...connectionOpts(),
  defaultJobOptions,
});

/** @type {Queue} */
export const exportQueue = new Queue(QUEUE_NAMES.EXPORT, {
  ...connectionOpts(),
  defaultJobOptions: { ...defaultJobOptions, attempts: 1 }, // a failed export should surface as Failed, not silently retry against a possibly-stale dataset
});

/**
 * Close all queues (graceful shutdown). The underlying Redis client is owned by
 * infra/redis.js and closed separately via closeRedis().
 * @returns {Promise<void>}
 */
export async function closeQueues() {
  await Promise.allSettled([
    notificationQueue.close(),
    emailQueue.close(),
    smsQueue.close(),
    schedulerQueue.close(),
    exportQueue.close(),
  ]);
}

export default {
  QUEUE_NAMES,
  defaultJobOptions,
  notificationQueue,
  emailQueue,
  smsQueue,
  schedulerQueue,
  exportQueue,
  closeQueues,
};
