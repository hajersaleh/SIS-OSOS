/**
 * @file app.js
 * @description Express application factory. Assembles cross-cutting middleware, health
 * endpoints, the versioned API router, and the global error handler.
 *
 * Ordering (important):
 *   security headers → cors → compression → body parsing → correlation/audit context
 *   → rate limiting → routes → 404 → error handler
 *
 * Auth and RBAC are NOT applied globally here — each module router opts in per-route via
 * `authenticate` + `requirePermission(...)` from shared/auth/middleware.js, because a few
 * routes (login, health, public application status) are intentionally unauthenticated.
 */

import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';

import { UPLOADS_ROOT } from './shared/upload.js';

import { auditContext } from './shared/audit/middleware.js';
import { csrfProtection } from './shared/auth/middleware.js';
import { errorHandler, AppError, ErrorCodes } from './shared/errors.js';
import { buildApiRouter } from './api/index.js';
import { getPool } from './infra/db.js';
import { ping as redisPing } from './infra/redis.js';

const API_BASE = '/api/v1';

/**
 * Create and configure the Express app.
 * @returns {Promise<import('express').Express>}
 */
export async function createApp() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  // Behind a load balancer/WAF in prod — trust the first proxy for correct client IPs.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // ---- Security headers ----
  // CSP/HSTS are gated on NODE_ENV=production, never on dev/preview — the Vite
  // dev server's HMR client needs eval'd inline scripts and a ws:// connection
  // that a strict CSP would break, and HSTS forcing HTTPS would break plain
  // local http dev testing. An explicit policy (not helmet's implicit default)
  // is written here so the production posture is a deliberate, reviewable
  // config rather than "whatever helmet defaults to" (PRD 12 §6).
  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:'],
              connectSrc: ["'self'"],
              fontSrc: ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              upgradeInsecureRequests: [],
            },
          }
        : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
    })
  );

  // ---- CORS ----
  const allowedOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins.length ? allowedOrigins : true,
      credentials: true,
      exposedHeaders: ['X-Correlation-Id'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'],
    })
  );

  // ---- Compression + body parsing ----
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  // Cookies carry the HttpOnly refresh token and the XSRF-TOKEN double-submit cookie.
  app.use(cookieParser());

  // ---- Request logging (structured; skip noisy health checks) ----
  app.use(
    morgan(isProd ? 'combined' : 'dev', {
      skip: (req) => req.path.startsWith('/health'),
    })
  );

  // ---- Correlation id + audit context ----
  app.use(auditContext);

  // ---- Uploaded branding assets (logo, login background) — public, unauthenticated ----
  // The login screen itself needs these before anyone has signed in.
  app.use('/uploads', express.static(UPLOADS_ROOT, { maxAge: isProd ? '1d' : 0 }));

  // ---- Health endpoints (before rate limiting/auth) ----
  app.get('/health/live', (_req, res) => {
    res.json({ data: { status: 'up' }, error: null, meta: null });
  });

  app.get('/health/ready', async (_req, res) => {
    const checks = { database: false, redis: false };
    try {
      const pool = await getPool();
      checks.database = pool.connected;
    } catch {
      checks.database = false;
    }
    checks.redis = await redisPing();

    const ready = checks.database && checks.redis;
    res.status(ready ? 200 : 503).json({
      data: { status: ready ? 'ready' : 'not-ready', checks },
      error: null,
      meta: null,
    });
  });

  // ---- Global rate limiting (per-IP baseline; routers may add tighter tiers) ----
  const limiter = rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX) || 300,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError(429, ErrorCodes.RATE_LIMITED, 'Too many requests, please retry later')),
  });
  app.use(API_BASE, limiter);

  // ---- CSRF double-submit check (no-op for pure bearer-token requests) ----
  app.use(API_BASE, csrfProtection);

  // ---- Versioned API routes (auto-mounts each built module) ----
  const { router, mounted, pending } = await buildApiRouter();
  app.use(API_BASE, router);
  // eslint-disable-next-line no-console
  console.log(`[app] mounted API modules: ${mounted.join(', ') || '(none)'}`);
  if (pending.length) {
    // eslint-disable-next-line no-console
    console.log(`[app] pending (not yet built): ${pending.join(', ')}`);
  }

  // ---- 404 for unmatched routes ----
  app.use((req, _res, next) => {
    next(new AppError(404, ErrorCodes.NOT_FOUND, `Route not found: ${req.method} ${req.originalUrl}`));
  });

  // ---- Global error handler (problem+json + standard envelope) ----
  app.use(errorHandler());

  return app;
}

export default createApp;
