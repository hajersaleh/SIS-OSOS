/**
 * @file repositories/user.repository.js
 * @description Data-access layer for the security domain: AppUser lookups and
 * lifecycle, login success/failure + lockout bookkeeping, RefreshToken storage
 * and revocation, RBAC reads (roles, effective permissions, campus scope),
 * password history, and the (Redis-cached) SecurityPolicy. Every statement is
 * parameterised — no user input is ever concatenated into SQL. Permission codes
 * are returned in the `RESOURCE:ACTION` shape used by the shared auth middleware.
 */

import { query, transaction, sql } from '../infra/db.js';
import redis from '../infra/redis.js';

const POLICY_CACHE_KEY = 'security:policy';
const POLICY_CACHE_TTL = 300; // seconds

/** Explicit AppUser column list — never SELECT *. */
const APP_USER_COLUMNS = `
  UserId, Username, Email, PasswordHash, UserType, LinkedEntityId, LinkedEntityType,
  IsLocked, LockoutUntil, FailedLoginCount, LastLoginDate, ForcePasswordChange,
  MFAEnabled, MFASecret, SSOProvider, SSOSubjectId,
  CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsActive`;

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

/**
 * Fetch a single active AppUser by username, composed with role codes, effective
 * permission codes and campus scope.
 * @param {string} username
 * @returns {Promise<object|null>} user with { roles[], permissions[], campusIds[] } or null
 */
export async function findByUsername(username) {
  const user = await query(
    `SELECT ${APP_USER_COLUMNS} FROM AppUser WHERE Username = @username AND IsActive = 1`,
    { username: { type: sql.NVarChar(100), value: username } }
  ).then((r) => r.recordset[0] ?? null);

  return user ? attachRbac(user) : null;
}

/**
 * Fetch a single active AppUser by email (composed with RBAC).
 * @param {string} email
 * @returns {Promise<object|null>}
 */
export async function findByEmail(email) {
  const user = await query(
    `SELECT ${APP_USER_COLUMNS} FROM AppUser WHERE Email = @email AND IsActive = 1`,
    { email: { type: sql.NVarChar(256), value: email } }
  ).then((r) => r.recordset[0] ?? null);

  return user ? attachRbac(user) : null;
}

/**
 * Fetch a single active AppUser by id (composed with RBAC).
 * @param {number} userId
 * @returns {Promise<object|null>}
 */
export async function findById(userId) {
  const user = await query(
    `SELECT ${APP_USER_COLUMNS} FROM AppUser WHERE UserId = @userId AND IsActive = 1`,
    { userId: { type: sql.Int, value: userId } }
  ).then((r) => r.recordset[0] ?? null);

  return user ? attachRbac(user) : null;
}

/**
 * The real person's name behind an account (from Student or StaffMember, via
 * LinkedEntityId/LinkedEntityType) — AppUser itself has no name column.
 * Admin/System accounts with no linked entity resolve to null; the frontend
 * falls back to the username in that case.
 * @param {string|null} linkedEntityType - 'Student' | 'StaffMember' | null
 * @param {number|null} linkedEntityId
 * @returns {Promise<string|null>}
 */
async function getFullName(linkedEntityType, linkedEntityId) {
  if (!linkedEntityId) return null;
  if (linkedEntityType === 'Student') {
    const r = await query(
      `SELECT FullName FROM dbo.Student WHERE StudentId = @id`,
      { id: { type: sql.Int, value: linkedEntityId } }
    );
    return r.recordset[0]?.FullName ?? null;
  }
  if (linkedEntityType === 'StaffMember') {
    const r = await query(
      `SELECT FullName FROM dbo.StaffMember WHERE StaffId = @id`,
      { id: { type: sql.Int, value: linkedEntityId } }
    );
    return r.recordset[0]?.FullName ?? null;
  }
  return null;
}

/**
 * Compose a user row with its roles, permissions, campus scope, and full name.
 * @param {object} user
 * @returns {Promise<object>}
 */
async function attachRbac(user) {
  const [roles, permissions, campusIds, fullName] = await Promise.all([
    getUserRoles(user.UserId),
    getUserPermissions(user.UserId),
    getUserCampusScope(user.UserId),
    getFullName(user.LinkedEntityType, user.LinkedEntityId),
  ]);
  return { ...user, roles, permissions, campusIds, FullName: fullName };
}

