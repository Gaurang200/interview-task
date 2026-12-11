import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('1d'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  UPLOAD_DIR: z.string().default('storage/documents'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(20),
  MAX_PDF_PAGES: z.coerce.number().int().positive().default(2000),
  EXTRACTION_TIMEOUT_MS: z.coerce.number().int().positive().default(300000),
  LANCEDB_URI: z.string().default('storage/lancedb'),
  LANCEDB_TABLE: z.string().regex(/^[A-Za-z0-9_-]+$/).default('chunk_vectors'),
  LANCEDB_VECTOR_INDEX_MIN_ROWS: z.coerce.number().int().min(256).default(65536),
  EMBEDDING_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta/openai'),
  EMBEDDING_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
  EMBEDDING_BATCH_SIZE: z.coerce.number().int().min(1).max(512).default(64),
  EMBEDDING_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  SEARCH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  LLM_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta/openai'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).default('gemini-2.5-flash')),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(2048),
  // Empty string means "don't send". Gemini 2.5 Flash accepts none|low|medium|high.
  LLM_REASONING_EFFORT: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['none', 'minimal', 'low', 'medium', 'high']).optional()),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  LLM_JSON_MODE: z.enum(['true', 'false']).default('true'),
  // Empty string must mean "unset" (z.coerce would turn it into 0, silently enabling a floor).
  CHAT_MIN_SCORE: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().min(-1).max(1).optional()),
  CHAT_HISTORY_MESSAGES: z.coerce.number().int().min(0).max(20).default(6),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  MAX_DOCUMENT_VERSIONS: z.coerce.number().int().positive().default(50),
  MAINTENANCE_INTERVAL_MS: z.coerce.number().int().min(1000).default(600000),
  ORPHAN_FILE_GRACE_MS: z.coerce.number().int().min(0).default(900000),
  PROCESSING_STALE_MS: z.coerce.number().int().min(1000).default(3600000),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  ...raw,
  // Remote URIs (s3://, gs://, az://) pass through; local paths resolve against cwd.
  lancedbUri: /^[a-z0-9]+:\/\//i.test(raw.LANCEDB_URI) ? raw.LANCEDB_URI : path.resolve(process.cwd(), raw.LANCEDB_URI),
  uploadDir: path.resolve(process.cwd(), raw.UPLOAD_DIR),
  maxUploadBytes: Math.floor(raw.MAX_UPLOAD_MB * 1024 * 1024),
  isProduction: raw.NODE_ENV === 'production',
  corsOrigins: raw.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
} as const;
