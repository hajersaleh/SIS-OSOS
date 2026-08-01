/**
 * @file repositories/role.repository.js
 * @description Data access for role administration: role CRUD, the permission
 * catalogue, role↔permission grants, and member lookups (for cache
 * invalidation after grant changes).
 */

import { query, transaction, sql } from '../infra/db.js';

const P = {
  int: (v) => ({ type: sql.Int, value: v ?? null }),
  str: (n) => (v) => ({ type: sql.NVarChar(n), value: v ?? null }),
};
const nv50 = P.str(50);
const nv150 = P.str(150);
const nv500 = P.str(500);

export async function listRoles() {
  const r = await query(
    `SELECT r.RoleId, r.RoleCode, r.RoleName, r.Description, r.IsSystem, r.IsActive,
            (SELECT COUNT(*) FROM UserRole ur WHERE ur.RoleId = r.RoleId AND ur.IsActive = 1) AS MemberCount,
            (SELECT COUNT(*) FROM RolePermission rp WHERE rp.RoleId = r.RoleId AND rp.IsActive = 1) AS GrantCount
       FROM Role r
      WHERE r.IsActive = 1
      ORDER BY r.IsSystem DESC, r.RoleName`
  );
  return r.recordset;
}

export async function findRoleById(id) {
  const r = await query(`SELECT * FROM Role WHERE RoleId = @id`, { id: P.int(id) });
  return r.recordset[0] ?? null;
}

export async function findRoleByCode(code) {
  const r = await query(`SELECT RoleId FROM Role WHERE RoleCode = @code`, { code: nv50(code) });
  return r.recordset[0] ?? null;
}

export async function createRole(d, actor) {
  const r = await query(
    `INSERT INTO Role (RoleCode, RoleName, Description, IsSystem, CreatedBy)
     OUTPUT INSERTED.RoleId
     VALUES (@code, @name, @desc, 0, @actor)`,
    { code: nv50(d.roleCode), name: nv150(d.roleName), desc: nv500(d.description), actor: nv50(actor) }
  );
  return findRoleById(r.recordset[0].RoleId);
}

export async function updateRole(id, d, actor) {
  await query(
    `UPDATE Role SET RoleName = @name, Description = @desc, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
      WHERE RoleId = @id`,
    { id: P.int(id), name: nv150(d.roleName), desc: nv500(d.description), actor: nv50(actor) }
  );
  return findRoleById(id);
}

export async function softDeleteRole(id, actor) {
  await query(
    `UPDATE Role SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE RoleId = @id;
     UPDATE RolePermission SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE() WHERE RoleId = @id;`,
    { id: P.int(id), actor: nv50(actor) }
  );
}

export async function roleMemberCount(id) {
  const r = await query(
    `SELECT COUNT(*) AS Total FROM UserRole WHERE RoleId = @id AND IsActive = 1`,
    { id: P.int(id) }
  );
  return r.recordset[0].Total;
}

export async function roleMemberIds(id) {
  const r = await query(
    `SELECT UserId FROM UserRole WHERE RoleId = @id AND IsActive = 1`,
    { id: P.int(id) }
  );
  return r.recordset.map((x) => x.UserId);
}

/** Full permission catalogue (seeded rows, incl. wildcard rows). */
export async function listPermissionCatalogue() {
  const r = await query(
    `SELECT PermissionId, Resource, Action, PermissionCode, Description
       FROM Permission WHERE IsActive = 1
      ORDER BY Resource, Action`
  );
  return r.recordset;
}

/** Grants of a role as full permission rows. */
export async function getRolePermissions(roleId) {
  const r = await query(
    `SELECT p.PermissionId, p.Resource, p.Action, p.PermissionCode
       FROM RolePermission rp
       JOIN Permission p ON p.PermissionId = rp.PermissionId AND p.IsActive = 1
      WHERE rp.RoleId = @roleId AND rp.IsActive = 1
      ORDER BY p.Resource, p.Action`,
    { roleId: P.int(roleId) }
  );
  return r.recordset;
}

/**
 * Replace a role's grants atomically with the given permission ids.
 * @param {number} roleId
 * @param {number[]} permissionIds
 * @param {string} actor
 */
export async function setRolePermissions(roleId, permissionIds, actor) {
  await transaction(async (_tx, makeRequest) => {
    await makeRequest()
      .input('roleId', sql.Int, roleId)
      .input('actor', sql.NVarChar(50), actor)
      .query(
        `UPDATE RolePermission SET IsActive = 0, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
          WHERE RoleId = @roleId AND IsActive = 1`
      );

    for (const pid of permissionIds) {
      // Reactivate an existing mapping or insert a new one (UQ RoleId+PermissionId).
      // eslint-disable-next-line no-await-in-loop
      await makeRequest()
        .input('roleId', sql.Int, roleId)
        .input('pid', sql.Int, pid)
        .input('actor', sql.NVarChar(50), actor)
        .query(
          `IF EXISTS (SELECT 1 FROM RolePermission WHERE RoleId = @roleId AND PermissionId = @pid)
             UPDATE RolePermission SET IsActive = 1, ModifiedBy = @actor, ModifiedDate = GETUTCDATE()
              WHERE RoleId = @roleId AND PermissionId = @pid
           ELSE
             INSERT INTO RolePermission (RoleId, PermissionId, CreatedBy)
             VALUES (@roleId, @pid, @actor)`
        );
    }
  });
}

/** Validate that every id exists in the Permission table; returns missing ids. */
export async function findMissingPermissionIds(permissionIds) {
  if (!permissionIds.length) return [];
  const r = await query(
    `SELECT value AS Id FROM STRING_SPLIT(@ids, ',')
      WHERE TRY_CAST(value AS INT) NOT IN (SELECT PermissionId FROM Permission WHERE IsActive = 1)`,
    { ids: { type: sql.NVarChar(sql.MAX), value: permissionIds.join(',') } }
  );
  return r.recordset.map((x) => Number(x.Id));
}

export default {
  listRoles,
  findRoleById,
  findRoleByCode,
  createRole,
  updateRole,
  softDeleteRole,
  roleMemberCount,
  roleMemberIds,
  listPermissionCatalogue,
  getRolePermissions,
  setRolePermissions,
  findMissingPermissionIds,
};
