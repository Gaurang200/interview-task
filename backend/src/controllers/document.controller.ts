import type { Request, Response } from 'express';
import { extractionService } from '../services/extraction.service';
import { vectorService } from '../services/retrieval';
import { chunkService } from '../services/chunk.service';
import { documentService } from '../services/document.service';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import type { ListDocumentsQuery, ListPagesQuery, SearchBody } from '../validators/document.validator';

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

export const extractDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await extractionService.start(userIdOf(req), String(req.params.id));
  res.status(202).json({ success: true, message: 'Extraction started', data: { document } });
});

export const listDocumentPages = asyncHandler(async (req: Request, res: Response) => {
  const data = await extractionService.listPages(userIdOf(req), String(req.params.id), res.locals.query as ListPagesQuery);
  res.status(200).json({ success: true, data });
});

export const getDocumentPage = asyncHandler(async (req: Request, res: Response) => {
  const page = await extractionService.getPage(userIdOf(req), String(req.params.id), Number(req.params.pageNumber));
  res.status(200).json({ success: true, data: { page } });
});

export const listDocumentChunks = asyncHandler(async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const id = String(req.params.id);
  await documentService.getById(userId, id); // ownership check -> 404 for other users' documents
  const data = await chunkService.list(userId, id, res.locals.query as ListPagesQuery);
  res.status(200).json({ success: true, data });
});

export const searchDocuments = asyncHandler(async (req: Request, res: Response) => {
  const { query, documentIds } = req.body as SearchBody;
  // Identity comes exclusively from the authenticated user, never from the request body.
  const results = await vectorService.search(String(userIdOf(req)), query, { documentIds });
  res.status(200).json({ success: true, data: { results } });
});
