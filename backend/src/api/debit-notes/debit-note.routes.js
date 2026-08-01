/**
 * @file api/debit-notes/debit-note.routes.js
 * @description DebitNotes router (mounted at /api/v1/debit-notes by api/index.js).
 *
 * DEBIT_NOTE.CREATE → issue a manual charge against a student.
 * DEBIT_NOTE.READ   → list/view debit notes.
 * DEBIT_NOTE.UPDATE → cancel an issued debit note.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import debitNoteService from '../../services/debit-note.service.js';
import { idParam, createDebitNoteSchema, listQuery } from './debit-note.schemas.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission('DEBIT_NOTE', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const ctx = actorContext(req);
    const studentId = await debitNoteService.resolveListScope(ctx, req.query.studentId);
    const { status, page, size } = req.query;
    const { rows, meta } = await debitNoteService.listDebitNotes({ studentId, status, page, size, offset: (page - 1) * size });
    ok(res, rows, meta);
  })
);

router.get(
  '/:id',
  requirePermission('DEBIT_NOTE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await debitNoteService.getDebitNote(req.params.id)))
);

router.post(
  '/',
  requirePermission('DEBIT_NOTE', 'CREATE'),
  validate(createDebitNoteSchema),
  asyncHandler(async (req, res) => ok(res, await debitNoteService.createDebitNote(req.body, actorContext(req)), null, 201))
);

router.post(
  '/:id/cancel',
  requirePermission('DEBIT_NOTE', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await debitNoteService.cancelDebitNote(req.params.id, actorContext(req))))
);

export default router;
