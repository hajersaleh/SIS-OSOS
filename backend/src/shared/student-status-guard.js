/**
 * @file shared/student-status-guard.js
 * @description Shared guard for self-service student transactions. Mirrors
 * the REG-E-001 gate `usp_Registration_EnrollStudent` already enforces
 * ("Student is not active or does not exist") — this generalizes the same
 * rule to every other write endpoint a student can trigger against their own
 * record (attendance excuses, appointment booking, credit transfer requests,
 * graduation applications, ...). A student whose CurrentStatus isn't 'Active'
 * (OnLeave/Suspended/Withdrawn/Dismissed/GraduationPending/Graduated/Alumni)
 * must not be able to submit new requests.
 *
 * Deliberately NOT applied to payments (finance.service.js recordPayment) —
 * a withdrawn/dismissed student settling an outstanding balance is a
 * legitimate, often required transaction; blocking it would be wrong.
 */
import studentRepository from '../repositories/student.repository.js';
import { AppError } from './errors.js';

/**
 * @param {number} studentId
 * @returns {Promise<object>} the student profile row, if active
 * @throws {AppError} 404 if the student doesn't exist, 409 if not Active
 */
export async function assertStudentActive(studentId) {
  const student = await studentRepository.findById(studentId);
  if (!student) throw AppError.notFound('Student', studentId);
  if (student.CurrentStatus !== 'Active') {
    throw AppError.conflict(
      `This action is not available — the student's status is '${student.CurrentStatus}', not Active.`,
    );
  }
  return student;
}

export default { assertStudentActive };
