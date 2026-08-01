/**
 * @file repositories/discount.repository.js
 * @description Data-access layer for Organization + Discounts (WP-2.1). All
 * SQL is parameterized via `infra/db.js`. No business logic lives here.
 *
 * OWNED TABLES (29_OrganizationDiscount.sql): Organization, Discount,
 * OrganizationDiscountAgreement, StudentDiscount.
 * EXTERNAL DEPENDENCIES (read-only here): dbo.Student, dbo.Semester,
 * dbo.FeeCategory, dbo.LookupValue.
 */

import { query, sql } from '../infra/db.js';

const ORG_COLUMNS = `
  o.OrganizationId, o.Code, o.NameEn, o.NameLocal, o.OrganizationTypeId, lv.LookupValue AS OrganizationTypeName,
  o.ContactPerson, o.Email, o.Phone, o.AgreementRefNo, o.AgreementStart, o.AgreementEnd, o.Status,
  o.CreatedBy, o.CreatedDate, o.ModifiedBy, o.ModifiedDate`;

const DISCOUNT_COLUMNS = `
  d.DiscountId, d.Code, d.NameEn, d.NameLocal, d.DiscountTypeId,
  dt.LookupCode AS DiscountTypeCode, dt.LookupValue AS DiscountTypeName,
  d.Value, d.AppliesToFeeCategoryId, fc.FeeCategoryCode, fc.FeeCategoryName, d.MaxAmountPerTerm,
  d.RequiresProofDocument, d.RequiresApproval, d.ValidFrom, d.ValidTo, d.IsStackable, d.IsActive,
  d.CreatedBy, d.CreatedDate, d.ModifiedBy, d.ModifiedDate`;

const STUDENT_DISCOUNT_COLUMNS = `
  sd.StudentDiscountId, sd.StudentId, sd.DiscountId, sd.SemesterId, sd.SnapshotValue,
  sd.ProofDocumentId, sd.Status, sd.WorkflowInstanceId,
  sd.CreatedBy, sd.CreatedDate, sd.ModifiedBy, sd.ModifiedDate`;

