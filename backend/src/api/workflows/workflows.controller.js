/**
 * @file api/workflows/workflows.controller.js
 * @description Thin HTTP layer over the workflow engine: definition
 * administration, publication (with validation), the approvals inbox, and
 * instance actions.
 */

import { asyncHandler, AppError } from '../../shared/errors.js';
import { parsePagination, buildMetaResponse } from '../../shared/pagination.js';
import wfRepo from '../../engine/workflow/workflow.repository.js';
import wfService from '../../engine/workflow/workflow.service.js';
import { auditEmit } from '../../shared/audit/middleware.js';

/** GET /admin/workflows — definition register. */
export const listDefinitions = asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, { allowedFilters: ['module'] });
  const { rows, total } = await wfRepo.listDefinitions({
    offset: pg.offset,
    size: pg.size,
    module: req.query.module,
  });
  res.json({ data: rows, error: null, meta: buildMetaResponse(total, pg.page, pg.size) });
});

/** GET /admin/workflows/:id — definition with steps. */
export const getDefinition = asyncHandler(async (req, res) => {
  const definition = await wfRepo.getDefinitionById(req.params.id);
  if (!definition) throw AppError.notFound('WorkflowDefinition', req.params.id);
  const steps = await wfRepo.getSteps(definition.DefinitionId);
  res.json({ data: { ...definition, steps }, error: null, meta: null });
});

/** PUT /admin/workflows/:id/steps — replace the step list (unpublished only). */
export const replaceSteps = asyncHandler(async (req, res) => {
  const definition = await wfRepo.getDefinitionById(req.params.id);
  if (!definition) throw AppError.notFound('WorkflowDefinition', req.params.id);
  if (definition.IsPublished) {
    throw AppError.conflict('Unpublish the definition (or create a new version) before editing steps');
  }
  await wfRepo.replaceSteps(definition.DefinitionId, req.body.steps, req.user.username ?? String(req.user.id));
  await auditEmit(req.audit, {
    action: 'Update',
    entityType: 'WorkflowDefinition',
    entityId: definition.DefinitionId,
    after: { steps: req.body.steps.map((s) => s.stepName) },
  });
  const steps = await wfRepo.getSteps(definition.DefinitionId);
  res.json({ data: { ...definition, steps }, error: null, meta: null });
});

/** POST /admin/workflows/:id/publish — validate then publish. */
export const publish = asyncHandler(async (req, res) => {
  const validation = await wfService.validateDefinition(req.params.id);
  if (!validation.valid) {
    throw AppError.unprocessable('Definition failed validation', validation.problems.map((message) => ({ message })));
  }
  await wfRepo.setPublished(req.params.id, true, req.user.username ?? String(req.user.id));
  await auditEmit(req.audit, {
    action: 'Approve',
    entityType: 'WorkflowDefinition',
    entityId: req.params.id,
    metadata: { published: true },
  });
  res.json({ data: { published: true }, error: null, meta: null });
});

/** POST /admin/workflows/:id/unpublish */
export const unpublish = asyncHandler(async (req, res) => {
  await wfRepo.setPublished(req.params.id, false, req.user.username ?? String(req.user.id));
  await auditEmit(req.audit, {
    action: 'Update',
    entityType: 'WorkflowDefinition',
    entityId: req.params.id,
    metadata: { published: false },
  });
  res.json({ data: { published: false }, error: null, meta: null });
});

/** GET /admin/workflows/inbox — the acting user's pending approvals. */
export const myInbox = asyncHandler(async (req, res) => {
  const pg = parsePagination(req.query, {});
  const { rows, total } = await wfService.myPending(Number(req.user.id), pg);
  res.json({ data: rows, error: null, meta: buildMetaResponse(total, pg.page, pg.size) });
});

/** GET /admin/workflows/instances/:id — instance detail + history. */
export const getInstance = asyncHandler(async (req, res) => {
  res.json({ data: await wfService.getInstanceDetail(req.params.id), error: null, meta: null });
});

/** POST /admin/workflows/instances/:id/action — Approve/Reject/Return/Cancel. */
export const actOnInstance = asyncHandler(async (req, res) => {
  const { action, comment, override } = req.body;
  const result = await wfService.act(req.params.id, action, {
    userId: Number(req.user.id),
    comment,
    override,
    auditCtx: req.audit,
  });
  res.json({ data: result, error: null, meta: null });
});

/** POST /admin/workflows/instances/:id/resubmit */
export const resubmitInstance = asyncHandler(async (req, res) => {
  const result = await wfService.resubmit(req.params.id, {
    userId: Number(req.user.id),
    auditCtx: req.audit,
  });
  res.json({ data: result, error: null, meta: null });
});

export default {
  listDefinitions,
  getDefinition,
  replaceSteps,
  publish,
  unpublish,
  myInbox,
  getInstance,
  actOnInstance,
  resubmitInstance,
};
