/**
 * @file engine/workflow/workflow.repository.js
 * @description Data access for the workflow engine tables
 * (WorkflowDefinition → WorkflowStep → WorkflowInstance → WorkflowAction,
 * plus WorkflowDelegation). Data access only — the engine's rules live in
 * workflow.service.js.
 */

import { query, transaction, sql } from '../../infra/db.js';

// ---------------------------------------------------------------------------
// Definitions & steps
// ---------------------------------------------------------------------------

/**
 * Latest published definition (with ordered steps) for a workflow code.
 * @param {string} workflowCode
 * @returns {Promise<{ definition: object, steps: object[] } | null>}
 */
export async function getPublishedDefinition(workflowCode) {
  const defRes = await query(
    `SELECT TOP 1 DefinitionId, WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished
       FROM WorkflowDefinition
      WHERE WorkflowCode = @code AND IsPublished = 1 AND IsActive = 1
      ORDER BY Version DESC`,
    { code: { type: sql.NVarChar(50), value: workflowCode } }
  );
  const definition = defRes.recordset[0] ?? null;
  if (!definition) return null;

  const steps = await getSteps(definition.DefinitionId);
  return { definition, steps };
}

/**
 * Ordered active steps of a definition version.
 * @param {number} definitionId
 * @returns {Promise<object[]>}
 */
export async function getSteps(definitionId) {
  const res = await query(
    `SELECT StepId, DefinitionId, StepOrder, StepName, ApproverType,
            AssignedRoleId, AssignedUserId, AssignedPositionCode,
            SLAHours, EscalationRoleId, AllowReturn, SkipConditionJson
       FROM WorkflowStep
      WHERE DefinitionId = @definitionId AND IsActive = 1
      ORDER BY StepOrder`,
    { definitionId: { type: sql.Int, value: definitionId } }
  );
  return res.recordset;
}

/**
 * List definitions (admin screen), optionally filtered by module.
 * @param {{ offset: number, size: number, module?: string }} args
 * @returns {Promise<{ rows: object[], total: number }>}
 */
