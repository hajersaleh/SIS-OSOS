/**
 * @file services/fee-structure.service.js
 * @description Fee Structure / Category Admin CRUD business logic (WP-2.6).
 *
 * Publish/version workflow: a FeeStructure is created as Draft (IsActive=0)
 * and only becomes the billing-resolvable structure for its scope
 * (Program+AcademicYear+Campus+StudentCategory) once explicitly activated
 * (FEE_STRUCTURE:APPROVE required). Activating a new version archives
 * whichever structure was previously active for that same scope — but never
 * touches dbo.Batch.FeeStructureId on rows already bound to the archived
 * structure, since that FK stores a specific FeeStructureId by value.
 * Existing batches keep billing against the exact structure they were
 * admitted under (grandfathering), which is guaranteed purely by the FK
 * shape — no extra bookkeeping is needed here to preserve it.
 *
 * finance.repository.js's findFeeStructureForStudent()/getFeeItem() (READ-
 * ONLY, never touched by this file) keep working unmodified: they filter on
 * IsActive = 1, and the DB-level filtered unique index added in
 * 34_FeeStructureVersioning.sql (UQ_FeeStructure_ActiveScope) guarantees at
 * most one row can ever be IsActive = 1 for a given scope, so those queries
 * never see more than one candidate row — exactly the invariant they were
 * written against before this package existed.
 */

import repo from '../repositories/fee-structure.repository.js';
import { transaction } from '../infra/db.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';

const MODULE = 'FeeStructure';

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

/* ========================================================================= */
/* FeeCategory                                                               */
/* ========================================================================= */

export async function listFeeCategories(filters) {
  return repo.listFeeCategories(filters);
}

export async function getFeeCategory(feeCategoryId) {
  const c = await repo.findFeeCategoryById(feeCategoryId);
  if (!c) throw AppError.notFound('FeeCategory', feeCategoryId);
  return c;
}

