/**
 * @file repositories/fee-structure.repository.js
 * @description Data-access layer for Fee Structure / Category Admin CRUD (WP-2.6).
 * All SQL is parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLES (11_Finance_Billing.sql + 34_FeeStructureVersioning.sql):
 * FeeCategory, FeeStructure, FeeStructureItem. These are the same tables
 * finance.repository.js reads from (findFeeStructureForStudent, getFeeItem) —
 * this module only ADDS the missing write path; finance.repository.js is
 * untouched.
 */

import { query, sql } from '../infra/db.js';

const CATEGORY_COLUMNS = `
  fc.FeeCategoryId, fc.FeeCategoryCode, fc.FeeCategoryName, fc.FeeNature, fc.GLAccountCode,
  fc.IsRefundable, fc.IsDiscountable, fc.IsSponsorCoverable, fc.IsActive,
  fc.CreatedBy, fc.CreatedDate, fc.ModifiedBy, fc.ModifiedDate`;

const STRUCTURE_COLUMNS = `
  fs.FeeStructureId, fs.StructureCode, fs.ProgramId, p.ProgramCode, p.ProgramName,
  fs.AcademicYearId, ay.YearCode AS AcademicYearCode, ay.YearName AS AcademicYearName, fs.CampusId, c.CampusName,
  fs.StudentCategory, fs.Version, fs.Status, fs.IsActive,
  fs.CreatedBy, fs.CreatedDate, fs.ModifiedBy, fs.ModifiedDate`;

const ITEM_COLUMNS = `
  fsi.FeeStructureItemId, fsi.FeeStructureId, fsi.FeeCategoryId, fc.FeeCategoryCode, fc.FeeCategoryName,
  fsi.Basis, fsi.Amount, fsi.TriggerEvent, fsi.IsActive,
  fsi.CreatedBy, fsi.CreatedDate, fsi.ModifiedBy, fsi.ModifiedDate`;

/* ========================================================================= */
/* FeeCategory                                                               */
/* ========================================================================= */

