import type { RequestHandler } from 'express';
import { documentService } from '../services/container';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';

/**
 * Runs BEFORE multer on version uploads: a stranger (or a deleted document) is refused with 404 before any
 * bytes are written to disk. The service re-checks atomically, so this is an optimisation plus a safety net.
 */
export const ensureDocumentAccessible: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (!req.user) throw new AppError('Authentication required', 401);
  await documentService.assertAccessible(req.user._id, String(req.params.id));
  next();
});
