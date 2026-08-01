/**
 * @file services/discount.service.js
 * @description Organization + Discounts business logic (WP-2.1): Organization
 * (corporate/agency partner) CRUD, Discount catalogue CRUD, Organization ↔
 * Discount agreements, and per-student discount grant/approve/reject.
 *
 * On module load this registers `financeHooks.discountResolver`
 * (finance.hooks.js, WP-2.0) so finance.service.js's billForEnrollment()
 * picks up discounts without ever being edited again. The route file
 * (discount.routes.js) imports this module at the top so the registration
 * runs at server boot (Express route files are imported eagerly).
 */

import repo from '../repositories/discount.repository.js';
import studentRepo from '../repositories/student.repository.js';
import { financeHooks } from './finance.hooks.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { notify } from '../engine/notification/notification.engine.js';
import { startWorkflow, syncDecision, onEntityDecided } from '../shared/workflow-link.js';

const MODULE = 'Discounts';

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

/** Round to 2 decimals the same way finance.service.js does everywhere. */
function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/**
 * A PERCENTAGE discount's Value must be a 0-100 percentage — a FIXED_AMOUNT
 * discount's Value is an unbounded currency amount. The schema layer can't
 * tell them apart (it only sees discountTypeId), so this check runs here
 * once the DiscountTypeId's lookup code has actually been resolved.
 */
async function assertValidValue(discountTypeId, value) {
  if (discountTypeId == null) return;
  const lv = await repo.findLookupValueById(discountTypeId);
  if (lv?.LookupCode === 'PERCENTAGE' && (value < 0 || value > 100)) {
    throw AppError.badRequest('value must be between 0 and 100 for a Percentage discount');
  }
}

/**
 * Compute a single StudentDiscount grant's monetary value against the gross
 * amount being billed, capped at MaxAmountPerTerm when set.
 */
function computeDiscountAmount(grant, grossAmount) {
  const raw =
    grant.DiscountTypeCode === 'PERCENTAGE'
      ? grossAmount * (Number(grant.SnapshotValue) / 100)
      : Number(grant.SnapshotValue);
  const capped = grant.MaxAmountPerTerm != null ? Math.min(raw, Number(grant.MaxAmountPerTerm)) : raw;
  return round2(Math.max(0, Math.min(capped, grossAmount)));
}

/* ------------------------------ Organization ------------------------------ */

export async function listOrganizations(filters) {
  return repo.listOrganizations(filters);
}

export async function getOrganization(organizationId) {
  const o = await repo.findOrganizationById(organizationId);
  if (!o) throw AppError.notFound('Organization', organizationId);
  return o;
}

