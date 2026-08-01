/**
 * @file modules/reports/reportSubscriptionDispatch.job.js
 * @description Scheduled job (W8-2): every 15 minutes, generates the export
 * for every due `ReportSubscription` (via the same dataset registry/file
 * writers as an on-demand Download Center request) and notifies the owner.
 * All the actual logic lives in reportSubscription.service.js — this file is
 * just the JOB_REGISTRY-shaped adapter, matching the convention every other
 * scheduled job in this codebase follows (thin handler, real logic in the
 * module's own service).
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import { dispatchDueSubscriptions } from '../../services/export/reportSubscription.service.js';

export default async function reportSubscriptionDispatchJob(_job) {
  return dispatchDueSubscriptions();
}
