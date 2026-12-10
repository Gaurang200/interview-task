import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

export const rateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: { message: 'Too many requests, please try again later.' } },
});

// Stricter limiter for credential endpoints (brute-force protection).
export const authRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: { message: 'Too many attempts, please try again later.' } },
});

// Each search triggers a paid embedding call, so it gets its own per-minute limiter.
export const searchRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.SEARCH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: { message: 'Too many searches, please slow down.' } },
});

// Each question costs an embedding call plus an LLM call.
export const chatRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: env.CHAT_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: { message: 'Too many questions, please slow down.' } },
});
