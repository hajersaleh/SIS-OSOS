/**
 * @file shared/rbac/permissions.js
 * @description Canonical catalogue of RBAC resources and actions for all 22 SIS modules.
 *
 * A permission is expressed as `RESOURCE:ACTION` (e.g. `STUDENTS:CREATE`). Wildcards are
 * supported by the guard: `RESOURCE:*` grants every action on a resource, and `*:*` is the
 * super-admin grant. This file is the single source of truth used to:
 *   - seed the Permission table,
 *   - drive requirePermission() guards in routes,
 *   - render the permission matrix in the admin UI.
 */

/** Standard action set applied to most resources. @readonly */
export const ACTIONS = Object.freeze({
  CREATE: 'CREATE',
  READ: 'READ',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
  APPROVE: 'APPROVE',
  EXPORT: 'EXPORT',
});

const CRUD = [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.UPDATE, ACTIONS.DELETE];
const CRUDX = [...CRUD, ACTIONS.EXPORT];
const CRUD_APPROVE_X = [...CRUD, ACTIONS.APPROVE, ACTIONS.EXPORT];

/**
 * Resource → allowed actions. Grouped by module for readability.
 * @readonly
 */
export const RESOURCES = Object.freeze({
  // 1. System Administration
  ADMIN: [ACTIONS.READ, ACTIONS.UPDATE],
  USERS: CRUDX,
  ROLES: CRUD,
  PERMISSIONS: [ACTIONS.READ, ACTIONS.UPDATE],
  SECURITY_POLICY: [ACTIONS.READ, ACTIONS.UPDATE],
  NUMBERING: [ACTIONS.READ, ACTIONS.UPDATE],
  SYSTEM_CONFIG: [ACTIONS.READ, ACTIONS.UPDATE],
  INTEGRATIONS: [ACTIONS.READ, ACTIONS.UPDATE, ACTIONS.APPROVE],

  // 20. Workflow Engine
  WORKFLOW: CRUD_APPROVE_X,
  WORKFLOW_INSTANCE: [ACTIONS.READ, ACTIONS.APPROVE],

  // 21. Audit & Compliance
  AUDIT: [ACTIONS.READ, ACTIONS.EXPORT],
  // Consent capture + right-to-erasure (W5-2). APPROVE is the reviewer/executor
  // gate: erasure is irreversible, so raising a request (CREATE) and acting on
  // it (APPROVE) are deliberately separable duties.
  PRIVACY: [ACTIONS.READ, ACTIONS.CREATE, ACTIONS.UPDATE, ACTIONS.APPROVE],

  // Master / reference data + Academic Structure (4) + Curriculum (5)
  MASTERS: CRUDX,
  CAMPUS: CRUD,
  FACULTY: CRUD,
  DEPARTMENT: CRUD,
  PROGRAM: CRUD,
  COURSE: CRUD,
  STUDY_PLAN: CRUD_APPROVE_X,
  ACADEMIC_CALENDAR: CRUD,

  // 2. Admission Management
  ADMISSIONS: CRUD_APPROVE_X,
  APPLICATIONS: CRUD_APPROVE_X,
  OFFERS: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.APPROVE, ACTIONS.EXPORT],

  // 3. Student Management
  STUDENTS: CRUD_APPROVE_X,
  STUDENT_HOLDS: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.DELETE],
  STUDENT_STATUS: [ACTIONS.READ, ACTIONS.UPDATE, ACTIONS.APPROVE],

  // 6. Course Registration
  REGISTRATION: CRUD_APPROVE_X,
  ENROLLMENTS: [...CRUD, ACTIONS.APPROVE],

  // 7. Timetable Management
  TIMETABLE: CRUD_APPROVE_X,
  OFFERINGS: CRUD,
  SECTIONS: CRUD,

  // 8. Attendance Management
  ATTENDANCE: CRUDX,
  ATTENDANCE_EXCUSE: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.APPROVE],

  // 9. Examination Management + 10. Grading
  ASSESSMENTS: CRUDX,
  EXAMS: CRUDX,
  GRADES: CRUD_APPROVE_X,
  GRADE_CHANGE: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.APPROVE],

  // 11. Academic Records + 12. Graduation
  ACADEMIC_RECORDS: [ACTIONS.READ, ACTIONS.EXPORT],
  TRANSCRIPTS: [ACTIONS.READ, ACTIONS.CREATE, ACTIONS.EXPORT],
  GRADUATION: CRUD_APPROVE_X,

  // 13. Finance & Billing
  FINANCE: CRUD_APPROVE_X,
  INVOICES: [...CRUD, ACTIONS.APPROVE, ACTIONS.EXPORT],
  PAYMENTS: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.APPROVE, ACTIONS.EXPORT],
  // Cashier module (PRD Phase 6 §6, gap closed 2026-07-30): shift open/close
  // + cash reconciliation report. Payment recording itself stays on PAYMENTS.
  CASHIER_SHIFT: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.UPDATE],
  REFUNDS: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.APPROVE],
  // WP-4.2 — CreditNote (auto-generated on a refundable-fee course drop, no
  // manual create endpoint) + DebitNote (manual staff-issued charge) share
  // this one resource: READ gates listing either note type, CREATE gates
  // issuing a DebitNote, UPDATE gates cancelling one.
  DEBIT_NOTE: [ACTIONS.CREATE, ACTIONS.READ, ACTIONS.UPDATE],
  FEE_STRUCTURE: CRUD_APPROVE_X,
  ERP_POSTING: [ACTIONS.READ, ACTIONS.APPROVE, ACTIONS.EXPORT],
  // WP-2.0 extension points — resources for the Wave 2 finance packages
  // (Organizations/Discounts, Payment Plans, Dunning, Financial Period
  // close). Added ahead of those modules so RBAC seeding/UI can reference
  // them without a follow-up edit to this catalogue.
  ORGANIZATION: CRUD,
  PAYMENT_PLAN: CRUD_APPROVE_X,
  DUNNING: [ACTIONS.READ, ACTIONS.CREATE, ACTIONS.EXPORT],
  FINANCIAL_PERIOD: [ACTIONS.READ, ACTIONS.UPDATE, ACTIONS.APPROVE],

  // 14. Sponsorship + 15. Scholarship
  SPONSORSHIP: CRUD_APPROVE_X,
  SPONSORS: CRUD,
  SCHOLARSHIP: CRUD_APPROVE_X,
  DISCOUNTS: CRUD_APPROVE_X,

  // 16. Advisory + 17. Appointment
  ADVISORY: CRUDX,
  APPOINTMENTS: CRUDX,

  // 18. Notification Center
  NOTIFICATIONS: CRUDX,
  NOTIFICATION_TEMPLATE: CRUD,

  // 19. Reporting & Analytics
  REPORTS: [ACTIONS.READ, ACTIONS.EXPORT],
  DASHBOARDS: [ACTIONS.READ],

  // 22. Credit Transfer Management
  CREDIT_TRANSFER: CRUD_APPROVE_X,

  // 23. Student Services (PRD Phase 5 §12 — enrollment letters, GPA
  // certificates, name-change/ID-replacement requests)
  SERVICE_REQUEST: CRUD_APPROVE_X,

  // 24. Registration Planning & Pre-registration (PRD Phase 7 §4 — demand
  // forecast grid + student intent-capture window)
  PRE_REGISTRATION: CRUD_APPROVE_X,
});

