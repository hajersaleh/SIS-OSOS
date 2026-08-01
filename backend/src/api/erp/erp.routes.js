/**
 * @file api/erp/erp.routes.js
 * @description ERP Posting + Period Close router (mounted at /api/v1/erp, see
 * api/index.js's MODULE_ROUTES). WP-2.5.
 *
 * Permission mapping (ERP_POSTING: READ, APPROVE, EXPORT / FINANCIAL_PERIOD:
 * READ, UPDATE, APPROVE — both already granted to ADMINISTRATOR):
 *   POST /postings/run        ERP_POSTING:APPROVE   — triggers a real outbound posting run
 *   GET  /postings            ERP_POSTING:READ
 *   GET  /postings/:id        ERP_POSTING:READ
 *   GET  /periods              FINANCIAL_PERIOD:READ
 *   POST /periods              FINANCIAL_PERIOD:UPDATE — opens a new period
 *   POST /periods/:id/close    FINANCIAL_PERIOD:APPROVE — closing is an approval action
 */

import { Router } from 'express';
import { authenticate, requirePermission, requireNotImpersonating } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import erpPostingService from '../../services/erp-posting.service.js';
import financialPeriodService from '../../services/financial-period.service.js';
import { idParam, listQuery, listPeriodsQuery, createPeriodSchema } from './erp.schemas.js';

const router = Router();
router.use(authenticate);

/* ------------------------------ Postings ------------------------------ */

router.post(
  '/postings/run',
  requirePermission('ERP_POSTING', 'APPROVE'),
  requireNotImpersonating,
  asyncHandler(async (req, res) => ok(res, await erpPostingService.runPostingBatch(actorContext(req)), null, 201))
);

router.get(
  '/postings',
  requirePermission('ERP_POSTING', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, meta } = await erpPostingService.listPostingBatches({ page: req.query.page, size: req.query.size });
    ok(res, rows, meta);
  })
);

router.get(
  '/postings/:id',
  requirePermission('ERP_POSTING', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await erpPostingService.getPostingBatch(req.params.id)))
);

/* ------------------------------ Periods ------------------------------ */

router.get(
  '/periods',
  requirePermission('FINANCIAL_PERIOD', 'READ'),
  validate(listPeriodsQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, meta } = await financialPeriodService.listPeriods({
      status: req.query.status,
      page: req.query.page,
      size: req.query.size,
    });
    ok(res, rows, meta);
  })
);

router.post(
  '/periods',
  requirePermission('FINANCIAL_PERIOD', 'UPDATE'),
  validate(createPeriodSchema),
  asyncHandler(async (req, res) => ok(res, await financialPeriodService.openPeriod(req.body, actorContext(req)), null, 201))
);

router.post(
  '/periods/:id/close',
  requirePermission('FINANCIAL_PERIOD', 'APPROVE'),
  requireNotImpersonating,
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await financialPeriodService.closePeriod(req.params.id, actorContext(req))))
);

export default router;
