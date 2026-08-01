/**
 * @file shared/errors.js
 * @description Application error type, canonical error codes, and the problem+json
 * response formatter used by the global error handler.
 *
 * Convention: services and controllers throw `new AppError(status, code, message, details)`.
 * The global error handler serialises any thrown value into the standard envelope:
 *   { data: null, error: { code, message, details }, meta: null }
 * and (for problem-details consumers) a compatible application/problem+json body.
 */

/**
 * Canonical, transport-agnostic error codes. Module-specific codes (e.g. `ADM-E-001`)
 * may be passed as the `code` argument directly; these are the cross-cutting defaults.
 * @readonly
 */
export const ErrorCodes = Object.freeze({
  VALIDATION: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  IDEMPOTENCY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  RATE_LIMITED: 'RATE_LIMITED',
  UNPROCESSABLE: 'UNPROCESSABLE_ENTITY',
  DEPENDENCY_FAILURE: 'DEPENDENCY_FAILURE',
  INTERNAL: 'INTERNAL_ERROR',
});

/**
 * Application error carrying an HTTP status, a stable machine code, and optional details.
 */
export class AppError extends Error {
  /**
   * @param {number} statusCode - HTTP status (e.g. 400, 404, 409, 500)
   * @param {string} code - stable machine-readable code (see ErrorCodes or module codes)
   * @param {string} message - human-readable, safe-to-expose message
   * @param {Array<object>|object|null} [details] - field errors or structured context
   */
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, AppError);
  }

  /** @returns {boolean} */
  static isAppError(err) {
    return err instanceof AppError;
  }

  // ---- Convenience factories (keep call sites terse) ----

  /** @param {string} [message] @param {any} [details] */
  static badRequest(message = 'Bad request', details = null) {
    return new AppError(400, ErrorCodes.VALIDATION, message, details);
  }

  /** @param {string} [message] */
  static unauthenticated(message = 'Authentication required') {
    return new AppError(401, ErrorCodes.UNAUTHENTICATED, message);
  }

  /** @param {string} [message] */
  static forbidden(message = 'You do not have permission to perform this action') {
    return new AppError(403, ErrorCodes.FORBIDDEN, message);
  }

  /** @param {string} [entity] @param {string|number} [id] */
  static notFound(entity = 'Resource', id = undefined) {
    const msg = id !== undefined ? `${entity} '${id}' was not found` : `${entity} not found`;
    return new AppError(404, ErrorCodes.NOT_FOUND, msg);
  }

  /** @param {string} [message] @param {any} [details] */
  static conflict(message = 'Conflict', details = null) {
    return new AppError(409, ErrorCodes.CONFLICT, message, details);
  }

  /** @param {string} [message] @param {any} [details] */
  static unprocessable(message = 'Unprocessable entity', details = null) {
    return new AppError(422, ErrorCodes.UNPROCESSABLE, message, details);
  }

  /** @param {string} [message] */
  static internal(message = 'An unexpected error occurred') {
    return new AppError(500, ErrorCodes.INTERNAL, message);
  }
}

/**
 * Normalise any thrown value into an AppError.
 * @param {unknown} err
 * @returns {AppError}
 */
export function toAppError(err) {
  if (err instanceof AppError) return err;

  // mssql surfaces validation/constraint errors with a `.number`; map the common ones.
  if (err && typeof err === 'object' && 'number' in err) {
    const n = /** @type {any} */ (err).number;
    if (n === 2627 || n === 2601) {
      return new AppError(409, ErrorCodes.CONFLICT, 'A record with the same unique value already exists');
    }
    if (n === 547) {
      return new AppError(409, ErrorCodes.CONFLICT, 'Operation violates a referential constraint');
    }
  }

  const message = err instanceof Error ? err.message : String(err);
  const wrapped = new AppError(500, ErrorCodes.INTERNAL, message);
  wrapped.isOperational = false;
  if (err instanceof Error) wrapped.stack = err.stack;
  return wrapped;
}

/**
 * Build the standard response envelope for an error.
 * @param {AppError} appErr
 * @param {string} [correlationId]
 * @returns {{ data: null, error: { code: string, message: string, details: any, correlationId?: string }, meta: null }}
 */
export function toErrorEnvelope(appErr, correlationId) {
  return {
    data: null,
    error: {
      code: appErr.code,
      message: appErr.message,
      details: appErr.details ?? [],
      ...(correlationId ? { correlationId } : {}),
    },
    meta: null,
  };
}

/**
 * Express global error handler. Emits application/problem+json with the standard
 * envelope merged in. Hides internal messages/stacks outside development.
 * @returns {import('express').ErrorRequestHandler}
 */
export function errorHandler() {
  const isDev = process.env.NODE_ENV !== 'production';
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    const appErr = toAppError(err);
    const correlationId = req?.correlationId;

    if (!appErr.isOperational || appErr.statusCode >= 500) {
      // eslint-disable-next-line no-console
      console.error(`[error] ${correlationId ?? '-'} ${appErr.code}: ${appErr.message}`, isDev ? appErr.stack : '');
    }

    const safeMessage =
      appErr.statusCode >= 500 && !isDev ? 'An unexpected error occurred' : appErr.message;

    const body = {
      type: `about:blank#${appErr.code}`,
      title: appErr.code,
      status: appErr.statusCode,
      detail: safeMessage,
      instance: req?.originalUrl,
      ...toErrorEnvelope({ ...appErr, message: safeMessage, code: appErr.code, details: appErr.details }, correlationId),
    };

    res.status(appErr.statusCode).type('application/problem+json').json(body);
  };
}

/**
 * Wrap an async route/middleware so rejected promises reach the error handler.
 * @param {(req: any, res: any, next: any) => Promise<any>} fn
 * @returns {import('express').RequestHandler}
 */
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export default { AppError, ErrorCodes, toAppError, toErrorEnvelope, errorHandler, asyncHandler };
