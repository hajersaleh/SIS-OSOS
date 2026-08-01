/**
 * @file services/erp-posting.service.js
 * @description ERP Posting business flow (WP-2.5): the consumer that finally
 * exercises infra/erp.js's postDocument() adapter scaffolded in WP-1.2.
 * Iterates every Unposted Invoice/Receipt, posts each to the ERP adapter,
 * records an IntegrationLog row (done inside infra/erp.js itself) plus an
 * ERPPostingBatch/ERPPostingBatchLine audit trail here, and flips the
 * document's own PostingStatus/ERPReferenceNumber.
 *
 * Runs documents sequentially (not Promise.all) so a slow/erroring ERP call
 * can't stampede the connection pool and so batch line ordering matches
 * document order — posting volume per run is bounded by the Unposted backlog,
 * not a hot path.
 */

import repo from '../repositories/erp-posting.repository.js';
import financeRepo from '../repositories/finance.repository.js';
import feeStructureRepo from '../repositories/fee-structure.repository.js';
import { postDocument } from '../infra/erp.js';
import { resolvePolicy } from './system-config.service.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { AppError } from '../shared/errors.js';

const MODULE = 'ERPPosting';

function audit(ctx, action, entityType, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType,
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

/**
 * Resolve a SystemPolicy-configured GL account code and verify it's a real,
 * active row in dbo.GLAccount before it's ever written into a posting line —
 * a misconfigured policy value (typo, deactivated account) fails the batch
 * loudly instead of silently posting an account the real ERP won't recognize.
 * @param {string} policyKey
 * @param {string} fallbackCode
 * @returns {Promise<string>}
 */
async function resolveGLAccountCode(policyKey, fallbackCode) {
  const code = await resolvePolicy(policyKey, {}, fallbackCode);
  const account = await feeStructureRepo.findGLAccountByCode(code);
  if (!account || !account.IsActive) {
    throw AppError.unprocessable(`GL account '${code}' (from policy '${policyKey}') is not a registered active account — add it under Finance Administration > GL Accounts before posting.`);
  }
  return code;
}

/**
 * Build the double-entry GL distribution for an Invoice: one Credit per
 * InvoiceLine's FeeCategory.GLAccountCode (revenue — already FK-enforced
 * against dbo.GLAccount at the FeeCategory level), balanced by a single
 * Debit to the configured Accounts Receivable account for the invoice total.
 * @param {number} invoiceId
 * @param {number} amount
 * @returns {Promise<Array<{type:'Debit'|'Credit', account:string, amount:number, description:string}>>}
 */
async function buildInvoiceGlLines(invoiceId, amount) {
  const [invoiceLines, arAccount] = await Promise.all([
    financeRepo.getInvoiceLines(invoiceId),
    resolveGLAccountCode('finance.glAccountsReceivable', 'AR-1200'),
  ]);

  return [
    { type: 'Debit', account: arAccount, amount: Number(amount), description: `Accounts Receivable — Invoice ${invoiceId}` },
    ...invoiceLines.map((l) => ({
      type: 'Credit',
      account: l.GLAccountCode,
      amount: Number(l.NetAmount),
      description: l.Description,
    })),
  ];
}

/**
 * Build the double-entry GL distribution for a Receipt: Debit the configured
 * Cash/Bank account, Credit the same Accounts Receivable account an Invoice
 * debits (bug-117 close-out) — one shared Cash/Bank account across every
 * PaymentMethod for now, not a full chart-of-accounts mapping.
 * @param {number} receiptId
 * @param {number} amount
 * @returns {Promise<Array<{type:'Debit'|'Credit', account:string, amount:number, description:string}>>}
 */
async function buildReceiptGlLines(receiptId, amount) {
  const [cashAccount, arAccount] = await Promise.all([
    resolveGLAccountCode('finance.glCashBank', 'CASH-1000'),
    resolveGLAccountCode('finance.glAccountsReceivable', 'AR-1200'),
  ]);

  return [
    { type: 'Debit', account: cashAccount, amount: Number(amount), description: `Cash/Bank — Receipt ${receiptId}` },
    { type: 'Credit', account: arAccount, amount: Number(amount), description: `Accounts Receivable — Receipt ${receiptId}` },
  ];
}

/**
 * Run one ERP posting batch: post every currently-Unposted Invoice/Receipt.
 * @param {{actorId:number, actorName:string, userType:string, correlationId?:string, clientIp?:string, userAgent?:string}} ctx
 * @returns {Promise<{batchId:number, documentCount:number, successCount:number, failedCount:number, status:string, lines:Array}>}
 */
export async function runPostingBatch(ctx) {
  const documents = await repo.getUnpostedDocuments();

  const batchId = await repo.createBatch(documents.length, ctx.actorName);

  let successCount = 0;
  let failedCount = 0;
  const lines = [];

  // eslint-disable-next-line no-restricted-syntax
  for (const doc of documents) {
    const { DocumentType: documentType, DocumentId: documentId, DocumentNumber: documentNumber, Amount: amount } = doc;

    // GL-account resolution (resolveGLAccountCode) can throw if a configured
    // account is missing/inactive — caught here so ONE misconfigured document
    // fails as itself, not the whole batch (matches postDocument's own
    // never-throws-into-the-loop contract below).
    let glLines;
    let glLinesError = null;
    try {
      // eslint-disable-next-line no-await-in-loop
      glLines = documentType === 'Invoice'
        ? await buildInvoiceGlLines(documentId, amount)
        : await buildReceiptGlLines(documentId, amount);
    } catch (err) {
      glLinesError = err.message;
    }

    const result = glLinesError
      ? { ok: false, error: glLinesError }
      // eslint-disable-next-line no-await-in-loop
      : await postDocument({
          documentType,
          documentId,
          documentNumber,
          amount: Number(amount),
          glLines,
          postedByUser: ctx.actorName,
        });

    if (result.ok) {
      // eslint-disable-next-line no-await-in-loop
      await repo.markPosted(documentType, documentId, result.erpReferenceNumber, ctx.actorName);
      // eslint-disable-next-line no-await-in-loop
      await repo.addBatchLine(batchId, documentType, documentId, 'Posted', null, ctx.actorName);
      successCount += 1;
      lines.push({ documentType, documentId, documentNumber, status: 'Posted', erpReferenceNumber: result.erpReferenceNumber });
    } else {
      // eslint-disable-next-line no-await-in-loop
      await repo.markFailed(documentType, documentId, result.error, ctx.actorName);
      // eslint-disable-next-line no-await-in-loop
      await repo.addBatchLine(batchId, documentType, documentId, 'Failed', result.error, ctx.actorName);
      failedCount += 1;
      lines.push({ documentType, documentId, documentNumber, status: 'Failed', errorMessage: result.error });
    }
  }

  const status = await repo.finalizeBatch(batchId, successCount, failedCount, ctx.actorName);

  await audit(ctx, 'Approve', 'ERPPostingBatch', batchId, {
    after: { documentCount: documents.length, successCount, failedCount, status },
  });

  return { batchId, documentCount: documents.length, successCount, failedCount, status, lines };
}

/**
 * Paginated list of posting batches.
 * @param {{page:number, size:number}} filters
 */
export async function listPostingBatches({ page, size }) {
  return repo.listBatches({ page, size, offset: (page - 1) * size });
}

/**
 * Batch detail (header + lines).
 * @param {number} batchId
 */
export async function getPostingBatch(batchId) {
  const batch = await repo.getBatchWithLines(batchId);
  if (!batch) throw AppError.notFound('ERPPostingBatch', batchId);
  return batch;
}

export default { runPostingBatch, listPostingBatches, getPostingBatch };
