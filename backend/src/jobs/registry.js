/**
 * @file jobs/registry.js
 * @description Single source of truth for scheduled ("cron") jobs. `scheduler.js`
 * reads this array to register BullMQ repeatable jobs on the scheduler queue
 * (infra/queue.js's QUEUE_NAMES.SCHEDULER); `worker.js`'s scheduler-queue processor
 * reads it to resolve an incoming job back to its handler module.
 *
 * Sibling modules append their own entries here as their job handlers land — this
 * file intentionally starts EMPTY. Do not hardcode a workflow/schedule anywhere
 * else; this registry is the only place scheduled jobs are declared (CLAUDE.md:
 * "No workflow should be hardcoded").
 *
 * Entry shape:
 *   {
 *     jobCode:     string  — stable, unique identifier. Used as the BullMQ
 *                            repeatable job's `jobId` (so process restarts don't
 *                            create duplicate repeatable jobs) and as the
 *                            JobRunLog.JobCode value written by worker.js.
 *     cron:        string  — standard 5-field cron expression, evaluated in UTC,
 *                            e.g. '0 2 * * *' (daily at 02:00 UTC).
 *     handlerPath: string  — path to the handler module, relative to THIS file
 *                            (worker.js resolves it with `import()` relative to
 *                            jobs/, so keep paths relative from here). The module's
 *                            default export must be an async function:
 *                              async (job: import('bullmq').Job) => { itemsProcessed?: number } | void
 *                            Throwing marks the run 'Failed' (ErrorSummary = err.message)
 *                            and lets BullMQ's normal retry/backoff apply.
 *   }
 *
 * Example (commented out — do not enable without a real handler module at that path):
 *   { jobCode: 'OFFER_EXPIRY', cron: '0 2 * * *', handlerPath: '../modules/admissions/offerExpiry.job.js' }
 *
 * @type {Array<{ jobCode: string, cron: string, handlerPath: string }>}
 */
export const JOB_REGISTRY = [
  { jobCode: 'FIN_DUNNING_REMINDERS', cron: '0 6 * * *', handlerPath: './handlers/dunning.job.js' },
  { jobCode: 'OFFER_EXPIRY', cron: '0 2 * * *', handlerPath: '../modules/admissions/offerExpiry.job.js' },
  { jobCode: 'INCOMPLETE_GRADE_EXPIRY', cron: '30 2 * * *', handlerPath: '../modules/academics/incompleteGradeExpiry.job.js' },
  { jobCode: 'APPOINTMENT_REMINDER', cron: '*/15 * * * *', handlerPath: '../modules/appointments/appointmentReminder.job.js' },
  { jobCode: 'NIGHTLY_INTEGRITY_CHECKS', cron: '0 3 * * *', handlerPath: '../modules/system/integrityChecks.job.js' },
  // W6-5: attendance reminder + advisor digest.
  { jobCode: 'ATT_UNMARKED_SESSION_REMINDER', cron: '0 7 * * *', handlerPath: '../modules/attendance/unmarkedSessionReminder.job.js' },
  { jobCode: 'ATT_ADVISOR_DIGEST', cron: '0 8 * * *', handlerPath: '../modules/attendance/advisorDigest.job.js' },
  // W6-7: auto-drop enrollments admitted on an in-progress prerequisite that
  // has since been failed.
  { jobCode: 'REG_CONCURRENT_PREREQ_AUTODROP', cron: '0 9 * * *', handlerPath: '../modules/registration/inProgressPrerequisiteAutoDrop.job.js' },
  // W8-2: fulfill due ReportSubscription rows (generate the export + notify).
  { jobCode: 'REPORT_SUBSCRIPTION_DISPATCH', cron: '*/15 * * * *', handlerPath: '../modules/reports/reportSubscriptionDispatch.job.js' },
];

export default JOB_REGISTRY;