// ---------------------------------------------------------------------------
// RBAC reads
// ---------------------------------------------------------------------------

/**
 * Role codes currently effective for a user (respecting UserRole validity window).
 * @param {number} userId
 * @returns {Promise<string[]>}
 */
export async function getUserRoles(userId) {
  const result = await query(
    `SELECT r.RoleCode
       FROM UserRole ur
       JOIN Role r ON r.RoleId = ur.RoleId AND r.IsActive = 1
      WHERE ur.UserId = @userId
        AND ur.IsActive = 1
        AND (ur.EffectiveFrom IS NULL OR ur.EffectiveFrom <= GETUTCDATE())
        AND (ur.EffectiveTo   IS NULL OR ur.EffectiveTo   >= GETUTCDATE())`,
    { userId: { type: sql.Int, value: userId } }
  );
  return result.recordset.map((r) => r.RoleCode);
}

/**
 * Effective permission codes for a user, as `RESOURCE:ACTION` strings (matches
 * the shared auth middleware convention).
 * @param {number} userId
 * @returns {Promise<string[]>}
 */
export async function getUserPermissions(userId) {
  const result = await query(
    `SELECT DISTINCT p.Resource, p.Action
       FROM UserRole ur
       JOIN RolePermission rp ON rp.RoleId = ur.RoleId AND rp.IsActive = 1
       JOIN Permission p      ON p.PermissionId = rp.PermissionId AND p.IsActive = 1
      WHERE ur.UserId = @userId
        AND ur.IsActive = 1
        AND (ur.EffectiveFrom IS NULL OR ur.EffectiveFrom <= GETUTCDATE())
        AND (ur.EffectiveTo   IS NULL OR ur.EffectiveTo   >= GETUTCDATE())`,
    { userId: { type: sql.Int, value: userId } }
  );
  return result.recordset.map((r) => `${r.Resource}:${r.Action}`);
}

/**
 * Campus ids a user is scoped to. An empty array means "all campuses"
 * (either no scope rows, or a row with CampusId NULL).
 * @param {number} userId
 * @returns {Promise<number[]>}
 */
export async function getUserCampusScope(userId) {
  const result = await query(
    `SELECT CampusId FROM UserCampusScope WHERE UserId = @userId`,
    { userId: { type: sql.Int, value: userId } }
  );
  const rows = result.recordset;
  if (rows.length === 0) return [];
  // A NULL CampusId is an explicit "all campuses" grant.
  if (rows.some((r) => r.CampusId === null)) return [];
  return rows.map((r) => r.CampusId);
}

// ---------------------------------------------------------------------------
// Login bookkeeping / lockout
// ---------------------------------------------------------------------------

/**
 * Record a successful login: stamp LastLoginDate, reset failure counter, clear lock.
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function updateLoginSuccess(userId) {
  await query(
    `UPDATE AppUser
        SET LastLoginDate = GETUTCDATE(),
            FailedLoginCount = 0,
            IsLocked = 0,
            LockoutUntil = NULL,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    { userId: { type: sql.Int, value: userId } }
  );
}

/**
 * Record a failed login, incrementing the counter and applying a lockout when the
 * policy threshold is reached. Returns the resulting state so the caller can audit
 * a lockout event.
 * @param {number} userId
 * @returns {Promise<{ FailedLoginCount: number, IsLocked: boolean, LockoutUntil: Date|null, JustLocked: boolean }>}
 */
