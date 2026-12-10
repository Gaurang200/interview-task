import type { Request, Response } from 'express';
import { authService } from '../services/auth.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';

export const register = asyncHandler(async (req: Request, res: Response) => {
  const { user, accessToken } = await authService.register(req.body);
  res.status(201).json({ success: true, message: 'Registered successfully', data: { user, accessToken } });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const { user, accessToken } = await authService.login(req.body);
  res.status(200).json({ success: true, message: 'Logged in successfully', data: { user, accessToken } });
});

export const me = (req: Request, res: Response): void => {
  if (!req.user) throw new AppError('Authentication required', 401);
  res.status(200).json({ success: true, data: { user: req.user } });
};
