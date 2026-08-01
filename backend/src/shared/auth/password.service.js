/**
 * @file shared/auth/password.service.js
 * @description Password hashing, verification, policy enforcement and history
 * checks for the SIS authentication layer. Uses Argon2id with tuned cost
 * parameters (OWASP-recommended baseline). Policy rules are data-driven from the
 * SecurityPolicy table so requirements can change without code changes.
 *
 * Public API:
 *   hashPassword(plain)                              → Promise<string> (argon2id hash)
 *   verifyPassword(plain, hash)                      → Promise<boolean>
 *   validatePasswordPolicy(plain, policy)            → { valid, errors[] }
 *   checkPasswordHistory(userId, plain, count)       → Promise<boolean> (true = reuse detected)
 */

import argon2 from 'argon2';
import { query } from '../../infra/db.js';

/**
 * Argon2id parameters. memoryCost is in KiB (65536 = 64 MiB).
 * @type {import('argon2').Options}
 */
const ARGON_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

/**
 * Hash a plaintext password using Argon2id.
 * @param {string} plain
 * @returns {Promise<string>} encoded argon2 hash (includes salt + params)
 */
export async function hashPassword(plain) {
  return argon2.hash(plain, ARGON_OPTIONS);
}

/**
 * Verify a plaintext password against a stored Argon2 hash. Never throws on a
 * mismatch — a malformed/legacy hash simply returns false.
 * @param {string} plain
 * @param {string} hash
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(plain, hash) {
  if (!hash) return false;
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/**
 * Validate a candidate password against a SecurityPolicy row.
 * @param {string} plain
 * @param {object} policy - SecurityPolicy row
 * @param {number} [policy.MinPasswordLength=8]
 * @param {number} [policy.MaxPasswordLength=128]
 * @param {boolean} [policy.RequireUppercase]
 * @param {boolean} [policy.RequireLowercase]
 * @param {boolean} [policy.RequireDigit]
 * @param {boolean} [policy.RequireSpecialChar]
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePasswordPolicy(plain, policy = {}) {
  const errors = [];
  const value = plain ?? '';
  const min = policy.MinPasswordLength ?? 8;
  const max = policy.MaxPasswordLength ?? 128;

  if (value.length < min) errors.push(`Password must be at least ${min} characters long`);
  if (value.length > max) errors.push(`Password must be at most ${max} characters long`);
  if (policy.RequireUppercase && !/[A-Z]/.test(value)) {
    errors.push('Password must contain at least one uppercase letter');
  }
  if (policy.RequireLowercase && !/[a-z]/.test(value)) {
    errors.push('Password must contain at least one lowercase letter');
  }
  if (policy.RequireDigit && !/[0-9]/.test(value)) {
    errors.push('Password must contain at least one digit');
  }
  if (policy.RequireSpecialChar && !/[^A-Za-z0-9]/.test(value)) {
    errors.push('Password must contain at least one special character');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Check whether a candidate password matches any of the user's most recent
 * `historyCount` passwords (including the current one). Returns true when reuse
 * is detected. Each stored hash is verified with argon2 since hashes are salted.
 * @param {number} userId
 * @param {string} plain - candidate plaintext
 * @param {number} historyCount - number of previous passwords to disallow
 * @returns {Promise<boolean>} true = password was used before (reject)
 */
export async function checkPasswordHistory(userId, plain, historyCount) {
  if (!historyCount || historyCount <= 0) return false;

  const result = await query(
    `SELECT TOP (@count) PasswordHash
       FROM PasswordHistory
      WHERE UserId = @userId
      ORDER BY CreatedDate DESC`,
    { userId, count: historyCount }
  );

  for (const row of result.recordset) {
    // eslint-disable-next-line no-await-in-loop
    if (await verifyPassword(plain, row.PasswordHash)) return true;
  }
  return false;
}

export default {
  hashPassword,
  verifyPassword,
  validatePasswordPolicy,
  checkPasswordHistory,
};
