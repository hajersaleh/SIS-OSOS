/**
 * @file services/user-admin.service.js
 * @description Administrative user management: listing, creation with generated
 * temporary passwords (forced change on first login), profile updates, role
 * assignment (with permission-cache invalidation), lock/unlock, reset-password,
 * and deactivation with last-super-admin protection.
 */

import { randomBytes } from 'node:crypto';
import userRepo from '../repositories/user.repository.js';
import { query, sql } from '../infra/db.js';
import { AppError } from '../shared/errors.js';
import { emitAudit, writeLoginEvent } from '../shared/audit/audit.service.js';
import { hashPassword, validatePasswordPolicy } from '../shared/auth/password.service.js';
import { invalidatePermissions } from '../shared/auth/middleware.js';
import { notify } from '../engine/notification/notification.engine.js';

const MODULE = 'Users';

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'AppUser',
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

/** Strip secrets from an AppUser row before returning it to clients. */
function safeUser(u) {
  if (!u) return u;
  const { PasswordHash, MFASecret, ...rest } = u;
  return rest;
}

/** Generate a policy-satisfying temporary password. */
function generateTempPassword() {
  // base64url + forced character classes to satisfy any default policy
  return `Aa1!${randomBytes(9).toString('base64url')}`;
}

/** How many active users hold SUPER_ADMIN (guard against locking everyone out). */
async function countActiveSuperAdmins(excludeUserId = null) {
  const r = await query(
    `SELECT COUNT(DISTINCT u.UserId) AS Total
       FROM AppUser u
       JOIN UserRole ur ON ur.UserId = u.UserId AND ur.IsActive = 1
       JOIN Role r ON r.RoleId = ur.RoleId AND r.RoleCode = N'SUPER_ADMIN'
      WHERE u.IsActive = 1 AND (@exclude IS NULL OR u.UserId <> @exclude)`,
    { exclude: { type: sql.Int, value: excludeUserId } }
  );
  return r.recordset[0].Total;
}

export async function list(filters) {
  const { items, total, page, size } = await userRepo.listUsers(filters);
  return { items, total, page, size };
}

export async function get(userId) {
  const user = await userRepo.getUserWithRoles(userId);
  if (!user) throw AppError.notFound('User', userId);
  return user;
}

/**
 * Create a user account. Returns the safe user + one-time temporary password
 * (shown once; never persisted in clear).
 */
export async function create(dto, ctx) {
  if (await userRepo.usernameExists(dto.username)) {
    throw AppError.conflict(`Username '${dto.username}' already exists`);
  }
  if (await userRepo.emailExists(dto.email)) {
    throw AppError.conflict(`Email '${dto.email}' already exists`);
  }

  const tempPassword = dto.password ?? generateTempPassword();
  if (dto.password) {
    const policy = (await userRepo.getSecurityPolicy()) ?? {};
    const { valid, errors } = validatePasswordPolicy(dto.password, policy);
    if (!valid) throw AppError.badRequest('Password does not meet policy', errors.map((message) => ({ field: 'password', message })));
  }

  const userId = await userRepo.createUser({
    username: dto.username,
    email: dto.email,
    passwordHash: await hashPassword(tempPassword),
    userType: dto.userType,
    linkedEntityId: dto.linkedEntityId ?? null,
    linkedEntityType: dto.linkedEntityType ?? null,
    forcePasswordChange: true,
    createdBy: ctx.actorId,
  });

  if (dto.roleIds?.length) {
    try {
      await userRepo.setUserRoles(userId, dto.roleIds, ctx.actorId);
    } catch (err) {
      // Never leave a half-created security account behind: deactivate the
      // user we just inserted, then surface the original failure.
      await userRepo.updateUser(userId, { isActive: false, modifiedBy: ctx.actorId }).catch(() => {});
      throw err;
    }
  }

  await audit(ctx, 'Create', userId, { after: { username: dto.username, email: dto.email, userType: dto.userType, roleIds: dto.roleIds ?? [] } });
  const created = await userRepo.getUserWithRoles(userId);

  await notify('USR_ACCOUNT_CREATED', {
    data: { FullName: created.FullName ?? dto.username, Username: dto.username, TemporaryPassword: tempPassword },
    recipients: [{ email: dto.email }],
    entityType: 'AppUser',
    entityId: userId,
    correlationId: ctx.correlationId,
  });

  return { user: created, temporaryPassword: dto.password ? undefined : tempPassword };
}

