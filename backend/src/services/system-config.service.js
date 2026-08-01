/**
 * @file services/system-config.service.js
 * @description System Configuration business logic — validated read/write
 * over the generic SystemPolicy key/value store. Value validation matches
 * the table's own DataType CHECK constraint (String/Int/Decimal/Bool/Date/Json)
 * so a bad admin edit fails with a clear 400 instead of a silent write that
 * later breaks whatever code reads it back (e.g. Grading's standing engine).
 */

import repo from '../repositories/system-config.repository.js';
import { AppError } from '../shared/errors.js';
import { emitAudit } from '../shared/audit/audit.service.js';
import { removeUploadedFile } from '../shared/upload.js';

const MODULE = 'SystemConfig';

function audit(ctx, action, entityId, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'SystemPolicy',
    entityId,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

function validateValue(dataType, value) {
  if (value === null || value === undefined || value === '') return;
  switch (dataType) {
    case 'Int':
      if (!Number.isInteger(Number(value))) throw AppError.badRequest(`Value must be an integer for this setting`);
      break;
    case 'Decimal':
      if (Number.isNaN(Number(value))) throw AppError.badRequest(`Value must be a number for this setting`);
      break;
    case 'Bool':
      if (!['true', 'false'].includes(String(value).toLowerCase())) throw AppError.badRequest(`Value must be true/false for this setting`);
      break;
    case 'Date':
      if (Number.isNaN(Date.parse(value))) throw AppError.badRequest(`Value must be a valid date for this setting`);
      break;
    case 'Json':
      try { JSON.parse(value); } catch { throw AppError.badRequest(`Value must be valid JSON for this setting`); }
      break;
    default:
      break; // String — anything goes
  }
}

export async function listPolicies(module) {
  return repo.listPolicies(module);
}

const BRANDING_KEYS = [
  'org.name',
  'org.themePrimaryColor',
  'org.themeSecondaryColor',
  'org.logoUrl',
  'org.loginBackgroundUrl',
];

/**
 * Org name + theme colors + uploaded asset URLs — deliberately NOT gated by
 * SYSTEM_CONFIG:READ (Super-Admin-only) because branding has to render for
 * every signed-in user, and the login screen itself, to have any effect.
 * Full policy CRUD (incl. sensitive keys like academic standing thresholds)
 * stays behind SYSTEM_CONFIG on the routes below.
 */
export async function getBranding() {
  const map = await repo.getPolicyMap(BRANDING_KEYS);
  return {
    name: map['org.name'] ?? 'SIS',
    themePrimaryColor: map['org.themePrimaryColor'] ?? null,
    themeSecondaryColor: map['org.themeSecondaryColor'] ?? null,
    logoUrl: map['org.logoUrl'] || null,
    loginBackgroundUrl: map['org.loginBackgroundUrl'] || null,
  };
}

/** Save an uploaded logo/background file's served URL to its policy key, removing the previous file. */
async function saveBrandingAsset(policyKey, fileUrl, ctx) {
  const existing = await repo.findPolicy(policyKey);
  if (!existing) throw AppError.notFound('SystemPolicy', policyKey);

  await repo.updatePolicyValue(policyKey, fileUrl, ctx.actorName);
  await audit(ctx, 'Update', policyKey, { before: { value: existing.PolicyValue }, after: { value: fileUrl } });

  if (existing.PolicyValue) removeUploadedFile(existing.PolicyValue);
  return repo.findPolicy(policyKey);
}

export async function saveLogo(fileUrl, ctx) {
  return saveBrandingAsset('org.logoUrl', fileUrl, ctx);
}

export async function saveLoginBackground(fileUrl, ctx) {
  return saveBrandingAsset('org.loginBackgroundUrl', fileUrl, ctx);
}

export async function updatePolicy(policyKey, policyValue, ctx) {
  const existing = await repo.findPolicy(policyKey);
  if (!existing) throw AppError.notFound('SystemPolicy', policyKey);
  validateValue(existing.DataType, policyValue);

  const updated = await repo.updatePolicyValue(policyKey, policyValue, ctx.actorName);
  if (!updated) throw AppError.notFound('SystemPolicy', policyKey);

  await audit(ctx, 'Update', policyKey, { before: { value: existing.PolicyValue }, after: { value: policyValue } });
  return repo.findPolicy(policyKey);
}

// ============================================================================
// Policy Scope-Cascade Resolver (WP-4.3)
// ============================================================================
// dbo.SystemPolicy is a flat global key/value store — every reader (Grading's
// standing thresholds, Timetable's teaching-load caps, etc.) got the exact
// same value for every Campus/Program. SystemPolicyOverride (37_PolicyScope
// Override.sql) adds a Campus- or Program-scoped override on top; resolvePolicy
// / resolvePolicies below are the read path every other service should call
// instead of repo.getPolicyMap() directly once it has a Campus/Program to
// scope against. Resolution order: Program override > Campus override >
// global SystemPolicy.PolicyValue > caller-supplied fallbackDefault.
//
// Deliberately exported from this file (not a new shared/ module): it is a
// thin read over the same repo pair this file already owns, and this file's
// own imports (repo, errors, audit, upload) create no circular-dependency
// risk for the other services (grading/timetable) that need to import it.

function auditOverride(ctx, action, overrideKey, snap = {}) {
  return emitAudit({
    correlationId: ctx?.correlationId,
    userId: ctx?.actorId,
    username: ctx?.actorName,
    userType: ctx?.userType,
    entityType: 'SystemPolicyOverride',
    entityId: overrideKey,
    action,
    module: MODULE,
    before: snap.before ?? null,
    after: snap.after ?? null,
    clientIp: ctx?.clientIp,
    userAgent: ctx?.userAgent,
  });
}

const SCOPE_TYPES = ['Campus', 'Faculty', 'Program'];

async function assertValidScope(scopeType, scopeId) {
  if (!SCOPE_TYPES.includes(scopeType)) {
    throw AppError.badRequest(`scopeType must be one of: ${SCOPE_TYPES.join(', ')}`);
  }
  if (!Number.isInteger(Number(scopeId))) {
    throw AppError.badRequest('scopeId must be an integer');
  }
  const exists = await repo.scopeExists(scopeType, scopeId);
  if (!exists) throw AppError.notFound(scopeType, scopeId);
}

/** List active overrides for a policy key (admin UI). */
export async function listPolicyOverrides(policyKey) {
  const policy = await repo.findPolicy(policyKey);
  if (!policy) throw AppError.notFound('SystemPolicy', policyKey);
  return repo.getPolicyOverrides(policyKey);
}

/** Create (or reactivate) a Campus/Program-scoped override for a policy key. */
export async function createPolicyOverride(policyKey, { scopeType, scopeId, value }, ctx) {
  const policy = await repo.findPolicy(policyKey);
  if (!policy) throw AppError.notFound('SystemPolicy', policyKey);
  await assertValidScope(scopeType, scopeId);
  validateValue(policy.DataType, value);

  const overrideId = await repo.upsertPolicyOverride({ policyKey, scopeType, scopeId, value }, ctx.actorName);
  await auditOverride(ctx, 'Create', `${policyKey}:${scopeType}:${scopeId}`, {
    after: { policyKey, scopeType, scopeId, value },
  });
  return { overrideId, overrides: await repo.getPolicyOverrides(policyKey) };
}

/** Remove a policy override (soft-delete). */
export async function deletePolicyOverride(policyKey, overrideId, ctx) {
  const existing = await repo.findPolicyOverride(overrideId);
  if (!existing || existing.PolicyKey !== policyKey) {
    throw AppError.notFound('SystemPolicyOverride', overrideId);
  }
  const deleted = await repo.deletePolicyOverride(overrideId, ctx.actorName);
  if (!deleted) throw AppError.notFound('SystemPolicyOverride', overrideId);

  await auditOverride(ctx, 'Delete', `${policyKey}:${existing.ScopeType}:${existing.ScopeId}`, {
    before: { policyKey, scopeType: existing.ScopeType, scopeId: existing.ScopeId, value: existing.PolicyValue },
  });
  return { overrideId, deleted: true };
}

/**
 * Resolve multiple policy keys at once through the scope cascade — the
 * multi-key convenience every real caller needs (mirrors assessment
 * .repository.js#getPolicies / system-config.repository.js#getPolicyMap).
 * @param {string[]} policyKeys
 * @param {{campusId?:number|null, programId?:number|null}} [scope]
 * @param {object} [defaults] - per-key fallback used only when neither an
 *   override nor a global SystemPolicy row resolves a key.
 * @returns {Promise<Record<string, string|null>>}
 */
export async function resolvePolicies(policyKeys, scope = {}, defaults = {}) {
  if (!policyKeys?.length) return {};
  const { campusId = null, programId = null } = scope ?? {};
  let { facultyId = null } = scope ?? {};

  // A caller that knows the program (grading, degree audit) shouldn't also have
  // to look up its faculty to pick up a faculty-wide policy — derive it.
  if (facultyId == null && programId != null) {
    facultyId = await repo.getFacultyIdForProgram(programId);
  }

  const [globalMap, overrideMap] = await Promise.all([
    repo.getPolicyMap(policyKeys),
    repo.getOverrideMap(policyKeys, { campusId, programId, facultyId }),
  ]);

  const resolved = {};
  for (const key of policyKeys) {
    const overrides = overrideMap[key] ?? {};
    // Narrowest scope wins: Program > Faculty > Campus > Institution-wide
    // (the global SystemPolicy row) > caller fallback.
    if (programId != null && overrides.Program !== undefined) {
      resolved[key] = overrides.Program;
    } else if (facultyId != null && overrides.Faculty !== undefined) {
      resolved[key] = overrides.Faculty;
    } else if (campusId != null && overrides.Campus !== undefined) {
      resolved[key] = overrides.Campus;
    } else if (globalMap[key] !== undefined) {
      resolved[key] = globalMap[key];
    } else {
      resolved[key] = defaults[key] ?? null;
    }
  }
  return resolved;
}

/**
 * Resolve a single policy key through the scope cascade (Program > Campus >
 * global > fallbackDefault). Thin wrapper over resolvePolicies for call sites
 * that only need one key.
 * @param {string} policyKey
 * @param {{campusId?:number|null, programId?:number|null}} [scope]
 * @param {*} [fallbackDefault]
 */
export async function resolvePolicy(policyKey, scope = {}, fallbackDefault) {
  const resolved = await resolvePolicies([policyKey], scope, { [policyKey]: fallbackDefault });
  return resolved[policyKey];
}

export default {
  listPolicies,
  getBranding,
  updatePolicy,
  saveLogo,
  saveLoginBackground,
  listPolicyOverrides,
  createPolicyOverride,
  deletePolicyOverride,
  resolvePolicy,
  resolvePolicies,
};
