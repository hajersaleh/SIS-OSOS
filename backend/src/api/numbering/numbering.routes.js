/**
 * @file api/numbering/numbering.routes.js
 * @description Numbering-scheme administration (mounted at /api/v1/admin/numbering).
 *
 *   GET   /               all schemes
 *   GET   /:code          one scheme
 *   GET   /:code/preview  compose the NEXT number without consuming a serial
 *   PUT   /:code          update prefix/root/padding/separator/format/name
 *
 * CurrentSerial is intentionally not editable here — serial resets are a
 * year-rollover procedure (future phase) so numbers can never collide.
 */

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler, AppError } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import { emitAudit } from '../../shared/audit/audit.service.js';
import { query, sql } from '../../infra/db.js';

const codeParam = z.object({ code: z.string().trim().min(1).max(50) });
const schemeUpdate = z.object({
  schemeName: z.string().trim().min(1).max(200).optional(),
  prefix: z.string().trim().max(20).nullish(),
  root: z.string().trim().max(20).nullish(),
  padding: z.coerce.number().int().min(1).max(20).optional(),
  separator: z.string().max(5).nullish(),
  format: z.string().trim().max(200).nullish(),
}).strict();

const SCHEME_COLS = 'SchemeCode, SchemeName, Prefix, Root, CurrentSerial, Padding, Separator, Format, Module, IsActive, ModifiedDate';

async function findScheme(code) {
  const r = await query(
    `SELECT ${SCHEME_COLS} FROM NumberingScheme WHERE SchemeCode = @code`,
    { code: { type: sql.NVarChar(50), value: code } }
  );
  return r.recordset[0] ?? null;
}

/** Compose a number exactly as usp_Numbering_GetNext would (without consuming). */
function composeNumber(scheme, serial) {
  const padded = String(serial).padStart(scheme.Padding ?? 6, '0');
  if (scheme.Format) {
    return scheme.Format
      .replaceAll('{PREFIX}', scheme.Prefix ?? '')
      .replaceAll('{ROOT}', scheme.Root ?? '')
      .replaceAll('{SERIAL}', padded);
  }
  const sep = scheme.Separator ?? '-';
  return (
    (scheme.Prefix ? scheme.Prefix + sep : '') +
    (scheme.Root ? scheme.Root + sep : '') +
    padded
  );
}

const router = Router();
router.use(authenticate);

router.get('/', requirePermission('NUMBERING', 'READ'), asyncHandler(async (_req, res) => {
  const r = await query(`SELECT ${SCHEME_COLS} FROM NumberingScheme WHERE IsActive = 1 ORDER BY SchemeCode`);
  ok(res, r.recordset.map((sch) => ({ ...sch, NextNumberPreview: composeNumber(sch, sch.CurrentSerial + 1) })));
}));

router.get('/:code', requirePermission('NUMBERING', 'READ'), validate(codeParam, 'params'), asyncHandler(async (req, res) => {
  const scheme = await findScheme(req.params.code);
  if (!scheme) throw AppError.notFound('NumberingScheme', req.params.code);
  ok(res, { ...scheme, NextNumberPreview: composeNumber(scheme, scheme.CurrentSerial + 1) });
}));

router.get('/:code/preview', requirePermission('NUMBERING', 'READ'), validate(codeParam, 'params'), asyncHandler(async (req, res) => {
  const scheme = await findScheme(req.params.code);
  if (!scheme) throw AppError.notFound('NumberingScheme', req.params.code);
  ok(res, { schemeCode: scheme.SchemeCode, nextSerial: scheme.CurrentSerial + 1, nextNumber: composeNumber(scheme, scheme.CurrentSerial + 1) });
}));

router.put('/:code', requirePermission('NUMBERING', 'UPDATE'), validateAll({ params: codeParam, body: schemeUpdate }), asyncHandler(async (req, res) => {
  const before = await findScheme(req.params.code);
  if (!before) throw AppError.notFound('NumberingScheme', req.params.code);

  const d = req.body;
  await query(
    `UPDATE NumberingScheme SET
       SchemeName = COALESCE(@name, SchemeName),
       Prefix = COALESCE(@prefix, Prefix),
       Root = COALESCE(@root, Root),
       Padding = COALESCE(@padding, Padding),
       Separator = COALESCE(@separator, Separator),
       Format = COALESCE(@format, Format),
       ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
     WHERE SchemeCode = @code`,
    {
      code: { type: sql.NVarChar(50), value: req.params.code },
      name: { type: sql.NVarChar(200), value: d.schemeName ?? null },
      prefix: { type: sql.NVarChar(20), value: d.prefix ?? null },
      root: { type: sql.NVarChar(20), value: d.root ?? null },
      padding: { type: sql.Int, value: d.padding ?? null },
      separator: { type: sql.NVarChar(5), value: d.separator ?? null },
      format: { type: sql.NVarChar(200), value: d.format ?? null },
      actor: { type: sql.NVarChar(100), value: actorContext(req).actorName },
    }
  );

  const after = await findScheme(req.params.code);
  const ctx = actorContext(req);
  await emitAudit({
    correlationId: ctx.correlationId,
    userId: ctx.actorId,
    username: ctx.actorName,
    userType: ctx.userType,
    entityType: 'NumberingScheme',
    entityId: null,
    action: 'Update',
    module: 'Numbering',
    before,
    after,
    clientIp: ctx.clientIp,
    userAgent: ctx.userAgent,
  });
  ok(res, { ...after, NextNumberPreview: composeNumber(after, after.CurrentSerial + 1) });
}));

export default router;
