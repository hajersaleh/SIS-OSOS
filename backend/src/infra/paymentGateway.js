/**
 * @file infra/paymentGateway.js
 * @description Outbound payment gateway adapter behind a common interface,
 * selected by environment:
 *
 *   PAYMENT_MODE = 'live' | 'dev'   (default 'dev')
 *
 * 'dev' mode never talks to a real provider: it synthesizes plausible
 * responses, records every attempt via infra/integrationLog.js, and returns
 * data shaped exactly like a real integration would — safe for local work
 * with no provider credentials. This file is scaffolding only (WP-1.2): it
 * proves the adapter shape end-to-end. The full checkout/webhook business
 * flow (routes, service layer, Receipt linkage, dev-mode "simulate payment"
 * UI) is built by a later work package on top of this.
 *
 * ---------------------------------------------------------------------------
 * What PAYMENT_MODE=live would require (not implemented here — documents the
 * future swap-in path only):
 *   - A real provider SDK (e.g. Stripe, PayTabs, Telr, HyperPay — TBD by the
 *     institution's chosen gateway), lazy-imported exactly like nodemailer in
 *     infra/delivery.js, so 'dev' deployments never need the dependency
 *     installed.
 *   - Provider credentials via env vars (e.g. PAYMENT_API_KEY, PAYMENT_SECRET,
 *     PAYMENT_WEBHOOK_SECRET) — never hardcoded, never logged.
 *   - createCheckout(): call the provider's hosted-checkout/session-create API,
 *     return the provider's real checkoutUrl instead of null, and persist the
 *     provider's session/order id as PaymentTransaction.ProviderReference.
 *   - verifyWebhookSignature(): real HMAC (or provider-specific) signature
 *     verification against the raw request body using PAYMENT_WEBHOOK_SECRET —
 *     constant-time comparison, reject on any mismatch. This is a security
 *     control; it must not be approximated.
 *   - refund(): call the provider's refund/void API with proper idempotency
 *     keys, and reconcile partial vs. full refunds against PaymentTransaction.Amount.
 *   - Retry/backoff and dead-letter handling for transient provider failures,
 *     feeding IntegrationLog's Status='Retried'/'DeadLetter' states (columns
 *     already exist; not exercised by dev mode).
 * ---------------------------------------------------------------------------
 */

import crypto from 'node:crypto';
import { logIntegration } from './integrationLog.js';

/**
 * @typedef {{ checkoutToken: string, checkoutUrl: string|null }} CheckoutResult
 */

/**
 * Start a checkout for a given amount, returning a token the client can use
 * to complete (or, in dev mode, simulate) payment.
 * @param {{ amount: number, currency: string, reference: string, returnUrl?: string }} params
 * @returns {Promise<CheckoutResult>}
 */
export async function createCheckout({ amount, currency, reference, returnUrl }) {
  const mode = (process.env.PAYMENT_MODE || 'dev').toLowerCase();

  if (mode === 'live') {
    // Real provider SDK lazy-import + hosted-checkout call lands with a
    // future work package. See the doc comment above for the exact shape.
    throw new Error('PAYMENT_MODE=live is not implemented yet (WP-1.2 scaffolding only)');
  }

  // dev adapter: synthesize a checkout token, log the attempt, no real URL.
  const checkoutToken = crypto.randomUUID();

  await logIntegration({
    systemCode: 'PAYMENT',
    direction: 'Outbound',
    endpoint: 'dev://payment/createCheckout',
    externalRefNo: checkoutToken,
    requestPayload: { amount, currency, reference, returnUrl },
    responsePayload: { checkoutToken },
    status: 'Success',
  });

  // eslint-disable-next-line no-console
  console.log(
    `[paymentGateway:dev] createCheckout token=${checkoutToken} amount=${amount} ${currency} reference=${reference}`
  );

  return { checkoutToken, checkoutUrl: null };
}

/**
 * Verify an inbound webhook's signature before trusting its payload.
 * @param {string} rawBody - the raw (unparsed) request body.
 * @param {string} signatureHeader - the provider's signature header value.
 * @returns {Promise<boolean>}
 */
export async function verifyWebhookSignature(rawBody, signatureHeader) {
  const mode = (process.env.PAYMENT_MODE || 'dev').toLowerCase();

  if (mode === 'live') {
    // TODO(live mode): real HMAC (or provider-specific) signature verification
    // against `rawBody` using PAYMENT_WEBHOOK_SECRET, constant-time compare.
    // Do not approximate this with a fake check — it is a security control.
    // Lazy-import the provider SDK here, mirroring infra/delivery.js's
    // nodemailer pattern, only when PAYMENT_MODE=live.
    throw new Error('PAYMENT_MODE=live webhook verification is not implemented yet (WP-1.2 scaffolding only)');
  }

  // dev adapter: no real provider, no real signature — always trust.
  return true;
}

/**
 * Refund a previously captured payment.
 * @param {{ providerReference: string, amount: number }} params
 * @returns {Promise<{ ok: true, refundReference: string } | { ok: false, error: string }>}
 */
export async function refund({ providerReference, amount }) {
  const mode = (process.env.PAYMENT_MODE || 'dev').toLowerCase();

  if (mode === 'live') {
    throw new Error('PAYMENT_MODE=live refund is not implemented yet (WP-1.2 scaffolding only)');
  }

  // dev adapter: synthesize a successful refund and log it.
  const refundReference = `REFUND-DEV-${crypto.randomUUID()}`;

  await logIntegration({
    systemCode: 'PAYMENT',
    direction: 'Outbound',
    endpoint: 'dev://payment/refund',
    externalRefNo: providerReference,
    requestPayload: { providerReference, amount },
    responsePayload: { refundReference },
    status: 'Success',
  });

  // eslint-disable-next-line no-console
  console.log(`[paymentGateway:dev] refund providerReference=${providerReference} amount=${amount} -> ${refundReference}`);

  return { ok: true, refundReference };
}

export default { createCheckout, verifyWebhookSignature, refund };
