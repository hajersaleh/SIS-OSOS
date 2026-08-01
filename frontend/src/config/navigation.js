import { PERMISSIONS } from './permissions.js';

/**
 * Sidebar navigation configuration.
 *
 * Each item: { id, labelKey, icon, path?, permission?, children? }
 *  - `labelKey` is an i18next key under the `nav.*` namespace, resolved via
 *    t() at render time in MainLayout.jsx (Sidebar + breadcrumb) — never a
 *    literal string, so the sidebar/breadcrumb stay translated in both
 *    languages without touching this file again.
 *  - `icon` is a Lucide icon name (resolved dynamically in the Sidebar).
 *  - `permission` gates visibility client-side (server still enforces access).
 *  - Group items (with `children`) render as collapsible sections.
 *
 * Covers all 22 SIS core modules organized into functional groups.
 */

export const NAV_GROUPS = [
  {
    id: 'dashboard',
    labelKey: 'nav.dashboard',
    icon: 'LayoutDashboard',
    path: '/dashboard',
    // No permission gate — every authenticated role lands here (see App.jsx's
    // index redirect) and DashboardPage.jsx renders role-appropriate content
    // itself (staff KPIs/charts vs. student academic-ops view).
  },
  {
    id: 'admissions-group',
    labelKey: 'nav.admissionsGroup',
    icon: 'ClipboardList',
    children: [
      {
        id: 'admissions',
        labelKey: 'nav.applications',
        icon: 'FileText',
        path: '/admissions/applications',
        permission: PERMISSIONS.ADMISSIONS_READ,
      },
      {
        id: 'admissions-offers',
        labelKey: 'nav.offers',
        icon: 'BadgeCheck',
        path: '/admissions/offers',
        permission: PERMISSIONS.ADMISSIONS_APPROVE,
      },
    ],
  },
  {
    id: 'students-group',
    labelKey: 'nav.studentsGroup',
    icon: 'GraduationCap',
    children: [
      {
        id: 'students',
        labelKey: 'nav.studentDirectory',
        icon: 'Users',
        path: '/students',
        permission: PERMISSIONS.STUDENTS_READ,
      },
      {
        id: 'students-records',
        labelKey: 'nav.academicRecords',
        icon: 'BookMarked',
        path: '/students/records',
        permission: PERMISSIONS.RECORDS_READ,
      },
      {
        id: 'students-graduation',
        labelKey: 'nav.graduation',
        icon: 'Award',
        path: '/students/graduation',
        permission: PERMISSIONS.GRADUATION_READ,
      },
      {
        id: 'students-services',
        labelKey: 'nav.studentServices',
        icon: 'FileText',
        path: '/students/services',
        permission: PERMISSIONS.SERVICE_REQUEST_READ,
      },
    ],
  },
  {
    id: 'academic-group',
    labelKey: 'nav.academicGroup',
    icon: 'School',
    children: [
      {
        id: 'academic-structure',
        labelKey: 'nav.academicStructure',
        icon: 'Network',
        path: '/academic/structure',
        permission: PERMISSIONS.ACADEMIC_STRUCTURE_READ,
      },
      {
        id: 'curriculum',
        labelKey: 'nav.curriculum',
        icon: 'BookOpen',
        path: '/academic/curriculum',
        permission: PERMISSIONS.CURRICULUM_READ,
      },
      {
        id: 'registration',
        labelKey: 'nav.courseRegistration',
        icon: 'CalendarPlus',
        path: '/academic/registration',
        permission: PERMISSIONS.REGISTRATION_READ,
      },
      {
        id: 'timetable',
        labelKey: 'nav.timetable',
        icon: 'CalendarDays',
        path: '/academic/timetable',
        permission: PERMISSIONS.TIMETABLE_READ,
      },
      {
        id: 'attendance',
        labelKey: 'nav.attendance',
        icon: 'UserCheck',
        path: '/academic/attendance',
        permission: PERMISSIONS.ATTENDANCE_READ,
      },
      {
        id: 'examination',
        labelKey: 'nav.examinations',
        icon: 'FileSpreadsheet',
        path: '/academic/examinations',
        permission: PERMISSIONS.EXAMINATION_READ,
      },
      {
        id: 'grading',
        labelKey: 'nav.grading',
        icon: 'ClipboardCheck',
        path: '/academic/grading',
        permission: PERMISSIONS.GRADING_READ,
      },
      {
        id: 'credit-transfer',
        labelKey: 'nav.creditTransfer',
        icon: 'ArrowLeftRight',
        path: '/academic/credit-transfer',
        permission: PERMISSIONS.CREDIT_TRANSFER_READ,
      },
      {
        id: 'degree-audit',
        labelKey: 'nav.degreeAudit',
        icon: 'GraduationCap',
        path: '/academic/degree-audit',
        permission: PERMISSIONS.RECORDS_READ,
      },
    ],
  },
  {
    id: 'finance-group',
    labelKey: 'nav.financeGroup',
    icon: 'Wallet',
    children: [
      {
        id: 'finance',
        labelKey: 'nav.feesBilling',
        icon: 'ReceiptText',
        path: '/finance/billing',
        permission: PERMISSIONS.INVOICES_READ,
      },
      {
        id: 'sponsorship',
        labelKey: 'nav.sponsorship',
        icon: 'HandCoins',
        path: '/finance/sponsorship',
        permission: PERMISSIONS.SPONSORSHIP_READ,
      },
      {
        id: 'scholarship',
        labelKey: 'nav.scholarship',
        icon: 'Medal',
        path: '/finance/scholarship',
        permission: PERMISSIONS.SCHOLARSHIP_READ,
      },
      {
        id: 'fee-structure',
        labelKey: 'nav.feeStructure',
        icon: 'Wallet',
        path: '/finance/fee-structure',
        permission: PERMISSIONS.FEE_STRUCTURE_READ,
      },
      {
        id: 'finance-admin',
        labelKey: 'nav.financeAdmin',
        icon: 'Landmark',
        path: '/finance/administration',
        // Matches the route guard and the first tab's endpoints — a user with
        // only, say, REFUNDS:READ still reaches the page via its own tab gate.
        permission: PERMISSIONS.DISCOUNTS_READ,
      },
    ],
  },
  {
    id: 'advisory-group',
    labelKey: 'nav.advisoryGroup',
    icon: 'MessageSquareHeart',
    children: [
      {
        id: 'advisory',
        labelKey: 'nav.studentAdvising',
        icon: 'Handshake',
        path: '/advisory',
        permission: PERMISSIONS.ADVISORY_READ,
      },
      {
        id: 'appointments',
        labelKey: 'nav.appointments',
        icon: 'CalendarClock',
        path: '/appointments',
        permission: PERMISSIONS.APPOINTMENTS_READ,
      },
    ],
  },
  {
    id: 'reports',
    labelKey: 'nav.reports',
    icon: 'BarChart3',
    path: '/reports',
    permission: PERMISSIONS.REPORTS_READ,
  },
  {
    id: 'notifications',
    labelKey: 'nav.notificationCenter',
    icon: 'Bell',
    path: '/notifications',
    permission: PERMISSIONS.NOTIFICATIONS_READ,
  },
  {
    id: 'admin-group',
    labelKey: 'nav.administrationGroup',
    icon: 'ShieldCheck',
    children: [
      {
        id: 'users',
        labelKey: 'nav.users',
        icon: 'UserCog',
        path: '/admin/users',
        permission: PERMISSIONS.USERS_READ,
      },
      {
        id: 'roles',
        labelKey: 'nav.rolesPermissions',
        icon: 'KeyRound',
        path: '/admin/roles',
        permission: PERMISSIONS.ROLES_READ,
      },
      {
        id: 'workflow',
        labelKey: 'nav.workflowEngine',
        icon: 'Workflow',
        path: '/admin/workflows',
        permission: PERMISSIONS.WORKFLOW_MANAGE,
      },
      {
        id: 'numbering',
        labelKey: 'nav.numberingSchemes',
        icon: 'Hash',
        path: '/admin/numbering',
        permission: PERMISSIONS.NUMBERING_READ,
      },
      {
        id: 'audit',
        labelKey: 'nav.auditCompliance',
        icon: 'ScrollText',
        path: '/admin/audit',
        permission: PERMISSIONS.AUDIT_READ,
      },
      {
        id: 'integrity-exceptions',
        labelKey: 'nav.integrityExceptions',
        icon: 'ShieldAlert',
        path: '/admin/integrity',
        permission: PERMISSIONS.AUDIT_READ,
      },
      {
        id: 'integrations',
        labelKey: 'nav.integrations',
        icon: 'Plug',
        path: '/admin/integrations',
        permission: PERMISSIONS.INTEGRATIONS_MANAGE,
      },
      {
        id: 'system',
        labelKey: 'nav.systemConfiguration',
        icon: 'Settings',
        path: '/admin/system',
        permission: PERMISSIONS.SYSTEM_MANAGE,
      },
    ],
  },
];

/**
 * Flattens the nav tree to a `path -> breadcrumb-trail` map for the layout
 * breadcrumb generator. Each entry is an array of { labelKey, path }.
 */
export function buildRouteTitleMap(groups = NAV_GROUPS) {
  const map = {};
  for (const group of groups) {
    if (group.path) {
      map[group.path] = [{ labelKey: group.labelKey, path: group.path }];
    }
    if (group.children) {
      for (const child of group.children) {
        map[child.path] = [
          { labelKey: group.labelKey, path: null },
          { labelKey: child.labelKey, path: child.path },
        ];
      }
    }
  }
  return map;
}

export default NAV_GROUPS;
