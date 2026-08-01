/**
 * @file api/jobs/jobs.routes.js
 * @description Job Scheduler administration (mounted at /api/v1/admin/jobs). WP-1.1.
 *
 *   POST /:code/run-now   enqueue an immediate (non-repeating) run of a registered
 *                          scheduled job, bypassing its cron schedule. Dev/ops tool —
 *                          gated by SYSTEM_CONFIG:UPDATE, same super-admin-only
 *                          precedent as system-config.routes.js (no ADMINISTRATOR
 *                          grant exists for it either).
 *
 * The job itself still runs through the normal scheduler-queue worker (jobs/worker.js)
 * so JobRunLog bookkeeping and retry/backoff behave identically to a cron-triggered run.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { schedulerQueue } from '../../infra/queue.js';
import { JOB_REGISTRY } from '../../jobs/registry.js';

const codeParam = z.object({ code: z.string().trim().min(1).max(50) });

const router = Router();
router.use(authenticate);

router.post(
  '/:code/run-now',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  validate(codeParam, 'params'),
  asyncHandler(async (req, res) => {
    const { code } = req.params;
    const entry = JOB_REGISTRY.find((e) => e.jobCode === code);
    if (!entry) throw AppError.notFound('Scheduled job', code);

    // One-off job: distinct jobId from the repeatable job's stable `jobCode` id so
    // this never collides with (or disturbs) the cron-driven repeatable schedule.
    const job = await schedulerQueue.add(
      entry.jobCode,
      { jobCode: entry.jobCode, triggeredManually: true },
      { jobId: `${entry.jobCode}:manual:${Date.now()}` }
    );

    const ctx = actorContext(req);
    await emitAudit({
      correlationId: ctx.correlationId,
      userId: ctx.actorId,
      username: ctx.actorName,
      userType: ctx.userType,
      entityType: 'ScheduledJob',
      entityId: entry.jobCode,
      action: 'Update',
      module: 'JobScheduler',
      before: null,
      after: { jobCode: entry.jobCode, bullJobId: job.id, triggeredManually: true },
      clientIp: ctx.clientIp,
      userAgent: ctx.userAgent,
    });

    ok(res, { jobCode: entry.jobCode, bullJobId: job.id, status: 'Queued' }, null, 202);
  })
);

export default router;
