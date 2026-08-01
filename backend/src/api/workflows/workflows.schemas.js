/**
 * @file api/workflows/workflows.schemas.js
 * @description Zod schemas for workflow administration and approval actions.
 */

import { z } from 'zod';

export const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
    module: z.string().trim().max(50).optional(),
  })
  .passthrough();

export const stepSchema = z
  .object({
    stepName: z.string().trim().min(1).max(200),
    approverType: z.enum(['Role', 'User', 'Position', 'Initiator']),
    assignedRoleId: z.coerce.number().int().positive().nullish(),
    assignedUserId: z.coerce.number().int().positive().nullish(),
    assignedPositionCode: z.string().trim().max(50).nullish(),
    slaHours: z.coerce.number().int().positive().max(720).nullish(),
    escalationRoleId: z.coerce.number().int().positive().nullish(),
    allowReturn: z.boolean().default(true),
  })
  .superRefine((step, ctx) => {
    if (step.approverType === 'Role' && !step.assignedRoleId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assignedRoleId'], message: 'Role approver requires assignedRoleId' });
    }
    if (step.approverType === 'User' && !step.assignedUserId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assignedUserId'], message: 'User approver requires assignedUserId' });
    }
    if (step.approverType === 'Position' && !step.assignedPositionCode) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['assignedPositionCode'], message: 'Position approver requires assignedPositionCode' });
    }
  });

export const replaceStepsSchema = z
  .object({
    steps: z.array(stepSchema).min(1, 'At least one step is required').max(20),
  })
  .strict();

export const actionSchema = z
  .object({
    action: z.enum(['Approve', 'Reject', 'Return', 'Cancel']),
    comment: z.string().trim().max(2000).optional(),
    override: z.boolean().default(false),
  })
  .strict();

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export default { listQuerySchema, stepSchema, replaceStepsSchema, actionSchema, idParamSchema };
