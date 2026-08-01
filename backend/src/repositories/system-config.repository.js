/**
 * @file repositories/system-config.repository.js
 * @description Data-access layer for System Configuration — a generic
 * key/value settings store (`dbo.SystemPolicy`). The table already existed
 * and is already READ by the Grading module (assessment.repository's
 * getPolicies(), for academic-standing thresholds) — this file is the first
 * writer, giving those settings (and organization/branding settings) an
 * actual admin surface instead of only ever falling back to code defaults.
 */

import { query, sql } from '../infra/db.js';

export async function listPolicies(module = null) {
  const r = await query(
    `SELECT PolicyKey, PolicyValue, DataType, Description, Module, IsEncrypted, ModifiedBy, ModifiedDate
       FROM dbo.SystemPolicy
      WHERE IsActive = 1 AND (@module IS NULL OR Module = @module)
      ORDER BY Module, PolicyKey`,
    { module: { type: sql.NVarChar(50), value: module } }
  );
  return r.recordset;
}

export async function findPolicy(policyKey) {
  const r = await query(
    `SELECT PolicyKey, PolicyValue, DataType, Description, Module, IsEncrypted, ModifiedBy, ModifiedDate
       FROM dbo.SystemPolicy WHERE PolicyKey = @key AND IsActive = 1`,
    { key: { type: sql.NVarChar(100), value: policyKey } }
  );
  return r.recordset[0] ?? null;
}

/** Read a set of policy values by key as a { key: value } map (mirrors the internal reader assessment.repository.getPolicies uses). */
export async function getPolicyMap(keys) {
  if (!keys?.length) return {};
  const placeholders = keys.map((_, i) => `@k${i}`).join(',');
  const params = {};
  keys.forEach((k, i) => { params[`k${i}`] = { type: sql.NVarChar(100), value: k }; });
  const r = await query(
    `SELECT PolicyKey, PolicyValue FROM dbo.SystemPolicy WHERE PolicyKey IN (${placeholders}) AND IsActive = 1`,
    params
  );
  const map = {};
  for (const row of r.recordset) map[row.PolicyKey] = row.PolicyValue;
  return map;
}

/** Insert a policy row if it doesn't exist yet (used by the seed pass — never overwrites a value an admin may have already changed). */
export async function ensurePolicyDefault(data, actor) {
  await query(
    `IF NOT EXISTS (SELECT 1 FROM dbo.SystemPolicy WHERE PolicyKey = @key)
       INSERT INTO dbo.SystemPolicy (PolicyKey, PolicyValue, DataType, Description, Module, CreatedBy)
       VALUES (@key, @value, @dataType, @description, @module, @actor)`,
    {
      key: { type: sql.NVarChar(100), value: data.policyKey },
      value: { type: sql.NVarChar(sql.MAX), value: data.policyValue ?? null },
      dataType: { type: sql.NVarChar(30), value: data.dataType },
      description: { type: sql.NVarChar(500), value: data.description ?? null },
      module: { type: sql.NVarChar(50), value: data.module ?? null },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
}

/** Update an existing policy's value (admin-editable fields are just PolicyValue — key/type/module are seed-owned). */
export async function updatePolicyValue(policyKey, policyValue, actor) {
  const r = await query(
    `UPDATE dbo.SystemPolicy
        SET PolicyValue = @value, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE PolicyKey = @key AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    {
      key: { type: sql.NVarChar(100), value: policyKey },
      value: { type: sql.NVarChar(sql.MAX), value: policyValue ?? null },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
  return r.recordset[0].Affected > 0;
}

/* ==========================================================================
 * Policy Scope-Cascade Overrides (WP-4.3) — dbo.SystemPolicyOverride.
 * A Campus- or Program-scoped override of a global SystemPolicy value. See
 * services/system-config.service.js#resolvePolicy for the resolution order
 * this data feeds (Program > Campus > global > caller default).
 * ========================================================================== */

/** All active overrides for a given policy key (admin list view). */
export async function getPolicyOverrides(policyKey) {
  const r = await query(
    `SELECT OverrideId, PolicyKey, ScopeType, ScopeId, PolicyValue,
            CreatedBy, CreatedDate, ModifiedBy, ModifiedDate
       FROM dbo.SystemPolicyOverride
      WHERE PolicyKey = @key AND IsActive = 1
      ORDER BY ScopeType, ScopeId`,
    { key: { type: sql.NVarChar(100), value: policyKey } }
  );
  return r.recordset;
}

/** A single active override row by id (used to authorize/echo a delete). */
export async function findPolicyOverride(overrideId) {
  const r = await query(
    `SELECT OverrideId, PolicyKey, ScopeType, ScopeId, PolicyValue
       FROM dbo.SystemPolicyOverride WHERE OverrideId = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: overrideId } }
  );
  return r.recordset[0] ?? null;
}

/**
 * Batch-read overrides for a set of policy keys, restricted to the caller's
 * effective Campus/Program scope — one round trip regardless of key count,
 * mirroring getPolicyMap's own IN(...) batching. Shape:
 *   { [policyKey]: { Campus?: value, Program?: value } }
 */
