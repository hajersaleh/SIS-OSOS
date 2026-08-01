/**
 * @file services/export/datasets.js
 * @description Registry of exportable datasets for the async Download Center
 * (W8-1). Each entry wraps an EXISTING reporting.repository.js query (the
 * same row-level campus-scoped queries reports.service.js already exposes as
 * on-screen analytics) so the worker has a single, generic dispatch surface
 * instead of one-off code per dataset. Adding a new exportable dataset later
 * means adding one entry here, not touching the queue/worker/routes.
 */

import repo from '../../repositories/reporting.repository.js';
import { getEffectiveCampusIds } from '../../shared/rbac/campusScope.js';
import { AppError } from '../../shared/errors.js';

/** A dataset entry's `fetch` returns `{ columns, rows }` given `(params, ctx)`. */
export const DATASETS = {
  STUDENT_STATUS_DISTRIBUTION: {
    label: 'Student Status Distribution',
    columns: [
      { key: 'Status', label: 'Status' },
      { key: 'Total', label: 'Total' },
    ],
    async fetch(_params, ctx) {
      const rows = await repo.getStudentStatusDistribution(await getEffectiveCampusIds(ctx));
      return rows;
    },
  },

  ENROLLMENT_BY_PROGRAM: {
    label: 'Enrollment by Program',
    columns: [
      { key: 'ProgramCode', label: 'Program Code' },
      { key: 'ProgramName', label: 'Program Name' },
      { key: 'StudentCount', label: 'Student Count' },
    ],
    async fetch(params, ctx) {
      if (!params.semesterId) throw AppError.badRequest('semesterId is required');
      return repo.getEnrollmentByProgram(params.semesterId, await getEffectiveCampusIds(ctx));
    },
  },

  AT_RISK_STUDENTS: {
    label: 'At-Risk Students (Academic)',
    columns: [
      { key: 'StudentNumber', label: 'Student Number' },
      { key: 'FullName', label: 'Full Name' },
      { key: 'ProgramName', label: 'Program' },
      { key: 'CampusName', label: 'Campus' },
      { key: 'CumulativeGPA', label: 'CGPA' },
    ],
    async fetch(params, ctx) {
      return repo.getAtRiskStudents(params.threshold ?? 2.0, 100000, await getEffectiveCampusIds(ctx));
    },
  },

  OVERDUE_INVOICES: {
    label: 'Overdue Invoices',
    columns: [
      { key: 'InvoiceNumber', label: 'Invoice Number' },
      { key: 'StudentNumber', label: 'Student Number' },
      { key: 'StudentName', label: 'Student Name' },
      { key: 'TotalAmount', label: 'Total' },
      { key: 'PaidAmount', label: 'Paid' },
      { key: 'Balance', label: 'Balance' },
      { key: 'DueDate', label: 'Due Date' },
      { key: 'DaysOverdue', label: 'Days Overdue' },
    ],
    async fetch(params, ctx) {
      const asOfDate = params.asOfDate ?? new Date().toISOString().slice(0, 10);
      const { rows } = await repo.getOverdueInvoices(
        { semesterId: params.semesterId ?? null, asOfDate, page: 1, size: 1000000 },
        await getEffectiveCampusIds(ctx)
      );
      return rows;
    },
  },

  ADMISSION_STATUS_BREAKDOWN: {
    label: 'Admissions Status Breakdown',
    columns: [
      { key: 'Status', label: 'Status' },
      { key: 'Total', label: 'Total' },
    ],
    async fetch(params, ctx) {
      return repo.getAdmissionStatusBreakdown(params.semesterId ?? null, await getEffectiveCampusIds(ctx));
    },
  },

  ATTENDANCE_BY_SECTION: {
    label: 'Attendance by Section',
    columns: [
      { key: 'SectionCode', label: 'Section' },
      { key: 'SessionCount', label: 'Sessions' },
      { key: 'PresentCount', label: 'Present' },
      { key: 'AbsentCount', label: 'Absent' },
      { key: 'LateCount', label: 'Late' },
      { key: 'AttendancePercent', label: 'Attendance %' },
    ],
    async fetch(params, ctx) {
      if (!params.semesterId) throw AppError.badRequest('semesterId is required');
      return repo.getAttendanceBySection(params.semesterId, await getEffectiveCampusIds(ctx));
    },
  },
};

export function getDataset(code) {
  const entry = DATASETS[code];
  if (!entry) throw AppError.badRequest(`Unknown export dataset "${code}"`);
  return entry;
}

export function listDatasets() {
  return Object.entries(DATASETS).map(([code, { label, columns }]) => ({ code, label, columns }));
}

export default { DATASETS, getDataset, listDatasets };
