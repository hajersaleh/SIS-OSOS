/**
 * @file jobs/handlers/dunning.job.js
 * @description Scheduled job (WP-2.3): scans overdue invoices, matches each
 * to the highest DunningLevel its days-overdue has reached, and — if that
 * Invoice+Level combination hasn't already fired — records a DunningAction
 * and notifies the student via the FIN_DUNNING_REMINDER event. Dedup is
 * enforced both here (existence check) and at the DB layer (filtered unique
 * index on DunningAction(InvoiceId, DunningLevelId)), so a re-run never
 * double-notifies for the same level.
 *
 * At a HoldTrigger rung (final escalation, seed L3_60D) the job also places
 * an idempotent Financial StudentHold on the student, auto-released when the
 * invoice settles (finance.service.js#releaseDunningHoldsForInvoice).
 *
 * Registered in jobs/registry.js by a follow-up edit (this module does not
 * own that file — see the work package's "MANUAL MERGE NEEDED" note). Can
 * also be invoked directly/manually, e.g.:
 *   node -e "import('./src/jobs/handlers/dunning.job.js').then(m=>m.default({}))"
 *
 * @param {import('bullmq').Job|object} _job - unused; the handler needs no job data.
 * @returns {Promise<{ itemsProcessed: number }>}
 */

import 'dotenv/config';
import repo from '../../repositories/refund.repository.js';
import studentRepo from '../../repositories/student.repository.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { notify } from '../../engine/notification/notification.engine.js';

const ACTOR = 'dunning-job';

/**
 * At a HoldTrigger rung (e.g. seed level L3_60D), place a Financial hold on
 * the student. Idempotent: an active (unreleased) dunning-placed hold that
 * already references this invoice number blocks a second placement — a
 * re-run, or reaching the same rung via a different scan, never stacks
 * duplicate holds. Released automatically when the invoice settles (see
 * finance.service.js#releaseDunningHoldsForInvoice), via the same soft
 * release path as the manual PUT /students/:id/holds/:holdId/release route.
 * @returns {Promise<object|null>} the created hold row, or null when one already exists
 */
async function placeFinancialHold(invoice, level, daysOverdue) {
  const existing = await repo.findActiveDunningHolds(invoice.StudentId, invoice.InvoiceNumber);
  if (existing.length > 0) return null;

  const hold = await studentRepo.placeHold({
    studentId: invoice.StudentId,
    holdType: 'Financial',
    holdDescription:
      `Dunning escalation ${level.Code}: invoice ${invoice.InvoiceNumber} is ${daysOverdue} day(s) overdue ` +
      `(outstanding balance ${Number(invoice.Balance).toFixed(2)}). Auto-released on settlement.`,
    placedBy: ACTOR,
    preventRegistration: true,
    preventTranscript: true,
    preventGraduation: true,
  });

  await emitAudit({
    userId: null,
    username: ACTOR,
    userType: 'System',
    entityType: 'StudentHold',
    entityId: hold.HoldId,
    action: 'Create',
    module: 'Finance',
    before: null,
    after: {
      studentId: invoice.StudentId,
      holdType: 'Financial',
      invoiceNumber: invoice.InvoiceNumber,
      dunningLevel: level.Code,
      daysOverdue,
    },
  });

  return hold;
}

export default async function dunningJob(_job) {
  const [invoices, levels] = await Promise.all([repo.getOverdueInvoices(), repo.listDunningLevels()]);
  // listDunningLevels() already orders DaysOverdueFrom DESC — first match wins (highest rung reached).

  let itemsProcessed = 0;

  for (const invoice of invoices) {
    const daysOverdue = Number(invoice.DaysOverdue);
    const level = levels.find((l) => daysOverdue >= Number(l.DaysOverdueFrom));
    if (!level) continue; // not yet overdue enough to hit even the first rung

    // eslint-disable-next-line no-await-in-loop
    const already = await repo.existsDunningAction(invoice.InvoiceId, level.DunningLevelId);
    if (already) continue;

    // eslint-disable-next-line no-await-in-loop
    await repo.createDunningAction(
      { invoiceId: invoice.InvoiceId, dunningLevelId: level.DunningLevelId, channel: level.Channel, status: 'Sent' },
      ACTOR
    );

    // Final-rung escalation: place the Financial hold the PRD requires.
    if (level.HoldTrigger) {
      // eslint-disable-next-line no-await-in-loop
      await placeFinancialHold(invoice, level, daysOverdue);
    }

    // eslint-disable-next-line no-await-in-loop
    await notify('FIN_DUNNING_REMINDER', {
      recipients: invoice.UserId || invoice.Email || invoice.Phone
        ? [{ userId: invoice.UserId, email: invoice.Email, phone: invoice.Phone }]
        : [],
      data: {
        StudentName: invoice.StudentName,
        InvoiceNumber: invoice.InvoiceNumber,
        Balance: Number(invoice.Balance).toFixed(2),
        DaysOverdue: daysOverdue,
        DueDate: invoice.DueDate instanceof Date ? invoice.DueDate.toISOString().slice(0, 10) : String(invoice.DueDate),
        HoldWarning: level.HoldTrigger ? ' — your account may be placed on hold' : '',
      },
      entityType: 'Invoice',
      entityId: invoice.InvoiceId,
    });

    itemsProcessed += 1;
  }

  return { itemsProcessed };
}
