/**
 * @file shared/otp.service.js
 * @description Email OTP issuance/verification for the public admissions
 * portal's online-registration flow (no AppUser account exists yet at this
 * point, so this is deliberately separate from the JWT access/refresh pair
 * in shared/auth/jwt.js). Also issues the two short-lived proof tokens the
 * public flow chains together: a "verified email" token (OTP → token) and
 * an "application access" token (submitted application → token, used to
 * authorize the subsequent document-upload calls without a real account).
 *
 * Codes are never persisted in plaintext — only a SHA-256 hash — and the
 * DB row expires quickly (see OTP_TTL_MINUTES).
 */
import jwt from 'jsonwebtoken';
import { randomInt, createHash } from 'node:crypto';
import { query, sql } from '../infra/db.js';
import { notify } from '../engine/notification/notification.engine.js';
import { AppError, ErrorCodes } from './errors.js';

const OTP_TTL_MINUTES = Number(process.env.OTP_TTL_MINUTES) || 10;
const OTP_MAX_ATTEMPTS = Number(process.env.OTP_MAX_ATTEMPTS) || 5;
const VERIFIED_TOKEN_TTL = '20m';
const APPLICATION_TOKEN_TTL = '2h';
const SECRET = process.env.JWT_SECRET;
const ISSUER = process.env.JWT_ISSUER || 'sis.api';

function hashCode(code) {
  return createHash('sha256').update(String(code)).digest('hex');
}

/** Generate + email a 6-digit OTP code for the given email/purpose. */
export async function requestOtp(email, purpose = 'Admission') {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashCode(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60_000);

  // Supersede any still-active codes for this email/purpose so only the
  // most recently requested code can ever verify.
  await query(
    `UPDATE dbo.EmailOtp SET IsActive = 0, ModifiedDate = GETUTCDATE()
     WHERE Email = @email AND Purpose = @purpose AND ConsumedAt IS NULL AND IsActive = 1;`,
    { email: { type: sql.NVarChar(200), value: email }, purpose: { type: sql.NVarChar(50), value: purpose } },
  );

  await query(
    `INSERT INTO dbo.EmailOtp (Email, CodeHash, Purpose, ExpiresAt, CreatedBy)
     VALUES (@email, @codeHash, @purpose, @expiresAt, N'public-portal');`,
    {
      email: { type: sql.NVarChar(200), value: email },
      codeHash: { type: sql.NVarChar(128), value: codeHash },
      purpose: { type: sql.NVarChar(50), value: purpose },
      expiresAt: { type: sql.DateTime2, value: expiresAt },
    },
  );

  await notify('PORTAL_OTP_REQUESTED', {
    recipients: [{ email }],
    data: { Code: code, ExpiryMinutes: OTP_TTL_MINUTES },
    entityType: 'EmailOtp',
  });

  return { expiresInMinutes: OTP_TTL_MINUTES };
}

/**
 * Verify a submitted code against the latest active, unexpired row.
 * Throws AppError.conflict on a wrong/expired/exhausted code.
 * @returns {Promise<string>} a short-lived "email verified" JWT
 */
export async function verifyOtp(email, code, purpose = 'Admission') {
  const result = await query(
    `SELECT TOP 1 OtpId, CodeHash, Attempts, ExpiresAt FROM dbo.EmailOtp
     WHERE Email = @email AND Purpose = @purpose AND ConsumedAt IS NULL AND IsActive = 1
     ORDER BY OtpId DESC;`,
    { email: { type: sql.NVarChar(200), value: email }, purpose: { type: sql.NVarChar(50), value: purpose } },
  );
  const row = result.recordset[0];
  if (!row) throw AppError.conflict('No verification code is pending for this email — request a new one');
  if (new Date(row.ExpiresAt).getTime() < Date.now()) {
    throw AppError.conflict('This verification code has expired — request a new one');
  }
  if (row.Attempts >= OTP_MAX_ATTEMPTS) {
    throw AppError.conflict('Too many incorrect attempts — request a new code');
  }

  if (hashCode(code) !== row.CodeHash) {
    await query(`UPDATE dbo.EmailOtp SET Attempts = Attempts + 1 WHERE OtpId = @id;`, {
      id: { type: sql.Int, value: row.OtpId },
    });
    throw AppError.conflict('Incorrect verification code');
  }

  await query(`UPDATE dbo.EmailOtp SET ConsumedAt = GETUTCDATE() WHERE OtpId = @id;`, {
    id: { type: sql.Int, value: row.OtpId },
  });

  return jwt.sign({ email, purpose: 'email-verified' }, SECRET, { expiresIn: VERIFIED_TOKEN_TTL, issuer: ISSUER });
}

/** Verify an "email verified" token was issued for exactly this email. */
export function assertEmailVerified(token, email) {
  let claims;
  try {
    claims = jwt.verify(token, SECRET, { issuer: ISSUER });
  } catch {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Email verification has expired — verify again');
  }
  if (claims.purpose !== 'email-verified' || claims.email !== email) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'Email verification does not match');
  }
}

/** Issue an application-access token after a public application is created. */
export function issueApplicationToken({ applicationId, email }) {
  return jwt.sign(
    { applicationId, email, purpose: 'application-access' },
    SECRET,
    { expiresIn: APPLICATION_TOKEN_TTL, issuer: ISSUER },
  );
}

/** Verify an application-access token authorizes acting on this applicationId. */
export function assertApplicationAccess(token, applicationId) {
  let claims;
  try {
    claims = jwt.verify(token, SECRET, { issuer: ISSUER });
  } catch {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'This upload link has expired');
  }
  if (claims.purpose !== 'application-access' || Number(claims.applicationId) !== Number(applicationId)) {
    throw new AppError(401, ErrorCodes.UNAUTHENTICATED, 'This upload link is not valid for this application');
  }
  return claims;
}

export default { requestOtp, verifyOtp, assertEmailVerified, issueApplicationToken, assertApplicationAccess };
