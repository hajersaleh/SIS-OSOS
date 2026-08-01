/**
 * @file api/users/users.schemas.js
 * @description Zod schemas for the user-administration module.
 */

import { z } from 'zod';

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    size: z.coerce.number().int().min(1).max(200).default(20),
    search: z.string().trim().max(200).optional(),
    userType: z.enum(['Student', 'Staff', 'Admin', 'System']).optional(),
  })
  .passthrough();

export const userCreate = z
  .object({
    username: z.string().trim().min(3).max(100).regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, dot, dash, underscore only'),
    email: z.string().trim().email().max(200),
    userType: z.enum(['Student', 'Staff', 'Admin']),
    linkedEntityId: z.coerce.number().int().positive().nullish(),
    linkedEntityType: z.enum(['Student', 'StaffMember']).nullish(),
    roleIds: z.array(z.coerce.number().int().positive()).max(20).default([]),
    // Optional explicit password (policy-checked); omitted → generated temp password
    password: z.string().min(1).max(128).optional(),
  })
  .strict();

export const userUpdate = z
  .object({
    email: z.string().trim().email().max(200).optional(),
    userType: z.enum(['Student', 'Staff', 'Admin']).optional(),
    linkedEntityId: z.coerce.number().int().positive().nullish(),
    linkedEntityType: z.enum(['Student', 'StaffMember']).nullish(),
    mfaEnabled: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const setRolesBody = z
  .object({
    roleIds: z.array(z.coerce.number().int().positive()).max(20),
  })
  .strict();

export default { idParam, listQuery, userCreate, userUpdate, setRolesBody };
