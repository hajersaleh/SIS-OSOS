/**
 * @file engine/workflow/workflow.service.js
 * @description The data-driven workflow engine. Module services call
 * `submit(workflowCode, entityType, entityId, ...)` instead of hardcoding any
 * approval chain; approvers act through `act(instanceId, action, ...)`.
 *
 * State machine (universal, per PRD):
 *   Draft → Submitted → UnderReview → Approved | Rejected | Cancelled
 *                     ↘ Returned (back to initiator) → resubmit
 *
 * Authorization model for actions:
 *   - the current step's assigned user, OR
 *   - a holder of the step's assigned role, OR
 *   - an active delegate of the assigned user, OR
 *   - a WORKFLOW:APPROVE-with-override caller using `act(..., { override: true })`
 *     (logged as Override with a mandatory reason).
 *
 * On completion the engine emits `onDecided(instance, decision)` so module
 * services can react (generate offer, apply discount, …) and the notification
 * engine can fan out — no business logic lives inside the engine itself.
 */

import { AppError, ErrorCodes } from '../../shared/errors.js';
import { auditEmit } from '../../shared/audit/middleware.js';
import wfRepo from './workflow.repository.js';

/** Actions requiring a comment (governance rule). */
const COMMENT_REQUIRED = new Set(['Reject', 'Return', 'Override', 'Cancel']);

/**
 * Evaluate a WorkflowStep's SkipConditionJson against the instance's
 * ContextJson snapshot — the schema-declared "optional data-driven skip
 * rule" (Schema/19_Workflow_Engine.sql) that no prior build ever wired up.
 * Format: `{ "field": "<contextKey>", "equals": <value> }` or
 * `{ "field": "<contextKey>", "notEquals": <value> }`. A step with no
 * SkipConditionJson (or malformed JSON) is never skipped — the engine must
 * fail toward requiring MORE approval, not less.
 * @param {string|null} skipConditionJson
 * @param {object} context - parsed instance ContextJson
 * @returns {boolean} true if this step should be skipped
 */
function shouldSkipStep(skipConditionJson, context) {
  if (!skipConditionJson) return false;
  try {
    const cond = JSON.parse(skipConditionJson);
    if (!cond?.field) return false;
    const actual = context?.[cond.field];
    if (Object.prototype.hasOwnProperty.call(cond, 'equals')) return actual === cond.equals;
    if (Object.prototype.hasOwnProperty.call(cond, 'notEquals')) return actual !== cond.notEquals;
    return false;
  } catch {
    return false; // malformed condition never skips — fail closed toward requiring approval
  }
}

/**
 * The real next step after `fromIndex`, skipping any step whose
 * SkipConditionJson evaluates true against the instance's context.
 * @param {object[]} steps - ordered WorkflowStep rows for the definition
 * @param {number} fromIndex - index of the step just acted on (-1 to start from the first step)
 * @param {string|null} contextJson - instance ContextJson
 * @returns {object|null}
 */
function resolveNextStep(steps, fromIndex, contextJson) {
  let context = {};
  try {
    context = contextJson ? JSON.parse(contextJson) : {};
  } catch {
    context = {};
  }
  for (let i = fromIndex + 1; i < steps.length; i += 1) {
    if (!shouldSkipStep(steps[i].SkipConditionJson, context)) return steps[i];
  }
  return null;
}

/** @type {Array<(instance: object, decision: string) => Promise<void>>} */
const decisionSubscribers = [];

/**
 * Subscribe to workflow completion events (Approved/Rejected/Cancelled) and
 * step changes. Used by module services and the notification engine.
 * @param {(instance: object, decision: string) => Promise<void>} handler
 */
export function onDecided(handler) {
  decisionSubscribers.push(handler);
}

/** Fan out a decision to subscribers; a subscriber failure never breaks the flow. */
async function emitDecision(instance, decision) {
  for (const handler of decisionSubscribers) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await handler(instance, decision);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[workflow] decision subscriber failed for instance ${instance.InstanceId}:`, err.message);
    }
  }
}

/**
 * Start a workflow over an entity. One open instance per entity is enforced.
 * @param {string} workflowCode - e.g. 'WF-ADM-APP'
 * @param {string} entityType - e.g. 'AdmissionApplication'
 * @param {number} entityId
 * @param {object} opts
 * @param {number} opts.initiatedByUserId
 * @param {object} [opts.context] - business context snapshot (skip rules/display)
 * @param {object} [opts.auditCtx] - req.audit
 * @returns {Promise<{ instanceId: number, currentStep: object }>}
 */
export async function submit(workflowCode, entityType, entityId, { initiatedByUserId, context, auditCtx } = {}) {
  const published = await wfRepo.getPublishedDefinition(workflowCode);
  if (!published) {
    throw new AppError(422, 'WFL-E-001', `Workflow '${workflowCode}' has no published definition`);
  }
  const { definition, steps } = published;
  if (steps.length === 0) {
    throw new AppError(422, 'WFL-E-002', `Workflow '${workflowCode}' v${definition.Version} has no steps`);
  }

  const open = await wfRepo.getOpenInstanceForEntity(entityType, entityId);
  if (open) {
    throw AppError.conflict(
      `Entity ${entityType}#${entityId} already has an open workflow instance (#${open.InstanceId}, ${open.InstanceStatus})`
    );
  }

  const contextJson = context ? JSON.stringify(context) : null;
  const firstStep = resolveNextStep(steps, -1, contextJson);
  if (!firstStep) {
    throw new AppError(422, 'WFL-E-002', `Workflow '${workflowCode}' v${definition.Version} has no applicable step for this context (every step was skip-conditioned out)`);
  }
  const instanceId = await wfRepo.createInstance({
    workflowCode,
    definitionId: definition.DefinitionId,
    entityType,
    entityId,
    firstStepId: firstStep.StepId,
    initiatedByUserId,
    contextJson,
    actor: String(initiatedByUserId),
  });

  await auditEmit(auditCtx ?? {}, {
    action: 'Submit',
    entityType: 'WorkflowInstance',
    entityId: instanceId,
    after: { workflowCode, entityType, entityId, firstStep: firstStep.StepName },
  });

  return { instanceId, currentStep: firstStep };
}

