import { isValidObjectId } from 'mongoose';
import { z } from 'zod';

const objectId = (what: string) => z.string().refine(isValidObjectId, `Invalid ${what}`);

export const askSchema = {
  // userId is deliberately not accepted: identity comes only from the JWT.
  body: z
    .object({
      question: z.string().trim().min(1, 'question is required').max(2000, 'question must be at most 2000 characters'),
      conversationId: objectId('conversationId').optional(),
      documentIds: z.array(objectId('document id')).min(1).max(50).optional(),
    })
    .strict(),
};

export type AskBody = z.infer<typeof askSchema.body>;

export const conversationIdSchema = { params: z.object({ id: objectId('conversation id') }) };
