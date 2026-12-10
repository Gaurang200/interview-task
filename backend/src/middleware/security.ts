import cors from 'cors';
import helmet from 'helmet';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

export const securityHeaders = helmet();

export const corsMiddleware = cors({
  origin: (origin, cb) => {
    // Allow non-browser clients (no Origin header) and whitelisted origins.
    if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
    cb(new AppError('Origin not allowed by CORS', 403));
  },
  credentials: true,
});