/**
 * Whether a user may act on the instance's current step.
 * @param {object} step - current WorkflowStep row
 * @param {{ userId: number, roleIds: number[] }} actor
 * @returns {Promise<{ allowed: boolean, onBehalfOf: number | null }>}
 */
async function resolveActorAuthority(step, actor) {
  if (step.ApproverType === 'User' && step.AssignedUserId === actor.userId) {
    return { allowed: true, onBehalfOf: null };
  }
  if (step.ApproverType === 'Role' && step.AssignedRoleId && actor.roleIds.includes(step.AssignedRoleId)) {
    return { allowed: true, onBehalfOf: null };
  }
  // Delegation: acting for the step's assigned user under an active window.
  if (step.AssignedUserId && (await wfRepo.hasActiveDelegation(step.AssignedUserId, actor.userId))) {
    return { allowed: true, onBehalfOf: step.AssignedUserId };
  }
  return { allowed: false, onBehalfOf: null };
}

/**
 * Take an action on an instance's current step.
 * @param {number} instanceId
 * @param {'Approve'|'Reject'|'Return'|'Cancel'} action
 * @param {object} opts
 * @param {number} opts.userId - acting user
 * @param {string} [opts.comment] - mandatory for Reject/Return/Cancel/Override
 * @param {boolean} [opts.override] - Super-Admin override path (audited)
 * @param {object} [opts.auditCtx]
 * @returns {Promise<{ status: string, nextStep: object | null }>}
 */
export async function act(instanceId, action, { userId, comment, override = false, auditCtx } = {}) {
  if (!['Approve', 'Reject', 'Return', 'Cancel'].includes(action)) {
    throw AppError.badRequest(`Unsupported workflow action '${action}'`);
  }
  const effectiveAction = override ? 'Override' : action;
  if (COMMENT_REQUIRED.has(effectiveAction) && !comment?.trim()) {
    throw AppError.badRequest(`A comment is required when performing '${action}'`);
  }

  const instance = await wfRepo.getInstance(instanceId);
  if (!instance) throw AppError.notFound('WorkflowInstance', instanceId);
  if (!['Submitted', 'UnderReview', 'Returned'].includes(instance.InstanceStatus)) {
    throw AppError.conflict(`Instance is '${instance.InstanceStatus}' and cannot accept actions`);
  }

  const steps = await wfRepo.getSteps(instance.DefinitionId);
  const currentStep = steps.find((s) => s.StepId === instance.CurrentStepId) ?? null;
  let onBehalfOfUserId = null;

  // Cancel: only the initiator (or an override) may cancel, at any step.
  if (action === 'Cancel') {
    if (!override && instance.InitiatedByUserId !== userId) {
      throw AppError.forbidden('Only the initiator may cancel this workflow');
    }
  } else {
    if (!currentStep) {
      throw AppError.conflict('Instance has no current step; contact an administrator');
    }
    if (!override) {
      const roleIds = await wfRepo.getUserRoleIds(userId);
      const authority = await resolveActorAuthority(currentStep, { userId, roleIds });
      if (!authority.allowed) {
        throw AppError.forbidden('You are not the assigned approver for the current step');
      }
      onBehalfOfUserId = authority.onBehalfOf;
    }
    if (action === 'Return' && currentStep.AllowReturn === false) {
      throw AppError.conflict('This step does not allow returning to the initiator');
    }
  }

  // Resolve the transition.
  let nextStepId = null;
  let nextStatus;
  let nextStep = null;
  if (action === 'Approve') {
    const idx = steps.findIndex((s) => s.StepId === instance.CurrentStepId);
    nextStep = resolveNextStep(steps, idx, instance.ContextJson);
    if (nextStep) {
      nextStepId = nextStep.StepId;
      nextStatus = 'UnderReview';
    } else {
      nextStatus = 'Approved'; // last step approved → terminal
    }
  } else if (action === 'Reject') {
    nextStatus = 'Rejected';
  } else if (action === 'Return') {
    nextStatus = 'Returned';
    nextStepId = steps[0]?.StepId ?? null; // resubmission restarts at step 1
  } else {
    nextStatus = 'Cancelled';
  }

  await wfRepo.advanceInstance({
    instanceId,
    actionType: effectiveAction === 'Override' ? 'Override' : action,
    actorUserId: userId,
    onBehalfOfUserId,
    comment: comment ?? null,
    currentStepId: instance.CurrentStepId,
    nextStepId,
    nextStatus,
    actor: String(userId),
  });

  await auditEmit(auditCtx ?? {}, {
    action: action === 'Approve' ? 'Approve' : action === 'Reject' ? 'Reject' : 'Update',
    entityType: 'WorkflowInstance',
    entityId: instanceId,
    before: { status: instance.InstanceStatus, stepId: instance.CurrentStepId },
    after: { status: nextStatus, stepId: nextStepId },
    metadata: { workflowCode: instance.WorkflowCode, comment: comment ?? null, override },
  });

  if (['Approved', 'Rejected', 'Cancelled'].includes(nextStatus)) {
    await emitDecision({ ...instance, InstanceStatus: nextStatus }, nextStatus);
  }

  return { status: nextStatus, nextStep };
}

