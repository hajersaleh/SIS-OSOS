/**
 * @file modules/attendance/attendance.qr.js
 * @description Rotating, TOTP-style QR token generation and verification for live
 * attendance sessions.
 *
 * Design goals (PRD ATT §3.1, ATT-A-01):
 *   - Tokens rotate on a fixed time step (default 30s) so a screenshot goes stale fast.
 *   - Tokens are verifiable WITHOUT server-side storage: the per-session secret is
 *     derived deterministically from a server master key + sessionId via HMAC, so any
 *     node can validate a token by recomputation (stateless, horizontally scalable).
 *   - Replay is bounded: only the current time window (and, for clock skew, the single
 *     previous window) is accepted; older tokens are rejected.
 *   - The scannable payload self-identifies the session so a single check-in endpoint
 *     can resolve the session from the token alone.
 *
 * Token format (opaque to clients):  v1.<sessionId>.<window>.<sig>
 *   window = floor(unixSeconds / stepSeconds)
 *   sig    = base32(HMAC_SHA1(secret(sessionId), sessionId + '.' + window))  (first 8 chars)
 *
 * The QR image itself is rendered by the presentation layer from `token`; this module
 * only owns the cryptographic token lifecycle.
 */

import crypto from 'node:crypto';

const TOKEN_VERSION = 'v1';
const SIG_LENGTH = 8;

/** Base32 (RFC 4648, no padding) alphabet — QR/entry friendly, case-insensitive. */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Step (validity window) in seconds. Server-side expiry per SectionAttendance brief.
 * Clients should refresh a few seconds before this elapses (e.g. every 28s for 30s step).
 * @returns {number}
 */
export function stepSeconds() {
  const v = Number(process.env.ATTENDANCE_QR_STEP_SECONDS);
  return Number.isFinite(v) && v >= 5 ? Math.floor(v) : 30;
}

/**
 * Master secret used to derive per-session secrets. MUST be set in production; a
 * process-stable development fallback is used only when unset (tokens then reset on
 * restart, which is acceptable for dev).
 * @returns {string}
 */
function masterKey() {
  return process.env.ATTENDANCE_QR_SECRET || 'sis-dev-attendance-qr-master-key-change-me';
}

/**
 * Encode a Buffer as unpadded base32.
 * @param {Buffer} buf
 * @returns {string}
 */
function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/**
 * Derive a session's HMAC secret deterministically from the master key.
 * @param {number|string} sessionId
 * @returns {Buffer}
 */
function sessionSecret(sessionId) {
  return crypto.createHmac('sha256', masterKey()).update(`session:${sessionId}`).digest();
}

/**
 * Current time window index for a given step.
 * @param {number} step
 * @param {number} [nowMs]
 * @returns {number}
 */
function currentWindow(step, nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / step);
}

/**
 * Compute the signature for a session + window.
 * @param {number|string} sessionId
 * @param {number} window
 * @returns {string}
 */
function signature(sessionId, window) {
  const mac = crypto.createHmac('sha1', sessionSecret(sessionId)).update(`${sessionId}.${window}`).digest();
  return base32Encode(mac).slice(0, SIG_LENGTH);
}

/**
 * Generate the current rotating token for a session.
 * @param {number|string} sessionId
 * @param {number} [nowMs]
 * @returns {{ token: string, window: number, expiresAt: Date, stepSeconds: number }}
 */
export function generateToken(sessionId, nowMs = Date.now()) {
  const step = stepSeconds();
  const window = currentWindow(step, nowMs);
  const token = `${TOKEN_VERSION}.${sessionId}.${window}.${signature(sessionId, window)}`;
  // Expiry is the end of the *next* window so a token minted at the tail of a window
  // still survives the client's refresh cadence; verification remains the hard gate.
  const expiresAt = new Date((window + 1) * step * 1000);
  return { token, window, expiresAt, stepSeconds: step };
}

/**
 * Parse a token into its components without verifying the signature.
 * @param {string} token
 * @returns {{ version: string, sessionId: string, window: number, sig: string } | null}
 */
export function parseToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 4) return null;
  const [version, sessionId, windowStr, sig] = parts;
  const window = Number(windowStr);
  if (version !== TOKEN_VERSION || !sessionId || !Number.isInteger(window) || !sig) return null;
  return { version, sessionId, window, sig };
}

/**
 * Constant-time comparison of two same-length ASCII strings.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function timingSafeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Verify a scanned token. Accepts the current window and (for clock skew) the previous
 * window only; anything older or in the future is rejected.
 *
 * @param {string} token
 * @param {number} [nowMs]
 * @returns {{ valid: boolean, sessionId?: string, reason?: string }}
 */
export function verifyToken(token, nowMs = Date.now()) {
  const parsed = parseToken(token);
  if (!parsed) return { valid: false, reason: 'MALFORMED' };

  const step = stepSeconds();
  const now = currentWindow(step, nowMs);

  // Only current and immediately-previous windows are acceptable.
  if (parsed.window > now) return { valid: false, reason: 'FUTURE' };
  if (parsed.window < now - 1) return { valid: false, reason: 'EXPIRED' };

  const expected = signature(parsed.sessionId, parsed.window);
  if (!timingSafeEqual(expected, parsed.sig)) return { valid: false, reason: 'BAD_SIGNATURE' };

  return { valid: true, sessionId: parsed.sessionId };
}

export default { stepSeconds, generateToken, parseToken, verifyToken };
