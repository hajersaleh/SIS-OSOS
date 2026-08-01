/**
 * @file infra/redis.js
 * @description Redis client (ioredis) used for caching, session/permission storage,
 * rate limiting, and as the BullMQ connection. Exposes small typed helpers.
 *
 * Public API:
 *   getClient()                  → ioredis client (singleton)
 *   get(key)                     → Promise<string|null>
 *   getJSON(key)                 → Promise<any|null>
 *   set(key, value, ttlSeconds?) → Promise<'OK'>
 *   setJSON(key, obj, ttl?)      → Promise<'OK'>
 *   setex(key, ttl, value)       → Promise<'OK'>
 *   del(key)                     → Promise<number>
 *   ping()                       → Promise<boolean>
 *   closeRedis()                 → Promise<void>
 */

import Redis from 'ioredis';

/** @type {Redis | null} */
let client = null;
/** @type {Redis | null} */
let queueClient = null;

/**
 * Lazily create the shared Redis client.
 * BullMQ requires `maxRetriesPerRequest: null`, which is safe for general use too.
 * @returns {Redis}
 */
export function getClient() {
  if (client) return client;

  client = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379', {
    keyPrefix: process.env.REDIS_KEY_PREFIX || 'sis:',
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
    // Fail fast while disconnected instead of queueing commands forever —
    // the cache helpers below degrade to cache-miss/no-op so the API stays
    // functional (uncached) when Redis is down or absent in dev.
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });

  client.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('[redis] client error:', err.message);
  });

  return client;
}

/**
 * Dedicated connection for BullMQ. BullMQ rejects ioredis `keyPrefix` (it must
 * own key namespacing via its `prefix` option — see QUEUE_PREFIX in infra/queue.js),
 * so this client is identical to the shared one minus the prefix.
 * @returns {Redis}
 */
export function getQueueClient() {
  if (queueClient) return queueClient;
  queueClient = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6379', {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  queueClient.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('[redis:queue] client error:', err.message);
  });
  return queueClient;
}

const DEFAULT_TTL = Number(process.env.CACHE_TTL_SECONDS) || 300;

/**
 * Cache read — degrades to a cache miss (null) when Redis is unavailable.
 * @param {string} key
 * @returns {Promise<string|null>}
 */
export async function get(key) {
  try {
    return await getClient().get(key);
  } catch {
    return null;
  }
}

/**
 * Get and JSON-parse a value. Returns null if absent, unparseable, or Redis is down.
 * @param {string} key
 * @returns {Promise<any|null>}
 */
export async function getJSON(key) {
  const raw = await get(key);
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Cache write — no-op when Redis is unavailable.
 * @param {string} key
 * @param {string} value
 * @param {number} [ttlSeconds] - defaults to CACHE_TTL_SECONDS
 * @returns {Promise<'OK'|null>}
 */
export async function set(key, value, ttlSeconds = DEFAULT_TTL) {
  try {
    if (ttlSeconds && ttlSeconds > 0) {
      return await getClient().set(key, value, 'EX', ttlSeconds);
    }
    return await getClient().set(key, value);
  } catch {
    return null;
  }
}

/**
 * JSON-stringify and store an object (no-op when Redis is unavailable).
 * @param {string} key
 * @param {any} obj
 * @param {number} [ttlSeconds]
 * @returns {Promise<'OK'|null>}
 */
export function setJSON(key, obj, ttlSeconds = DEFAULT_TTL) {
  return set(key, JSON.stringify(obj), ttlSeconds);
}

/**
 * @param {string} key
 * @param {number} ttlSeconds
 * @param {string} value
 * @returns {Promise<'OK'|null>}
 */
export async function setex(key, ttlSeconds, value) {
  try {
    return await getClient().setex(key, ttlSeconds, value);
  } catch {
    return null;
  }
}

/**
 * Cache invalidation — no-op when Redis is unavailable (callers re-read the DB).
 * @param {string} key
 * @returns {Promise<number>}
 */
export async function del(key) {
  try {
    return await getClient().del(key);
  } catch {
    return 0;
  }
}

/**
 * Liveness probe for /health/ready.
 * @returns {Promise<boolean>}
 */
export async function ping() {
  try {
    const res = await getClient().ping();
    return res === 'PONG';
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<void>}
 */
export async function closeRedis() {
  if (client) {
    await client.quit();
    client = null;
  }
  if (queueClient) {
    await queueClient.quit();
    queueClient = null;
  }
}

export default { getClient, getQueueClient, get, getJSON, set, setJSON, setex, del, ping, closeRedis };
