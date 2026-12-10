import { z } from 'zod';

// GET /api/health accepts no input; strict schemas reject unexpected params.
export const healthSchema = {
  query: z.object({}).strict(),
};
