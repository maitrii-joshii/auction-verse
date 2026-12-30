import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { Logger } from '../logger';

/** An error that is safe to show to the client. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Response body shape for every error: `{ error: { code, message, details? } }`. */
export function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'Resource not found'));
};

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  // Express identifies error handlers by their 4-argument signature.
  return (err, req, res, _next) => {
    if (res.headersSent) {
      return;
    }
    if (err instanceof AppError) {
      res.status(err.status).json(errorBody(err.code, err.message, err.details));
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json(errorBody('VALIDATION_ERROR', 'Invalid request', err.flatten()));
      return;
    }
    // body-parser errors (malformed JSON, payload too large) carry a 4xx status.
    const status = typeof err?.status === 'number' ? err.status : undefined;
    if (status !== undefined && status >= 400 && status < 500) {
      const code = err.type === 'entity.parse.failed' ? 'INVALID_JSON' : 'BAD_REQUEST';
      res
        .status(status)
        .json(errorBody(code, status === 413 ? 'Payload too large' : 'Bad request'));
      return;
    }
    (req.log ?? logger).error({ err }, 'unhandled error');
    res.status(500).json(errorBody('INTERNAL_ERROR', 'Internal server error'));
  };
}
