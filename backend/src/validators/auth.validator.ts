import { z } from 'zod';

const email = z.string().trim().toLowerCase().email('Invalid email address').max(254);

export const registerSchema = {
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
      email,
      password: z
        .string()
        .min(8, 'Password must be at least 8 characters')
        .max(72, 'Password must be at most 72 characters')
        .regex(/[a-z]/, 'Password needs a lowercase letter')
        .regex(/[A-Z]/, 'Password needs an uppercase letter')
        .regex(/[0-9]/, 'Password needs a number'),
    })
    .strict(),
};

export const loginSchema = {
  body: z.object({ email, password: z.string().min(1, 'Password is required').max(72) }).strict(),
};

export type RegisterInput = z.infer<typeof registerSchema.body>;
export type LoginInput = z.infer<typeof loginSchema.body>;
