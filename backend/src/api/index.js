/**
 * @file api/index.js
 * @description Builds the versioned (`/api/v1`) router by wiring each module's route file.
 *
 * Each module owns `src/api/<module>/<module>.routes.js` with a default-exported Express
 * router. This aggregator imports them tolerantly: a module that hasn't been built yet is
 * skipped with a warning rather than crashing the app, so the 12 agents can land their
 * routers independently. Once a module file exists, it is mounted automatically at the
 * path declared here — no edits to app.js required.
 */

import { Router } from 'express';

/**
 * Module mount table: url segment → route module path (relative to this file).
 * Order follows the SIS module numbering / build phases.
 * @type {Array<{ path: string, module: string }>}
 */
const MODULE_ROUTES = [
  { path: '/auth', module: './auth/auth.routes.js' },
  { path: '/public', module: './public/public.routes.js' },
  { path: '/admin/users', module: './users/users.routes.js' },
  { path: '/admin/roles', module: './roles/roles.routes.js' },
  { path: '/admin/workflows', module: './workflows/workflows.routes.js' },
  { path: '/admin/numbering', module: './numbering/numbering.routes.js' },
  { path: '/admin/jobs', module: './jobs/jobs.routes.js' },
  { path: '/admin/impersonation', module: './impersonation/impersonation.routes.js' },
  { path: '/privacy', module: './privacy/privacy.routes.js' },
  { path: '/masters', module: './masters/masters.routes.js' },
  { path: '/admissions', module: './admissions/admissions.routes.js' },
  { path: '/students', module: './students/students.routes.js' },
  { path: '/registration', module: './registration/registration.routes.js' },
  { path: '/timetable', module: './timetable/timetable.routes.js' },
  { path: '/attendance', module: './attendance/attendance.routes.js' },
  { path: '/assessments', module: './assessments/assessments.routes.js' },
  { path: '/grades', module: './grades/grades.routes.js' },
  { path: '/graduation', module: './graduation/graduation.routes.js' },
  { path: '/finance', module: './finance/finance.routes.js' },
  { path: '/cashier', module: './cashier/cashier.routes.js' },
  { path: '/discounts', module: './discounts/discount.routes.js' },
  { path: '/payment-plans', module: './payment-plans/payment-plan.routes.js' },
  { path: '/refunds', module: './refunds/refund.routes.js' },
  { path: '/credit-notes', module: './credit-notes/credit-note.routes.js' },
  { path: '/debit-notes', module: './debit-notes/debit-note.routes.js' },
  { path: '/checkout', module: './checkout/checkout.routes.js' },
  { path: '/erp', module: './erp/erp.routes.js' },
  { path: '/fee-structures', module: './fee-structures/fee-structure.routes.js' },
  { path: '/sponsorship', module: './sponsorship/sponsorship.routes.js' },
  { path: '/scholarship', module: './scholarship/scholarship.routes.js' },
  { path: '/advisory', module: './advisory/advisory.routes.js' },
  { path: '/appointments', module: './appointments/appointments.routes.js' },
  { path: '/notifications', module: './notifications/notifications.routes.js' },
  { path: '/reports', module: './reports/reports.routes.js' },
  { path: '/exports', module: './exports/exports.routes.js' },
  { path: '/audit', module: './audit/audit.routes.js' },
  { path: '/credit-transfer', module: './credit-transfer/credit-transfer.routes.js' },
  { path: '/service-requests', module: './service-requests/service-request.routes.js' },
  { path: '/preregistration', module: './preregistration/preregistration.routes.js' },
  { path: '/admin/system', module: './system-config/system-config.routes.js' },
  { path: '/degree-audit', module: './degree-audit/degree-audit.routes.js' },
  { path: '/admin/integrity', module: './admin/integrity.routes.js' },
];

/**
 * Attempt to import a module router. Returns null if the file doesn't exist yet.
 * Re-throws real errors (syntax errors, failed inner imports) so they aren't masked.
 * @param {string} modulePath
 * @returns {Promise<import('express').Router | null>}
 */
async function tryImportRouter(modulePath) {
  try {
    const mod = await import(modulePath);
    return mod.default ?? mod.router ?? null;
  } catch (err) {
    if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND')) {
      return null;
    }
    throw err;
  }
}

/**
 * Build the `/api/v1` router, mounting every module that is present.
 * @returns {Promise<{ router: import('express').Router, mounted: string[], pending: string[] }>}
 */
export async function buildApiRouter() {
  const router = Router();
  const mounted = [];
  const pending = [];

  for (const { path, module } of MODULE_ROUTES) {
    const moduleRouter = await tryImportRouter(module);
    if (moduleRouter) {
      router.use(path, moduleRouter);
      mounted.push(path);
    } else {
      pending.push(path);
    }
  }

  return { router, mounted, pending };
}

export { MODULE_ROUTES };
export default buildApiRouter;
