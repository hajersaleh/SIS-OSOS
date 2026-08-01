/**
 * @file api/users/users.routes.js
 * @description User administration router (mounted at /api/v1/admin/users).
 * Sensitive actions (create, role changes, reset-password) sit behind USERS
 * permissions; responses never contain password hashes or MFA secrets.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';
import { actorContext, ok } from '../_helpers.js';
import userAdmin from '../../services/user-admin.service.js';
import { idParam, listQuery, userCreate, userUpdate, setRolesBody } from './users.schemas.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission('USERS', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, {});
    const { items, total } = await userAdmin.list({
      page: pg.page,
      size: pg.size,
      search: req.query.search,
      userType: req.query.userType,
    });
    ok(res, items, buildMetaResponse(total, pg.page, pg.size));
  })
);

router.get(
  '/:id',
  requirePermission('USERS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await userAdmin.get(req.params.id)))
);

router.post(
  '/',
  requirePermission('USERS', 'CREATE'),
  validate(userCreate),
  asyncHandler(async (req, res) => ok(res, await userAdmin.create(req.body, actorContext(req)), null, 201))
);

router.put(
  '/:id',
  requirePermission('USERS', 'UPDATE'),
  validateAll({ params: idParam, body: userUpdate }),
  asyncHandler(async (req, res) => ok(res, await userAdmin.update(req.params.id, req.body, actorContext(req))))
);

router.put(
  '/:id/roles',
  requirePermission('USERS', 'UPDATE'),
  validateAll({ params: idParam, body: setRolesBody }),
  asyncHandler(async (req, res) => ok(res, await userAdmin.setRoles(req.params.id, req.body.roleIds, actorContext(req))))
);

router.post(
  '/:id/unlock',
  requirePermission('USERS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    await userAdmin.unlock(req.params.id, actorContext(req));
    ok(res, { unlocked: true });
  })
);

router.post(
  '/:id/lock',
  requirePermission('USERS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    await userAdmin.lock(req.params.id, actorContext(req));
    ok(res, { locked: true });
  })
);

router.post(
  '/:id/reset-password',
  requirePermission('USERS', 'UPDATE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await userAdmin.resetPassword(req.params.id, actorContext(req))))
);

export default router;
