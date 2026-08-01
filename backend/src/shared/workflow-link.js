/**
 * @file shared/workflow-link.js
 * @description Shared helper for linking a module's own approval action to a
 * data-driven Workflow Engine instance, so no module hardcodes an approval
 * hierarchy (CLAUDE.md: "No workflow should be hardcoded").
 *
 * Two directions exist and both must stay consistent:
 *   module -> engine : the module's own approve/reject endpoint fires, and the
 *                      mirrored instance is advanced via `syncDecision`.
 *   engine -> module : an approver acts from the /admin/workflows inbox, the
 *                      engine emits a decision, and the module's `onDecided`
 *                      handler applies the business effect.
 *
 * Both paths converge on the same module function, which must be idempotent —
 * every consumer re-reads the entity and no-ops when it is already terminal.
 *
 * Generalized from the adapter written for assessment/services/grading.service.js.
 */

import wfService from '../engine/workflow/workflow.service.js';

/**
 * Start a workflow instance for an entity. Never throws into the business path:
 * an unpublished/step-less definition (WFL-E-001/002) or an already-open
 * instance must not block the underlying record from being created.
 *
 * @param {string} code - WorkflowDefinition.WorkflowCode (e.g. 'WF-FIN-REFUND')
 * @param {string} entityType
 * @param {number} entityId
 * @param {{ initiatedByUserId?: number|null, context?: object, auditCtx?: object }} [opts]
 * @returns {Promise<number|null>} instanceId, or null when no instance was started
 */
export async function startWorkflow(code, entityType, entityId, opts = {}) {
  try {
    const { instanceId } = await wfService.submit(code, entityType, entityId, {
      initiatedByUserId: opts.initiatedByUserId ?? null,
      context: opts.context,
      auditCtx: opts.auditCtx,
    });
    return instanceId;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[workflow-link] ${code} submit for ${entityType}#${entityId} failed:`, err.message);
    return null;
  }
}

/**
 * Mirror a module-side decision onto its workflow instance.
 *
 * The actor has already cleared the module route's own RBAC gate. If they are
 * not the assigned approver for the instance's current step, fall back to the
 * audited Override path rather than leaving a permanently-open instance that
 * would block the entity from ever being resubmitted.
 *
 * @param {number|null} instanceId
 * @param {'Approve'|'Reject'|'Cancel'} action
 * @param {{ userId?: number|null, by?: string, reason?: string, auditCtx?: object }} [opts]
 * @returns {Promise<void>}
 */
export async function syncDecision(instanceId, action, opts = {}) {
  if (!instanceId) return;
  const { userId, by, reason, auditCtx } = opts;
  const comment = reason ?? `${action} recorded by ${by ?? userId ?? 'system'} via the owning module`;
  try {
    await wfService.act(instanceId, action, { userId, comment, auditCtx });
  } catch {
    try {
      await wfService.act(instanceId, action, { userId, comment, override: true, auditCtx });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[workflow-link] ${action} on instance #${instanceId} failed:`, err.message);
    }
  }
}

/**
 * Subscribe to engine decisions for one entity type.
 *
 * The engine's onDecided fires for every workflow; this filters to the caller's
 * entity type and swallows handler errors so one module's failure cannot break
 * another's subscription.
 *
 * @param {string} entityType
 * @param {(payload: { entityId: number, status: string, instance: object }) => Promise<void>} handler
 */
export function onEntityDecided(entityType, handler) {
  wfService.onDecided(async (instance, status) => {
    if (instance?.EntityType !== entityType) return;
    try {
      await handler({ entityId: Number(instance.EntityId), status, instance });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[workflow-link] ${entityType} decision handler failed:`, err.message);
    }
  });
}

export default { startWorkflow, syncDecision, onEntityDecided };