/**
 * Flat list of every valid `RESOURCE:ACTION` permission string.
 * @type {string[]}
 */
export const PERMISSIONS = Object.freeze(
  Object.entries(RESOURCES).flatMap(([resource, actions]) => actions.map((a) => `${resource}:${a}`))
);

/** Super-admin wildcard grant. */
export const SUPER_ADMIN_PERMISSION = '*:*';

/**
 * Validate that a permission string is well-formed and in the catalogue
 * (wildcards always accepted).
 * @param {string} permission
 * @returns {boolean}
 */
export function isValidPermission(permission) {
  if (permission === SUPER_ADMIN_PERMISSION) return true;
  const [resource, action] = permission.split(':');
  if (!resource || !action) return false;
  if (action === '*') return resource in RESOURCES;
  return RESOURCES[resource]?.includes(action) ?? false;
}

/**
 * Expand a possibly-wildcarded grant into the concrete permissions it covers.
 * @param {string} grant - e.g. 'STUDENTS:*' or '*:*' or 'STUDENTS:READ'
 * @returns {string[]}
 */
export function expandGrant(grant) {
  if (grant === SUPER_ADMIN_PERMISSION) return [...PERMISSIONS];
  const [resource, action] = grant.split(':');
  if (action === '*') return (RESOURCES[resource] ?? []).map((a) => `${resource}:${a}`);
  return isValidPermission(grant) ? [grant] : [];
}

export default { ACTIONS, RESOURCES, PERMISSIONS, SUPER_ADMIN_PERMISSION, isValidPermission, expandGrant };
