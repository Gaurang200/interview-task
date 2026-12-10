import crypto from 'crypto';
import path from 'path';
import type { RequestHandler } from 'express';
import multer from 'multer';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

/** Allowed extension -> expected MIME type. */
export const ALLOWED_TYPES: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.uploadDir),
  // UUID name; original name is never used on disk. Extension comes from the allow-list only.
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const uploader = multer({
  storage,
  limits: { fileSize: env.maxUploadBytes, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const expectedMime = ALLOWED_TYPES[ext];
    if (!expectedMime) return cb(new AppError('Only PDF and TXT files are allowed', 415));
    if (file.mimetype !== expectedMime) {
      return cb(new AppError(`MIME type ${file.mimetype} does not match ${ext} file`, 415));
    }
    cb(null, true);
  },
});

/** Single-file upload under the multipart field "file". */
export const uploadSingleFile: RequestHandler = uploader.single('file');
