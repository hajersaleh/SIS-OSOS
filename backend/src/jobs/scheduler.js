/**
 * @file jobs/scheduler.js
 * @description Registers BullMQ repeatable jobs (one per JOB_REGISTRY entry) on the
 * scheduler queue (infra/queue.js's `schedulerQueue`, QUEUE_NAMES.SCHEDULER). Called
 * once at worker startup (worker.js) so repeatable jobs are (re-)declared every boot.
 *
 * Idempotency: BullMQ keys a repeatable job by {name, jobId, pattern, tz, endDate,
 * every}. Calling `queue.add(name, data, { repeat, jobId })` again with the exact
 * same jobId + repeat options does not create a duplicate — BullMQ recognises the
 * existing repeatable job and simply keeps/refreshes it. Using `jobCode` as the
 * stable `jobId` is what makes registerScheduledJobs() safe to call on every
 * process restart. Verified via queue.getRepeatableJobs() count before/after a
 * second call (see WP-1.1 verification notes).
 */

import { schedulerQueue } from '../infra/queue.js';
import { JOB_REGISTRY } from './registry.js';

/**
 * Register (or refresh) every JOB_REGISTRY entry as a BullMQ repeatable job, and
 * remove any repeatable job on the scheduler queue whose jobId no longer matches a
 * registry entry (so retiring a job from JOB_REGISTRY stops it from firing instead
 * of leaving an orphaned repeatable schedule behind).
 * @returns {Promise<{ registered: string[], removed: string[] }>}
 */
export async function registerScheduledJobs() {
  const registered = [];

  for (const entry of JOB_REGISTRY) {
    await schedulerQueue.add(
      entry.jobCode,
      { jobCode: entry.jobCode },
      {
        jobId: entry.jobCode,
        repeat: { pattern: entry.cron },
      }
    );
    registered.push(entry.jobCode);
  }

  const existing = await schedulerQueue.getRepeatableJobs();
  const stale = existing.filter((r) => !registered.includes(r.id ?? r.name));
  for (const r of stale) {
    await schedulerQueue.removeRepeatableByKey(r.key);
  }

  return { registered, removed: stale.map((r) => r.id ?? r.name) };
}

export default { registerScheduledJobs };