export async function updateLoginFailure(userId) {
  const policy = await getSecurityPolicy();
  const maxAttempts = policy?.MaxFailedAttempts ?? 5;
  const lockoutMinutes = policy?.LockoutDurationMinutes ?? 15;

  const result = await query(
    `UPDATE AppUser
        SET FailedLoginCount = FailedLoginCount + 1,
            IsLocked = CASE WHEN FailedLoginCount + 1 >= @maxAttempts THEN 1 ELSE IsLocked END,
            LockoutUntil = CASE WHEN FailedLoginCount + 1 >= @maxAttempts
                                THEN DATEADD(MINUTE, @lockoutMinutes, GETUTCDATE())
                                ELSE LockoutUntil END,
            ModifiedDate = GETUTCDATE()
      OUTPUT inserted.FailedLoginCount AS FailedLoginCount,
             inserted.IsLocked AS IsLocked,
             inserted.LockoutUntil AS LockoutUntil
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      maxAttempts: { type: sql.Int, value: maxAttempts },
      lockoutMinutes: { type: sql.Int, value: lockoutMinutes },
    }
  );

  const row = result.recordset[0] ?? { FailedLoginCount: 0, IsLocked: false, LockoutUntil: null };
  return { ...row, JustLocked: !!row.IsLocked && row.FailedLoginCount >= maxAttempts };
}

/**
 * Clear a lockout and reset the failure counter.
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function unlockAccount(userId) {
  await query(
    `UPDATE AppUser
        SET IsLocked = 0, LockoutUntil = NULL, FailedLoginCount = 0, ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    { userId: { type: sql.Int, value: userId } }
  );
}

/**
 * Explicitly set the lock state of an account (admin lock/unlock).
 * @param {number} userId
 * @param {boolean} isLocked
 * @param {Date|null} [lockoutUntil]
 * @param {number} [modifiedBy]
 * @returns {Promise<void>}
 */
export async function setLockState(userId, isLocked, lockoutUntil = null, modifiedBy = null) {
  await query(
    `UPDATE AppUser
        SET IsLocked = @isLocked,
            LockoutUntil = @lockoutUntil,
            FailedLoginCount = CASE WHEN @isLocked = 0 THEN 0 ELSE FailedLoginCount END,
            ModifiedBy = @modifiedBy,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      isLocked: { type: sql.Bit, value: isLocked ? 1 : 0 },
      lockoutUntil: { type: sql.DateTime2, value: lockoutUntil },
      modifiedBy: { type: sql.Int, value: modifiedBy },
    }
  );
}

// ---------------------------------------------------------------------------
// Refresh tokens
// ---------------------------------------------------------------------------

/**
 * Persist a refresh token (hash only) for later rotation/revocation.
 * @param {object} args
 * @param {number} args.userId
 * @param {string} args.tokenHash
 * @param {Date} args.expiryDate
 * @param {string} [args.clientIp]
 * @param {string} [args.userAgent]
 * @returns {Promise<void>}
 */
export async function storeRefreshToken({ userId, tokenHash, expiryDate, clientIp, userAgent }) {
  await query(
    `INSERT INTO RefreshToken (UserId, TokenHash, ExpiryDate, IsRevoked, ClientIp, UserAgent, CreatedBy)
     VALUES (@userId, @tokenHash, @expiryDate, 0, @clientIp, @userAgent, @createdBy)`,
    {
      userId: { type: sql.Int, value: userId },
      tokenHash: { type: sql.NVarChar(128), value: tokenHash },
      expiryDate: { type: sql.DateTime2, value: expiryDate },
      clientIp: { type: sql.NVarChar(50), value: clientIp ?? null },
      userAgent: { type: sql.NVarChar(500), value: userAgent ?? null },
      createdBy: { type: sql.NVarChar(100), value: String(userId) },
    }
  );
}

/**
 * Revoke a single refresh token by its hash (idempotent).
 * @param {string} tokenHash
 * @returns {Promise<void>}
 */
export async function revokeRefreshToken(tokenHash) {
  await query(
    `UPDATE RefreshToken
        SET IsRevoked = 1, RevokedDate = GETUTCDATE()
      WHERE TokenHash = @tokenHash AND IsRevoked = 0`,
    { tokenHash: { type: sql.NVarChar(128), value: tokenHash } }
  );
}

/**
 * Revoke every active refresh token for a user (logout-all / password change).
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function revokeAllUserRefreshTokens(userId) {
  await query(
    `UPDATE RefreshToken
        SET IsRevoked = 1, RevokedDate = GETUTCDATE()
      WHERE UserId = @userId AND IsRevoked = 0`,
    { userId: { type: sql.Int, value: userId } }
  );
}

/**
 * Look up a refresh token record by its hash.
 * @param {string} tokenHash
 * @returns {Promise<object|null>}
 */
export async function findRefreshToken(tokenHash) {
  const result = await query(
    `SELECT TokenId, UserId, TokenHash, ExpiryDate, IsRevoked, RevokedDate, ClientIp, UserAgent
       FROM RefreshToken
      WHERE TokenHash = @tokenHash`,
    { tokenHash: { type: sql.NVarChar(128), value: tokenHash } }
  );
  return result.recordset[0] ?? null;
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

/**
 * Update a user's password hash and (optionally) clear the force-change flag.
 * @param {number} userId
 * @param {string} passwordHash
 * @param {object} [opts]
 * @param {boolean} [opts.forcePasswordChange=false]
 * @param {number} [opts.modifiedBy]
 * @returns {Promise<void>}
 */
export async function updatePassword(userId, passwordHash, opts = {}) {
  await query(
    `UPDATE AppUser
        SET PasswordHash = @passwordHash,
            ForcePasswordChange = @force,
            ModifiedBy = @modifiedBy,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      passwordHash: { type: sql.NVarChar(512), value: passwordHash },
      force: { type: sql.Bit, value: opts.forcePasswordChange ? 1 : 0 },
      modifiedBy: { type: sql.Int, value: opts.modifiedBy ?? null },
    }
  );
}