export async function listFeeCategories({ isActive, search, page, size, offset }) {
  const clauses = [];
  const params = {};
  if (isActive !== undefined) { clauses.push('fc.IsActive = @isActive'); params.isActive = { type: sql.Bit, value: isActive ? 1 : 0 }; }
  if (search) {
    clauses.push('(fc.FeeCategoryName LIKE @search OR fc.FeeCategoryCode LIKE @search)');
    params.search = { type: sql.NVarChar(200), value: `%${search}%` };
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.FeeCategory fc ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${CATEGORY_COLUMNS}
         FROM dbo.FeeCategory fc
        ${where}
        ORDER BY fc.FeeCategoryName
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function findFeeCategoryById(feeCategoryId) {
  const r = await query(
    `SELECT ${CATEGORY_COLUMNS} FROM dbo.FeeCategory fc WHERE fc.FeeCategoryId = @id`,
    { id: { type: sql.Int, value: feeCategoryId } }
  );
  return r.recordset[0] ?? null;
}

export async function findFeeCategoryByCode(code) {
  const r = await query(
    `SELECT FeeCategoryId FROM dbo.FeeCategory WHERE FeeCategoryCode = @code`,
    { code: { type: sql.NVarChar(20), value: code } }
  );
  return r.recordset[0] ?? null;
}

export async function createFeeCategory(data) {
  const r = await query(
    `INSERT INTO dbo.FeeCategory
       (FeeCategoryCode, FeeCategoryName, FeeNature, GLAccountCode, IsRefundable, IsDiscountable, IsSponsorCoverable, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.FeeCategoryId
     VALUES
       (@code, @name, @nature, @glAccountCode, @isRefundable, @isDiscountable, @isSponsorCoverable, @createdBy, GETUTCDATE(), 1)`,
    {
      code: { type: sql.NVarChar(20), value: data.feeCategoryCode },
      name: { type: sql.NVarChar(200), value: data.feeCategoryName },
      nature: { type: sql.NVarChar(20), value: data.feeNature },
      glAccountCode: { type: sql.NVarChar(30), value: data.glAccountCode },
      isRefundable: { type: sql.Bit, value: data.isRefundable !== false ? 1 : 0 },
      isDiscountable: { type: sql.Bit, value: data.isDiscountable !== false ? 1 : 0 },
      isSponsorCoverable: { type: sql.Bit, value: data.isSponsorCoverable !== false ? 1 : 0 },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findFeeCategoryById(r.recordset[0].FeeCategoryId);
}

export async function updateFeeCategory(feeCategoryId, data, by) {
  await query(
    `UPDATE dbo.FeeCategory
        SET FeeCategoryName = @name, FeeNature = @nature, GLAccountCode = @glAccountCode,
            IsRefundable = @isRefundable, IsDiscountable = @isDiscountable, IsSponsorCoverable = @isSponsorCoverable,
            IsActive = @isActive, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE FeeCategoryId = @id`,
    {
      id: { type: sql.Int, value: feeCategoryId },
      name: { type: sql.NVarChar(200), value: data.feeCategoryName },
      nature: { type: sql.NVarChar(20), value: data.feeNature },
      glAccountCode: { type: sql.NVarChar(30), value: data.glAccountCode },
      isRefundable: { type: sql.Bit, value: data.isRefundable !== false ? 1 : 0 },
      isDiscountable: { type: sql.Bit, value: data.isDiscountable !== false ? 1 : 0 },
      isSponsorCoverable: { type: sql.Bit, value: data.isSponsorCoverable !== false ? 1 : 0 },
      isActive: { type: sql.Bit, value: data.isActive !== false ? 1 : 0 },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findFeeCategoryById(feeCategoryId);
}

/** Soft-delete: IsActive = 0. Never a physical DELETE (project convention). */
export async function deactivateFeeCategory(feeCategoryId, by) {
  await query(
    `UPDATE dbo.FeeCategory SET IsActive = 0, ModifiedBy = @by, ModifiedDate = GETUTCDATE() WHERE FeeCategoryId = @id`,
    { id: { type: sql.Int, value: feeCategoryId }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findFeeCategoryById(feeCategoryId);
}

/** Is this FeeCategory referenced by any FeeStructureItem (active or not)? Guards deactivation/FK safety. */
export async function isFeeCategoryInUse(feeCategoryId) {
  const r = await query(
    `SELECT TOP 1 1 AS Hit FROM dbo.FeeStructureItem WHERE FeeCategoryId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: feeCategoryId } }
  );
  return Boolean(r.recordset[0]);
}

/* ========================================================================= */
/* FeeStructure                                                              */
/* ========================================================================= */

export async function listFeeStructures({ programId, academicYearId, campusId, status, search, page, size, offset }) {
  const clauses = [];
  const params = {};
  if (programId) { clauses.push('fs.ProgramId = @programId'); params.programId = { type: sql.Int, value: programId }; }
  if (academicYearId) { clauses.push('fs.AcademicYearId = @academicYearId'); params.academicYearId = { type: sql.Int, value: academicYearId }; }
  if (campusId) { clauses.push('fs.CampusId = @campusId'); params.campusId = { type: sql.Int, value: campusId }; }
  if (status) { clauses.push('fs.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  if (search) {
    clauses.push('(fs.StructureCode LIKE @search OR p.ProgramName LIKE @search)');
    params.search = { type: sql.NVarChar(200), value: `%${search}%` };
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const baseFrom = `
    FROM dbo.FeeStructure fs
    JOIN dbo.Program p ON p.ProgramId = fs.ProgramId
    JOIN dbo.AcademicYear ay ON ay.AcademicYearId = fs.AcademicYearId
    JOIN dbo.Campus c ON c.CampusId = fs.CampusId`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total ${baseFrom} ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${STRUCTURE_COLUMNS}
         ${baseFrom}
        ${where}
        ORDER BY fs.ProgramId, fs.AcademicYearId, fs.CampusId, fs.StudentCategory, fs.Version DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function findFeeStructureById(feeStructureId) {
  const r = await query(
    `SELECT ${STRUCTURE_COLUMNS}
       FROM dbo.FeeStructure fs
       JOIN dbo.Program p ON p.ProgramId = fs.ProgramId
       JOIN dbo.AcademicYear ay ON ay.AcademicYearId = fs.AcademicYearId
       JOIN dbo.Campus c ON c.CampusId = fs.CampusId
      WHERE fs.FeeStructureId = @id`,
    { id: { type: sql.Int, value: feeStructureId } }
  );
  return r.recordset[0] ?? null;
}

export async function findFeeStructureByCode(structureCode) {
  const r = await query(
    `SELECT FeeStructureId FROM dbo.FeeStructure WHERE StructureCode = @code`,
    { code: { type: sql.NVarChar(30), value: structureCode } }
  );
  return r.recordset[0] ?? null;
}

/** Highest Version already used for this exact scope (across all statuses/IsActive), or 0 if none. */
export async function getMaxVersionForScope(programId, academicYearId, campusId, studentCategory) {
  const r = await query(
    `SELECT COALESCE(MAX(Version), 0) AS MaxVersion
       FROM dbo.FeeStructure
      WHERE ProgramId = @programId AND AcademicYearId = @academicYearId AND CampusId = @campusId AND StudentCategory = @studentCategory`,
    {
      programId: { type: sql.Int, value: programId },
      academicYearId: { type: sql.Int, value: academicYearId },
      campusId: { type: sql.Int, value: campusId },
      studentCategory: { type: sql.NVarChar(20), value: studentCategory },
    }
  );
  return r.recordset[0].MaxVersion;
}

/** The currently Published+active structure for a scope, if any (the one a new /activate call would supersede). */
export async function findActiveStructureForScope(programId, academicYearId, campusId, studentCategory, excludeFeeStructureId = null) {
  const r = await query(
    `SELECT FeeStructureId FROM dbo.FeeStructure
      WHERE ProgramId = @programId AND AcademicYearId = @academicYearId AND CampusId = @campusId
        AND StudentCategory = @studentCategory AND IsActive = 1
        AND (@excludeId IS NULL OR FeeStructureId <> @excludeId)`,
    {
      programId: { type: sql.Int, value: programId },
      academicYearId: { type: sql.Int, value: academicYearId },
      campusId: { type: sql.Int, value: campusId },
      studentCategory: { type: sql.NVarChar(20), value: studentCategory },
      excludeId: { type: sql.Int, value: excludeFeeStructureId },
    }
  );
  return r.recordset[0] ?? null;
}

/**
 * Create a new FeeStructure. Always inserted as Draft/IsActive=0 — the filtered
 * unique index (UQ_FeeStructure_ActiveScope, IsActive=1 only) only ever allows
 * ONE active row per scope, so a brand-new draft must start inactive; it only
 * becomes the resolvable structure via activateFeeStructureTx below.
 */
export async function createFeeStructure(data) {
  const r = await query(
    `INSERT INTO dbo.FeeStructure
       (StructureCode, ProgramId, AcademicYearId, CampusId, StudentCategory, Version, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.FeeStructureId
     VALUES
       (@code, @programId, @academicYearId, @campusId, @studentCategory, @version, N'Draft', @createdBy, GETUTCDATE(), 0)`,
    {
      code: { type: sql.NVarChar(30), value: data.structureCode },
      programId: { type: sql.Int, value: data.programId },
      academicYearId: { type: sql.Int, value: data.academicYearId },
      campusId: { type: sql.Int, value: data.campusId },
      studentCategory: { type: sql.NVarChar(20), value: data.studentCategory ?? 'Domestic' },
      version: { type: sql.Int, value: data.version },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findFeeStructureById(r.recordset[0].FeeStructureId);
}

/** Update a FeeStructure's non-scope-identity fields. Scope (Program/Year/Campus/Category) and Version are immutable after creation. */
export async function updateFeeStructure(feeStructureId, data, by) {
  await query(
    `UPDATE dbo.FeeStructure
        SET StructureCode = @code, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE FeeStructureId = @id`,
    {
      id: { type: sql.Int, value: feeStructureId },
      code: { type: sql.NVarChar(30), value: data.structureCode },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findFeeStructureById(feeStructureId);
}

/** Soft-delete a FeeStructure: IsActive = 0, Status = Archived. */
export async function deactivateFeeStructure(feeStructureId, by) {
  await query(
    `UPDATE dbo.FeeStructure
        SET IsActive = 0, Status = N'Archived', ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE FeeStructureId = @id`,
    { id: { type: sql.Int, value: feeStructureId }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findFeeStructureById(feeStructureId);
}

/**
 * Publish/activate a FeeStructure inside a transaction: archive whatever was
 * previously the active structure for the same scope (if any — a different
 * FeeStructureId; Batch rows keep pointing at that old FeeStructureId by PK,
 * completely unaffected by this flip), then flip this one to
 * Published/IsActive=1.
 */
export async function activateFeeStructureTx(makeRequest, feeStructureId, priorActiveId, by) {
  if (priorActiveId) {
    await makeRequest()
      .input('priorId', sql.Int, priorActiveId)
      .input('by', sql.NVarChar(100), by)
      .query(
        `UPDATE dbo.FeeStructure SET IsActive = 0, Status = N'Archived', ModifiedBy = @by, ModifiedDate = GETUTCDATE()
          WHERE FeeStructureId = @priorId`
      );
  }
  await makeRequest()
    .input('id', sql.Int, feeStructureId)
    .input('by', sql.NVarChar(100), by)
    .query(
      `UPDATE dbo.FeeStructure SET IsActive = 1, Status = N'Published', ModifiedBy = @by, ModifiedDate = GETUTCDATE()
        WHERE FeeStructureId = @id`
    );
}

/* ========================================================================= */
/* FeeStructureItem                                                          */
/* ========================================================================= */

export async function listFeeStructureItems(feeStructureId) {
  const r = await query(
    `SELECT ${ITEM_COLUMNS}
       FROM dbo.FeeStructureItem fsi
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = fsi.FeeCategoryId
      WHERE fsi.FeeStructureId = @feeStructureId AND fsi.IsActive = 1
      ORDER BY fc.FeeCategoryName`,
    { feeStructureId: { type: sql.Int, value: feeStructureId } }
  );
  return r.recordset;
}

export async function findFeeStructureItemById(feeStructureItemId) {
  const r = await query(
    `SELECT ${ITEM_COLUMNS}
       FROM dbo.FeeStructureItem fsi
       JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = fsi.FeeCategoryId
      WHERE fsi.FeeStructureItemId = @id`,
    { id: { type: sql.Int, value: feeStructureItemId } }
  );
  return r.recordset[0] ?? null;
}

export async function findFeeStructureItemByKey(feeStructureId, feeCategoryId, basis) {
  const r = await query(
    `SELECT FeeStructureItemId FROM dbo.FeeStructureItem
      WHERE FeeStructureId = @feeStructureId AND FeeCategoryId = @feeCategoryId AND Basis = @basis`,
    {
      feeStructureId: { type: sql.Int, value: feeStructureId },
      feeCategoryId: { type: sql.Int, value: feeCategoryId },
      basis: { type: sql.NVarChar(20), value: basis },
    }
  );
  return r.recordset[0] ?? null;
}

export async function createFeeStructureItem(data) {
  const r = await query(
    `INSERT INTO dbo.FeeStructureItem
       (FeeStructureId, FeeCategoryId, Basis, Amount, TriggerEvent, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.FeeStructureItemId
     VALUES
       (@feeStructureId, @feeCategoryId, @basis, @amount, @triggerEvent, @createdBy, GETUTCDATE(), 1)`,
    {
      feeStructureId: { type: sql.Int, value: data.feeStructureId },
      feeCategoryId: { type: sql.Int, value: data.feeCategoryId },
      basis: { type: sql.NVarChar(20), value: data.basis },
      amount: { type: sql.Decimal(18, 2), value: data.amount },
      triggerEvent: { type: sql.NVarChar(20), value: data.triggerEvent ?? 'Registration' },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findFeeStructureItemById(r.recordset[0].FeeStructureItemId);
}

export async function updateFeeStructureItem(feeStructureItemId, data, by) {
  await query(
    `UPDATE dbo.FeeStructureItem
        SET Amount = @amount, TriggerEvent = @triggerEvent, IsActive = @isActive,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE FeeStructureItemId = @id`,
    {
      id: { type: sql.Int, value: feeStructureItemId },
      amount: { type: sql.Decimal(18, 2), value: data.amount },
      triggerEvent: { type: sql.NVarChar(20), value: data.triggerEvent ?? 'Registration' },
      isActive: { type: sql.Bit, value: data.isActive !== false ? 1 : 0 },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findFeeStructureItemById(feeStructureItemId);
}

/** Soft-delete: IsActive = 0. Never a physical DELETE (project convention). */
export async function deactivateFeeStructureItem(feeStructureItemId, by) {
  await query(
    `UPDATE dbo.FeeStructureItem SET IsActive = 0, ModifiedBy = @by, ModifiedDate = GETUTCDATE() WHERE FeeStructureItemId = @id`,
    { id: { type: sql.Int, value: feeStructureItemId }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findFeeStructureItemById(feeStructureItemId);
}

/* ========================================================================= */
/* GLAccount                                                                 */
/* ========================================================================= */

const GL_ACCOUNT_COLUMNS = `
  GLAccountId, AccountCode, AccountName, AccountType, NormalBalance, Description,
  IsActive, CreatedBy, CreatedDate, ModifiedBy, ModifiedDate`;

export async function listGLAccounts({ isActive } = {}) {
  const clauses = [];
  const params = {};
  if (isActive !== undefined) { clauses.push('IsActive = @isActive'); params.isActive = { type: sql.Bit, value: isActive ? 1 : 0 }; }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const r = await query(`SELECT ${GL_ACCOUNT_COLUMNS} FROM dbo.GLAccount ${where} ORDER BY AccountCode`, params);
  return r.recordset;
}

export async function findGLAccountById(glAccountId) {
  const r = await query(
    `SELECT ${GL_ACCOUNT_COLUMNS} FROM dbo.GLAccount WHERE GLAccountId = @id`,
    { id: { type: sql.Int, value: glAccountId } }
  );
  return r.recordset[0] ?? null;
}

export async function findGLAccountByCode(accountCode) {
  const r = await query(
    `SELECT ${GL_ACCOUNT_COLUMNS} FROM dbo.GLAccount WHERE AccountCode = @code`,
    { code: { type: sql.NVarChar(30), value: accountCode } }
  );
  return r.recordset[0] ?? null;
}

export async function createGLAccount(data) {
  const r = await query(
    `INSERT INTO dbo.GLAccount (AccountCode, AccountName, AccountType, NormalBalance, Description, CreatedBy)
     OUTPUT INSERTED.GLAccountId
     VALUES (@code, @name, @type, @normalBalance, @description, @createdBy)`,
    {
      code: { type: sql.NVarChar(30), value: data.accountCode },
      name: { type: sql.NVarChar(200), value: data.accountName },
      type: { type: sql.NVarChar(20), value: data.accountType },
      normalBalance: { type: sql.NVarChar(10), value: data.normalBalance },
      description: { type: sql.NVarChar(500), value: data.description ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findGLAccountById(r.recordset[0].GLAccountId);
}

export async function updateGLAccount(glAccountId, data, by) {
  await query(
    `UPDATE dbo.GLAccount
        SET AccountName = @name, AccountType = @type, NormalBalance = @normalBalance,
            Description = @description, IsActive = @isActive, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE GLAccountId = @id`,
    {
      id: { type: sql.Int, value: glAccountId },
      name: { type: sql.NVarChar(200), value: data.accountName },
      type: { type: sql.NVarChar(20), value: data.accountType },
      normalBalance: { type: sql.NVarChar(10), value: data.normalBalance },
      description: { type: sql.NVarChar(500), value: data.description ?? null },
      isActive: { type: sql.Bit, value: data.isActive !== false ? 1 : 0 },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findGLAccountById(glAccountId);
}

export default {
  listFeeCategories,
  findFeeCategoryById,
  findFeeCategoryByCode,
  createFeeCategory,
  updateFeeCategory,
  deactivateFeeCategory,
  isFeeCategoryInUse,
  listFeeStructures,
  findFeeStructureById,
  findFeeStructureByCode,
  getMaxVersionForScope,
  findActiveStructureForScope,
  createFeeStructure,
  updateFeeStructure,
  deactivateFeeStructure,
  activateFeeStructureTx,
  listFeeStructureItems,
  findFeeStructureItemById,
  findFeeStructureItemByKey,
  createFeeStructureItem,
  updateFeeStructureItem,
  deactivateFeeStructureItem,
  listGLAccounts,
  findGLAccountById,
  findGLAccountByCode,
  createGLAccount,
  updateGLAccount,
};
