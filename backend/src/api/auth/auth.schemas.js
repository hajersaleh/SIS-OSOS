/**
 * @file api/auth/auth.schemas.js
 * @description Zod request schemas for the auth module.
 */

import { z } from 'zod';

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1, 'Username or email is required').max(200),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: z.string().min(1, 'New password is required').max(128),
  })
  .strict();

/** 6-digit TOTP code, as produced by any RFC 6238 authenticator app. */
const totpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Authentication code must be 6 digits');

export const mfaCodeSchema = z.object({ code: totpCode }).strict();

export const mfaLoginVerifySchema = z
  .object({
    mfaToken: z.string().min(1, 'MFA session token is required').max(2000),
    code: totpCode,
  })
  .strict();

/** External IdP assertion handed to POST /auth/sso/exchange. */
export const ssoExchangeSchema = z
  .object({
    assertion: z.string().min(1, 'SSO assertion is required').max(4000),
  })
  .strict();

export default { loginSchema, changePasswordSchema, mfaCodeSchema, mfaLoginVerifySchema, ssoExchangeSchema };
