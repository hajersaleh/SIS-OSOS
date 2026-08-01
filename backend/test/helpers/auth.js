/**
 * @file test/helpers/auth.js
 * @description Shared test auth helpers — mint real JWTs (no password ever
 * touched, same technique used for every live-verification pass this
 * project's build sessions have used) and build service-layer ctx objects,
 * so regression tests can call either the real HTTP surface (supertest) or
 * a service function directly without duplicating the mint logic per file.
 */
import { findByUsername } from '../../src/repositories/user.repository.js';
import { signAccessToken } from '../../src/shared/auth/jwt.js';

/** Mint a real access token for an existing local user, by username. */
export async function mintToken(username) {
  const user = await findByUsername(username);
  if (!user) throw new Error(`test helper: user '${username}' not found — seed data may have changed`);
  return signAccessToken({
    sub: user.UserId,
    username: user.Username,
    userType: user.UserType,
    roles: user.roles ?? [],
    campusScope: user.campusIds ?? [],
    forcePasswordChange: false,
  });
}

/** Service-layer ctx object matching api/_helpers.js#actorContext's shape, for direct service calls. */
export function adminCtx(overrides = {}) {
  return {
    actorId: 1,
    actorName: 'sysadmin',
    userType: 'Admin',
    correlationId: 'regression-test',
    clientIp: '127.0.0.1',
    userAgent: 'jest-regression',
    ...overrides,
  };
}

/** A synthetic system-actor ctx, mirroring what jobs/workflow hooks use internally. */
export function systemCtx(overrides = {}) {
  return {
    actorId: null,
    actorName: 'regression-test-system',
    userType: 'System',
    correlationId: 'regression-test',
    ...overrides,
  };
}