export async function getOverrideMap(keys, { campusId, programId, facultyId } = {}) {
  if (!keys?.length || (campusId == null && programId == null && facultyId == null)) return {};
  const placeholders = keys.map((_, i) => `@k${i}`).join(',');
  const params = {};
  keys.forEach((k, i) => { params[`k${i}`] = { type: sql.NVarChar(100), value: k }; });
  params.campusId = { type: sql.Int, value: campusId ?? null };
  params.programId = { type: sql.Int, value: programId ?? null };
  params.facultyId = { type: sql.Int, value: facultyId ?? null };
  const r = await query(
    `SELECT PolicyKey, ScopeType, ScopeId, PolicyValue
       FROM dbo.SystemPolicyOverride
      WHERE PolicyKey IN (${placeholders}) AND IsActive = 1
        AND ( (@programId IS NOT NULL AND ScopeType = N'Program' AND ScopeId = @programId)
           OR (@facultyId IS NOT NULL AND ScopeType = N'Faculty' AND ScopeId = @facultyId)
           OR (@campusId  IS NOT NULL AND ScopeType = N'Campus'  AND ScopeId = @campusId) )`,
    params
  );
  const map = {};
  for (const row of r.recordset) {
    (map[row.PolicyKey] ??= {})[row.ScopeType] = row.PolicyValue;
  }
  return map;
}

/** True if a given scope id exists (and is active) in the table its ScopeType names — the
 * application-layer stand-in for the FK that ScopeId's polymorphism rules out. */
export async function scopeExists(scopeType, scopeId) {
  const SCOPE_TABLES = {
    Campus: ['dbo.Campus', 'CampusId'],
    Faculty: ['dbo.Faculty', 'FacultyId'],
    Program: ['dbo.Program', 'ProgramId'],
  };
  const entry = SCOPE_TABLES[scopeType];
  if (!entry) return false;
  const [table, idCol] = entry;
  const r = await query(
    `SELECT 1 AS X FROM ${table} WHERE ${idCol} = @id AND IsActive = 1`,
    { id: { type: sql.Int, value: scopeId } }
  );
  return r.recordset.length > 0;
}

/** A program's owning FacultyId — lets a Program-scoped caller inherit Faculty overrides. */
export async function getFacultyIdForProgram(programId) {
  const r = await query(
    `SELECT FacultyId FROM dbo.Program WHERE ProgramId = @id`,
    { id: { type: sql.Int, value: programId } }
  );
  return r.recordset[0]?.FacultyId ?? null;
}

/** Create or reactivate/update a (PolicyKey, ScopeType, ScopeId) override. Returns its OverrideId. */
export async function upsertPolicyOverride({ policyKey, scopeType, scopeId, value }, actor) {
  const params = {
    key: { type: sql.NVarChar(100), value: policyKey },
    scopeType: { type: sql.NVarChar(20), value: scopeType },
    scopeId: { type: sql.Int, value: scopeId },
    value: { type: sql.NVarChar(sql.MAX), value: value ?? null },
    actor: { type: sql.NVarChar(100), value: actor },
  };
  // MERGE matches on the triple regardless of IsActive, so a previously-deleted
  // override at the same (key, scope) is revived rather than colliding with
  // the UNIQUE(PolicyKey, ScopeType, ScopeId) constraint on a fresh INSERT.
  await query(
    `MERGE dbo.SystemPolicyOverride AS tgt
     USING (SELECT @key AS PolicyKey, @scopeType AS ScopeType, @scopeId AS ScopeId) AS src
        ON tgt.PolicyKey = src.PolicyKey AND tgt.ScopeType = src.ScopeType AND tgt.ScopeId = src.ScopeId
      WHEN MATCHED THEN
        UPDATE SET PolicyValue = @value, ModifiedBy = @actor, ModifiedDate = GETUTCDATE(), IsActive = 1
      WHEN NOT MATCHED THEN
        INSERT (PolicyKey, ScopeType, ScopeId, PolicyValue, CreatedBy)
        VALUES (@key, @scopeType, @scopeId, @value, @actor);`,
    params
  );
  const r = await query(
    `SELECT OverrideId FROM dbo.SystemPolicyOverride WHERE PolicyKey = @key AND ScopeType = @scopeType AND ScopeId = @scopeId`,
    params
  );
  return r.recordset[0]?.OverrideId ?? null;
}

/** Soft-delete an override. Returns true if a row was affected. */
export async function deletePolicyOverride(overrideId, actor) {
  const r = await query(
    `UPDATE dbo.SystemPolicyOverride
        SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE OverrideId = @id AND IsActive = 1;
     SELECT @@ROWCOUNT AS Affected;`,
    {
      id: { type: sql.Int, value: overrideId },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
  return r.recordset[0].Affected > 0;
}

export default {
  listPolicies,
  findPolicy,
  getPolicyMap,
  ensurePolicyDefault,
  updatePolicyValue,
  getPolicyOverrides,
  findPolicyOverride,
  getOverrideMap,
  scopeExists,
  getFacultyIdForProgram,
  upsertPolicyOverride,
  deletePolicyOverride,
};
