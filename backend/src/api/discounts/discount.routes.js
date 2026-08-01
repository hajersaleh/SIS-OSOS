/**
 * @file api/discounts/discount.routes.js
 * @description Organization + Discounts router (WP-2.1, mounted at /discounts).
 *
 * Staff (ORGANIZATION.*, DISCOUNTS.*): manage the Organization partner
 *   catalogue, the Discount catalogue, Organization<->Discount agreements,
 *   and grant/approve/reject/revoke per-student discount awards.
 *
 * Importing discount.service.js here (top-level) is what makes the
 * financeHooks.discountResolver registration run at server boot — Express
 * route files are imported eagerly via api/index.js's tryImportRouter, so
 * simply mounting this router is enough to wire the finance extension point
 * without ever touching finance.service.js/.repository.js.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import { asyncHandler } from '../../shared/errors.js';
import { actorContext, ok } from '../_helpers.js';
import discountService from '../../services/discount.service.js';
import {
  idParam,
  studentDiscountIdParam,
  organizationIdParam,
  studentIdParam,
  listQuery,
  discountListQuery,
  createOrganizationSchema,
  updateOrganizationSchema,
  createDiscountSchema,
  updateDiscountSchema,
  createAgreementSchema,
  grantSchema,
  rejectSchema,
} from './discount.schemas.js';

const router = Router();
router.use(authenticate);

/* ------------------------------ Organizations ------------------------------ */

router.get(
  '/organizations',
  requirePermission('ORGANIZATION', 'READ'),
  validate(listQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await discountService.listOrganizations({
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
  '/organizations',
  requirePermission('ORGANIZATION', 'CREATE'),
  validate(createOrganizationSchema),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.createOrganization(req.body, actorContext(req)), null, 201))
);

router.get(
  '/organizations/:id',
  requirePermission('ORGANIZATION', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await discountService.getOrganization(req.params.id)))
);

router.put(
  '/organizations/:id',
  requirePermission('ORGANIZATION', 'UPDATE'),
  validateAll({ params: idParam, body: updateOrganizationSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.updateOrganization(req.params.id, req.body, actorContext(req))))
);

router.get(
  '/organizations/:organizationId/agreements',
  requirePermission('ORGANIZATION', 'READ'),
  validate(organizationIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await discountService.listAgreementsForOrganization(req.params.organizationId)))
);

/* ------------------------------ Discount catalogue ------------------------------
   NOTE: this router is mounted at /discounts (api/index.js's MODULE_ROUTES), so
   routes here are declared relative to that — '/' is GET/POST /discounts,
   '/:id' is GET/PUT /discounts/:id, etc. Static segments ('/agreements',
   '/grant') are declared ahead of the '/:id' wildcard so they're never
   swallowed by it. */

router.get(
  '/',
  requirePermission('DISCOUNTS', 'READ'),
  validate(discountListQuery, 'query'),
  asyncHandler(async (req, res) => {
    const { rows, total, page, size } = await discountService.listDiscounts({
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
  '/',
  requirePermission('DISCOUNTS', 'CREATE'),
  validate(createDiscountSchema),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.createDiscount(req.body, actorContext(req)), null, 201))
);

/* ------------------------------ OrganizationDiscountAgreement ------------------------------ */

router.post(
  '/agreements',
  requirePermission('ORGANIZATION', 'UPDATE'),
  validate(createAgreementSchema),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.createAgreement(req.body, actorContext(req)), null, 201))
);

/* ------------------------------ StudentDiscount grant/approve/reject/revoke ------------------------------ */

router.post(
  '/grant',
  requirePermission('DISCOUNTS', 'CREATE'),
  validate(grantSchema),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.grantStudentDiscount(req.body, actorContext(req)), null, 201))
);

router.post(
  '/:studentDiscountId/approve',
  requirePermission('DISCOUNTS', 'APPROVE'),
  validate(studentDiscountIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.approveStudentDiscount(req.params.studentDiscountId, actorContext(req))))
);

router.post(
  '/:studentDiscountId/reject',
  requirePermission('DISCOUNTS', 'APPROVE'),
  validateAll({ params: studentDiscountIdParam, body: rejectSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.rejectStudentDiscount(req.params.studentDiscountId, req.body.reason, actorContext(req))))
);

router.post(
  '/:studentDiscountId/revoke',
  requirePermission('DISCOUNTS', 'APPROVE'),
  validate(studentDiscountIdParam, 'params'),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.revokeStudentDiscount(req.params.studentDiscountId, actorContext(req))))
);

router.get(
  '/:id',
  requirePermission('DISCOUNTS', 'READ'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await discountService.getDiscount(req.params.id)))
);

router.put(
  '/:id',
  requirePermission('DISCOUNTS', 'UPDATE'),
  validateAll({ params: idParam, body: updateDiscountSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await discountService.updateDiscount(req.params.id, req.body, actorContext(req))))
);

router.get(
  '/students/:studentId/discounts',
  requirePermission('DISCOUNTS', 'READ'),
  validate(studentIdParam, 'params'),
  asyncHandler(async (req, res) => ok(res, await discountService.getStudentDiscounts(req.params.studentId)))
);

export default router;
