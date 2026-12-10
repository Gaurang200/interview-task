import fs from 'fs/promises';
import path from 'path';
import { env } from '../config/env';
import { logger } from './logger';

export async function ensureStorageDir(): Promise<void> {
  await fs.mkdir(env.uploadDir, { recursive: true, mode: 0o700 });
}

/** Resolves a stored file name to an absolute path, refusing anything outside the storage dir. */
export function resolveStoredPath(storedName: string): string {
  const full = path.resolve(env.uploadDir, storedName);
  if (path.dirname(full) !== env.uploadDir) throw new Error('Invalid storage path');
  return full;
}

export async function removeStoredFile(storedName: string): Promise<void> {
  try {
    await fs.unlink(resolveStoredPath(storedName));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.error(`Failed to delete stored file ${storedName}`, err);
    }
  }
}
