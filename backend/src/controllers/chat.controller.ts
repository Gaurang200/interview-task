import type { Request, Response } from 'express';
import { chatService } from '../services/container';
import { conversationService } from '../services/conversation.service';
import type { AskBody } from '../validators/chat.validator';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';

export const ask = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw new AppError('Authentication required', 401);
  // Identity comes exclusively from the authenticated user, never from the request body.
  const data = await chatService.ask(String(req.user._id), req.body as AskBody);
  res.status(200).json({ success: true, data });
});

const userIdOf = (req: Request) => {
  if (!req.user) throw new AppError('Authentication required', 401);
  return req.user._id;
};

export const listConversations = asyncHandler(async (req: Request, res: Response) => {
  const conversations = await conversationService.list(userIdOf(req));
  res.status(200).json({ success: true, data: { conversations } });
});

export const getConversation = asyncHandler(async (req: Request, res: Response) => {
  const data = await conversationService.get(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, data });
});

export const deleteConversation = asyncHandler(async (req: Request, res: Response) => {
  await conversationService.delete(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, message: 'Conversation deleted', data: {} });
});