/**
 * Append a password hash to the user's history (for reuse checks).
 * @param {number} userId
 * @param {string} passwordHash
 * @returns {Promise<void>}
 */
export async function addPasswordHistory(userId, passwordHash) {
  await query(
    `INSERT INTO PasswordHistory (UserId, PasswordHash, CreatedDate)
     VALUES (@userId, @passwordHash, GETUTCDATE())`,
    {
      userId: { type: sql.Int, value: userId },
      passwordHash: { type: sql.NVarChar(512), value: passwordHash },
    }
  );
}

// ---------------------------------------------------------------------------
// MFA (TOTP)
// ---------------------------------------------------------------------------

/**
 * Persist a (pending or confirmed) TOTP secret without changing MFAEnabled.
 * @param {number} userId
 * @param {string} secret - base32 TOTP secret
 * @returns {Promise<void>}
 */
export async function setMfaSecret(userId, secret) {
  await query(
    `UPDATE AppUser
        SET MFASecret = @secret,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      secret: { type: sql.NVarChar(200), value: secret },
    }
  );
}

/**
 * Flip AppUser.MFAEnabled on or off (secret is left in place; see clearMfa to wipe it).
 * @param {number} userId
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export async function setMfaEnabled(userId, enabled) {
  await query(
    `UPDATE AppUser
        SET MFAEnabled = @enabled,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      enabled: { type: sql.Bit, value: enabled ? 1 : 0 },
    }
  );
}

/**
 * Disable MFA and wipe the stored secret (user-initiated disable, or admin reset).
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function clearMfa(userId) {
  await query(
    `UPDATE AppUser
        SET MFAEnabled = 0,
            MFASecret = NULL,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    { userId: { type: sql.Int, value: userId } }
  );
}

// ---------------------------------------------------------------------------
// User administration
// ---------------------------------------------------------------------------

/**
 * Whether a username already exists (optionally excluding a user id).
 * @param {string} username
 * @param {number} [excludeUserId]
 * @returns {Promise<boolean>}
 */
export async function usernameExists(username, excludeUserId = null) {
  const result = await query(
    `SELECT TOP 1 UserId FROM AppUser
      WHERE Username = @username AND (@excludeUserId IS NULL OR UserId <> @excludeUserId)`,
    {
      username: { type: sql.NVarChar(100), value: username },
      excludeUserId: { type: sql.Int, value: excludeUserId },
    }
  );
  return result.recordset.length > 0;
}

/**
 * Whether an email already exists (optionally excluding a user id).
 * @param {string} email
 * @param {number} [excludeUserId]
 * @returns {Promise<boolean>}
 */
export async function emailExists(email, excludeUserId = null) {
  const result = await query(
    `SELECT TOP 1 UserId FROM AppUser
      WHERE Email = @email AND (@excludeUserId IS NULL OR UserId <> @excludeUserId)`,
    {
      email: { type: sql.NVarChar(256), value: email },
      excludeUserId: { type: sql.Int, value: excludeUserId },
    }
  );
  return result.recordset.length > 0;
}

