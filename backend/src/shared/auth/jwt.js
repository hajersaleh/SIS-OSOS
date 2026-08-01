/**
 * @file shared/auth/jwt.js
 * @description JWT sign/verify utilities for access and refresh tokens.
 *
 * Access token : short-lived (default 15m), carries identity + role/permission hints.
 * Refresh token: long-lived (default 7d), carries a rotating token id (`jti`) that is
 *                persisted (RefreshToken table) so it can be revoked on rotation/logout.
 *
 * Secrets and lifetimes come exclusively from environment variables.
 */

import jwt from 'jsonwebtoken';
import { randomUUID, createHash } from 'node:crypto';
import { AppError, ErrorCodes } from '../errors.js';

const ACCESS_SECRET = process.env.JWT_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const ACCESS_TTL = process.env.JWT_EXPIRES_IN || '15m';
const REFRESH_TTL = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
const ISSUER = process.env.JWT_ISSUER || 'sis.api';
const AUDIENCE = process.env.JWT_AUDIENCE || 'sis.client';

/**
 * @typedef {object} AccessClaims
 * @property {number|string} sub    - AppUser id
 * @property {string} userType      - e.g. 'Student' | 'Staff' | 'Admin'
 * @property {number|string} [linkedEntityId]
 * @property {string[]} roles
 * @property {number[]} [campusScope]
 */

/**
 * Fail fast at startup if secrets are missing.
 */
export function assertSecretsConfigured() {
  if (!ACCESS_SECRET || !REFRESH_SECRET) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be set in the environment');
  }
}

/**
 * Sign an access token.
 * @param {AccessClaims} claims
 * @returns {string}
 */
export function signAccessToken(claims) {
  // jsonwebtoken rejects a payload `sub` combined with the `subject` option —
  // strip it from the payload and pass it via the option only.
  const { sub, ...payload } = claims;
  return jwt.sign(payload, ACCESS_SECRET, {
    expiresIn: ACCESS_TTL,
    issuer: ISSUER,
    audience: AUDIENCE,
    subject: String(sub),
  });
}

/**
 * Sign a refresh token. A fresh `jti` is generated (or supplied for controlled rotation).
 * @param {{ sub: number|string, jti?: string }} payload
 * @returns {{ token: string, jti: string }}
 */
export function signRefreshToken({ sub, jti = randomUUID() }) {
  const token = jwt.sign({ jti }, REFRESH_SECRET, {
    expiresIn: REFRESH_TTL,
    issuer: ISSUER,
    audience: AUDIENCE,
    subject: String(sub),
  });
  return { token, jti };
}

/**
 * Verify an access token.
 * @param {string} token
 * @returns {AccessClaims & { iat: number, exp: number, sub: string }}
 * @throws {AppError} 401 on invalid/expired token
 */
export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, ACCESS_SECRET, { issuer: ISSUER, audience: AUDIENCE });
  } catch (err) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid or expired access token');
  }
}

/**
 * Verify a refresh token.
 * @param {string} token
 * @returns {{ sub: string, jti: string, iat: number, exp: number }}
 * @throws {AppError} 401 on invalid/expired token
 */
export function verifyRefreshToken(token) {
  try {
    return jwt.verify(token, REFRESH_SECRET, { issuer: ISSUER, audience: AUDIENCE });
  } catch (err) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Invalid or expired refresh token');
  }
}

/**
 * Issue a fresh access + refresh pair for a user.
 * @param {AccessClaims} claims
 * @returns {{ accessToken: string, refreshToken: string, refreshJti: string }}
 */
export function issueTokenPair(claims) {
  const accessToken = signAccessToken(claims);
  const { token: refreshToken, jti: refreshJti } = signRefreshToken({ sub: claims.sub });
  return { accessToken, refreshToken, refreshJti };
}

/**
 * Extract a bearer token from an Authorization header value.
 * @param {string|undefined} header
 * @returns {string|null}
 */
export function extractBearer(header) {
  if (!header || typeof header !== 'string') return null;
  const [scheme, value] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && value ? value : null;
}

/**
 * Deterministic SHA-256 hash of a raw token, stored server-side (RefreshToken.TokenHash)
 * so the raw refresh token is never persisted. Used for lookup, rotation and revocation.
 * @param {string} token
 * @returns {string} hex-encoded digest
 */
export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

export default {
  assertSecretsConfigured,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  issueTokenPair,
  extractBearer,
  hashToken,
};
