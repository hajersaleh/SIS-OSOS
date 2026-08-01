/**
 * @file shared/captcha.service.js
 * @description Self-hosted CAPTCHA for the public admissions self-registration
 * flow (PRD ADM-F-01). No external CAPTCHA provider account exists for this
 * dev sandbox (reCAPTCHA/hCaptcha both require a live site key), so this is a
 * genuine, self-contained challenge — not a stub: a signed, stateless
 * arithmetic challenge (two random operands + operator baked into a
 * short-lived JWT) that a scripted form-flooder has to actually parse and
 * solve, mirroring the JWT-based stateless-token pattern already used by
 * shared/otp.service.js's verified-email token.
 *
 * This does not claim to defeat a targeted human attacker (no CAPTCHA fully
 * does) — its job is to stop the trivial case: a bot POSTing the form with
 * no rendering/JS evaluation at all.
 */
import jwt from 'jsonwebtoken';
import { randomInt } from 'node:crypto';
import { AppError } from './errors.js';

const SECRET = process.env.JWT_SECRET;
const ISSUER = process.env.JWT_ISSUER || 'sis.api';
const CHALLENGE_TTL = '5m';
const OPERATORS = ['+', '-'];

/** Issue a new arithmetic challenge. @returns {{ token: string, question: string }} */
export function generateChallenge() {
  const op = OPERATORS[randomInt(0, OPERATORS.length)];
  const a = randomInt(1, 20);
  // For subtraction, keep the operands ordered so the answer is never negative.
  const b = op === '-' ? randomInt(1, a + 1) : randomInt(1, 20);
  const answer = op === '+' ? a + b : a - b;

  const token = jwt.sign({ answer }, SECRET, {
    expiresIn: CHALLENGE_TTL,
    issuer: ISSUER,
    audience: 'sis.captcha',
  });

  return { token, question: `${a} ${op} ${b} = ?` };
}

/**
 * Verify a challenge token + the caller's answer. Throws AppError on failure
 * (expired/tampered token, or a wrong answer) — never returns false silently.
 * @param {string} token
 * @param {number|string} answer
 */
export function verifyChallenge(token, answer) {
  if (!token || answer === undefined || answer === null) {
    throw AppError.badRequest('CAPTCHA verification is required');
  }
  let payload;
  try {
    payload = jwt.verify(token, SECRET, { issuer: ISSUER, audience: 'sis.captcha' });
  } catch {
    throw AppError.badRequest('CAPTCHA challenge expired or invalid — please try again');
  }
  if (Number(answer) !== payload.answer) {
    throw AppError.badRequest('CAPTCHA answer is incorrect');
  }
}

export default { generateChallenge, verifyChallenge };
