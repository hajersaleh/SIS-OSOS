/**
 * @file repositories/checkout.repository.js
 * @description Data access for the Payment Gateway Checkout flow (WP-2.4):
 * reads the invoice being paid, and creates/updates dbo.PaymentTransaction /
 * dbo.PaymentWebhookEvent (both scaffolded in 26_PaymentGateway.sql, linked to
 * Student/Invoice/Receipt in 31_PaymentCheckout.sql). Kept separate from
 * repositories/finance.repository.js (which is owned by another in-flight
 * work package this wave) — this module only ever reads Invoice/Student and
 * writes to the two Payment* tables it owns outright.
 */

import { query, sql } from '../infra/db.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  dec: (v) => ({ type: sql.Decimal(18, 2), value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv20 = P.str(20);
const nv50 = P.str(50);
const nv100 = P.str(100);
const nv10 = P.str(10);
const nv200 = P.str(200);

/** Minimal invoice projection needed to validate + price a checkout. */
export async function findInvoiceForCheckout(invoiceId) {
  const r = await query(
    `SELECT InvoiceId, InvoiceNumber, StudentId, Status, TotalAmount, PaidAmount
       FROM dbo.Invoice
      WHERE InvoiceId = @id`,
    { id: P.int(invoiceId) }
  );
  return r.recordset[0] ?? null;
}

/** Create a new PaymentTransaction row for an initiated checkout. */
export async function createPaymentTransaction(
  { status, provider, checkoutToken, amount, currency, studentId, invoiceId },
  actor
) {
  const r = await query(
    `INSERT INTO dbo.PaymentTransaction
        (Status, Provider, CheckoutToken, Amount, Currency, StudentId, InvoiceId, CreatedBy)
     OUTPUT INSERTED.PaymentTransactionId
     VALUES (@status, @provider, @checkoutToken, @amount, @currency, @studentId, @invoiceId, @actor)`,
    {
      status: nv20(status),
      provider: nv50(provider),
      checkoutToken: nv100(checkoutToken),
      amount: P.dec(amount),
      currency: nv10(currency),
      studentId: P.int(studentId),
      invoiceId: P.int(invoiceId),
      actor: nv100(actor),
    }
  );
  return r.recordset[0].PaymentTransactionId;
}

export async function findTransactionById(id) {
  const r = await query(
    `SELECT PaymentTransactionId, Status, Provider, ProviderReference, CheckoutToken,
            Amount, Currency, StudentId, InvoiceId, ReceiptId
       FROM dbo.PaymentTransaction
      WHERE PaymentTransactionId = @id`,
    { id: P.int(id) }
  );
  return r.recordset[0] ?? null;
}

/** Update a transaction's terminal state after a webhook is processed. */
export async function updateTransactionStatus(id, { status, receiptId, providerReference }, actor) {
  await query(
    `UPDATE dbo.PaymentTransaction
        SET Status = @status,
            ReceiptId = COALESCE(@receiptId, ReceiptId),
            ProviderReference = COALESCE(@providerReference, ProviderReference),
            ModifiedBy = @actor,
            ModifiedDate = GETUTCDATE()
      WHERE PaymentTransactionId = @id`,
    {
      id: P.int(id),
      status: nv20(status),
      receiptId: P.int(receiptId ?? null),
      providerReference: nv200(providerReference ?? null),
      actor: nv100(actor),
    }
  );
}

/**
 * Insert the inbound webhook ledger row. ProviderEventId carries a UNIQUE
 * constraint (26_PaymentGateway.sql) — a replayed delivery throws an mssql
 * duplicate-key error (number 2627/2601) which the service layer catches and
 * treats as an idempotent no-op, per the ledger's documented purpose.
 */
export async function insertWebhookEvent({ providerEventId, paymentTransactionId, payload }, actor) {
  const r = await query(
    `INSERT INTO dbo.PaymentWebhookEvent (ProviderEventId, PaymentTransactionId, Payload, CreatedBy)
     OUTPUT INSERTED.PaymentWebhookEventId
     VALUES (@providerEventId, @paymentTransactionId, @payload, @actor)`,
    {
      providerEventId: nv200(providerEventId),
      paymentTransactionId: P.int(paymentTransactionId),
      payload: { type: sql.NVarChar(sql.MAX), value: payload ?? null },
      actor: nv100(actor),
    }
  );
  return r.recordset[0].PaymentWebhookEventId;
}

export async function markWebhookProcessed(paymentWebhookEventId) {
  await query(
    `UPDATE dbo.PaymentWebhookEvent SET ProcessedDate = GETUTCDATE() WHERE PaymentWebhookEventId = @id`,
    { id: P.int(paymentWebhookEventId) }
  );
}

export default {
  findInvoiceForCheckout,
  createPaymentTransaction,
  findTransactionById,
  updateTransactionStatus,
  insertWebhookEvent,
  markWebhookProcessed,
};
