/**
 * @file api/system-config/system-config.routes.js
 * @description System Configuration router (mounted at /api/v1/admin/system).
 * Generic key/value settings (`dbo.SystemPolicy`) — organization/branding
 * plus already-consumed thresholds like Grading's academic-standing cutoffs.
 * Per CLAUDE.md, System Configuration is Super Admin scope — no
 * ADMINISTRATOR grant was added (mirrors the Audit module's precedent);
 * only SUPER_ADMIN's `*:*` wildcard reaches this router.
 *
 * `/branding` is registered BEFORE `authenticate` and stays that way — it
 * has to be reachable by a genuinely anonymous request (the login screen
 * itself needs the org name/logo/background before anyone has signed in),
 * not just any signed-in user. Everything else requires auth, and policy
 * read/write additionally requires SYSTEM_CONFIG.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import { imageUpload } from '../../shared/upload.js';
import systemConfigService from '../../services/system-config.service.js';

const listQuery = z.object({ module: z.string().trim().max(50).optional() }).passthrough();
const keyParam = z.object({ key: z.string().trim().min(1).max(100) });
const updateSchema = z.object({ value: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).strict();

// Policy Scope-Cascade Overrides (WP-4.3) — Campus/Program-scoped values layered
// on top of a global SystemPolicy row. See system-config.service.js#resolvePolicy.
const overrideKeyParam = keyParam;
const overrideIdParam = z.object({
  key: z.string().trim().min(1).max(100),
  overrideId: z.coerce.number().int().positive(),
});
const overrideCreateSchema = z
  .object({
    // Mirrors CK_SystemPolicyOverride_ScopeType (Database/Schema/43).
    scopeType: z.enum(['Campus', 'Faculty', 'Program']),
    scopeId: z.coerce.number().int().positive(),
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  })
  .strict();

const logoUpload = imageUpload('branding', 'logo');
const loginBgUpload = imageUpload('branding', 'login-bg');

const router = Router();

/** Org name + theme colors + asset URLs — genuinely public, no `authenticate`. See file header. */
router.get(
  '/branding',
  asyncHandler(async (req, res) => ok(res, await systemConfigService.getBranding()))
);

router.use(authenticate);

router.get(
  '/policies',
  requirePermission('SYSTEM_CONFIG', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await systemConfigService.listPolicies(req.query.module)))
);

router.put(
  '/policies/:key',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  validateAll({ params: keyParam, body: updateSchema }),
  asyncHandler(async (req, res) => {
    const value = req.body.value === null || req.body.value === undefined ? null : String(req.body.value);
    ok(res, await systemConfigService.updatePolicy(req.params.key, value, actorContext(req)));
  })
);

router.get(
  '/policies/:key/overrides',
  requirePermission('SYSTEM_CONFIG', 'READ'),
  validate(overrideKeyParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await systemConfigService.listPolicyOverrides(req.params.key)))
);

router.post(
  '/policies/:key/overrides',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  validateAll({ params: overrideKeyParam, body: overrideCreateSchema }),
  asyncHandler(async (req, res) => {
    const { scopeType, scopeId } = req.body;
    const value = req.body.value === null || req.body.value === undefined ? null : String(req.body.value);
    ok(
      res,
      await systemConfigService.createPolicyOverride(
        req.params.key,
        { scopeType, scopeId, value },
        actorContext(req)
      )
    );
  })
);

router.delete(
  '/policies/:key/overrides/:overrideId',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  validateAll({ params: overrideIdParam }),
  asyncHandler(async (req, res) => {
    ok(
      res,
      await systemConfigService.deletePolicyOverride(req.params.key, req.params.overrideId, actorContext(req))
    );
  })
);

router.post(
  '/branding/logo',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  logoUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'file is required' }, meta: null });
    ok(res, await systemConfigService.saveLogo(`/uploads/branding/${req.file.filename}`, actorContext(req)));
  })
);

router.post(
  '/branding/login-background',
  requirePermission('SYSTEM_CONFIG', 'UPDATE'),
  loginBgUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ data: null, error: { code: 'VALIDATION_ERROR', message: 'file is required' }, meta: null });
    ok(res, await systemConfigService.saveLoginBackground(`/uploads/branding/${req.file.filename}`, actorContext(req)));
  })
);

export default router;
