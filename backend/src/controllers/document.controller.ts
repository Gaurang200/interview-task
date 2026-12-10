import type { Request, Response } from 'express';
import { documentService } from '../services/document.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import type { ListDocumentsQuery } from '../validators/document.validator';

const userIdOf = (req: Request) => {
  if (!req.user) throw new AppError('Authentication required', 401);
  return req.user._id;
};

export const uploadDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.upload(userIdOf(req), req.file);
  res.status(201).json({ success: true, message: 'Document uploaded', data: { document } });
});

export const listDocuments = asyncHandler(async (req: Request, res: Response) => {
  // validate() stores coerced query values in res.locals.query (req.query is read-only in Express 5)
  const data = await documentService.list(userIdOf(req), res.locals.query as ListDocumentsQuery);
  res.status(200).json({ success: true, data });
});

export const getDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.getById(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, data: { document } });
});

export const deleteDocument = asyncHandler(async (req: Request, res: Response) => {
  await documentService.delete(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, message: 'Document deleted' });
});
