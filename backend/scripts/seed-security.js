/**
 * @file scripts/seed-security.js
 * @description Bootstrap security data so the system is loginable after the
 * schema scripts run. Idempotent — safe to re-run.
 *
 *   node scripts/seed-security.js [--admin-password <pwd>]
 *
 * Seeds:
 *   1. Default SecurityPolicy row (if none active)
 *   2. Permission catalogue from shared/rbac/permissions.js + the '*:*' wildcard
 *   3. System roles: SUPER_ADMIN (*:*), ADMINISTRATOR, FACULTY, STUDENT
 *      (role grants beyond SUPER_ADMIN are a starting matrix — tune in the admin UI)
 *   4. A SUPER_ADMIN user 'sysadmin' with ForcePasswordChange = 1
 *      (password from --admin-password or SEED_ADMIN_PASSWORD, else generated
 *       and printed once)
 */

import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { query, closePool, sql } from '../src/infra/db.js';
import { hashPassword } from '../src/shared/auth/password.service.js';
import { RESOURCES, SUPER_ADMIN_PERMISSION } from '../src/shared/rbac/permissions.js';

const SEED_ACTOR = 'seed-security';

/** Starting role → grants matrix (wildcards per resource). */
const ROLE_GRANTS = {
  SUPER_ADMIN: [SUPER_ADMIN_PERMISSION],
  ADMINISTRATOR: [
    'USERS:*', 'ROLES:*', 'MASTERS:*', 'CAMPUS:*', 'FACULTY:*', 'DEPARTMENT:*', 'PROGRAM:*',
    'COURSE:*', 'STUDY_PLAN:*', 'ACADEMIC_CALENDAR:*', 'ADMISSIONS:*', 'APPLICATIONS:*',
    'OFFERS:*', 'STUDENTS:*', 'STUDENT_HOLDS:*', 'STUDENT_STATUS:*', 'REGISTRATION:*',
    'ENROLLMENTS:*', 'TIMETABLE:*', 'OFFERINGS:*', 'SECTIONS:*', 'FINANCE:*', 'INVOICES:*',
    'PAYMENTS:*', 'REFUNDS:*', 'DEBIT_NOTE:*', 'FEE_STRUCTURE:*', 'SPONSORSHIP:*', 'SPONSORS:*',
    'SCHOLARSHIP:*', 'DISCOUNTS:*', 'REPORTS:*', 'DASHBOARDS:*', 'WORKFLOW:*',
    // WP-2.0 — Wave 2 finance extension-point resources (Organizations/
    // Discounts, Payment Plans, Dunning, Financial Period close). Granted
    // ahead of those modules landing so ADMINISTRATOR isn't blocked the
    // moment their route files are mounted.
    'ORGANIZATION:*', 'PAYMENT_PLAN:*', 'DUNNING:*', 'FINANCIAL_PERIOD:*',
    // ERP_POSTING was in the catalogue and required by erp.routes.js from the
    // day WP-2.5 shipped, but was never granted here — the same recurring gap
    // as the two blocks below, masked by SUPER_ADMIN's *:* wildcard.
    'ERP_POSTING:*',
    'WORKFLOW_INSTANCE:*', 'NOTIFICATIONS:*', 'NOTIFICATION_TEMPLATE:*', 'GRADUATION:*',
    'CREDIT_TRANSFER:*', 'ATTENDANCE:*', 'ATTENDANCE_EXCUSE:*',
    // Examination + Grading (Phase 8) — these resources existed in the permission
    // catalogue but were never granted to ADMINISTRATOR; only SUPER_ADMIN's *:*
    // wildcard covered them, which masks the gap under admin-bypass testing.
    'ASSESSMENTS:*', 'EXAMS:*', 'GRADES:*', 'GRADE_CHANGE:*', 'ACADEMIC_RECORDS:*', 'TRANSCRIPTS:*',
    // Advisory + Appointments (Phase 16/17) — same recurring gap: resource existed
    // in the catalogue, never granted to ADMINISTRATOR (only SUPER_ADMIN's *:* covered it).
    'ADVISORY:*', 'APPOINTMENTS:*',
    // Privacy (W5-2): an administrator may record consent and RAISE an erasure
    // request, but not approve or execute one. PRIVACY:APPROVE is left to
    // SUPER_ADMIN's *:* wildcard so the irreversible step needs a second pair
    // of hands — separation of duties, not an oversight.
    'PRIVACY:READ', 'PRIVACY:CREATE', 'PRIVACY:UPDATE',
    // Student Services (PRD gap closed 2026-07-29): staff review/fulfill queue.
    'SERVICE_REQUEST:*',
    // Registration Planning & Pre-registration (PRD gap closed 2026-07-30):
    // open/close the intent-capture window, read the demand-forecast grid.
    'PRE_REGISTRATION:*',
    // External integrations (WP-9, PRD gap closed 2026-07-30): view adapter
    // activity and approve deliberate outbound actions (e.g. the Government
    // enrollment census). Resource existed in the catalogue since Phase 1
    // but was never granted here — same recurring gap as ERP_POSTING and
    // ASSESSMENTS/EXAMS/GRADES above, masked by SUPER_ADMIN's *:* wildcard.
    'INTEGRATIONS:*',
    // Cashier module (PRD gap closed 2026-07-30): a Finance Manager/
    // Administrator needs to see every cashier's shift history for
    // oversight/reconciliation review, not just their own shifts.
    'CASHIER_SHIFT:*',
  ],
  FACULTY: [
    'STUDENTS:READ', 'ATTENDANCE:*', 'ATTENDANCE_EXCUSE:*', 'ASSESSMENTS:*', 'EXAMS:*',
    'GRADES:*', 'GRADE_CHANGE:CREATE', 'GRADE_CHANGE:READ', 'TIMETABLE:READ', 'SECTIONS:READ',
    'ADVISORY:*', 'APPOINTMENTS:*', 'REGISTRATION:READ', 'REGISTRATION:APPROVE',
    'ENROLLMENTS:READ', 'ENROLLMENTS:APPROVE', 'WORKFLOW_INSTANCE:*', 'REPORTS:READ',
    'DASHBOARDS:READ', 'NOTIFICATIONS:READ',
    // Reference/lookup reads needed by the shared term-context picker
    // (useTermContext.js) that backs Registration, Timetable, Attendance,
    // Examinations and Grading — plus the course/staff lookups those and the
    // Student Directory/Advisory screens depend on. Non-sensitive master data,
    // not academic-calendar administration (mirrors the STUDENT grant below).
    'ACADEMIC_CALENDAR:READ', 'CAMPUS:READ', 'PROGRAM:READ', 'COURSE:READ', 'MASTERS:READ',
  ],
  STUDENT: [
    'REGISTRATION:CREATE', 'REGISTRATION:READ', 'ENROLLMENTS:READ', 'TIMETABLE:READ',
    'ATTENDANCE:READ', 'ATTENDANCE_EXCUSE:CREATE', 'ATTENDANCE_EXCUSE:READ', 'GRADES:READ',
    'EXAMS:READ', 'ACADEMIC_RECORDS:READ', 'TRANSCRIPTS:READ', 'INVOICES:READ', 'PAYMENTS:CREATE',
    'PAYMENTS:READ', 'APPOINTMENTS:CREATE', 'APPOINTMENTS:READ', 'APPOINTMENTS:UPDATE',
    'NOTIFICATIONS:READ', 'GRADUATION:CREATE', 'GRADUATION:READ', 'SCHOLARSHIP:READ', 'ADVISORY:READ',
    'CREDIT_TRANSFER:CREATE', 'CREDIT_TRANSFER:READ',
    // WP-2.2 Payment Plans self-service (view own installment schedule).
    'PAYMENT_PLAN:READ',
    // WP-4.2 self-service (view own credit/debit notes).
    'DEBIT_NOTE:READ',
    // Reference/lookup reads needed by the registration screens (term + campus
    // pickers) — added when the registration UI landed; these are non-sensitive
    // master data, not academic-calendar administration.
    'ACADEMIC_CALENDAR:READ', 'CAMPUS:READ',
    // Student Services (PRD gap closed 2026-07-29): submit + track own requests.
    'SERVICE_REQUEST:CREATE', 'SERVICE_REQUEST:READ',
    // Registration Planning & Pre-registration (PRD gap closed 2026-07-30):
    // submit/withdraw own intents, view own eligible courses.
    'PRE_REGISTRATION:CREATE', 'PRE_REGISTRATION:READ',
  ],
  // Cashier module (PRD Phase 6 §6, gap closed 2026-07-30): the CASHIER role
  // existed in dbo.Role since early in this project but had never been
  // granted a single permission — SUPER_ADMIN's *:* wildcard was the only
  // thing making the pre-existing /finance/payments recording path reachable
  // at all for a cashier account. Own shift lifecycle only (CASHIER_SHIFT,
  // not :* — a cashier cannot browse other cashiers' shift history, that
  // stays with ADMINISTRATOR's oversight grant above) plus the payment-
  // recording/lookup permissions the till screen needs.
  CASHIER: [
    'CASHIER_SHIFT:CREATE', 'CASHIER_SHIFT:READ', 'CASHIER_SHIFT:UPDATE',
    'PAYMENTS:CREATE', 'PAYMENTS:READ', 'INVOICES:READ', 'STUDENTS:READ',
  ],
};

