import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';

const isBodyError = (error: unknown): error is { status: number; type: string } =>
  typeof error === 'object' && error !== null && 'type' in error && 'status' in error;

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
  } else if (error instanceof z.ZodError) {
    const [issue] = error.issues;
    const where = issue?.path.join('.');
    res.status(400).json({
      error: `${where ? `${where}: ` : ''}${issue?.message ?? 'Invalid request.'}`,
      code: 'INVALID_REQUEST',
      details: z.flattenError(error),
    });
  } else if (isBodyError(error)) {
    res.status(error.status).json({ error: 'The request body could not be read.', code: 'INVALID_BODY' });
  } else {
    console.error('Unhandled request error:', error);
    res.status(500).json({ error: 'Something went wrong on our side. Try again.', code: 'INTERNAL_ERROR' });
  }
};
