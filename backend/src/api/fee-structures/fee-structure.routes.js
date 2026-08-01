/**
 * @file api/fee-structures/fee-structure.routes.js
 * @description Fee Structure / Category Admin router (WP-2.6), mounted at
 * /fee-structures (see api/index.js's MODULE_ROUTES).
 *
 * Staff (FEE_STRUCTURE.*): manage the FeeCategory catalogue and the
 *   FeeStructure/FeeStructureItem priced catalogue (Program x AcademicYear x
 *   Campus x StudentCategory), including the publish/version workflow
 *   (activate requires FEE_STRUCTURE.APPROVE).
 *
 * Static segments ('/categories') are declared ahead of the '/:id' wildcard
 * so they are never swallowed by it (same pattern as discount.routes.js).
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import feeStructureService from '../../services/fee-structure.service.js';
import {
  idParam,
  categoryIdParam,
  itemIdParam,
  glAccountIdParam,
  glAccountListQuery,
  listQuery,
  structureListQuery,
  createFeeCategorySchema,
  updateFeeCategorySchema,
  createFeeStructureSchema,
  updateFeeStructureSchema,
  createFeeStructureItemSchema,
  updateFeeStructureItemSchema,
  createGLAccountSchema,
  updateGLAccountSchema,
} from './fee-structure.schemas.js';

const router = Router();
router.use(authenticate);

/* ------------------------------ FeeCategory (static, declared first) ------------------------------ */

router.get(
  '/categories',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await feeStructureService.listFeeCategories({
      isActive: req.query.isActive,
      search: req.query.search,
      page: req.query.page,
      size: req.query.size,
      offset: (req.query.page - 1) * req.query.size,
    });
    ok(res, rows, { total, page, size });
  })
);

router.post(
  '/categories',
  requirePermission('FEE_STRUCTURE', 'CREATE'),
  validate(createFeeCategorySchema),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.createFeeCategory(req.body, actorContext(req)), null, 201))
);

router.get(
  '/categories/:categoryId',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(categoryIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await feeStructureService.getFeeCategory(req.params.categoryId)))
);

router.put(
  '/categories/:categoryId',
  requirePermission('FEE_STRUCTURE', 'UPDATE'),
  validateAll({ params: categoryIdParam, body: updateFeeCategorySchema }),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.updateFeeCategory(req.params.categoryId, req.body, actorContext(req))))
);

router.delete(
  '/categories/:categoryId',
  requirePermission('FEE_STRUCTURE', 'DELETE'),
  validate(categoryIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.deleteFeeCategory(req.params.categoryId, actorContext(req))))
);

/* ------------------------------ GLAccount (static, declared ahead of the ':id' wildcard) ------------------------------ */

router.get(
  '/gl-accounts',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(glAccountListQuery, 'query'),
  asyncHandler(async (req, res) => ok(res, await feeStructureService.listGLAccounts({ isActive: req.query.isActive })))
);

router.post(
  '/gl-accounts',
  requirePermission('FEE_STRUCTURE', 'CREATE'),
  validate(createGLAccountSchema),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.createGLAccount(req.body, actorContext(req)), null, 201))
);

router.get(
  '/gl-accounts/:glAccountId',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(glAccountIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await feeStructureService.getGLAccount(req.params.glAccountId)))
);

router.put(
  '/gl-accounts/:glAccountId',
  requirePermission('FEE_STRUCTURE', 'UPDATE'),
  validateAll({ params: glAccountIdParam, body: updateGLAccountSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.updateGLAccount(req.params.glAccountId, req.body, actorContext(req))))
);

/* ------------------------------ FeeStructure ------------------------------ */

router.get(
  '/',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(structureListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await feeStructureService.listFeeStructures({
      programId: req.query.programId,
      academicYearId: req.query.academicYearId,
      campusId: req.query.campusId,
      status: req.query.status,
      search: req.query.search,
      page: req.query.page,
      size: req.query.size,
      offset: (req.query.page - 1) * req.query.size,
    });
    ok(res, rows, { total, page, size });
  })
);

router.post(
  '/',
  requirePermission('FEE_STRUCTURE', 'CREATE'),
  validate(createFeeStructureSchema),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.createFeeStructure(req.body, actorContext(req)), null, 201))
);

router.get(
  '/:id',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await feeStructureService.getFeeStructure(req.params.id)))
);

router.put(
  '/:id',
  requirePermission('FEE_STRUCTURE', 'UPDATE'),
  validateAll({ params: idParam, body: updateFeeStructureSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.updateFeeStructure(req.params.id, req.body, actorContext(req))))
);

router.delete(
  '/:id',
  requirePermission('FEE_STRUCTURE', 'DELETE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.deleteFeeStructure(req.params.id, actorContext(req))))
);

router.post(
  '/:id/activate',
  requirePermission('FEE_STRUCTURE', 'APPROVE'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.activateFeeStructure(req.params.id, actorContext(req))))
);

/* ------------------------------ FeeStructureItem ------------------------------ */

router.get(
  '/:id/items',
  requirePermission('FEE_STRUCTURE', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await feeStructureService.listFeeStructureItems(req.params.id)))
);

router.post(
  '/:id/items',
  requirePermission('FEE_STRUCTURE', 'CREATE'),
  validateAll({ params: idParam, body: createFeeStructureItemSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.createFeeStructureItem(req.params.id, req.body, actorContext(req)), null, 201))
);

router.put(
  '/:id/items/:itemId',
  requirePermission('FEE_STRUCTURE', 'UPDATE'),
  validateAll({ params: itemIdParam, body: updateFeeStructureItemSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.updateFeeStructureItem(req.params.id, req.params.itemId, req.body, actorContext(req))))
);

router.delete(
  '/:id/items/:itemId',
  requirePermission('FEE_STRUCTURE', 'DELETE'),
  validate(itemIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await feeStructureService.deleteFeeStructureItem(req.params.id, req.params.itemId, actorContext(req))))
);

export default router;