/**
 * Create a new AppUser. Returns the new UserId.
 * @param {object} data
 * @returns {Promise<number>}
 */
export async function createUser(data) {
  const result = await query(
    `INSERT INTO AppUser
       (Username, Email, PasswordHash, UserType, LinkedEntityId, LinkedEntityType,
        IsLocked, FailedLoginCount, ForcePasswordChange, MFAEnabled, IsActive,
        CreatedBy, CreatedDate)
     OUTPUT inserted.UserId
     VALUES
       (@username, @email, @passwordHash, @userType, @linkedEntityId, @linkedEntityType,
        0, 0, @forcePasswordChange, 0, 1,
        @createdBy, GETUTCDATE())`,
    {
      username: { type: sql.NVarChar(100), value: data.username },
      email: { type: sql.NVarChar(256), value: data.email },
      passwordHash: { type: sql.NVarChar(512), value: data.passwordHash },
      userType: { type: sql.NVarChar(50), value: data.userType },
      linkedEntityId: { type: sql.Int, value: data.linkedEntityId ?? null },
      linkedEntityType: { type: sql.NVarChar(50), value: data.linkedEntityType ?? null },
      forcePasswordChange: { type: sql.Bit, value: data.forcePasswordChange === false ? 0 : 1 },
      createdBy: { type: sql.Int, value: data.createdBy ?? null },
    }
  );
  return result.recordset[0].UserId;
}

/**
 * Update mutable AppUser profile fields (COALESCE keeps unspecified fields).
 * @param {number} userId
 * @param {object} data
 * @returns {Promise<void>}
 */
export async function updateUser(userId, data) {
  await query(
    `UPDATE AppUser
        SET Email = COALESCE(@email, Email),
            UserType = COALESCE(@userType, UserType),
            LinkedEntityId = COALESCE(@linkedEntityId, LinkedEntityId),
            LinkedEntityType = COALESCE(@linkedEntityType, LinkedEntityType),
            MFAEnabled = COALESCE(@mfaEnabled, MFAEnabled),
            IsActive = COALESCE(@isActive, IsActive),
            ModifiedBy = @modifiedBy,
            ModifiedDate = GETUTCDATE()
      WHERE UserId = @userId`,
    {
      userId: { type: sql.Int, value: userId },
      email: { type: sql.NVarChar(256), value: data.email ?? null },
      userType: { type: sql.NVarChar(50), value: data.userType ?? null },
      linkedEntityId: { type: sql.Int, value: data.linkedEntityId ?? null },
      linkedEntityType: { type: sql.NVarChar(50), value: data.linkedEntityType ?? null },
      mfaEnabled: { type: sql.Bit, value: data.mfaEnabled === undefined ? null : data.mfaEnabled ? 1 : 0 },
      isActive: { type: sql.Bit, value: data.isActive === undefined ? null : data.isActive ? 1 : 0 },
      modifiedBy: { type: sql.Int, value: data.modifiedBy ?? null },
    }
  );
}

/**
 * Paginated user listing with optional search + userType filter.
 * @param {object} params
 * @param {number} [params.page=1]
 * @param {number} [params.size=20]
 * @param {string} [params.search]
 * @param {string} [params.userType]
 * @returns {Promise<{ items: object[], total: number, page: number, size: number }>}
 */
