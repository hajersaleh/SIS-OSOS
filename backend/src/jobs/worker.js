/**
 * @file jobs/worker.js
 * @description Background worker process entry (`npm run worker`). Hosts the
 * BullMQ channel workers (email, SMS) separately from the API process so
 * delivery retries and bursts never compete with request latency, plus the
 * scheduler-queue worker (WP-1.1) that drives every cron job declared in
 * jobs/registry.js.
 *
 * Scheduled jobs (dunning, GPA batch, attendance warnings, offer expiry) attach
 * here as their modules land — each appends an entry to jobs/registry.js, which
 * registerScheduledJobs() (jobs/scheduler.js) turns into a BullMQ repeatable job
 * at startup, and which the scheduler worker below dispatches to on trigger.
 */

import 'dotenv/config';
import { Worker } from 'bullmq';
import { QUEUE_NAMES, QUEUE_PREFIX } from '../infra/queue.js';
import { getQueueClient, closeRedis } from '../infra/redis.js';
import { query, sql, closePool } from '../infra/db.js';
import { sendEmail, sendSms } from '../infra/delivery.js';
import notifRepo from '../engine/notification/notification.repository.js';
import exportJobService from '../services/export/exportJob.service.js';
import exportJobRepo from '../repositories/exportJob.repository.js';
import { JOB_REGISTRY } from './registry.js';
import { registerScheduledJobs } from './scheduler.js';

const connection = getQueueClient();
const concurrency = Number(process.env.WORKER_CONCURRENCY) || 5;

/**
 * Shared handler wrapper: attempt delivery, then reflect the outcome on the
 * NotificationLog row the engine created. Throwing re-queues the job (BullMQ
 * retry/backoff from defaultJobOptions); the final failure dead-letters.
 * @param {(payload: object) => Promise<{ ok: boolean, error?: string }>} send
 * @returns {(job: import('bullmq').Job) => Promise<void>}
 */
function channelProcessor(send) {
  return async (job) => {
    const { logId } = job.data;
    const result = await send(job.data);

    if (result.ok) {
      await notifRepo.updateLogStatus(logId, { status: 'Sent' });
      return;
    }

    const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await notifRepo.updateLogStatus(logId, {
      status: isFinalAttempt ? 'DeadLetter' : 'Retried',
      errorMessage: result.error,
      incrementRetry: true,
    });
    throw new Error(result.error); // trigger BullMQ retry / final failure
  };
}

const emailWorker = new Worker(QUEUE_NAMES.EMAIL, channelProcessor(sendEmail), {
  connection,
  concurrency,
  prefix: QUEUE_PREFIX,
});
const smsWorker = new Worker(QUEUE_NAMES.SMS, channelProcessor(sendSms), {
  connection,
  concurrency,
  prefix: QUEUE_PREFIX,
});

/**
 * Insert a `JobRunLog` row marking a scheduled job as started.
 * @param {string} jobCode
 * @returns {Promise<number>} the new JobRunLogId
 */
async function startJobRunLog(jobCode) {
  const r = await query(
    `INSERT INTO JobRunLog (JobCode, StartedDate, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.JobRunLogId
     VALUES (@jobCode, GETUTCDATE(), N'Running', @actor, GETUTCDATE(), 1)`,
    {
      jobCode: { type: sql.NVarChar(50), value: jobCode },
      actor: { type: sql.NVarChar(100), value: 'job-scheduler' },
    }
  );
  return r.recordset[0].JobRunLogId;
}

/**
 * Finalize a `JobRunLog` row (Running -> Completed|Failed).
 * @param {number} jobRunLogId
 * @param {{ status: 'Completed'|'Failed', itemsProcessed?: number|null, errorSummary?: string|null }} outcome
 * @returns {Promise<void>}
 */
async function finishJobRunLog(jobRunLogId, { status, itemsProcessed = null, errorSummary = null }) {
  await query(
    `UPDATE JobRunLog SET
       Status = @status,
       FinishedDate = GETUTCDATE(),
       ItemsProcessed = @itemsProcessed,
       ErrorSummary = @errorSummary,
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE JobRunLogId = @id`,
    {
      id: { type: sql.Int, value: jobRunLogId },
      status: { type: sql.NVarChar(20), value: status },
      itemsProcessed: { type: sql.Int, value: itemsProcessed },
      errorSummary: { type: sql.NVarChar(sql.MAX), value: errorSummary },
      actor: { type: sql.NVarChar(100), value: 'job-scheduler' },
    }
  );
}

