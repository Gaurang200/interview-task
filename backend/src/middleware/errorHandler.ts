import type { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { ZodError } from 'zod';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { logger } from '../utils/logger';

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let statusCode = 500;
  let message = 'Internal server error';
  let details: unknown;
  let code: string | undefined;

  if (err instanceof AppError) {
    ({ statusCode, message, details, code } = err);
  } else if (err instanceof ZodError) {
    statusCode = 400;
    message = 'Validation failed';
    details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (err instanceof multer.MulterError) {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File too large. Maximum size is ${env.MAX_UPLOAD_MB} MB`
        : err.code === 'LIMIT_UNEXPECTED_FILE'
          ? 'Unexpected file field. Use the field name "file"'
          : err.message;
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = 'Validation failed';
    details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid ${err.path}: ${String(err.value)}`;
  } else if (err instanceof SyntaxError && 'body' in err) {
    statusCode = 400;
    message = 'Malformed JSON body';
  }

  if (statusCode >= 500) logger.error(err instanceof Error ? err.stack ?? err.message : String(err));

  res.status(statusCode).json({
    success: false,
    error: {
      message,
      ...(code && { code }),
      ...(details !== undefined && { details }),
      // Stack traces only for unexpected errors in development; expected AppErrors (e.g. 503s) never carry one.
      ...(!env.isProduction && statusCode >= 500 && !(err instanceof AppError) && err instanceof Error && { stack: err.stack }),
    },
  });
};
