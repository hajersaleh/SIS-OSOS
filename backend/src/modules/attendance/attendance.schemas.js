/**
 * @file modules/attendance/attendance.schemas.js
 * @description Zod request schemas and a small validation helper for the Attendance API.
 * Validation failures are surfaced as AppError(400) with field-level details.
 */

import { z } from 'zod';
import { AppError, ErrorCodes } from '../../shared/errors.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date (YYYY-MM-DD)');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'must be HH:mm or HH:mm:ss');
const id = z.coerce.number().int().positive();

/** "HH:mm" or "HH:mm:ss" -> minutes since midnight, for cross-field ordering checks. */
const timeToMinutes = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

// 8h is generous enough for a lab, exam, or full-day field trip, but rejects the
// implausible-duration class of bad data that a same-day, endTime>startTime check
// alone does not catch (bug source: SectionId 11's fat-fingered ~13h sessions —
// both had endTime numerically after startTime, so ordering alone let them through).
export const MAX_SESSION_MINUTES = 480;

const SessionType = z.enum(['Lecture', 'Lab', 'Tutorial', 'Exam', 'Field', 'AdHoc', 'MakeUp']);
const RecordStatus = z.enum(['Present', 'Absent', 'Late', 'Excused', 'NotApplicable']);

export const openSessionSchema = z
  .object({
    sectionId: id,
    sessionDate: isoDate,
    startTime: time,
    endTime: time,
    sessionType: SessionType,
    notes: z.string().max(1000).optional(),
  })
  .refine((v) => timeToMinutes(v.endTime) > timeToMinutes(v.startTime), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })
  .refine((v) => timeToMinutes(v.endTime) - timeToMinutes(v.startTime) <= MAX_SESSION_MINUTES, {
    message: `A session cannot be longer than ${MAX_SESSION_MINUTES / 60} hours`,
    path: ['endTime'],
  });

export const generateRosterSchema = z.object({
  dateFrom: isoDate,
  dateTo: isoDate,
});

export const updateSessionSchema = z
  .object({
    sessionDate: isoDate.optional(),
    startTime: time.optional(),
    endTime: time.optional(),
    sessionType: SessionType.optional(),
    notes: z.string().max(1000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' })
  .refine((v) => !(v.startTime && v.endTime) || timeToMinutes(v.endTime) > timeToMinutes(v.startTime), {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  })
  .refine(
    (v) => !(v.startTime && v.endTime) || timeToMinutes(v.endTime) - timeToMinutes(v.startTime) <= MAX_SESSION_MINUTES,
    { message: `A session cannot be longer than ${MAX_SESSION_MINUTES / 60} hours`, path: ['endTime'] }
  );

export const manualMarkSchema = z.object({
  records: z
    .array(
      z.object({
        studentId: id,
        enrollmentId: id.optional(),
        status: RecordStatus,
      })
    )
    .min(1, 'records must not be empty'),
});

export const qrCheckinSchema = z.object({
  qrToken: z.string().min(8).max(500),
});

export const submitExcuseSchema = z.object({
  studentId: id.optional(), // defaulted from token for student self-service
  sessionId: id.optional(),
  dateFrom: isoDate,
  dateTo: isoDate,
  excuseType: z.string().min(2).max(100),
  documentPath: z.string().max(500).optional(),
});

export const reviewExcuseSchema = z.object({
  action: z.enum(['Approve', 'Reject']),
});

export const batchPostSchema = z.object({
  sectionId: id,
  semesterId: id,
});

export const reviewDenialSchema = z.object({
  reviewNotes: z.string().max(500).optional(),
});

/**
 * Validate a payload against a schema, throwing AppError(400) on failure.
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} payload
 * @returns {T}
 */
export function validate(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    throw new AppError(400, ErrorCodes.VALIDATION, 'Validation failed', details);
  }
  return result.data;
}

export default {
  openSessionSchema,
  generateRosterSchema,
  updateSessionSchema,
  manualMarkSchema,
  qrCheckinSchema,
  submitExcuseSchema,
  reviewExcuseSchema,
  batchPostSchema,
  reviewDenialSchema,
  validate,
};
