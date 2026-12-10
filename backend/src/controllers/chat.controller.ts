import type { Request, Response } from 'express';
import { chatService } from '../services/retrieval';
import type { AskBody } from '../validators/chat.validator';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';

export const ask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError('Authentication required', 401);
  // Identity comes exclusively from the authenticated user, never from the request body.
  const data = await chatService.ask(String(req.user._id), req.body as AskBody);
  res.status(200).json({ success: true, data });
});
