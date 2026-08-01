/**
 * @file shared/idempotency.middleware.js
 * @description Optional Idempotency-Key support for financial (and other) mutating
 * endpoints. Ported from the orphaned `backend/src/finance/api/idempotency.middleware.js`
 * (never mounted) and adapted to be backward-compatible: unlike the original, this
 * version does NOT require the header. When a client sends `Idempotency-Key`, a
 * retried/replayed request with the same key + route is short-circuited with the
 * cached first response instead of re-running the handler (and, e.g., creating a
 * duplicate Receipt/Payment row). When the header is absent, the request behaves
 * exactly as if this middleware were not present.
 *
 * Mechanism: Redis (via infra/redis.js), keyed by `idemp:<method>:<baseUrl+path>:<key>`.
 *   - First request with a given key: SET ... NX claims the key as "in flight", the
 *     handler runs, and a successful (2xx) JSON response is cached with a TTL.
 *   - A concurrent replay while the first is still in flight gets 409 CONFLICT.
 *   - A later replay after the first completed gets the cached response verbatim,
 *     tagged with an `Idempotent-Replay: true` response header.
 *   - A failed (non-2xx) first attempt releases the key so the client can legitimately
 *     retry with the same Idempotency-Key.
 *
 * Fail-open by design: if Redis is unreachable, the middleware logs and falls through
 * to `next()` uncached rather than blocking financial operations — consistent with the
 * cache-miss/no-op degradation pattern documented in infra/redis.js.
 *
 * This is a defence-in-depth layer on top of natural-key idempotency in the service
 * layer (e.g. gateway transaction id uniqueness), not a replacement for it.
 */

import { getClient } from '../infra/redis.js';
import { AppError, ErrorCodes } from './errors.js';

const KEY_TTL_SECONDS = Number(process.env.IDEMPOTENCY_TTL_SECONDS) || 86400;
const MIN_KEY_LENGTH = 8;
const IN_FLIGHT = '__in_flight__';

/**
 * Express middleware factory. Mount on mutating routes (typically financial POSTs)
 * where replayed/retried requests must not create duplicate side effects.
 *
 * Backward compatible: requests without an `Idempotency-Key` header pass straight
 * through to `next()` with no behavior change.
 *
 * @returns {import('express').RequestHandler}
 */
export function idempotency() {
  return async (req, res, next) => {
    const key = req.get('Idempotency-Key');

    // No key supplied — unchanged legacy behavior, no enforcement.
    if (!key) {
      return next();
    }

    if (key.trim().length < MIN_KEY_LENGTH) {
      return next(
        new AppError(
          400,
          ErrorCodes.VALIDATION,
          `Idempotency-Key header must be at least ${MIN_KEY_LENGTH} characters`,
        ),
      );
    }

    const cacheKey = `idemp:${req.method}:${req.baseUrl}${req.path}:${key.trim()}`;
    let redis;
    try {
      redis = getClient();
    } catch (err) {
      // Redis unavailable at all — fail open, behave as if no key was sent.
      // eslint-disable-next-line no-console
      console.error('[idempotency] redis client unavailable, failing open:', err.message);
      return next();
    }

    let claimed;
    try {
      // Attempt to claim the key. NX ensures only the first caller proceeds.
      claimed = await redis.set(cacheKey, IN_FLIGHT, 'EX', KEY_TTL_SECONDS, 'NX');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[idempotency] redis error on claim, failing open:', err.message);
      return next();
    }

    if (claimed !== 'OK') {
      let stored = null;
      try {
        stored = await redis.get(cacheKey);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[idempotency] redis error on lookup, failing open:', err.message);
        return next();
      }

      if (stored && stored !== IN_FLIGHT) {
        let cached;
        try {
          cached = JSON.parse(stored);
        } catch {
          return next();
        }
        res.set('Idempotent-Replay', 'true');
        return res.status(cached.status).json(cached.body);
      }

      // First request for this key is still in flight.
      return next(
        new AppError(409, ErrorCodes.CONFLICT, 'A request with this Idempotency-Key is still being processed'),
      );
    }

    // Capture the response so a later replay can be served from cache.
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        redis
          .set(cacheKey, JSON.stringify({ status: res.statusCode, body }), 'EX', KEY_TTL_SECONDS)
          .catch((err) => {
            // eslint-disable-next-line no-console
            console.error('[idempotency] redis error caching response:', err.message);
          });
      } else {
        // Release the key on failure so the client can legitimately retry.
        redis.del(cacheKey).catch((err) => {
          // eslint-disable-next-line no-console
          console.error('[idempotency] redis error releasing key:', err.message);
        });
      }
      return originalJson(body);
    };

    return next();
  };
}

export default idempotency;
