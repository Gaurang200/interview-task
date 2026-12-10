import { Types } from 'mongoose';
import { Chunk, DocumentPage } from '../models';
import { logger } from '../utils/logger';
import type { VectorService } from './vector.service';

export type VectorCleanup = Pick<VectorService, 'deleteVersion' | 'deleteVersionsBelow' | 'deleteDocument'>;

/**
 * Removes derived data (pages, chunks, embeddings) for exactly the versions asked for. Each purge:
 *  - is idempotent (deleting nothing is success), so it is always safe to retry;
 *  - runs every step even if an earlier one fails (e.g. LanceDB down must not stop MongoDB cleanup);
 *  - returns false if any step failed, so callers can keep a "needs cleanup" marker for the sweeper;
 *  - always scopes by userId + documentId and never reaches versions outside its stated range.
 */
export function createVersionDataPurger(vector: VectorCleanup) {
  async function run(label: string, steps: Array<[string, () => Promise<unknown>]>): Promise<boolean> {
    let ok = true;
    for (const [name, step] of steps) {
      try {
        await step();
      } catch (err) {
        ok = false;
        logger.error(`Cleanup step "${name}" failed (${label})`, err);
      }
    }
    return ok;
  }

  return {
    /** Exactly one version: used when its processing fails or is superseded before activation. */
    purgeVersion(userId: Types.ObjectId, documentId: Types.ObjectId, version: number): Promise<boolean> {
      return run(`${String(documentId)} v${version}`, [
        ['vectors', () => vector.deleteVersion(String(documentId), version)],
        ['chunks', () => Chunk.deleteMany({ documentId, userId, documentVersion: version })],
        ['pages', () => DocumentPage.deleteMany({ documentId, userId, version })],
      ]);
    },

    /**
     * Versions OLDER than `keep` (strictly lower): used right after `keep` was activated. Newer versions, which may
     * already be mid-processing, are deliberately out of range.
     */
    purgeVersionsBelow(userId: Types.ObjectId, documentId: Types.ObjectId, keep: number): Promise<boolean> {
      return run(`${String(documentId)} <v${keep}`, [
        ['vectors', () => vector.deleteVersionsBelow(String(documentId), keep)],
        ['chunks', () => Chunk.deleteMany({ documentId, userId, documentVersion: { $lt: keep } })],
        ['pages', () => DocumentPage.deleteMany({ documentId, userId, version: { $lt: keep } })],
      ]);
    },

    /** Every version: used when the whole document is deleted. */
    purgeAll(userId: Types.ObjectId, documentId: Types.ObjectId): Promise<boolean> {
      return run(`${String(documentId)} all`, [
        ['vectors', () => vector.deleteDocument(String(documentId))],
        ['chunks', () => Chunk.deleteMany({ documentId, userId })],
        ['pages', () => DocumentPage.deleteMany({ documentId, userId })],
      ]);
    },
  };
}

export type VersionDataPurger = ReturnType<typeof createVersionDataPurger>;