/** Link a student discount grant to its mirrored Workflow Engine instance (FIX-7). */
export async function setStudentDiscountWorkflowInstance(studentDiscountId, instanceId, actor) {
  await query(
    `UPDATE dbo.StudentDiscount
        SET WorkflowInstanceId = @instanceId, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE StudentDiscountId = @id`,
    {
      id: { type: sql.Int, value: studentDiscountId },
      instanceId: { type: sql.Int, value: instanceId ?? null },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
}

/* ------------------------------ Organization ------------------------------ */

export async function listOrganizations({ status, search, page, size, offset }) {
  const clauses = ['o.IsActive = 1'];
  const params = {};
  if (status) { clauses.push('o.Status = @status'); params.status = { type: sql.NVarChar(20), value: status }; }
  if (search) {
    clauses.push('(o.NameEn LIKE @search OR o.Code LIKE @search)');
    params.search = { type: sql.NVarChar(200), value: `%${search}%` };
  }
  const where = `WHERE ${clauses.join(' AND ')}`;

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.Organization o ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${ORG_COLUMNS}
         FROM dbo.Organization o
         LEFT JOIN dbo.LookupValue lv ON lv.LookupId = o.OrganizationTypeId
        ${where}
        ORDER BY o.NameEn
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function findOrganizationById(organizationId) {
  const r = await query(
    `SELECT ${ORG_COLUMNS}
       FROM dbo.Organization o
       LEFT JOIN dbo.LookupValue lv ON lv.LookupId = o.OrganizationTypeId
      WHERE o.OrganizationId = @id AND o.IsActive = 1`,
    { id: { type: sql.Int, value: organizationId } }
  );
  return r.recordset[0] ?? null;
}

/** Read-only lookup of a single LookupValue row (dbo.LookupValue is owned by masters). */
export async function findLookupValueById(lookupId) {
  const r = await query(
    `SELECT LookupId, LookupCode, LookupValue FROM dbo.LookupValue WHERE LookupId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: lookupId } }
  );
  return r.recordset[0] ?? null;
}

export async function findOrganizationByCode(code) {
  const r = await query(
    `SELECT OrganizationId FROM dbo.Organization WHERE Code = @code AND IsActive = 1`,
    { code: { type: sql.NVarChar(30), value: code } }
  );
  return r.recordset[0] ?? null;
}

export async function createOrganization(data) {
  const r = await query(
    `INSERT INTO dbo.Organization
       (Code, NameEn, NameLocal, OrganizationTypeId, ContactPerson, Email, Phone,
        AgreementRefNo, AgreementStart, AgreementEnd, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.OrganizationId
     VALUES
       (@code, @nameEn, @nameLocal, @organizationTypeId, @contactPerson, @email, @phone,
        @agreementRefNo, @agreementStart, @agreementEnd, N'Active', @createdBy, GETUTCDATE(), 1)`,
    {
      code: { type: sql.NVarChar(30), value: data.code },
      nameEn: { type: sql.NVarChar(200), value: data.nameEn },
      nameLocal: { type: sql.NVarChar(200), value: data.nameLocal ?? null },
      organizationTypeId: { type: sql.Int, value: data.organizationTypeId ?? null },
      contactPerson: { type: sql.NVarChar(150), value: data.contactPerson ?? null },
      email: { type: sql.NVarChar(150), value: data.email ?? null },
      phone: { type: sql.NVarChar(30), value: data.phone ?? null },
      agreementRefNo: { type: sql.NVarChar(50), value: data.agreementRefNo ?? null },
      agreementStart: { type: sql.Date, value: data.agreementStart ?? null },
      agreementEnd: { type: sql.Date, value: data.agreementEnd ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findOrganizationById(r.recordset[0].OrganizationId);
}

export async function updateOrganization(organizationId, data, by) {
  await query(
    `UPDATE dbo.Organization
        SET NameEn = @nameEn, NameLocal = @nameLocal, OrganizationTypeId = @organizationTypeId,
            ContactPerson = @contactPerson, Email = @email, Phone = @phone,
            AgreementRefNo = @agreementRefNo, AgreementStart = @agreementStart, AgreementEnd = @agreementEnd,
            Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE OrganizationId = @id AND IsActive = 1`,
    {
      id: { type: sql.Int, value: organizationId },
      nameEn: { type: sql.NVarChar(200), value: data.nameEn },
      nameLocal: { type: sql.NVarChar(200), value: data.nameLocal ?? null },
      organizationTypeId: { type: sql.Int, value: data.organizationTypeId ?? null },
      contactPerson: { type: sql.NVarChar(150), value: data.contactPerson ?? null },
      email: { type: sql.NVarChar(150), value: data.email ?? null },
      phone: { type: sql.NVarChar(30), value: data.phone ?? null },
      agreementRefNo: { type: sql.NVarChar(50), value: data.agreementRefNo ?? null },
      agreementStart: { type: sql.Date, value: data.agreementStart ?? null },
      agreementEnd: { type: sql.Date, value: data.agreementEnd ?? null },
      status: { type: sql.NVarChar(20), value: data.status },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findOrganizationById(organizationId);
}

/* ------------------------------ Discount catalogue ------------------------------ */

export async function listDiscounts({ isActive, search, page, size, offset }) {
  const clauses = [];
  const params = {};
  if (isActive !== undefined) { clauses.push('d.IsActive = @isActive'); params.isActive = { type: sql.Bit, value: isActive ? 1 : 0 }; }
  if (search) {
    clauses.push('(d.NameEn LIKE @search OR d.Code LIKE @search)');
    params.search = { type: sql.NVarChar(200), value: `%${search}%` };
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [count, rows] = await Promise.all([
    query(`SELECT COUNT(*) AS Total FROM dbo.Discount d ${where}`, params).then((r) => r.recordset[0].Total),
    query(
      `SELECT ${DISCOUNT_COLUMNS}
         FROM dbo.Discount d
         LEFT JOIN dbo.LookupValue dt ON dt.LookupId = d.DiscountTypeId
         LEFT JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = d.AppliesToFeeCategoryId
        ${where}
        ORDER BY d.NameEn
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      { ...params, offset: { type: sql.Int, value: offset }, size: { type: sql.Int, value: size } }
    ).then((r) => r.recordset),
  ]);
  return { rows, total: count, page, size };
}

export async function findDiscountById(discountId) {
  const r = await query(
    `SELECT ${DISCOUNT_COLUMNS}
       FROM dbo.Discount d
       LEFT JOIN dbo.LookupValue dt ON dt.LookupId = d.DiscountTypeId
       LEFT JOIN dbo.FeeCategory fc ON fc.FeeCategoryId = d.AppliesToFeeCategoryId
      WHERE d.DiscountId = @id`,
    { id: { type: sql.Int, value: discountId } }
  );
  return r.recordset[0] ?? null;
}

export async function findDiscountByCode(code) {
  const r = await query(
    `SELECT DiscountId FROM dbo.Discount WHERE Code = @code`,
    { code: { type: sql.NVarChar(30), value: code } }
  );
  return r.recordset[0] ?? null;
}

export async function createDiscount(data) {
  const r = await query(
    `INSERT INTO dbo.Discount
       (Code, NameEn, NameLocal, DiscountTypeId, Value, AppliesToFeeCategoryId, MaxAmountPerTerm,
        RequiresProofDocument, RequiresApproval, ValidFrom, ValidTo, IsStackable, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.DiscountId
     VALUES
       (@code, @nameEn, @nameLocal, @discountTypeId, @value, @appliesToFeeCategoryId, @maxAmountPerTerm,
        @requiresProofDocument, @requiresApproval, @validFrom, @validTo, @isStackable, @createdBy, GETUTCDATE(), 1)`,
    {
      code: { type: sql.NVarChar(30), value: data.code },
      nameEn: { type: sql.NVarChar(200), value: data.nameEn },
      nameLocal: { type: sql.NVarChar(200), value: data.nameLocal ?? null },
      discountTypeId: { type: sql.Int, value: data.discountTypeId ?? null },
      value: { type: sql.Decimal(18, 2), value: data.value },
      appliesToFeeCategoryId: { type: sql.Int, value: data.appliesToFeeCategoryId ?? null },
      maxAmountPerTerm: { type: sql.Decimal(18, 2), value: data.maxAmountPerTerm ?? null },
      requiresProofDocument: { type: sql.Bit, value: data.requiresProofDocument ? 1 : 0 },
      requiresApproval: { type: sql.Bit, value: data.requiresApproval !== false ? 1 : 0 },
      validFrom: { type: sql.Date, value: data.validFrom ?? null },
      validTo: { type: sql.Date, value: data.validTo ?? null },
      isStackable: { type: sql.Bit, value: data.isStackable ? 1 : 0 },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findDiscountById(r.recordset[0].DiscountId);
}

export async function updateDiscount(discountId, data, by) {
  await query(
    `UPDATE dbo.Discount
        SET NameEn = @nameEn, NameLocal = @nameLocal, DiscountTypeId = @discountTypeId, Value = @value,
            AppliesToFeeCategoryId = @appliesToFeeCategoryId, MaxAmountPerTerm = @maxAmountPerTerm,
            RequiresProofDocument = @requiresProofDocument, RequiresApproval = @requiresApproval,
            ValidFrom = @validFrom, ValidTo = @validTo, IsStackable = @isStackable, IsActive = @isActive,
            ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE DiscountId = @id`,
    {
      id: { type: sql.Int, value: discountId },
      nameEn: { type: sql.NVarChar(200), value: data.nameEn },
      nameLocal: { type: sql.NVarChar(200), value: data.nameLocal ?? null },
      discountTypeId: { type: sql.Int, value: data.discountTypeId ?? null },
      value: { type: sql.Decimal(18, 2), value: data.value },
      appliesToFeeCategoryId: { type: sql.Int, value: data.appliesToFeeCategoryId ?? null },
      maxAmountPerTerm: { type: sql.Decimal(18, 2), value: data.maxAmountPerTerm ?? null },
      requiresProofDocument: { type: sql.Bit, value: data.requiresProofDocument ? 1 : 0 },
      requiresApproval: { type: sql.Bit, value: data.requiresApproval !== false ? 1 : 0 },
      validFrom: { type: sql.Date, value: data.validFrom ?? null },
      validTo: { type: sql.Date, value: data.validTo ?? null },
      isStackable: { type: sql.Bit, value: data.isStackable ? 1 : 0 },
      isActive: { type: sql.Bit, value: data.isActive !== false ? 1 : 0 },
      by: { type: sql.NVarChar(100), value: by },
    }
  );
  return findDiscountById(discountId);
}

/* ------------------------------ OrganizationDiscountAgreement ------------------------------ */

export async function createAgreement(data) {
  const r = await query(
    `INSERT INTO dbo.OrganizationDiscountAgreement
       (OrganizationId, DiscountId, StartDate, EndDate, MaxBeneficiaries, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.OrganizationDiscountAgreementId
     VALUES
       (@organizationId, @discountId, @startDate, @endDate, @maxBeneficiaries, @createdBy, GETUTCDATE(), 1)`,
    {
      organizationId: { type: sql.Int, value: data.organizationId },
      discountId: { type: sql.Int, value: data.discountId },
      startDate: { type: sql.Date, value: data.startDate },
      endDate: { type: sql.Date, value: data.endDate ?? null },
      maxBeneficiaries: { type: sql.Int, value: data.maxBeneficiaries ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return r.recordset[0].OrganizationDiscountAgreementId;
}

export async function findAgreement(organizationId, discountId) {
  const r = await query(
    `SELECT OrganizationDiscountAgreementId, OrganizationId, DiscountId, StartDate, EndDate, MaxBeneficiaries
       FROM dbo.OrganizationDiscountAgreement
      WHERE OrganizationId = @organizationId AND DiscountId = @discountId AND IsActive = 1`,
    { organizationId: { type: sql.Int, value: organizationId }, discountId: { type: sql.Int, value: discountId } }
  );
  return r.recordset[0] ?? null;
}

export async function listAgreementsForOrganization(organizationId) {
  const r = await query(
    `SELECT a.OrganizationDiscountAgreementId, a.OrganizationId, a.DiscountId, a.StartDate, a.EndDate,
            a.MaxBeneficiaries, d.Code AS DiscountCode, d.NameEn AS DiscountName, d.Value
       FROM dbo.OrganizationDiscountAgreement a
       JOIN dbo.Discount d ON d.DiscountId = a.DiscountId
      WHERE a.OrganizationId = @organizationId AND a.IsActive = 1
      ORDER BY a.StartDate DESC`,
    { organizationId: { type: sql.Int, value: organizationId } }
  );
  return r.recordset;
}

/* ------------------------------ StudentDiscount ------------------------------ */

export async function findExistingStudentDiscount(studentId, discountId, semesterId) {
  const r = await query(
    `SELECT ${STUDENT_DISCOUNT_COLUMNS} FROM dbo.StudentDiscount sd
      WHERE sd.StudentId = @studentId AND sd.DiscountId = @discountId AND sd.SemesterId = @semesterId AND sd.IsActive = 1`,
    {
      studentId: { type: sql.Int, value: studentId },
      discountId: { type: sql.Int, value: discountId },
      semesterId: { type: sql.Int, value: semesterId },
    }
  );
  return r.recordset[0] ?? null;
}

export async function grantStudentDiscount(data) {
  const r = await query(
    `INSERT INTO dbo.StudentDiscount
       (StudentId, DiscountId, SemesterId, SnapshotValue, ProofDocumentId, Status, CreatedBy, CreatedDate, IsActive)
     OUTPUT INSERTED.StudentDiscountId
     VALUES
       (@studentId, @discountId, @semesterId, @snapshotValue, @proofDocumentId, N'Requested', @createdBy, GETUTCDATE(), 1)`,
    {
      studentId: { type: sql.Int, value: data.studentId },
      discountId: { type: sql.Int, value: data.discountId },
      semesterId: { type: sql.Int, value: data.semesterId },
      snapshotValue: { type: sql.Decimal(18, 2), value: data.snapshotValue },
      proofDocumentId: { type: sql.Int, value: data.proofDocumentId ?? null },
      createdBy: { type: sql.NVarChar(100), value: data.createdBy },
    }
  );
  return findStudentDiscountById(r.recordset[0].StudentDiscountId);
}

export async function findStudentDiscountById(studentDiscountId) {
  const r = await query(
    `SELECT ${STUDENT_DISCOUNT_COLUMNS}, d.Code AS DiscountCode, d.NameEn AS DiscountName,
            d.DiscountTypeId, dt.LookupCode AS DiscountTypeCode, d.AppliesToFeeCategoryId,
            d.MaxAmountPerTerm, d.IsStackable, st.StudentNumber, st.FullName, sem.SemesterName
       FROM dbo.StudentDiscount sd
       JOIN dbo.Discount d ON d.DiscountId = sd.DiscountId
       LEFT JOIN dbo.LookupValue dt ON dt.LookupId = d.DiscountTypeId
       JOIN dbo.Student st ON st.StudentId = sd.StudentId
       JOIN dbo.Semester sem ON sem.SemesterId = sd.SemesterId
      WHERE sd.StudentDiscountId = @id AND sd.IsActive = 1`,
    { id: { type: sql.Int, value: studentDiscountId } }
  );
  return r.recordset[0] ?? null;
}

export async function updateStudentDiscountStatus(studentDiscountId, status, by) {
  await query(
    `UPDATE dbo.StudentDiscount
        SET Status = @status, ModifiedBy = @by, ModifiedDate = GETUTCDATE()
      WHERE StudentDiscountId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: studentDiscountId }, status: { type: sql.NVarChar(20), value: status }, by: { type: sql.NVarChar(100), value: by } }
  );
  return findStudentDiscountById(studentDiscountId);
}

export async function getStudentDiscounts(studentId) {
  const r = await query(
    `SELECT ${STUDENT_DISCOUNT_COLUMNS}, d.Code AS DiscountCode, d.NameEn AS DiscountName, sem.SemesterName
       FROM dbo.StudentDiscount sd
       JOIN dbo.Discount d ON d.DiscountId = sd.DiscountId
       JOIN dbo.Semester sem ON sem.SemesterId = sd.SemesterId
      WHERE sd.StudentId = @studentId AND sd.IsActive = 1
      ORDER BY sd.CreatedDate DESC`,
    { studentId: { type: sql.Int, value: studentId } }
  );
  return r.recordset;
}

/**
 * All Approved, non-revoked StudentDiscount grants for a student+semester
 * whose Discount applies to the given FeeCategory (or applies to any
 * category, i.e. AppliesToFeeCategoryId IS NULL). Used by the billing-time
 * discount resolver — never called from the request/response path directly.
 */
export async function findApprovedDiscountsForBilling(studentId, semesterId, feeCategoryId) {
  const r = await query(
    `SELECT ${STUDENT_DISCOUNT_COLUMNS}, d.DiscountTypeId, dt.LookupCode AS DiscountTypeCode,
            d.MaxAmountPerTerm, d.IsStackable, d.AppliesToFeeCategoryId
       FROM dbo.StudentDiscount sd
       JOIN dbo.Discount d ON d.DiscountId = sd.DiscountId
       LEFT JOIN dbo.LookupValue dt ON dt.LookupId = d.DiscountTypeId
      WHERE sd.StudentId = @studentId AND sd.SemesterId = @semesterId AND sd.Status = N'Approved'
        AND sd.IsActive = 1 AND d.IsActive = 1
        AND (d.AppliesToFeeCategoryId IS NULL OR d.AppliesToFeeCategoryId = @feeCategoryId)`,
    {
      studentId: { type: sql.Int, value: studentId },
      semesterId: { type: sql.Int, value: semesterId },
      feeCategoryId: { type: sql.Int, value: feeCategoryId },
    }
  );
  return r.recordset;
}

export default {
  listOrganizations,
  findOrganizationById,
  findLookupValueById,
  findOrganizationByCode,
  createOrganization,
  updateOrganization,
  listDiscounts,
  findDiscountById,
  findDiscountByCode,
  createDiscount,
  updateDiscount,
  createAgreement,
  findAgreement,
  listAgreementsForOrganization,
  findExistingStudentDiscount,
  grantStudentDiscount,
  findStudentDiscountById,
  setStudentDiscountWorkflowInstance,
  updateStudentDiscountStatus,
  getStudentDiscounts,
  findApprovedDiscountsForBilling,
};
