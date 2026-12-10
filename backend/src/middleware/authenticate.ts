import type { RequestHandler } from 'express';
import { authService } from '../services/auth.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { verifyAccessToken } from '../utils/jwt';

export const authenticate: RequestHandler = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization;
  const [scheme, token] = header?.split(' ') ?? [];
  if (scheme !== 'Bearer' || !token) throw new AppError('Authentication required', 401);

  const { sub } = verifyAccessToken(token);
  req.user = await authService.getById(sub);
  next();
});
