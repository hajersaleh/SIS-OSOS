/**
 * @file services/student-provisioning.service.js
 * @description Auto-provisions a locked STUDENT portal account when a student
 * record is created directly (Admin -> Students -> New Student). The account
 * is deliberately created LOCKED — a staff member unlocks it from Admin ->
 * Users once payment formalities are confirmed complete (manual by product
 * decision, not an automatic payment-triggered unlock).
 *
 * Admission-conversion (admission.service.js) provisions its own unlocked
 * account with an immediately-revealed temporary password and does not use
 * this path (student.service.js's createStudent is called with
 * skipAutoProvision: true from that flow).
 */

import userAdminService from './user-admin.service.js';
import roleRepo from '../repositories/role.repository.js';

/**
 * @param {object} input
 * @param {number} input.studentId
 * @param {string} input.studentNumber
 * @param {string} input.email
 * @param {{actorId:number|null, actorName:string}} input.actorCtx
 * @returns {Promise<number|null>} the created UserId, or null if the STUDENT role is missing
 */
export async function provisionForStudent({ studentId, studentNumber, email, actorCtx }) {
  const role = await roleRepo.findRoleByCode('STUDENT');
  if (!role) {
    // eslint-disable-next-line no-console
    console.error('[students] cannot auto-provision portal account: STUDENT role not found');
    return null;
  }

  const { user } = await userAdminService.create(
    {
      username: studentNumber,
      email,
      userType: 'Student',
      linkedEntityId: studentId,
      linkedEntityType: 'Student',
      roleIds: [role.RoleId],
    },
    actorCtx,
  );

  await userAdminService.lock(user.UserId, actorCtx);
  return user.UserId;
}

export default { provisionForStudent };