/**
 * Scheduler-queue processor: resolves the incoming job back to its JOB_REGISTRY
 * entry (by jobCode, carried in job.data and mirrored as job.name), dynamically
 * imports the handler module, and wraps the call in a JobRunLog row. Throwing
 * re-queues the job (BullMQ retry/backoff from defaultJobOptions), same convention
 * as channelProcessor above.
 * @param {import('bullmq').Job} job
 * @returns {Promise<void>}
 */
async function schedulerProcessor(job) {
  const jobCode = job.data?.jobCode ?? job.name;
  const entry = JOB_REGISTRY.find((e) => e.jobCode === jobCode);
  if (!entry) {
    throw new Error(`no JOB_REGISTRY entry for jobCode "${jobCode}"`);
  }

  const runLogId = await startJobRunLog(jobCode);
  try {
    const handlerModule = await import(entry.handlerPath);
    const handler = handlerModule.default ?? handlerModule;
    if (typeof handler !== 'function') {
      throw new Error(`handler module "${entry.handlerPath}" has no default-exported function`);
    }

    const result = await handler(job);
    const itemsProcessed =
      typeof result === 'number'
        ? result
        : typeof result?.itemsProcessed === 'number'
          ? result.itemsProcessed
          : null;

    await finishJobRunLog(runLogId, { status: 'Completed', itemsProcessed });
  } catch (err) {
    await finishJobRunLog(runLogId, { status: 'Failed', errorSummary: err.message });
    throw err; // trigger BullMQ retry / final failure
  }
}

const schedulerWorker = new Worker(QUEUE_NAMES.SCHEDULER, schedulerProcessor, {
  connection,
  // Scheduled jobs are cron/batch work, not high-throughput fan-out — keep runs
  // from overlapping each other by default.
  concurrency: Number(process.env.SCHEDULER_WORKER_CONCURRENCY) || 1,
  prefix: QUEUE_PREFIX,
});

/**
 * Export-queue processor (W8-1 Download Center): fetches the requested
 * dataset and writes the file, marking the ExportJob row Failed (rather than
 * retrying — see infra/queue.js's exportQueue `attempts: 1`) on any error so
 * the requester sees a clear failure instead of a silently-stuck "Processing".
 */
async function exportProcessor(job) {
  const { exportJobId } = job.data;
  try {
    await exportJobService.processExportJob(exportJobId);
  } catch (err) {
    await exportJobRepo.markFailed(exportJobId, err.message);
    throw err;
  }
}

const exportWorker = new Worker(QUEUE_NAMES.EXPORT, exportProcessor, {
  connection,
  concurrency: Number(process.env.EXPORT_WORKER_CONCURRENCY) || 2,
  prefix: QUEUE_PREFIX,
});

for (const [name, worker] of Object.entries({ email: emailWorker, sms: smsWorker, scheduler: schedulerWorker, export: exportWorker })) {
  worker.on('completed', (job) => {
    // eslint-disable-next-line no-console
    console.log(`[worker:${name}] job ${job.id} completed`);
  });
  worker.on('failed', (job, err) => {
    // eslint-disable-next-line no-console
    console.error(`[worker:${name}] job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
  });
}

// eslint-disable-next-line no-console
console.log(`[worker] channel workers up (concurrency ${concurrency})`);

// Register (or refresh) every jobs/registry.js entry as a BullMQ repeatable job on
// the scheduler queue. Safe to call on every boot — see scheduler.js's idempotency
// note (keyed by jobCode as the repeatable job's jobId).
const { registered: registeredJobCodes } = await registerScheduledJobs();
// eslint-disable-next-line no-console
console.log(
  `[worker:scheduler] listening on "${QUEUE_NAMES.SCHEDULER}" (${registeredJobCodes.length} registered job(s): ${
    registeredJobCodes.join(', ') || 'none'
  })`
);

async function shutdown(signal) {
  // eslint-disable-next-line no-console
  console.log(`[worker] ${signal} received, shutting down…`);
  await Promise.allSettled([emailWorker.close(), smsWorker.close(), schedulerWorker.close(), exportWorker.close()]);
  await Promise.allSettled([closeRedis?.(), closePool()]);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
