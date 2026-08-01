/**
 * @file infra/sso.js
 * @description Inbound SSO identity adapter behind a common interface,
 * selected by environment:
 *
 *   SSO_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real Identity Provider: it verifies a signed
 * dev-only assertion token (HS256, its own secret derived from JWT_SECRET so
 * it can never be confused with a real access/refresh token) instead of a
 * SAML response or an OIDC id_token, and records every attempt via
 * infra/integrationLog.js regardless of outcome. This file is scaffolding
 * only (mirrors WP-1.2's ERP/Payment adapters): it proves the adapter shape
 * end-to-end — mapping an external identity to a local AppUser and handing
 * back to auth.service.js, which issues the SIS's own session exactly as a
 * password login would. mintDevAssertion() is a dev-only test helper for
 * exercising the exchange without a real IdP; it is never reachable via any
 * route.
 *
 * ---------------------------------------------------------------------------
 * What SSO_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real IdP integration (SAML2 via e.g. `samlify`/`passport-saml`, or
 *     OIDC via `openid-client`), lazy-imported exactly like nodemailer in
 *     infra/delivery.js, so 'dev' deployments never need the dependency.
 *   - Connection/trust details via env vars (SSO_IDP_METADATA_URL/
 *     SSO_IDP_ISSUER/SSO_SP_ENTITY_ID for SAML, or SSO_OIDC_ISSUER/
 *     SSO_OIDC_CLIENT_ID/SSO_OIDC_CLIENT_SECRET for OIDC) — never hardcoded.
 *   - exchangeAssertion(): verify the real SAML signature (against the IdP's
 *     published certificate) or OIDC id_token signature/nonce/audience, then
 *     extract the institution's chosen NameID/claim as the local-account
 *     lookup key (see resolveLocalIdentity below — same lookup either way).
 *   - Just-in-time provisioning policy: whether an unrecognized but validly
 *     signed external identity may auto-create a local AppUser (and with
 *     which default role) or must always be rejected until an administrator
 *     links the account — left as a REJECT in dev mode; a live rollout must
 *     make this an explicit institutional decision, not a default.
 * ---------------------------------------------------------------------------
 */

import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { logIntegration } from './integrationLog.js';

const DEV_ISSUER = 'sis.sso.dev-idp';
const DEV_AUDIENCE = 'sis.sso.dev-sp';

/** Derive a secret for the dev assertion signer/verifier from JWT_SECRET — never reused verbatim, never valid against the real access/refresh checks. */
function devSecret() {
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error('JWT_SECRET must be set in the environment');
  return createHash('sha256').update(`${base}:sso-dev-idp`).digest('hex');
}

/**
 * Dev-only test helper: mint an assertion as if a real external IdP had
 * signed and returned it. Never called from a route — only from test/seed
 * tooling exercising the exchange path end-to-end.
 * @param {{ email: string, externalSubject?: string }} claims
 * @returns {string}
 */
export function mintDevAssertion({ email, externalSubject }) {
  return jwt.sign(
    { email, sub: externalSubject ?? email },
    devSecret(),
    { expiresIn: '5m', issuer: DEV_ISSUER, audience: DEV_AUDIENCE }
  );
}

/**
 * @typedef {{ ok: true, email: string, externalSubject: string } | { ok: false, error: string }} SsoExchangeResult
 */

/**
 * Exchange an external identity assertion for the claims needed to resolve a
 * local AppUser. Never issues a session itself — auth.service.js owns
 * turning the resolved local user into a real access/refresh pair, exactly
 * like a password login.
 * @param {string} assertion
 * @returns {Promise<SsoExchangeResult>}
 */
export async function exchangeAssertion(assertion) {
  const mode = (process.env.SSO_MODE || 'dev').toLowerCase();
  const endpoint = mode === 'live' ? 'live://sso/exchange' : 'dev://sso/exchange';

  if (mode === 'live') {
    // Real SAML/OIDC verification lands with a future work package. See the
    // doc comment above for the exact shape.
    await logIntegration({
      systemCode: 'SSO', direction: 'Inbound', endpoint,
      status: 'Failed', errorMessage: 'SSO_MODE=live is not implemented yet (scaffolding only)',
    });
    throw new Error('SSO_MODE=live is not implemented yet (scaffolding only)');
  }

  try {
    const claims = jwt.verify(assertion, devSecret(), { issuer: DEV_ISSUER, audience: DEV_AUDIENCE });
    await logIntegration({
      systemCode: 'SSO', direction: 'Inbound', endpoint,
      externalRefNo: claims.sub,
      requestPayload: { sub: claims.sub },
      responsePayload: { email: claims.email },
      status: 'Success',
    });
    return { ok: true, email: claims.email, externalSubject: claims.sub };
  } catch (err) {
    await logIntegration({
      systemCode: 'SSO', direction: 'Inbound', endpoint,
      status: 'Failed', errorMessage: err.message,
    });
    return { ok: false, error: 'Invalid or expired SSO assertion' };
  }
}

export default { exchangeAssertion, mintDevAssertion };
