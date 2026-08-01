/**
 * @file shared/auth/mfa.service.js
 * @description TOTP-based multi-factor authentication (RFC 6238): secret
 * generation, code verification, and thin persistence wrappers over
 * AppUser.MFAEnabled/MFASecret.
 *
 * Enrollment flow:
 *   1. generateSecret()            → new base32 secret + otpauth:// URI (pure, not persisted)
 *   2. setPendingSecret(userId, s) → persist the secret; MFAEnabled stays 0
 *   3. verifyToken() + enableMfa() → flips MFAEnabled=1 once the caller proves
 *      possession of the secret (see POST /auth/mfa/verify in auth.service.js)
 *
 * A half-finished enrollment (secret stored, MFAEnabled still 0) never affects
 * login — the pending secret only becomes load-bearing once confirmed.
 *
 * otplib is pinned to the 12.x "classic" authenticator API (13.x is a plugin-
 * based rewrite with a materially different surface); see backend/package.json.
 */

import { authenticator } from 'otplib';
import userRepo from '../../repositories/user.repository.js';

const ISSUER = process.env.MFA_ISSUER || process.env.JWT_ISSUER || 'SIS';

// RFC 6238 standard parameters: 30s step, 6 digits, ±1 step (±30s) verification
// window to tolerate normal clock drift between server and authenticator app.
authenticator.options = { step: 30, digits: 6, window: 1 };

/**
 * Generate a new TOTP secret and its otpauth:// provisioning URI (for QR
 * rendering). Pure/stateless — does NOT persist anything; the caller decides
 * when/whether to store it (see setPendingSecret).
 * @param {string} [accountName] - shown in the authenticator app (e.g. email or username)
 * @returns {{ secret: string, otpauthUrl: string }}
 */
export function generateSecret(accountName) {
  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(accountName || 'user', ISSUER, secret);
  return { secret, otpauthUrl };
}

/**
 * Verify a 6-digit TOTP code against a secret, allowing the standard ±1 step
 * (±30s) clock-skew window configured above.
 * @param {string|null|undefined} secret - base32 TOTP secret
 * @param {string|number|null|undefined} token - candidate 6-digit code
 * @returns {boolean}
 */
export function verifyToken(secret, token) {
  if (!secret || token === null || token === undefined || token === '') return false;
  try {
    return authenticator.verify({ token: String(token).trim(), secret });
  } catch {
    // Malformed token/secret (e.g. non-numeric code) — treat as a failed check, never throw.
    return false;
  }
}

/**
 * Persist a pending (unconfirmed) MFA secret for a user. MFAEnabled is left
 * untouched — call enableMfa() only after verifyToken() confirms possession.
 * @param {number} userId
 * @param {string} secret
 * @returns {Promise<void>}
 */
export async function setPendingSecret(userId, secret) {
  await userRepo.setMfaSecret(userId, secret);
}

/**
 * Flip MFAEnabled=1 for a user who has proven possession of their secret.
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function enableMfa(userId) {
  await userRepo.setMfaEnabled(userId, true);
}

/**
 * Disable MFA and wipe the stored secret entirely (full reset — re-enrollment
 * requires generating a brand new secret).
 * @param {number} userId
 * @returns {Promise<void>}
 */
export async function disableMfa(userId) {
  await userRepo.clearMfa(userId);
}

export default { generateSecret, verifyToken, setPendingSecret, enableMfa, disableMfa };
