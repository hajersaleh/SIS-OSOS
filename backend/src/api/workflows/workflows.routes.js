/**
 * @file api/workflows/workflows.routes.js
 * @description Workflow module router (mounted at /api/v1/admin/workflows).
 *
 * Definition administration → WORKFLOW resource.
 * Inbox / instance actions  → WORKFLOW_INSTANCE resource (approvers are ordinary
 * users; the engine additionally enforces step-level assignment).
 * Override actions require WORKFLOW:APPROVE on top of the body flag.
 */

import { Router } from 'express';
import { authenticate, requirePermission } from '../../shared/auth/middleware.js';
import { validate, validateAll } from '../../shared/validation.js';
import {
  listQuerySchema,
  replaceStepsSchema,
  actionSchema,
  idParamSchema,
} from './workflows.schemas.js';
import * as ctrl from './workflows.controller.js';

const router = Router();
router.use(authenticate);

// --- Approvals inbox & instances (any authenticated approver) ---
router.get('/inbox', requirePermission('WORKFLOW_INSTANCE', 'READ'), ctrl.myInbox);
router.get(
  '/instances/:id',
  requirePermission('WORKFLOW_INSTANCE', 'READ'),
  validate(idParamSchema, 'params'),
  ctrl.getInstance
);
router.post(
  '/instances/:id/action',
  requirePermission('WORKFLOW_INSTANCE', 'APPROVE'),
  validateAll({ params: idParamSchema, body: actionSchema }),
  ctrl.actOnInstance
);
router.post(
  '/instances/:id/resubmit',
  requirePermission('WORKFLOW_INSTANCE', 'READ'),
  validate(idParamSchema, 'params'),
  ctrl.resubmitInstance
);

// --- Definition administration (workflow designers) ---
router.get('/', requirePermission('WORKFLOW', 'READ'), validate(listQuerySchema, 'query'), ctrl.listDefinitions);
router.get('/:id', requirePermission('WORKFLOW', 'READ'), validate(idParamSchema, 'params'), ctrl.getDefinition);
router.put(
  '/:id/steps',
  requirePermission('WORKFLOW', 'UPDATE'),
  validateAll({ params: idParamSchema, body: replaceStepsSchema }),
  ctrl.replaceSteps
);
router.post('/:id/publish', requirePermission('WORKFLOW', 'APPROVE'), validate(idParamSchema, 'params'), ctrl.publish);
router.post('/:id/unpublish', requirePermission('WORKFLOW', 'APPROVE'), validate(idParamSchema, 'params'), ctrl.unpublish);

export default router;
