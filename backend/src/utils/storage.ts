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

/**
 * Delete a stored file. Returns true when the file is gone (deleted now, or already absent) and false when it
 * could not be removed, so callers keep the metadata needed to retry instead of losing track of the file.
 */
export async function removeStoredFile(storedName: string): Promise<boolean> {
  try {
    await fs.unlink(resolveStoredPath(storedName));
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true;
    logger.error(`Failed to delete stored file ${storedName}`, err);
    return false;
  }
}

/** Only files we created (uuid + allowed extension) are ever candidates for orphan cleanup. */
export const STORED_NAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|txt)$/;

export async function listStoredFiles(): Promise<Array<{ name: string; modifiedAt: number }>> {
  const names = (await fs.readdir(env.uploadDir)).filter((n) => STORED_NAME_PATTERN.test(n));
  const out: Array<{ name: string; modifiedAt: number }> = [];
  for (const name of names) {
    try {
      out.push({ name, modifiedAt: (await fs.stat(resolveStoredPath(name))).mtimeMs });
    } catch {
      /* vanished between readdir and stat */
    }
  }
  return out;
}
