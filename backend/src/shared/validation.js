/**
 * @file shared/validation.js
 * @description Zod-based request validation middleware factory and helpers.
 *
 *   validate(schema, target='body') → middleware that parses and REPLACES the target
 *     (body | query | params) with the coerced/validated value, or throws a 400 AppError
 *     with structured field details.
 *
 * Using the parsed output (not the raw input) downstream guarantees controllers/services
 * receive typed, defaulted, stripped data.
 */

import { ZodError } from 'zod';
import { AppError, ErrorCodes } from './errors.js';

/**
 * Convert a ZodError into the standard `details` array.
 * @param {ZodError} err
 * @returns {Array<{ field: string, message: string, code: string }>}
 */
function formatZodIssues(err) {
  return err.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
    code: issue.code,
  }));
}

/**
 * Build a validation middleware for the given schema and request target.
 * @param {import('zod').ZodTypeAny} schema
 * @param {'body'|'query'|'params'} [target='body']
 * @returns {import('express').RequestHandler}
 */
export function validate(schema, target = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      return next(
        new AppError(400, ErrorCodes.VALIDATION, 'Request validation failed', formatZodIssues(result.error))
      );
    }
    // Express 5: req.query is a getter-only in some setups; assign defensively.
    try {
      req[target] = result.data;
    } catch {
      Object.defineProperty(req, target, { value: result.data, writable: true, configurable: true });
    }
    next();
  };
}

/**
 * Validate multiple targets at once, e.g. validateAll({ body, query, params }).
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 * @returns {import('express').RequestHandler}
 */
export function validateAll(schemas) {
  const entries = Object.entries(schemas);
  return (req, _res, next) => {
    const details = [];
    for (const [target, schema] of entries) {
      const result = schema.safeParse(req[target]);
      if (!result.success) {
        details.push(...formatZodIssues(result.error).map((d) => ({ ...d, in: target })));
      } else {
        try {
          req[target] = result.data;
        } catch {
          Object.defineProperty(req, target, { value: result.data, writable: true, configurable: true });
        }
      }
    }
    if (details.length) {
      return next(new AppError(400, ErrorCodes.VALIDATION, 'Request validation failed', details));
    }
    next();
  };
}

/**
 * Parse a value against a schema outside the middleware chain (services/jobs),
 * throwing a normalised AppError on failure.
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} value
 * @returns {T}
 */
export function parseOrThrow(schema, value) {
  try {
    return schema.parse(value);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new AppError(400, ErrorCodes.VALIDATION, 'Validation failed', formatZodIssues(err));
    }
    throw err;
  }
}

export default { validate, validateAll, parseOrThrow };
