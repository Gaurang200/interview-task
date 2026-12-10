/**
 * MUST be the first import of an integration test: it points the (env-aware) storage/config modules at a
 * throwaway directory before they read process.env.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

export const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'viralens-it-'));
export const UPLOAD_DIR = path.join(TMP_DIR, 'files');
export const LANCE_DIR = path.join(TMP_DIR, 'lance');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/unused';
process.env.JWT_SECRET ??= 'x'.repeat(40);
process.env.UPLOAD_DIR = UPLOAD_DIR;
process.env.LANCEDB_URI = LANCE_DIR;