export async function createOrganization(dto, ctx) {
  const existing = await repo.findOrganizationByCode(dto.code);
  if (existing) throw AppError.conflict(`Organization code '${dto.code}' is already in use`);
  const created = await repo.createOrganization({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'Organization', created.OrganizationId, { after: dto });
  return created;
}

export async function updateOrganization(organizationId, dto, ctx) {
  const before = await getOrganization(organizationId);
  const updated = await repo.updateOrganization(organizationId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'Organization', organizationId, { before, after: dto });
  return updated;
}

/* ------------------------------ Discount catalogue ------------------------------ */

export async function listDiscounts(filters) {
  return repo.listDiscounts(filters);
}

export async function getDiscount(discountId) {
  const d = await repo.findDiscountById(discountId);
  if (!d) throw AppError.notFound('Discount', discountId);
  return d;
}

export async function createDiscount(dto, ctx) {
  const existing = await repo.findDiscountByCode(dto.code);
  if (existing) throw AppError.conflict(`Discount code '${dto.code}' is already in use`);
  await assertValidValue(dto.discountTypeId, dto.value);
  const created = await repo.createDiscount({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'Discount', created.DiscountId, { after: dto });
  return created;
}

export async function updateDiscount(discountId, dto, ctx) {
  const before = await getDiscount(discountId);
  await assertValidValue(dto.discountTypeId, dto.value);
  const updated = await repo.updateDiscount(discountId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'Discount', discountId, { before, after: dto });
  return updated;
}

/* ------------------------------ OrganizationDiscountAgreement ------------------------------ */

export async function createAgreement(dto, ctx) {
  await getOrganization(dto.organizationId);
  await getDiscount(dto.discountId);
  const existing = await repo.findAgreement(dto.organizationId, dto.discountId);
  if (existing) throw AppError.conflict('This Organization already has an active agreement for this Discount');

  const agreementId = await repo.createAgreement({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'OrganizationDiscountAgreement', agreementId, { after: dto });
  return { organizationDiscountAgreementId: agreementId, ...dto };
}

export async function listAgreementsForOrganization(organizationId) {
  await getOrganization(organizationId);
  return repo.listAgreementsForOrganization(organizationId);
}

/* ------------------------------ StudentDiscount grant/approve/reject ------------------------------ */

/**
 * Grant a discount to a student for a term. Snapshots the Discount's current
 * Value so later catalogue edits never retroactively change this grant
 * (mirrors Scholarship's AwardedAmount snapshot pattern).
 */
export async function grantStudentDiscount(dto, ctx) {
  const discount = await getDiscount(dto.discountId);
  if (!discount.IsActive) throw AppError.conflict('This discount is inactive and cannot be granted');

  const existing = await repo.findExistingStudentDiscount(dto.studentId, dto.discountId, dto.semesterId);
  if (existing) {
    throw AppError.conflict(`This student already has a grant for this discount in this term (status ${existing.Status})`);
  }
  if (discount.RequiresProofDocument && !dto.proofDocumentId) {
    throw AppError.badRequest('This discount requires a proof document');
  }

  const created = await repo.grantStudentDiscount({
    ...dto,
    snapshotValue: discount.Value,
    createdBy: ctx.actorName,
  });

  await audit(ctx, 'Create', 'StudentDiscount', created.StudentDiscountId, { after: dto });

  // Discounts without RequiresApproval are auto-approved at grant time and
  // therefore never enter the approval workflow — there is no decision to make.
  if (!discount.RequiresApproval) {
    return approveStudentDiscount(created.StudentDiscountId, ctx, { skipStatusCheck: true });
  }

  // Approval-bearing grants are decided in the Workflow Engine (WF-FIN-DISC).
  const instanceId = await startWorkflow('WF-FIN-DISC', 'StudentDiscount', created.StudentDiscountId, {
    initiatedByUserId: ctx.actorId ?? null,
    context: { studentId: dto.studentId, discountId: dto.discountId, semesterId: dto.semesterId },
  });
  if (instanceId) {
    await repo.setStudentDiscountWorkflowInstance(created.StudentDiscountId, instanceId, ctx.actorName);
  }
  return repo.findStudentDiscountById(created.StudentDiscountId);
}

export async function approveStudentDiscount(studentDiscountId, ctx, opts = {}) {
  const grant = await repo.findStudentDiscountById(studentDiscountId);
  if (!grant) throw AppError.notFound('StudentDiscount', studentDiscountId);
  if (!opts.skipStatusCheck && grant.Status !== 'Requested') {
    throw AppError.conflict(`Only a 'Requested' grant can be approved (current status: ${grant.Status})`);
  }

  const updated = await repo.updateStudentDiscountStatus(studentDiscountId, 'Approved', ctx.actorName);
  await audit(ctx, 'Approve', 'StudentDiscount', studentDiscountId, {
    before: { status: grant.Status },
    after: { status: 'Approved' },
  });

  // opts.skipStatusCheck marks the auto-approve-at-grant path, which has no
  // instance to close; a real approval decision syncs the mirrored instance.
  if (!opts.skipStatusCheck) {
    await syncDecision(grant.WorkflowInstanceId, 'Approve', { userId: ctx.actorId, by: ctx.actorName });
  }

  const contact = await studentRepo.findById(grant.StudentId);
  await notify('DISCOUNT_APPROVED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { DiscountName: grant.DiscountName },
    entityType: 'StudentDiscount',
    entityId: studentDiscountId,
  });

  return updated;
}

export async function rejectStudentDiscount(studentDiscountId, reason, ctx) {
  const grant = await repo.findStudentDiscountById(studentDiscountId);
  if (!grant) throw AppError.notFound('StudentDiscount', studentDiscountId);
  if (grant.Status !== 'Requested') {
    throw AppError.conflict(`Only a 'Requested' grant can be rejected (current status: ${grant.Status})`);
  }

  const updated = await repo.updateStudentDiscountStatus(studentDiscountId, 'Rejected', ctx.actorName);
  await audit(ctx, 'Reject', 'StudentDiscount', studentDiscountId, {
    before: { status: grant.Status },
    after: { status: 'Rejected', reason },
  });

  await syncDecision(grant.WorkflowInstanceId, 'Reject', { userId: ctx.actorId, by: ctx.actorName, reason });

  const contact = await studentRepo.findById(grant.StudentId);
  await notify('DISCOUNT_REJECTED', {
    recipients: contact ? [{ userId: contact.UserId, email: contact.Email, phone: contact.Phone }] : [],
    data: { DiscountName: grant.DiscountName, Reason: reason ?? null },
    entityType: 'StudentDiscount',
    entityId: studentDiscountId,
  });

  return updated;
}

/**
 * Revoke an already-approved discount. Forward-only: never rewrites invoice
 * lines already issued under the discount — future billing passes simply
 * stop finding this grant via findApprovedDiscountsForBilling().
 */
export async function revokeStudentDiscount(studentDiscountId, ctx) {
  const grant = await repo.findStudentDiscountById(studentDiscountId);
  if (!grant) throw AppError.notFound('StudentDiscount', studentDiscountId);
  if (grant.Status !== 'Approved') {
    throw AppError.conflict(`Only an 'Approved' grant can be revoked (current status: ${grant.Status})`);
  }

  const updated = await repo.updateStudentDiscountStatus(studentDiscountId, 'Revoked', ctx.actorName);
  await audit(ctx, 'Update', 'StudentDiscount', studentDiscountId, {
    before: { status: grant.Status },
    after: { status: 'Revoked' },
  });
  return updated;
}

export async function getStudentDiscounts(studentId) {
  return repo.getStudentDiscounts(studentId);
}

/* ------------------------------ finance.hooks.js resolver ------------------------------ */

/**
 * Resolve the discount to apply to a single billing pass. Sums every
 * stackable grant that matches; otherwise picks the single largest
 * (non-stackable) grant. Never throws — billForEnrollment treats this as
 * best-effort and any resolver error must not block registration/billing.
 *
 * @param {{ studentId: number, feeCategoryId: number, semesterId: number, grossAmount: number }} ctx
 * @returns {Promise<{ discountAmount: number, studentDiscountId: number|null }>}
 */
export async function resolveDiscount({ studentId, feeCategoryId, semesterId, grossAmount }) {
  try {
    const grants = await repo.findApprovedDiscountsForBilling(studentId, semesterId, feeCategoryId);
    if (!grants.length) return { discountAmount: 0, studentDiscountId: null };

    const stackable = grants.filter((g) => g.IsStackable);
    if (stackable.length) {
      let total = 0;
      for (const g of stackable) {
        total = round2(total + computeDiscountAmount(g, grossAmount));
      }
      total = Math.min(total, grossAmount);
      // Reference grant for the line item is the largest stackable contributor.
      const largest = stackable.reduce((best, g) =>
        computeDiscountAmount(g, grossAmount) > computeDiscountAmount(best, grossAmount) ? g : best
      );
      return { discountAmount: total, studentDiscountId: largest.StudentDiscountId };
    }

    const largest = grants.reduce((best, g) =>
      computeDiscountAmount(g, grossAmount) > computeDiscountAmount(best, grossAmount) ? g : best
    );
    return { discountAmount: computeDiscountAmount(largest, grossAmount), studentDiscountId: largest.StudentDiscountId };
  } catch (err) {
    // billForEnrollment does not wrap this call — a resolver failure must
    // never block registration/billing campus-wide. Log and no-op instead.
    // eslint-disable-next-line no-console
    console.error('[discountResolver] failed to resolve discount, billing without one:', err.message);
    return { discountAmount: 0, studentDiscountId: null };
  }
}

// Register the extension point at module load. finance.service.js checks
// financeHooks.discountResolver on every billForEnrollment() call — until
// this module is imported (discount.routes.js does so at the top), the hook
// stays null and billing behaves exactly as before this package existed.
financeHooks.discountResolver = resolveDiscount;

export default {
  listOrganizations,
  getOrganization,
  createOrganization,
  updateOrganization,
  listDiscounts,
  getDiscount,
  createDiscount,
  updateDiscount,
  createAgreement,
  listAgreementsForOrganization,
  grantStudentDiscount,
  approveStudentDiscount,
  rejectStudentDiscount,
  revokeStudentDiscount,
  getStudentDiscounts,
  resolveDiscount,
};

/* Engine -> module: decision taken from the /admin/workflows inbox. Idempotent —
 * the module path syncs the instance, which re-enters here after the status
 * has already moved off 'Requested'. */
onEntityDecided('StudentDiscount', async ({ entityId, status }) => {
  const grant = await repo.findStudentDiscountById(entityId);
  if (!grant || grant.Status !== 'Requested') return;

  const ctx = { actorId: null, actorName: 'workflow-engine', correlationId: null };
  if (status === 'Approved') {
    await approveStudentDiscount(entityId, ctx);
  } else if (status === 'Rejected' || status === 'Cancelled') {
    await rejectStudentDiscount(entityId, `Workflow ${status.toLowerCase()}`, ctx);
  }
});
