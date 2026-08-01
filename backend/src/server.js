/**
 * @file server.js
 * @description Process entry point. Loads environment, validates critical config,
 * warms the DB pool and Redis, starts the HTTP server, and wires graceful shutdown.
 */

import 'dotenv/config';
import { createApp } from './app.js';
import { getPool, closePool } from './infra/db.js';
import { getClient, closeRedis } from './infra/redis.js';
import { assertSecretsConfigured } from './shared/auth/jwt.js';

const PORT = Number(process.env.PORT) || 3000;

async function bootstrap() {
  // Fail fast on missing secrets before accepting traffic.
  assertSecretsConfigured();

  // Warm critical dependencies so /health/ready is accurate immediately.
  await getPool();
  getClient();

  const app = await createApp();

  const server = app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`[server] SIS API listening on port ${PORT} (${process.env.NODE_ENV || 'development'})`);
  });

  // ---- Graceful shutdown ----
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    // eslint-disable-next-line no-console
    console.log(`[server] ${signal} received — shutting down gracefully...`);

    server.close(async () => {
      try {
        await closePool();
        await closeRedis();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[server] error during shutdown:', err.message);
      } finally {
        // eslint-disable-next-line no-console
        console.log('[server] shutdown complete');
        process.exit(0);
      }
    });

    // Force-exit if connections don't drain in time.
    setTimeout(() => {
      // eslint-disable-next-line no-console
      console.error('[server] forced shutdown after timeout');
      process.exit(1);
    }, 15000).unref();
  };

  ['SIGINT', 'SIGTERM'].forEach((sig) => process.on(sig, () => shutdown(sig)));

  process.on('unhandledRejection', (reason) => {
    // eslint-disable-next-line no-console
    console.error('[server] unhandledRejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    // eslint-disable-next-line no-console
    console.error('[server] uncaughtException:', err);
    shutdown('uncaughtException');
  });
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[server] failed to start:', err);
  process.exit(1);
});
