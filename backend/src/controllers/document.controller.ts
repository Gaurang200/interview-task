import type { Request, Response } from 'express';
import { documentService, extractionService, vectorService } from '../services/container';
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

export const uploadDocumentVersion = asyncHandler(async (req: Request, res: Response) => {
  const data = await documentService.uploadVersion(userIdOf(req), String(req.params.id), req.file);
  res.status(201).json({ success: true, message: 'New version uploaded', data });
});

export const listDocumentVersions = asyncHandler(async (req: Request, res: Response) => {
  const versions = await documentService.listVersions(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, data: { versions } });
});

export const extractDocument = asyncHandler(async (req: Request, res: Response) => {
  const userId = userIdOf(req);
  await extractionService.start(userId, String(req.params.id));
  const document = await documentService.getById(userId, String(req.params.id));
  res.status(202).json({ success: true, message: 'Processing started', data: { document } });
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
  const data = await extractionService.listChunks(userIdOf(req), String(req.params.id), res.locals.query as ListPagesQuery);
  res.status(200).json({ success: true, data });
});

export const deleteDocument = asyncHandler(async (req: Request, res: Response) => {
  const { cleanup } = await documentService.delete(userIdOf(req), String(req.params.id));
  res.status(200).json({ success: true, message: 'Document deleted', data: { cleanup } });
});

export const searchDocuments = asyncHandler(async (req: Request, res: Response) => {
  const { query, documentIds } = req.body as SearchBody;
  // Identity comes exclusively from the authenticated user, never from the request body.
  const results = await vectorService.search(String(userIdOf(req)), query, { documentIds });
  res.status(200).json({ success: true, data: { results } });
});
