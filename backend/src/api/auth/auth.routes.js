/**
 * @file api/auth/auth.routes.js
 * @description Auth module router (mounted at /api/v1/auth by api/index.js).
 *
 * Public   : POST /login (tight per-IP rate limit), POST /refresh, POST /logout,
 *            POST /mfa/login-verify (tight per-IP rate limit — a 6-digit code
 *            is brute-forceable without it; only usable with a valid pending
 *            MFA token, itself minted only after a correct password)
 * Bearer   : GET /me, POST /change-password, POST /mfa/setup, POST /mfa/verify,
 *            POST /mfa/disable
 *
 * /change-password intentionally does NOT apply requirePasswordChange — it is
 * the one endpoint a force-change user must be able to reach.
 */

import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { authenticate } from '../../shared/auth/middleware.js';
import { validate } from '../../shared/validation.js';
import { AppError, ErrorCodes } from '../../shared/errors.js';
import { loginSchema, changePasswordSchema, mfaCodeSchema, mfaLoginVerifySchema, ssoExchangeSchema } from './auth.schemas.js';
import * as ctrl from './auth.controller.js';

const router = Router();

// Credential-stuffing guard: much tighter than the global API limiter.
const loginLimiter = rateLimit({
  windowMs: Number(process.env.LOGIN_RATE_WINDOW_MS) || 15 * 60 * 1000,
  max: Number(process.env.LOGIN_RATE_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(429, ErrorCodes.RATE_LIMITED, 'Too many login attempts, please retry later')),
});

router.post('/login', loginLimiter, validate(loginSchema), ctrl.login);
// Same tight per-IP tier as /login — also a credential-adjacent entry point.
router.post('/sso/exchange', loginLimiter, validate(ssoExchangeSchema), ctrl.ssoExchange);
router.post('/refresh', ctrl.refresh);
router.post('/logout', ctrl.logout);

// Same tight limiter as /login: a 6-digit TOTP code is only 1e6 possibilities,
// so this endpoint needs credential-stuffing-grade throttling too.
router.post('/mfa/login-verify', loginLimiter, validate(mfaLoginVerifySchema), ctrl.mfaLoginVerify);

router.get('/me', authenticate, ctrl.me);
router.post('/change-password', authenticate, validate(changePasswordSchema), ctrl.changePassword);

router.post('/mfa/setup', authenticate, ctrl.mfaSetup);
router.post('/mfa/verify', authenticate, validate(mfaCodeSchema), ctrl.mfaVerify);
router.post('/mfa/disable', authenticate, validate(mfaCodeSchema), ctrl.mfaDisable);

export default router;
