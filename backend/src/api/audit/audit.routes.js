/**
 * @file api/audit/audit.routes.js
 * @description Audit & Compliance router (mounted at /api/v1/audit).
 * Read-only — AUDIT.READ/EXPORT only, no CREATE/UPDATE/DELETE actions exist
 * for this resource since AuditLog/LoginAudit are append-only system tables.
 * Per CLAUDE.md, Audit Logs are Super Admin scope; only SUPER_ADMIN's
 * wildcard grant reaches this router (no ADMINISTRATOR grant was added).
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { ok } from '../_helpers.js';
import auditService from '../../services/audit.service.js';

const listQuery = z.object({
  entityType: z.string().trim().max(128).optional(),
  entityId: z.coerce.number().int().positive().optional(),
  userId: z.coerce.number().int().positive().optional(),
  module: z.string().trim().max(50).optional(),
  action: z.enum(['Create', 'Update', 'Delete', 'Approve', 'Reject', 'Return', 'Submit', 'Cancel', 'Login', 'Logout', 'Export', 'Override', 'Escalate']).optional(),
  correlationId: z.string().trim().max(200).optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(50),
}).passthrough();

const historyParams = z.object({ entityType: z.string().trim().min(1), entityId: z.coerce.number().int().positive() });

const loginQuery = z.object({
  userId: z.coerce.number().int().positive().optional(),
  eventType: z.enum(['Login', 'Logout', 'FailedLogin', 'PasswordChange', 'LockoutTriggered']).optional(),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(200).default(50),
}).passthrough();

const summaryQuery = z.object({
  dateFrom: z.coerce.date(),
  dateTo: z.coerce.date(),
}).passthrough();

const router = Router();
router.use(authenticate);

router.get(
  '/log',
  requirePermission('AUDIT', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await auditService.listAuditLog(req.query);
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/log/:entityType/:entityId',
  requirePermission('AUDIT', 'READ'),
  validate(historyParams, 'params'),
  asyncHandler(async (req, res) => ok(res, await auditService.getEntityHistory(req.params.entityType, req.params.entityId)))
);

router.get(
  '/logins',
  requirePermission('AUDIT', 'READ'),
  validate(loginQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await auditService.listLoginAudit(req.query);
    ok(res, rows, { total, page, size });
  })
);

router.get(
  '/activity-summary',
  requirePermission('AUDIT', 'READ'),
  validate(summaryQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await auditService.getModuleActivitySummary(req.query.dateFrom, req.query.dateTo)))
);

export default router;
