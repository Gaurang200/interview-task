import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';
import { AppError } from '../utils/AppError';

interface Schemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export const validate =
  (schemas: Schemas): RequestHandler =>
  (req, res, next) => {
    for (const key of ['body', 'query', 'params'] as const) {
      const schema = schemas[key];
      if (!schema) continue;
      const result = schema.safeParse(req[key]);
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ path: [key, ...i.path].join("."), message: i.message }));
        return next(new AppError('Validation failed', 400, details));
      }
      // req.query is a read-only getter in Express 5, so parsed query values go to res.locals.query.
      if (key === 'query') res.locals.query = result.data;
      else (req as unknown as Record<string, unknown>)[key] = result.data;
    }
    next();
  };
