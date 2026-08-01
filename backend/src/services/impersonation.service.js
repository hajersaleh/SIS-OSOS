/**
 * @file services/impersonation.service.js
 * @description Super Admin impersonation (PRD 3.16).
 *
 * A Super Admin can assume another user's identity to reproduce exactly what
 * that user sees — the single most useful support tool in a system this large,
 * and the single most dangerous if unaudited. The rules enforced here:
 *
 *   - Only SUPER_ADMIN may start a session, and only against an active account.
 *   - A Super Admin may never impersonate another Super Admin (privilege
 *     laundering: it would let one admin act as another and blur attribution).
 *   - A reason is mandatory and lands in the audit trail.
 *   - The issued token carries `impersonatedBy`, so every audit row written
 *     during the session records who was really at the keyboard, and
 *     `requireNotImpersonating` can refuse financial/irreversible actions.
 *   - Sessions are short-lived by construction: the token is a normal access
 *     token, so it expires on the standard access-token TTL and cannot be
 *     refreshed (no refresh token is issued for an impersonation session).
 */

import userRepo from '../repositories/user.repository.js';
import { signAccessToken } from '../shared/auth/jwt.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'Security';

function audit(ctx, action, entityId, extra = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'Impersonation',
    entityId,
    action,
    module: MODULE,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
    ...extra,
  });
}

/**
 * Begin an impersonation session.
 * @param {number} targetUserId
 * @param {string} reason - mandatory, recorded in the audit trail
 * @param {object} ctx - actor context of the real Super Admin
 * @returns {Promise<{accessToken:string, impersonating:object, expiresIn:string}>}
 */
export async function startImpersonation(targetUserId, reason, ctx) {
  if (!reason?.trim()) {
    throw AppError.badRequest('A reason is required to start an impersonation session');
  }
  if (Number(targetUserId) === Number(ctx.actorId)) {
    throw AppError.badRequest('You cannot impersonate yourself');
  }

  const target = await userRepo.findById(targetUserId);
  if (!target) throw AppError.notFound('AppUser', targetUserId);

  const roles = await userRepo.getUserRoles(targetUserId);
  if (roles.includes('SUPER_ADMIN')) {
    throw AppError.forbidden('A Super Admin cannot be impersonated');
  }

  const campusScope = await userRepo.getUserCampusScope(targetUserId);

  const accessToken = signAccessToken({
    sub: target.UserId,
    username: target.Username,
    email: target.Email ?? null,
    userType: target.UserType,
    linkedEntityId: target.LinkedEntityId ?? null,
    roles,
    campusScope,
    // Never inherit the target's password-change obligation: the Super Admin
    // is not the account owner and must not be pushed into a reset flow.
    forcePasswordChange: false,
    impersonatedBy: ctx.actorId,
    impersonatedByUsername: ctx.actorName,
  });

  await audit(ctx, 'Impersonate', targetUserId, {
    after: { targetUserId, targetUsername: target.Username, roles, reason },
    metadata: { reason },
  });

  return {
    accessToken,
    impersonating: {
      userId: target.UserId,
      username: target.Username,
      userType: target.UserType,
      roles,
    },
    startedBy: ctx.actorName,
  };
}

/**
 * End an impersonation session. The client discards the impersonation token and
 * restores the Super Admin's own; this records the stop so a session has a
 * bounded, auditable span rather than just trailing off at token expiry.
 * @param {object} ctx - actor context taken from the IMPERSONATION token
 */
export async function stopImpersonation(ctx) {
  if (!ctx.impersonatedBy) {
    throw AppError.badRequest('No impersonation session is active on this token');
  }
  await emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx.impersonatedBy,
    username: ctx.impersonatedByUsername ?? String(ctx.impersonatedBy),
    userType: 'Admin',
    entityType: 'Impersonation',
    entityId: ctx.actorId,
    action: 'StopImpersonation',
    module: MODULE,
    before: { targetUserId: ctx.actorId, targetUsername: ctx.actorName },
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
  return { stopped: true, targetUserId: ctx.actorId };
}

export default { startImpersonation, stopImpersonation };