async function seedSecurityPolicy() {
  const existing = await query(`SELECT TOP 1 PolicyId FROM SecurityPolicy WHERE IsActive = 1`);
  if (existing.recordset.length) return 'exists';
  await query(
    `INSERT INTO SecurityPolicy (PolicyName, CreatedBy) VALUES (N'Default Institution Policy', @actor)`,
    { actor: { type: sql.NVarChar(100), value: SEED_ACTOR } }
  );
  return 'created';
}

async function seedPermissions() {
  const rows = Object.entries(RESOURCES).flatMap(([resource, actions]) =>
    actions.map((action) => ({ resource, action }))
  );
  rows.push({ resource: '*', action: '*' }); // super-admin wildcard row

  let created = 0;
  for (const { resource, action } of rows) {
    // eslint-disable-next-line no-await-in-loop
    const res = await query(
      `IF NOT EXISTS (SELECT 1 FROM Permission WHERE Resource = @resource AND Action = @action)
         INSERT INTO Permission (Resource, Action, CreatedBy) VALUES (@resource, @action, @actor)`,
      {
        resource: { type: sql.NVarChar(100), value: resource },
        action: { type: sql.NVarChar(50), value: action },
        actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
      }
    );
    created += res.rowsAffected?.[0] ?? 0;
  }
  return created;
}

