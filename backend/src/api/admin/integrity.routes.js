/**
 * @file api/admin/integrity.routes.js
 * @description Nightly Integrity Checks admin viewer (mounted at
 * /api/v1/admin/integrity). WP-3.8. Gated by AUDIT:READ — data-quality
 * exceptions are audit/compliance-adjacent findings and no dedicated
 * INTEGRITY resource exists in the RBAC catalogue (permissions.js is owned
 * by a sibling work package this wave; reuse AUDIT:READ rather than invent
 * one, including for the Resolve action since AUDIT has no UPDATE action).
 *
 *   GET  /exceptions          list, filterable by Status/Severity/CheckCode, paginated.
 *   POST /exceptions/:id/resolve  mark Status = 'Resolved'.
 *
 * The exceptions themselves are written exclusively by the scheduled job
 * (modules/system/integrityChecks.job.js) — this router never triggers a
 * check run, only reads/acknowledges findings.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';
import integrityService from '../../services/integrity.service.js';

const listQuery = z.object({
  status: z.enum(['Open', 'Acknowledged', 'Resolved']).optional(),
  severity: z.enum(['Low', 'Medium', 'High']).optional(),
  checkCode: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().min(1).optional(),
  size: z.coerce.number().int().min(1).max(200).optional(),
}).passthrough();

const idParam = z.object({ id: z.coerce.number().int().positive() });

const router = Router();
router.use(authenticate);

router.get(
  '/exceptions',
  requirePermission('AUDIT', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, total } = await integrityService.listExceptions({
      status: req.query.status,
      severity: req.query.severity,
      checkCode: req.query.checkCode,
      page: pg.page,
      size: pg.size,
      offset: pg.offset,
    });
    ok(res, rows, buildMetaResponse(total, pg.page, pg.size));
  })
);

router.post(
  '/exceptions/:id/resolve',
  requirePermission('AUDIT', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    const ctx = actorContext(req);
    const resolved = await integrityService.resolveException(req.params.id, ctx.actorName);
    ok(res, resolved);
  })
);

export default router;
