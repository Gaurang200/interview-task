import { isValidObjectId } from 'mongoose';
import { z } from 'zod';

const objectId = z.string().refine(isValidObjectId, 'Invalid document id');

export const documentIdSchema = { params: z.object({ id: objectId }) };

export const listDocumentsSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export type ListDocumentsQuery = z.infer<typeof listDocumentsSchema.query>;

export const listPagesSchema = {
  params: documentIdSchema.params,
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  }),
};

export const pageNumberSchema = {
  params: z.object({ id: objectId, pageNumber: z.coerce.number().int().min(1) }),
};

export type ListPagesQuery = z.infer<typeof listPagesSchema.query>;

export const searchSchema = {
  // userId is deliberately NOT accepted: identity comes only from the JWT. .strict() rejects it if sent.
  body: z
    .object({
      query: z.string().trim().min(1, 'query is required').max(1000, 'query must be at most 1000 characters'),
      documentIds: z.array(objectId).min(1).max(50).optional(),
    })
    .strict(),
};

export type SearchBody = z.infer<typeof searchSchema.body>;