async function seedRoles() {
  const roles = [
    { code: 'SUPER_ADMIN', name: 'Super Administrator', system: 1 },
    { code: 'ADMINISTRATOR', name: 'College Administrator', system: 1 },
    { code: 'FACULTY', name: 'Faculty Member', system: 1 },
    { code: 'STUDENT', name: 'Student', system: 1 },
    // CASHIER was already a real Role row in this project's live dev DB
    // (seeded manually outside version-controlled scripts, before this
    // session's tracking discipline was established) but was never declared
    // here — a genuinely fresh database built from these scripts would have
    // been missing it entirely. Added 2026-07-30 alongside the Cashier
    // module's first real permission grants.
    { code: 'CASHIER', name: 'Cashier', system: 1 },
  ];
  for (const role of roles) {
    // eslint-disable-next-line no-await-in-loop
    await query(
      `IF NOT EXISTS (SELECT 1 FROM Role WHERE RoleCode = @code)
         INSERT INTO Role (RoleCode, RoleName, IsSystem, CreatedBy) VALUES (@code, @name, @system, @actor)`,
      {
        code: { type: sql.NVarChar(50), value: role.code },
        name: { type: sql.NVarChar(150), value: role.name },
        system: { type: sql.Bit, value: role.system },
        actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
      }
    );
  }
}

