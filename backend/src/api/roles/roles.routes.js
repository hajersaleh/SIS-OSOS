/**
 * @file api/roles/roles.routes.js
 * @description Role & permission administration (mounted at /api/v1/admin/roles).
 *
 *   GET    /                     role register (member/grant counts)
 *   GET    /permissions          full permission catalogue (matrix source)
 *   GET    /:id                  role detail + grants
 *   POST   /                     create custom role
 *   PUT    /:id                  rename/describe
 *   PUT    /:id/permissions      replace grants (invalidates member perm caches)
 *   DELETE /:id                  deactivate (blocked for system roles / roles with members)
 *
 * Business rules: system roles (SUPER_ADMIN/ADMINISTRATOR/FACULTY/STUDENT)
 * cannot be deleted; SUPER_ADMIN's grants cannot be edited (always *:*).
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission, invalidatePermissions } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import roleRepo from '../../repositories/role.repository.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const roleCreate = z.object({
  roleCode: z.string().trim().min(2).max(50).regex(/^[A-Z0-9_]+$/, 'Upper-case letters, digits and underscore only'),
  roleName: z.string().trim().min(1).max(150),
  description: z.string().trim().max(500).nullish(),
}).strict();
const roleUpdate = roleCreate.omit({ roleCode: true });
const grantsBody = z.object({
  permissionIds: z.array(z.coerce.number().int().positive()).max(500),
}).strict();

function auditRole(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx.correlationId,
    userId: ctx.actorId,
    username: ctx.actorName,
    userType: ctx.userType,
    entityType: 'Role',
    entityId,
    action,
    module: 'Roles',
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx.clientIp,
    userAgent: ctx.userAgent,
  });
}

const router = Router();
router.use(authenticate);

router.get('/', requirePermission('ROLES', 'READ'), asyncHandler(async (_req, res) => {
  ok(res, await roleRepo.listRoles());
}));

router.get('/permissions', requirePermission('ROLES', 'READ'), asyncHandler(async (_req, res) => {
  const catalogue = await roleRepo.listPermissionCatalogue();
  // Group by resource for the permission-matrix screen.
  const grouped = {};
  for (const p of catalogue) {
    (grouped[p.Resource] ??= []).push(p);
  }
  ok(res, { catalogue, grouped });
}));

router.get('/:id', requirePermission('ROLES', 'READ'), validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const role = await roleRepo.findRoleById(req.params.id);
  if (!role) throw AppError.notFound('Role', req.params.id);
  const permissions = await roleRepo.getRolePermissions(role.RoleId);
  ok(res, { ...role, permissions });
}));

router.post('/', requirePermission('ROLES', 'CREATE'), validate(roleCreate), asyncHandler(async (req, res) => {
  if (await roleRepo.findRoleByCode(req.body.roleCode)) {
    throw AppError.conflict(`Role code '${req.body.roleCode}' already exists`);
  }
  const ctx = actorContext(req);
  const created = await roleRepo.createRole(req.body, ctx.actorName);
  await auditRole(ctx, 'Create', created.RoleId, { after: created });
  ok(res, created, null, 201);
}));

router.put('/:id', requirePermission('ROLES', 'UPDATE'), validateAll({ params: idParam, body: roleUpdate }), asyncHandler(async (req, res) => {
  const before = await roleRepo.findRoleById(req.params.id);
  if (!before) throw AppError.notFound('Role', req.params.id);
  const ctx = actorContext(req);
  const updated = await roleRepo.updateRole(req.params.id, req.body, ctx.actorName);
  await auditRole(ctx, 'Update', req.params.id, { before, after: updated });
  ok(res, updated);
}));

router.put('/:id/permissions', requirePermission('ROLES', 'UPDATE'), validateAll({ params: idParam, body: grantsBody }), asyncHandler(async (req, res) => {
  const role = await roleRepo.findRoleById(req.params.id);
  if (!role) throw AppError.notFound('Role', req.params.id);
  if (role.RoleCode === 'SUPER_ADMIN') {
    throw AppError.conflict('SUPER_ADMIN grants are fixed (*:*) and cannot be edited');
  }

  const missing = await roleRepo.findMissingPermissionIds(req.body.permissionIds);
  if (missing.length) {
    throw AppError.badRequest('Unknown permission ids', missing.map((id) => ({ field: 'permissionIds', message: `Permission ${id} does not exist` })));
  }

  const ctx = actorContext(req);
  const before = await roleRepo.getRolePermissions(role.RoleId);
  await roleRepo.setRolePermissions(role.RoleId, req.body.permissionIds, ctx.actorName);
  const after = await roleRepo.getRolePermissions(role.RoleId);

  // Grant changes must reach members within the cache TTL — invalidate now.
  const memberIds = await roleRepo.roleMemberIds(role.RoleId);
  await Promise.allSettled(memberIds.map((uid) => invalidatePermissions(uid)));

  await auditRole(ctx, 'Update', role.RoleId, {
    before: { grants: before.map((p) => p.PermissionCode) },
    after: { grants: after.map((p) => p.PermissionCode) },
  });
  ok(res, { ...role, permissions: after });
}));

router.delete('/:id', requirePermission('ROLES', 'DELETE'), validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const role = await roleRepo.findRoleById(req.params.id);
  if (!role) throw AppError.notFound('Role', req.params.id);
  if (role.IsSystem) throw AppError.conflict('System roles cannot be deleted');
  const members = await roleRepo.roleMemberCount(role.RoleId);
  if (members > 0) throw AppError.conflict(`Role has ${members} active member(s); reassign them first`);

  const ctx = actorContext(req);
  await roleRepo.softDeleteRole(role.RoleId, ctx.actorName);
  await auditRole(ctx, 'Delete', role.RoleId, { before: role });
  ok(res, { deactivated: true });
}));

export default router;
