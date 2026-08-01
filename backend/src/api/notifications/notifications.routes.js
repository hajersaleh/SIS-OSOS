/**
 * @file api/notifications/notifications.routes.js
 * @description In-system notification inbox (mounted at /api/v1/notifications).
 *
 * All endpoints are self-scoped: the acting user can only ever read/modify their
 * own inbox (the repository filters by UserId), so `authenticate` alone is the
 * correct guard — students and staff both hold an inbox. Template/rule
 * administration ships with the full Notifications module and will carry
 * NOTIFICATION_TEMPLATE permissions.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';
import notifRepo from '../../engine/notification/notification.repository.js';

const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
    unreadOnly: z.coerce.boolean().default(false),
  })
  .passthrough();

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const router = Router();
router.use(authenticate);

/** GET / — my inbox (newest first). */
router.get(
  '/',
  validate(listQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { rows, total } = await notifRepo.listUserNotifications({
      userId: Number(req.user.id),
      offset: pg.offset,
      size: pg.size,
      unreadOnly: req.query.unreadOnly === true,
    });
    res.json({ data: rows, error: null, meta: buildMetaResponse(total, pg.page, pg.size) });
  })
);

/** GET /unread-count — badge counter. */
router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const count = await notifRepo.countUnread(Number(req.user.id));
    res.json({ data: { count }, error: null, meta: null });
  })
);

/** PATCH /:id/read — mark one item read (owner-scoped). */
router.patch(
  '/:id/read',
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const affected = await notifRepo.markRead(Number(req.user.id), req.params.id);
    res.json({ data: { updated: affected }, error: null, meta: null });
  })
);

/** POST /read-all — mark everything read. */
router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const affected = await notifRepo.markRead(Number(req.user.id), null);
    res.json({ data: { updated: affected }, error: null, meta: null });
  })
);

export default router;