/**
 * Resubmit a Returned instance (initiator fixed the entity and sends it back).
 * @param {number} instanceId
 * @param {{ userId: number, auditCtx?: object }} opts
 * @returns {Promise<{ status: string }>}
 */
export async function resubmit(instanceId, { userId, auditCtx } = {}) {
  const instance = await wfRepo.getInstance(instanceId);
  if (!instance) throw AppError.notFound('WorkflowInstance', instanceId);
  if (instance.InstanceStatus !== 'Returned') {
    throw AppError.conflict(`Only 'Returned' instances can be resubmitted (current: '${instance.InstanceStatus}')`);
  }
  if (instance.InitiatedByUserId !== userId) {
    throw AppError.forbidden('Only the initiator may resubmit this workflow');
  }

  const steps = await wfRepo.getSteps(instance.DefinitionId);
  await wfRepo.advanceInstance({
    instanceId,
    actionType: 'Submit',
    actorUserId: userId,
    comment: null,
    currentStepId: instance.CurrentStepId,
    nextStepId: steps[0]?.StepId ?? null,
    nextStatus: 'Submitted',
    actor: String(userId),
  });

  await auditEmit(auditCtx ?? {}, {
    action: 'Submit',
    entityType: 'WorkflowInstance',
    entityId: instanceId,
    metadata: { resubmission: true },
  });

  return { status: 'Submitted' };
}

/**
 * Instance detail with steps and full action history.
 * @param {number} instanceId
 * @returns {Promise<object>}
 */
export async function getInstanceDetail(instanceId) {
  const instance = await wfRepo.getInstance(instanceId);
  if (!instance) throw AppError.notFound('WorkflowInstance', instanceId);
  const [steps, actions] = await Promise.all([
    wfRepo.getSteps(instance.DefinitionId),
    wfRepo.getActions(instanceId),
  ]);
  return { ...instance, steps, actions };
}

/**
 * Pending-approvals inbox for the acting user.
 * @param {number} userId
 * @param {{ offset: number, size: number }} pg
 * @returns {Promise<{ rows: object[], total: number }>}
 */
export async function myPending(userId, pg) {
  const roleIds = await wfRepo.getUserRoleIds(userId);
  return wfRepo.listPendingForUser({ userId, roleIds, offset: pg.offset, size: pg.size });
}

/**
 * Validate a definition's steps before publication: at least one step, contiguous
 * order, resolvable approver on every step.
 * @param {number} definitionId
 * @returns {Promise<{ valid: boolean, problems: string[] }>}
 */
export async function validateDefinition(definitionId) {
  const definition = await wfRepo.getDefinitionById(definitionId);
  if (!definition) throw AppError.notFound('WorkflowDefinition', definitionId);
  const steps = await wfRepo.getSteps(definitionId);

  const problems = [];
  if (steps.length === 0) problems.push('Definition has no steps');
  steps.forEach((s, i) => {
    if (s.StepOrder !== i + 1) problems.push(`Step order is not contiguous at position ${i + 1}`);
    if (s.ApproverType === 'Role' && !s.AssignedRoleId) problems.push(`Step '${s.StepName}': Role approver without AssignedRoleId`);
    if (s.ApproverType === 'User' && !s.AssignedUserId) problems.push(`Step '${s.StepName}': User approver without AssignedUserId`);
    if (s.ApproverType === 'Position' && !s.AssignedPositionCode) problems.push(`Step '${s.StepName}': Position approver without AssignedPositionCode`);
  });
  return { valid: problems.length === 0, problems };
}

export default {
  submit,
  act,
  resubmit,
  getInstanceDetail,
  myPending,
  validateDefinition,
  onDecided,
};
