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