export async function listDefinitions({ offset, size, module }) {
  const params = {
    offset: { type: sql.Int, value: offset },
    size: { type: sql.Int, value: size },
    module: { type: sql.NVarChar(50), value: module ?? null },
  };
  const where = `WHERE IsActive = 1 AND (@module IS NULL OR Module = @module)`;

  const [rows, total] = await Promise.all([
    query(
      `SELECT DefinitionId, WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished,
              CreatedDate, ModifiedDate
         FROM WorkflowDefinition ${where}
        ORDER BY WorkflowCode, Version DESC
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
    query(`SELECT COUNT(*) AS total FROM WorkflowDefinition ${where}`, params).then(
      (r) => r.recordset[0].total
    ),
  ]);
  return { rows, total };
}

/**
 * Replace the step list of an (unpublished) definition atomically.
 * @param {number} definitionId
 * @param {Array<object>} steps - validated step DTOs
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function replaceSteps(definitionId, steps, actor) {
  await transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('definitionId', sql.Int, definitionId)
      .query('UPDATE WorkflowStep SET IsActive = 0, ModifiedDate = GETUTCDATE() WHERE DefinitionId = @definitionId');

    for (const [i, step] of steps.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('definitionId', sql.Int, definitionId)
        .input('stepOrder', sql.Int, i + 1)
        .input('stepName', sql.NVarChar(200), step.stepName)
        .input('approverType', sql.NVarChar(20), step.approverType)
        .input('assignedRoleId', sql.Int, step.assignedRoleId ?? null)
        .input('assignedUserId', sql.Int, step.assignedUserId ?? null)
        .input('assignedPositionCode', sql.NVarChar(50), step.assignedPositionCode ?? null)
        .input('slaHours', sql.Int, step.slaHours ?? null)
        .input('escalationRoleId', sql.Int, step.escalationRoleId ?? null)
        .input('allowReturn', sql.Bit, step.allowReturn === false ? 0 : 1)
        .input('createdBy', sql.NVarChar(100), actor)
        .query(
          `INSERT INTO WorkflowStep
             (DefinitionId, StepOrder, StepName, ApproverType, AssignedRoleId, AssignedUserId,
              AssignedPositionCode, SLAHours, EscalationRoleId, AllowReturn, CreatedBy)
           VALUES
             (@definitionId, @stepOrder, @stepName, @approverType, @assignedRoleId, @assignedUserId,
              @assignedPositionCode, @slaHours, @escalationRoleId, @allowReturn, @createdBy)`
        );
    }
  });
}

/**
 * Publish/unpublish a definition version.
 * @param {number} definitionId
 * @param {boolean} isPublished
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function setPublished(definitionId, isPublished, actor) {
  await query(
    `UPDATE WorkflowDefinition
        SET IsPublished = @isPublished, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE DefinitionId = @definitionId`,
    {
      definitionId: { type: sql.Int, value: definitionId },
      isPublished: { type: sql.Bit, value: isPublished ? 1 : 0 },
      actor: { type: sql.NVarChar(100), value: actor },
    }
  );
}

/**
 * @param {number} definitionId
 * @returns {Promise<object|null>}
 */
export async function getDefinitionById(definitionId) {
  const res = await query(
    `SELECT DefinitionId, WorkflowCode, WorkflowName, Module, EntityType, Version, IsPublished
       FROM WorkflowDefinition
      WHERE DefinitionId = @definitionId AND IsActive = 1`,
    { definitionId: { type: sql.Int, value: definitionId } }
  );
  return res.recordset[0] ?? null;
}

// ---------------------------------------------------------------------------
// Instances & actions
// ---------------------------------------------------------------------------

/**
 * @param {number} instanceId
 * @returns {Promise<object|null>}
 */
export async function getInstance(instanceId) {
  const res = await query(
    `SELECT InstanceId, WorkflowCode, DefinitionId, EntityType, EntityId, CurrentStepId,
            InstanceStatus, InitiatedByUserId, SubmittedDate, CompletedDate, ContextJson
       FROM WorkflowInstance
      WHERE InstanceId = @instanceId AND IsActive = 1`,
    { instanceId: { type: sql.Int, value: instanceId } }
  );
  return res.recordset[0] ?? null;
}

/**
 * Active (unfinished) instance for an entity, if any — used to block duplicates.
 * @param {string} entityType
 * @param {number} entityId
 * @returns {Promise<object|null>}
 */
export async function getOpenInstanceForEntity(entityType, entityId) {
  const res = await query(
    `SELECT TOP 1 InstanceId, WorkflowCode, InstanceStatus, CurrentStepId
       FROM WorkflowInstance
      WHERE EntityType = @entityType AND EntityId = @entityId AND IsActive = 1
        AND InstanceStatus IN (N'Draft', N'Submitted', N'UnderReview', N'Returned')
      ORDER BY InstanceId DESC`,
    {
      entityType: { type: sql.NVarChar(100), value: entityType },
      entityId: { type: sql.Int, value: entityId },
    }
  );
  return res.recordset[0] ?? null;
}

/**
 * Create a submitted instance positioned at its first step, logging the Submit
 * action in the same transaction.
 * @param {object} args
 * @returns {Promise<number>} new InstanceId
 */
export async function createInstance({ workflowCode, definitionId, entityType, entityId, firstStepId, initiatedByUserId, contextJson, actor }) {
  return transaction(async (_tx, makeRequest) => {
    const insert = await makeRequest()
      .input('workflowCode', sql.NVarChar(50), workflowCode)
      .input('definitionId', sql.Int, definitionId)
      .input('entityType', sql.NVarChar(100), entityType)
      .input('entityId', sql.Int, entityId)
      .input('firstStepId', sql.Int, firstStepId)
      .input('initiatedByUserId', sql.Int, initiatedByUserId)
      .input('contextJson', sql.NVarChar(sql.MAX), contextJson ?? null)
      .input('createdBy', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO WorkflowInstance
           (WorkflowCode, DefinitionId, EntityType, EntityId, CurrentStepId,
            InstanceStatus, InitiatedByUserId, SubmittedDate, ContextJson, CreatedBy)
         OUTPUT inserted.InstanceId
         VALUES
           (@workflowCode, @definitionId, @entityType, @entityId, @firstStepId,
            N'Submitted', @initiatedByUserId, GETUTCDATE(), @contextJson, @createdBy)`
      );
    const instanceId = insert.recordset[0].InstanceId;

    await makeRequest()
      .input('instanceId', sql.Int, instanceId)
      .input('stepId', sql.Int, firstStepId)
      .input('actorUserId', sql.Int, initiatedByUserId)
      .input('createdBy', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO WorkflowAction (InstanceId, StepId, ActionType, ActorUserId, CreatedBy)
         VALUES (@instanceId, @stepId, N'Submit', @actorUserId, @createdBy)`
      );

    return instanceId;
  });
}

/**
 * Advance an instance: log the action and set the new step/status atomically.
 * @param {object} args
 * @returns {Promise<void>}
 */
export async function advanceInstance({ instanceId, actionType, actorUserId, onBehalfOfUserId, comment, currentStepId, nextStepId, nextStatus, actor }) {
  await transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('instanceId', sql.Int, instanceId)
      .input('stepId', sql.Int, currentStepId)
      .input('actionType', sql.NVarChar(20), actionType)
      .input('actorUserId', sql.Int, actorUserId)
      .input('onBehalfOfUserId', sql.Int, onBehalfOfUserId ?? null)
      .input('comment', sql.NVarChar(2000), comment ?? null)
      .input('createdBy', sql.NVarChar(100), actor)
      .query(
        `INSERT INTO WorkflowAction
           (InstanceId, StepId, ActionType, ActorUserId, OnBehalfOfUserId, Comment, CreatedBy)
         VALUES (@instanceId, @stepId, @actionType, @actorUserId, @onBehalfOfUserId, @comment, @createdBy)`
      );

    await makeRequest()
      .input('instanceId', sql.Int, instanceId)
      .input('nextStepId', sql.Int, nextStepId ?? null)
      .input('nextStatus', sql.NVarChar(20), nextStatus)
      .input('actor', sql.NVarChar(100), actor)
      .query(
        `UPDATE WorkflowInstance
            SET CurrentStepId = @nextStepId,
                InstanceStatus = @nextStatus,
                CompletedDate = CASE WHEN @nextStatus IN (N'Approved', N'Rejected', N'Cancelled')
                                     THEN GETUTCDATE() ELSE CompletedDate END,
                ModifiedBy = @actor,
                ModifiedDate = GETUTCDATE()
          WHERE InstanceId = @instanceId`
      );
  });
}

/**
 * Action history of an instance (oldest first).
 * @param {number} instanceId
 * @returns {Promise<object[]>}
 */
export async function getActions(instanceId) {
  const res = await query(
    `SELECT wa.ActionId, wa.StepId, ws.StepName, wa.ActionType, wa.ActorUserId, u.Username AS ActorUsername,
            wa.OnBehalfOfUserId, wa.Comment, wa.ActionDate
       FROM WorkflowAction wa
       LEFT JOIN WorkflowStep ws ON ws.StepId = wa.StepId
       LEFT JOIN AppUser u ON u.UserId = wa.ActorUserId
      WHERE wa.InstanceId = @instanceId AND wa.IsActive = 1
      ORDER BY wa.ActionDate, wa.ActionId`,
    { instanceId: { type: sql.Int, value: instanceId } }
  );
  return res.recordset;
}

/**
 * Pending-approvals inbox for a user (their roles + direct assignments +
 * active delegations), read from vw_WorkflowPendingApprovals.
 * @param {{ userId: number, roleIds: number[], offset: number, size: number }} args
 * @returns {Promise<{ rows: object[], total: number }>}
 */
export async function listPendingForUser({ userId, roleIds, offset, size }) {
  const roleCsv = (roleIds ?? []).join(',') || '0';
  // Role ids are server-derived integers (never user input); the CSV is joined
  // via STRING_SPLIT with a parameter for safety anyway.
  const params = {
    userId: { type: sql.Int, value: userId },
    roleCsv: { type: sql.NVarChar(500), value: roleCsv },
    offset: { type: sql.Int, value: offset },
    size: { type: sql.Int, value: size },
  };
  const where = `
    WHERE (v.AssignedUserId = @userId
           OR v.AssignedRoleId IN (SELECT TRY_CAST(value AS INT) FROM STRING_SPLIT(@roleCsv, ','))
           OR EXISTS (SELECT 1 FROM WorkflowDelegation d
                       WHERE d.ToUserId = @userId AND d.FromUserId = v.AssignedUserId
                         AND d.IsActive = 1 AND GETUTCDATE() BETWEEN d.StartDate AND d.EndDate))`;

  const [rows, total] = await Promise.all([
    query(
      `SELECT v.InstanceId, v.WorkflowCode, v.WorkflowName, v.Module, v.EntityType, v.EntityId,
              v.CurrentStepId, v.StepName, v.StepOrder, v.InstanceStatus, v.SubmittedDate,
              v.PendingHours, v.SLAHours, v.IsSLABreached
         FROM vw_WorkflowPendingApprovals v
         ${where}
        ORDER BY v.IsSLABreached DESC, v.SubmittedDate
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`,
      params
    ).then((r) => r.recordset),
    query(`SELECT COUNT(*) AS total FROM vw_WorkflowPendingApprovals v ${where}`, params).then(
      (r) => r.recordset[0].total
    ),
  ]);
  return { rows, total };
}

/**
 * Whether `toUserId` currently holds an active delegation from `fromUserId`.
 * @param {number} fromUserId - the step's assigned approver
 * @param {number} toUserId - the acting user
 * @returns {Promise<boolean>}
 */
export async function hasActiveDelegation(fromUserId, toUserId) {
  const res = await query(
    `SELECT TOP 1 DelegationId
       FROM WorkflowDelegation
      WHERE FromUserId = @fromUserId AND ToUserId = @toUserId
        AND IsActive = 1 AND GETUTCDATE() BETWEEN StartDate AND EndDate`,
    {
      fromUserId: { type: sql.Int, value: fromUserId },
      toUserId: { type: sql.Int, value: toUserId },
    }
  );
  return res.recordset.length > 0;
}

/**
 * Role ids held by a user (for inbox matching).
 * @param {number} userId
 * @returns {Promise<number[]>}
 */
export async function getUserRoleIds(userId) {
  const res = await query(
    `SELECT ur.RoleId
       FROM UserRole ur
      WHERE ur.UserId = @userId AND ur.IsActive = 1
        AND (ur.EffectiveFrom IS NULL OR ur.EffectiveFrom <= GETUTCDATE())
        AND (ur.EffectiveTo   IS NULL OR ur.EffectiveTo   >= GETUTCDATE())`,
    { userId: { type: sql.Int, value: userId } }
  );
  return res.recordset.map((r) => r.RoleId);
}

export default {
  getPublishedDefinition,
  getSteps,
  listDefinitions,
  replaceSteps,
  setPublished,
  getDefinitionById,
  getInstance,
  getOpenInstanceForEntity,
  createInstance,
  advanceInstance,
  getActions,
  listPendingForUser,
  hasActiveDelegation,
  getUserRoleIds,
};