export async function update(userId, dto, ctx) {
  const before = await userRepo.getUserWithRoles(userId);
  if (!before) throw AppError.notFound('User', userId);

  if (dto.email && (await userRepo.emailExists(dto.email, userId))) {
    throw AppError.conflict(`Email '${dto.email}' already exists`);
  }
  if (dto.isActive === false) {
    if (userId === ctx.actorId) throw AppError.conflict('You cannot deactivate your own account');
    const isSuper = before.roles?.some((r) => r.RoleCode === 'SUPER_ADMIN');
    if (isSuper && (await countActiveSuperAdmins(userId)) === 0) {
      throw AppError.conflict('Cannot deactivate the last active SUPER_ADMIN account');
    }
  }

  await userRepo.updateUser(userId, { ...dto, modifiedBy: ctx.actorId });
  if (dto.isActive === false) {
    await userRepo.revokeAllUserRefreshTokens(userId);
    await invalidatePermissions(userId);
  }
  const after = await userRepo.getUserWithRoles(userId);
  await audit(ctx, 'Update', userId, { before, after });
  return after;
}

export async function setRoles(userId, roleIds, ctx) {
  const before = await userRepo.getUserWithRoles(userId);
  if (!before) throw AppError.notFound('User', userId);

  const wasSuper = before.roles?.some((r) => r.RoleCode === 'SUPER_ADMIN');
  if (wasSuper && (await countActiveSuperAdmins(userId)) === 0) {
    // Verify the new role set still includes SUPER_ADMIN before allowing.
    const r = await query(
      `SELECT COUNT(*) AS Total FROM Role WHERE RoleId IN (SELECT value FROM STRING_SPLIT(@ids, ',')) AND RoleCode = N'SUPER_ADMIN'`,
      { ids: { type: sql.NVarChar(500), value: roleIds.join(',') || '0' } }
    );
    if (r.recordset[0].Total === 0) {
      throw AppError.conflict('Cannot remove SUPER_ADMIN from the last active super-admin account');
    }
  }

  await userRepo.setUserRoles(userId, roleIds, ctx.actorId);
  await invalidatePermissions(userId);
  const after = await userRepo.getUserWithRoles(userId);
  await audit(ctx, 'Update', userId, { before: { roles: before.roles }, after: { roles: after.roles } });
  return after;
}

export async function unlock(userId, ctx) {
  const user = await userRepo.getUserWithRoles(userId);
  if (!user) throw AppError.notFound('User', userId);
  await userRepo.unlockAccount(userId);
  await audit(ctx, 'Update', userId, { after: { unlocked: true } });
}

export async function lock(userId, ctx) {
  const user = await userRepo.getUserWithRoles(userId);
  if (!user) throw AppError.notFound('User', userId);
  if (userId === ctx.actorId) throw AppError.conflict('You cannot lock your own account');
  await userRepo.setLockState(userId, true, null, ctx.actorId);
  await userRepo.revokeAllUserRefreshTokens(userId);
  await audit(ctx, 'Update', userId, { after: { locked: true } });
}

/**
 * Admin password reset: new temporary password, forced change, all sessions
 * revoked. Returns the temp password once.
 */
export async function resetPassword(userId, ctx) {
  const user = await userRepo.getUserWithRoles(userId);
  if (!user) throw AppError.notFound('User', userId);

  const tempPassword = generateTempPassword();
  await userRepo.updatePassword(userId, await hashPassword(tempPassword), {
    forcePasswordChange: true,
    modifiedBy: ctx.actorId,
  });
  await userRepo.revokeAllUserRefreshTokens(userId);
  await writeLoginEvent({
    userId,
    username: user.Username,
    eventType: 'PasswordChange',
    clientIp: ctx.clientIp,
    userAgent: ctx.userAgent,
    details: `Admin reset by ${ctx.actorName}`,
  });
  await audit(ctx, 'Update', userId, { after: { passwordReset: true } });
  return { temporaryPassword: tempPassword };
}

export function toSafe(user) {
  return safeUser(user);
}

export default { list, get, create, update, setRoles, unlock, lock, resetPassword, toSafe };
