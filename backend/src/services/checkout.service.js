/**
 * @file services/checkout.service.js
 * @description Payment Gateway Checkout business flow (WP-2.4), built on top
 * of the WP-1.2 adapter scaffolding in infra/paymentGateway.js and the
 * PaymentTransaction/PaymentWebhookEvent tables from 26_PaymentGateway.sql
 * (Student/Invoice/Receipt linkage added in 31_PaymentCheckout.sql).
 *
 *   initiateCheckout(invoiceId, ctx) — validates the invoice is open/unpaid,
 *     asks the gateway adapter for a checkout token, records a PaymentTransaction
 *     row (Status='Initiated'), returns the token/URL to the client.
 *
 *   handleWebhook(payload, signatureHeader) — verifies the gateway's signature,
 *     then inserts a PaymentWebhookEvent row keyed by the provider's event id.
 *     PaymentWebhookEvent.ProviderEventId carries a UNIQUE constraint (26_
 *     PaymentGateway.sql): a replayed delivery throws a duplicate-key error on
 *     that insert, which is caught here and treated as an idempotent no-op —
 *     the defining correctness property of this module (a gateway is allowed,
 *     even expected, to redeliver the same event). Only on first-seen success
 *     does this call financeService.recordPayment() (imported, never modified)
 *     to create the Receipt, then stamp the transaction Success + ReceiptId.
 *
 * Dev-mode convenience: devSimulate() fabricates a successful webhook for a
 * given transaction so the flow can be exercised end-to-end with no real
 * gateway. It is gated by the same PAYMENT_MODE!=='live' check the adapter
 * uses, and simply calls handleWebhook() with a synthetic payload — no
 * parallel code path, so it exercises the exact same idempotency guard.
 */

import repo from '../repositories/checkout.repository.js';
import financeService from './finance.service.js';
import * as paymentGateway from '../infra/paymentGateway.js';
import { AppError } from '../shared/errors.js';

const OPEN_STATUSES = new Set(['Issued', 'PartiallyPaid', 'Overdue']);

function isLiveMode() {
  return (process.env.PAYMENT_MODE || 'dev').toLowerCase() === 'live';
}

function isDuplicateKeyError(err) {
  return err && typeof err === 'object' && (err.number === 2627 || err.number === 2601);
}

function systemCtx(reason) {
  return {
    actorId: null,
    actorName: `gateway-webhook:${reason}`,
    userType: 'System',
    correlationId: null,
    clientIp: null,
    userAgent: null,
  };
}

/**
 * Start a checkout session for an invoice's outstanding balance.
 * @param {number} invoiceId
 * @param {{ actorId, actorName, userType, correlationId, clientIp, userAgent }} ctx
 */
export async function initiateCheckout(invoiceId, ctx) {
  const invoice = await repo.findInvoiceForCheckout(invoiceId);
  if (!invoice) throw AppError.notFound('Invoice', invoiceId);
  if (!OPEN_STATUSES.has(invoice.Status)) {
    throw AppError.conflict(`Invoice ${invoice.InvoiceNumber} is ${invoice.Status} and is not open for payment`);
  }

  // Self-service scoping: students may only pay their own invoices; staff may
  // pay on behalf of any student (cashier-assisted online payment). Reuses
  // the exact scoping rule already proven by /finance/payments — imported,
  // never modified.
  const studentId = await financeService.resolveStudentIdForCtx(ctx, invoice.StudentId);

  const outstanding = Math.round((Number(invoice.TotalAmount) - Number(invoice.PaidAmount)) * 100) / 100;
  if (outstanding <= 0) {
    throw AppError.conflict(`Invoice ${invoice.InvoiceNumber} has no outstanding balance`);
  }

  const currency = process.env.PAYMENT_CURRENCY || 'USD';

  const { checkoutToken, checkoutUrl } = await paymentGateway.createCheckout({
    amount: outstanding,
    currency,
    reference: invoice.InvoiceNumber,
  });

  const paymentTransactionId = await repo.createPaymentTransaction(
    {
      status: 'Initiated',
      provider: isLiveMode() ? 'live' : 'dev',
      checkoutToken,
      amount: outstanding,
      currency,
      studentId,
      invoiceId,
    },
    ctx.actorName
  );

  return {
    paymentTransactionId,
    checkoutToken,
    checkoutUrl,
    amount: outstanding,
    currency,
    devMode: !isLiveMode(),
  };
}

/**
 * Process an inbound gateway webhook. Idempotent by ProviderEventId.
 * @param {{ providerEventId: string, transactionId: number, status: string }} payload
 * @param {string} signatureHeader
 */
export async function handleWebhook(payload, signatureHeader) {
  const rawBody = JSON.stringify(payload ?? {});
  const validSignature = await paymentGateway.verifyWebhookSignature(rawBody, signatureHeader);
  if (!validSignature) {
    throw AppError.forbidden('Invalid webhook signature');
  }

  const { providerEventId, transactionId, status } = payload ?? {};
  if (!providerEventId || !transactionId) {
    throw AppError.badRequest('Webhook payload requires providerEventId and transactionId');
  }

  // Idempotency guard: first insert wins. A replay of the same providerEventId
  // trips the UNIQUE constraint and is treated as a successful no-op.
  let webhookEventId;
  try {
    webhookEventId = await repo.insertWebhookEvent(
      { providerEventId, paymentTransactionId: transactionId, payload: rawBody },
      'gateway-webhook'
    );
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return { ok: true, duplicate: true, processed: false };
    }
    throw err;
  }

  const txn = await repo.findTransactionById(transactionId);
  if (!txn) throw AppError.notFound('PaymentTransaction', transactionId);

  // Belt-and-braces: even if a second event id somehow points at an
  // already-settled transaction, never re-run recordPayment.
  if (txn.Status === 'Success') {
    await repo.markWebhookProcessed(webhookEventId);
    return { ok: true, duplicate: true, processed: false };
  }

  if (status !== 'Success') {
    await repo.updateTransactionStatus(transactionId, { status: 'Failed' }, 'gateway-webhook');
    await repo.markWebhookProcessed(webhookEventId);
    return { ok: true, duplicate: false, processed: true, success: false };
  }

  const result = await financeService.recordPayment(
    {
      studentId: txn.StudentId,
      invoiceId: txn.InvoiceId,
      paymentMethod: 'Gateway',
      amount: Number(txn.Amount),
      gatewayReference: providerEventId,
    },
    systemCtx(providerEventId)
  );

  await repo.updateTransactionStatus(
    transactionId,
    { status: 'Success', receiptId: result.receiptId, providerReference: providerEventId },
    'gateway-webhook'
  );
  await repo.markWebhookProcessed(webhookEventId);

  return { ok: true, duplicate: false, processed: true, success: true, receiptId: result.receiptId };
}

/**
 * DEV-ONLY: fabricate a successful webhook delivery for a given transaction so
 * the checkout flow can be verified/demoed with no real gateway. Disabled when
 * PAYMENT_MODE=live.
 * @param {number} transactionId
 */
export async function devSimulate(transactionId) {
  if (isLiveMode()) {
    throw AppError.forbidden('Dev payment simulation is disabled while PAYMENT_MODE=live');
  }
  const txn = await repo.findTransactionById(transactionId);
  if (!txn) throw AppError.notFound('PaymentTransaction', transactionId);

  const payload = {
    providerEventId: `dev-sim-${transactionId}-${Date.now()}`,
    transactionId,
    status: 'Success',
  };
  return handleWebhook(payload, 'dev-mode-trusted');
}

export default { initiateCheckout, handleWebhook, devSimulate };