async function seedRolePermissions() {
  let created = 0;
  for (const [roleCode, grants] of Object.entries(ROLE_GRANTS)) {
    for (const grant of grants) {
      const [resource, action] = grant.split(':');
      // Wildcard grants map to the literal wildcard Permission rows ('*','*') or
      // ('RES','*') — the runtime guard expands them; per-resource wildcards
      // need their own Permission row.
      // eslint-disable-next-line no-await-in-loop
      await query(
        `IF NOT EXISTS (SELECT 1 FROM Permission WHERE Resource = @resource AND Action = @action)
           INSERT INTO Permission (Resource, Action, Description, CreatedBy)
           VALUES (@resource, @action, N'Wildcard grant', @actor)`,
        {
          resource: { type: sql.NVarChar(100), value: resource },
          action: { type: sql.NVarChar(50), value: action },
          actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
        }
      );
      // eslint-disable-next-line no-await-in-loop
      const res = await query(
        `INSERT INTO RolePermission (RoleId, PermissionId, CreatedBy)
         SELECT r.RoleId, p.PermissionId, @actor
           FROM Role r
          CROSS JOIN Permission p
          WHERE r.RoleCode = @roleCode AND p.Resource = @resource AND p.Action = @action
            AND NOT EXISTS (SELECT 1 FROM RolePermission rp
                             WHERE rp.RoleId = r.RoleId AND rp.PermissionId = p.PermissionId)`,
        {
          roleCode: { type: sql.NVarChar(50), value: roleCode },
          resource: { type: sql.NVarChar(100), value: resource },
          action: { type: sql.NVarChar(50), value: action },
          actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
        }
      );
      created += res.rowsAffected?.[0] ?? 0;
    }
  }
  return created;
}

async function seedAdminUser(password) {
  const existing = await query(`SELECT UserId FROM AppUser WHERE Username = N'sysadmin'`);
  if (existing.recordset.length) return { status: 'exists', userId: existing.recordset[0].UserId };

  const passwordHash = await hashPassword(password);
  const inserted = await query(
    `INSERT INTO AppUser (Username, Email, PasswordHash, UserType, ForcePasswordChange, CreatedBy)
     OUTPUT inserted.UserId
     VALUES (N'sysadmin', N'sysadmin@sis.local', @hash, N'Admin', 1, @actor)`,
    {
      hash: { type: sql.NVarChar(500), value: passwordHash },
      actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
    }
  );
  const userId = inserted.recordset[0].UserId;

  await query(
    `INSERT INTO UserRole (UserId, RoleId, GrantedBy, CreatedBy)
     SELECT @userId, RoleId, @actor, @actor FROM Role WHERE RoleCode = N'SUPER_ADMIN'
        AND NOT EXISTS (SELECT 1 FROM UserRole WHERE UserId = @userId)`,
    {
      userId: { type: sql.Int, value: userId },
      actor: { type: sql.NVarChar(100), value: SEED_ACTOR },
    }
  );
  return { status: 'created', userId };
}

async function main() {
  const argIdx = process.argv.indexOf('--admin-password');
  const password =
    (argIdx > -1 && process.argv[argIdx + 1]) ||
    process.env.SEED_ADMIN_PASSWORD ||
    `Sis!${randomBytes(9).toString('base64url')}`;

  console.log('[seed] security policy:', await seedSecurityPolicy());
  console.log('[seed] permissions created:', await seedPermissions());
  await seedRoles();
  console.log('[seed] roles ensured: SUPER_ADMIN, ADMINISTRATOR, FACULTY, STUDENT');
  console.log('[seed] role-permission grants created:', await seedRolePermissions());

  const admin = await seedAdminUser(password);
  if (admin.status === 'created') {
    console.log(`[seed] sysadmin user created (UserId ${admin.userId}).`);
    console.log(`[seed] TEMPORARY PASSWORD (change on first login): ${password}`);
  } else {
    console.log('[seed] sysadmin user already exists — password unchanged.');
  }

  await closePool();
}

main().catch(async (err) => {
  console.error('[seed] failed:', err);
  await closePool().catch(() => {});
  process.exit(1);
});
