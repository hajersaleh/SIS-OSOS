/**
 * @file api/credit-notes/credit-note.routes.js
 * @description CreditNotes router (mounted at /api/v1/credit-notes by api/index.js).
 * Read-only — CreditNote generation is automatic (registration.service.js#drop
 * → credit-note.service.js#generateCreditNoteForDrop), there is no manual
 * create endpoint.
 *
 * DEBIT_NOTE.READ → list/view credit notes (shared resource with DebitNote —
 * see shared/rbac/permissions.js). Students see only their own; staff may
 * filter by any studentId/invoiceId.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import creditNoteService from '../../services/credit-note.service.js';
import { listQuery } from './credit-note.schemas.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission('DEBIT_NOTE', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const ctx = actorContext(req);
    const studentId = await creditNoteService.resolveListScope(ctx, req.query.studentId);
    const { invoiceId, page, size } = req.query;
    const { rows, meta } = await creditNoteService.listCreditNotes({ studentId, invoiceId, page, size, offset: (page - 1) * size });
    ok(res, rows, meta);
  })
);

export default router;