export async function listUsers({ page = 1, size = 20, search, userType } = {}) {
  const safeSize = Math.min(Math.max(Number(size) || 20, 1), 200);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeSize;

  const params = {
    offset: { type: sql.Int, value: offset },
    size: { type: sql.Int, value: safeSize },
    search: { type: sql.NVarChar(256), value: search ? `%${search}%` : null },
    userType: { type: sql.NVarChar(50), value: userType ?? null },
  };

  const where = `
    WHERE IsActive = 1
      AND (@search IS NULL OR Username LIKE @search OR Email LIKE @search)
      AND (@userType IS NULL OR UserType = @userType)`;

  const [items, count] = await Promise.all([
    query(
      `SELECT UserId, Username, Email, UserType, LinkedEntityId, LinkedEntityType,
              IsLocked, LockoutUntil, LastLoginDate, ForcePasswordChange, MFAEnabled,
              CreatedDate, ModifiedDate
         FROM AppUser
         ${where}
        ORDER BY UserId
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
    query(`SELECT COUNT(*) AS total FROM AppUser ${where}`, params).then(
      (r) => r.recordset[0].total
    ),
  ]);

  return { items, total: count, page: safePage, size: safeSize };
}

/**
 * Fetch a user (safe columns) with role ids/codes for the admin detail view.
 * @param {number} userId
 * @returns {Promise<object|null>}
 */
export async function getUserWithRoles(userId) {
  const user = await query(
    `SELECT UserId, Username, Email, UserType, LinkedEntityId, LinkedEntityType,
            IsLocked, LockoutUntil, LastLoginDate, ForcePasswordChange, MFAEnabled,
            SSOProvider, IsActive, CreatedDate, ModifiedDate
       FROM AppUser WHERE UserId = @userId`,
    { userId: { type: sql.Int, value: userId } }
  ).then((r) => r.recordset[0] ?? null);
  if (!user) return null;

  const roles = await query(
    `SELECT r.RoleId, r.RoleCode, r.RoleName
       FROM UserRole ur
       JOIN Role r ON r.RoleId = ur.RoleId
      WHERE ur.UserId = @userId AND ur.IsActive = 1`,
    { userId: { type: sql.Int, value: userId } }
  ).then((r) => r.recordset);

  return { ...user, roles };
}

/**
 * Replace a user's role assignments atomically.
 * @param {number} userId
 * @param {number[]} roleIds
 * @param {number} [grantedBy]
 * @returns {Promise<void>}
 */
export async function setUserRoles(userId, roleIds, grantedBy = null) {
  await transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('userId', sql.Int, userId)
      .query('DELETE FROM UserRole WHERE UserId = @userId');

    for (const roleId of roleIds) {
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('userId', sql.Int, userId)
        .input('roleId', sql.Int, roleId)
        .input('grantedBy', sql.Int, grantedBy)
        .query(
          `INSERT INTO UserRole (UserId, RoleId, EffectiveFrom, GrantedBy, IsActive, CreatedBy, CreatedDate)
           VALUES (@userId, @roleId, GETUTCDATE(), @grantedBy, 1, @grantedBy, GETUTCDATE())`
        );
    }
  });
}

// ---------------------------------------------------------------------------
// Security policy (cached)
// ---------------------------------------------------------------------------

/**
 * Fetch the active SecurityPolicy row, cached in Redis for POLICY_CACHE_TTL.
 * @returns {Promise<object|null>}
 */
export async function getSecurityPolicy() {
  const cached = await redis.getJSON(POLICY_CACHE_KEY);
  if (cached) return cached;

  const result = await query(
    `SELECT TOP 1
        PolicyId, MinPasswordLength, MaxPasswordLength, RequireUppercase, RequireLowercase,
        RequireDigit, RequireSpecialChar, PasswordHistoryCount, PasswordExpiryDays,
        MaxFailedAttempts, LockoutDurationMinutes, SessionTimeoutMinutes,
        AbsoluteTimeoutHours, MFARequired
       FROM SecurityPolicy
      WHERE IsActive = 1
      ORDER BY PolicyId`
  );
  const policy = result.recordset[0] ?? null;
  if (policy) await redis.setJSON(POLICY_CACHE_KEY, policy, POLICY_CACHE_TTL);
  return policy;
}

/**
 * Drop the cached SecurityPolicy (call after policy edits).
 * @returns {Promise<void>}
 */
export async function invalidateSecurityPolicyCache() {
  await redis.del(POLICY_CACHE_KEY);
}

export default {
  findByUsername,
  findByEmail,
  findById,
  getUserRoles,
  getUserPermissions,
  getUserCampusScope,
  updateLoginSuccess,
  updateLoginFailure,
  unlockAccount,
  setLockState,
  setMfaSecret,
  setMfaEnabled,
  clearMfa,
  storeRefreshToken,
  revokeRefreshToken,
  revokeAllUserRefreshTokens,
  findRefreshToken,
  updatePassword,
  addPasswordHistory,
  usernameExists,
  emailExists,
  createUser,
  updateUser,
  listUsers,
  getUserWithRoles,
  setUserRoles,
  getSecurityPolicy,
  invalidateSecurityPolicyCache,
};
