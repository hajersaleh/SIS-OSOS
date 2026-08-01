/**
 * @file services/numbering.service.js
 * @description Single entry point for generated document numbers (StudentNumber,
 * InvoiceNumber, ApplicationNumber, …). Wraps usp_Numbering_GetNext — the atomic
 * UPDATE…OUTPUT allocator over the NumberingScheme table. Never hand-roll serial
 * logic anywhere else (Interface Contracts §4).
 */

import { execute, sql } from '../infra/db.js';
import { AppError, ErrorCodes } from '../shared/errors.js';

/**
 * Allocate the next number for a scheme (e.g. 'STUDENT' → 'STU-2026-000001').
 * Gap-tolerant: a serial consumed by a rolled-back business transaction is skipped.
 * @param {string} schemeCode - NumberingScheme.SchemeCode
 * @returns {Promise<{ number: string, serial: number }>}
 * @throws {AppError} 500 DEPENDENCY_FAILURE when the scheme is missing/inactive
 */
export async function getNextNumber(schemeCode) {
  try {
    const result = await execute(
      'usp_Numbering_GetNext',
      { SchemeCode: { type: sql.NVarChar(50), value: schemeCode } },
      { NextNumber: sql.NVarChar(100), NextSerial: sql.Int }
    );
    const number = result.output?.NextNumber;
    if (!number) {
      throw new AppError(500, ErrorCodes.DEPENDENCY_FAILURE, `Numbering scheme '${schemeCode}' returned no value`);
    }
    return { number, serial: result.output.NextSerial };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      500,
      ErrorCodes.DEPENDENCY_FAILURE,
      `Failed to allocate number for scheme '${schemeCode}': ${err.message}`
    );
  }
}

export default { getNextNumber };