export async function createFeeCategory(dto, ctx) {
  const existing = await repo.findFeeCategoryByCode(dto.feeCategoryCode);
  if (existing) throw AppError.conflict(`Fee category code '${dto.feeCategoryCode}' is already in use`);
  const created = await repo.createFeeCategory({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'FeeCategory', created.FeeCategoryId, { after: dto });
  return created;
}

export async function updateFeeCategory(feeCategoryId, dto, ctx) {
  const before = await getFeeCategory(feeCategoryId);
  const updated = await repo.updateFeeCategory(feeCategoryId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'FeeCategory', feeCategoryId, { before, after: dto });
  return updated;
}

export async function deleteFeeCategory(feeCategoryId, ctx) {
  const before = await getFeeCategory(feeCategoryId);
  const inUse = await repo.isFeeCategoryInUse(feeCategoryId);
  if (inUse) {
    throw AppError.conflict('This fee category is used by one or more active fee structure items and cannot be deactivated');
  }
  const updated = await repo.deactivateFeeCategory(feeCategoryId, ctx.actorName);
  await audit(ctx, 'Delete', 'FeeCategory', feeCategoryId, { before, after: { isActive: false } });
  return updated;
}

/* ========================================================================= */
/* FeeStructure                                                              */
/* ========================================================================= */

export async function listFeeStructures(filters) {
  return repo.listFeeStructures(filters);
}

export async function getFeeStructure(feeStructureId) {
  const s = await repo.findFeeStructureById(feeStructureId);
  if (!s) throw AppError.notFound('FeeStructure', feeStructureId);
  return s;
}

/**
 * Create a new Draft FeeStructure. If a structure already exists for this
 * exact scope, this is a NEW VERSION of it (Version = prior max + 1) — it
 * does not touch the existing active/published one until someone explicitly
 * activates this new draft.
 */
export async function createFeeStructure(dto, ctx) {
  if (dto.structureCode) {
    const existingCode = await repo.findFeeStructureByCode(dto.structureCode);
    if (existingCode) throw AppError.conflict(`Structure code '${dto.structureCode}' is already in use`);
  }

  const studentCategory = dto.studentCategory ?? 'Domestic';
  const maxVersion = await repo.getMaxVersionForScope(dto.programId, dto.academicYearId, dto.campusId, studentCategory);
  const version = maxVersion + 1;
  const structureCode = dto.structureCode ?? `FS-${dto.programId}-${dto.academicYearId}-${dto.campusId}-${studentCategory}-V${version}`;

  const created = await repo.createFeeStructure({
    ...dto,
    structureCode,
    studentCategory,
    version,
    createdBy: ctx.actorName,
  });
  await audit(ctx, 'Create', 'FeeStructure', created.FeeStructureId, { after: { ...dto, structureCode, version } });
  return created;
}

export async function updateFeeStructure(feeStructureId, dto, ctx) {
  const before = await getFeeStructure(feeStructureId);
  if (before.Status === 'Published') {
    throw AppError.conflict('A Published fee structure cannot be edited — create a new version instead');
  }
  if (dto.structureCode && dto.structureCode !== before.StructureCode) {
    const existingCode = await repo.findFeeStructureByCode(dto.structureCode);
    if (existingCode) throw AppError.conflict(`Structure code '${dto.structureCode}' is already in use`);
  }
  const updated = await repo.updateFeeStructure(feeStructureId, { structureCode: dto.structureCode ?? before.StructureCode }, ctx.actorName);
  await audit(ctx, 'Update', 'FeeStructure', feeStructureId, { before, after: dto });
  return updated;
}

export async function deleteFeeStructure(feeStructureId, ctx) {
  const before = await getFeeStructure(feeStructureId);
  if (before.Status === 'Published') {
    throw AppError.conflict('A Published fee structure cannot be deleted — it is still resolvable for billing. Deactivate it by activating a replacement version, or contact a Super Admin.');
  }
  const updated = await repo.deactivateFeeStructure(feeStructureId, ctx.actorName);
  await audit(ctx, 'Delete', 'FeeStructure', feeStructureId, { before, after: { isActive: false, status: 'Archived' } });
  return updated;
}

/**
 * Publish/activate a FeeStructure — requires FEE_STRUCTURE:APPROVE (enforced
 * by the route). Runs in a transaction: archives whatever structure was
 * previously active for the same scope (if any) and flips this one to
 * Published/IsActive=1. Batch rows already bound to the archived structure's
 * FeeStructureId are completely unaffected (grandfathered by the FK shape —
 * see the module-level doc comment above).
 */
export async function activateFeeStructure(feeStructureId, ctx) {
  const before = await getFeeStructure(feeStructureId);
  if (before.Status === 'Published') {
    throw AppError.conflict('This fee structure is already Published');
  }

  const prior = await repo.findActiveStructureForScope(
    before.ProgramId, before.AcademicYearId, before.CampusId, before.StudentCategory, feeStructureId
  );

  await transaction(async (_tx, makeRequest) => {
    await repo.activateFeeStructureTx(makeRequest, feeStructureId, prior?.FeeStructureId ?? null, ctx.actorName);
  });

  await audit(ctx, 'Approve', 'FeeStructure', feeStructureId, {
    before: { status: before.Status },
    after: { status: 'Published', supersedes: prior?.FeeStructureId ?? null },
  });

  return getFeeStructure(feeStructureId);
}

/* ========================================================================= */
/* FeeStructureItem                                                          */
/* ========================================================================= */

export async function listFeeStructureItems(feeStructureId) {
  await getFeeStructure(feeStructureId);
  return repo.listFeeStructureItems(feeStructureId);
}

async function assertStructureIsEditable(feeStructureId) {
  const structure = await getFeeStructure(feeStructureId);
  if (structure.Status === 'Published') {
    throw AppError.conflict('Items cannot be changed on a Published fee structure — create a new version instead');
  }
  return structure;
}

export async function createFeeStructureItem(feeStructureId, dto, ctx) {
  await assertStructureIsEditable(feeStructureId);
  const existing = await repo.findFeeStructureItemByKey(feeStructureId, dto.feeCategoryId, dto.basis);
  if (existing) throw AppError.conflict('This fee category + basis combination already exists on this structure');

  const created = await repo.createFeeStructureItem({ ...dto, feeStructureId, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'FeeStructureItem', created.FeeStructureItemId, { after: { ...dto, feeStructureId } });
  return created;
}

export async function updateFeeStructureItem(feeStructureId, feeStructureItemId, dto, ctx) {
  await assertStructureIsEditable(feeStructureId);
  const before = await repo.findFeeStructureItemById(feeStructureItemId);
  if (!before || before.FeeStructureId !== feeStructureId) throw AppError.notFound('FeeStructureItem', feeStructureItemId);

  const updated = await repo.updateFeeStructureItem(feeStructureItemId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'FeeStructureItem', feeStructureItemId, { before, after: dto });
  return updated;
}

export async function deleteFeeStructureItem(feeStructureId, feeStructureItemId, ctx) {
  await assertStructureIsEditable(feeStructureId);
  const before = await repo.findFeeStructureItemById(feeStructureItemId);
  if (!before || before.FeeStructureId !== feeStructureId) throw AppError.notFound('FeeStructureItem', feeStructureItemId);

  const updated = await repo.deactivateFeeStructureItem(feeStructureItemId, ctx.actorName);
  await audit(ctx, 'Delete', 'FeeStructureItem', feeStructureItemId, { before, after: { isActive: false } });
  return updated;
}

/* ========================================================================= */
/* GLAccount                                                                 */
/* ========================================================================= */

export async function listGLAccounts(filters) {
  return repo.listGLAccounts(filters);
}

export async function getGLAccount(glAccountId) {
  const a = await repo.findGLAccountById(glAccountId);
  if (!a) throw AppError.notFound('GLAccount', glAccountId);
  return a;
}

export async function createGLAccount(dto, ctx) {
  const existing = await repo.findGLAccountByCode(dto.accountCode);
  if (existing) throw AppError.conflict(`GL account code '${dto.accountCode}' is already in use`);
  const created = await repo.createGLAccount({ ...dto, createdBy: ctx.actorName });
  await audit(ctx, 'Create', 'GLAccount', created.GLAccountId, { after: dto });
  return created;
}

export async function updateGLAccount(glAccountId, dto, ctx) {
  const before = await getGLAccount(glAccountId);
  const updated = await repo.updateGLAccount(glAccountId, dto, ctx.actorName);
  await audit(ctx, 'Update', 'GLAccount', glAccountId, { before, after: dto });
  return updated;
}

export default {
  listFeeCategories,
  getFeeCategory,
  createFeeCategory,
  updateFeeCategory,
  deleteFeeCategory,
  listFeeStructures,
  getFeeStructure,
  createFeeStructure,
  updateFeeStructure,
  deleteFeeStructure,
  activateFeeStructure,
  listFeeStructureItems,
  createFeeStructureItem,
  updateFeeStructureItem,
  deleteFeeStructureItem,
  listGLAccounts,
  getGLAccount,
  createGLAccount,
  updateGLAccount,
};
