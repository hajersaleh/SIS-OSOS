/**
 * @file services/integrity.service.js
 * @description Nightly Integrity Checks (WP-3.8) business logic for the admin
 * viewer. The exceptions themselves are only ever written by the scheduled
 * job (modules/system/integrityChecks.job.js); this service only reads the
 * log and applies the Resolve transition.
 */

import repo from '../repositories/integrity.repository.js';
import { AppError } from '../shared/errors.js';

export async function listExceptions(filters) {
  const { rows, total } = await repo.listExceptions(filters);
  return { rows, total, page: filters.page, size: filters.size };
}

export async function resolveException(id, actor) {
  const existing = await repo.findException(id);
  if (!existing) throw AppError.notFound('IntegrityException', id);
  if (existing.Status === 'Resolved') return existing;

  await repo.resolveException(id, actor);
  return repo.findException(id);
}

export default { listExceptions, resolveException };
