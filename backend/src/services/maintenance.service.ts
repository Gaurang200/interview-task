import { DocumentModel, DocumentVersion } from '../models';
import { logger } from '../utils/logger';
import { listStoredFiles, removeStoredFile } from '../utils/storage';
import type { DocumentService } from './document.service';
import type { ExtractionService } from './extraction.service';

export interface MaintenanceDeps {
  documents: Pick<DocumentService, 'purgeDocument'>;
  extraction: Pick<ExtractionService, 'purgeSuperseded' | 'failStale'>;
  orphanGraceMs: number;
  staleProcessingMs: number;
}

const BATCH = 50;

/**
 * Reconciliation sweeper. Every write path orders its steps so a crash leaves only *recognisable* leftovers
 * (a tombstone, a purgePending flag, a row with no parent, a file with no row). This service finds and finishes
 * those. All tasks are idempotent and safe to run concurrently with normal traffic.
 */
export function createMaintenanceService(deps: MaintenanceDeps) {
  /** Finish deletions that could not complete (vector store down, file busy, crash mid-delete). */
  async function reapDeleted(): Promise<number> {
    const docs = await DocumentModel.find({ deletedAt: { $ne: null } }).limit(BATCH);
    let done = 0;
    for (const doc of docs) if (await deps.documents.purgeDocument(doc).catch(() => false)) done++;
    return done;
  }

  /** Retry purging data of superseded versions (flagged purgePending at activation). */
  async function reapSuperseded(): Promise<number> {
    const docs = await DocumentModel.find({ purgePending: true, deletedAt: null, activeVersion: { $ne: null } }).limit(BATCH);
    let done = 0;
    for (const doc of docs) {
      if (doc.activeVersion != null && (await deps.extraction.purgeSuperseded(doc.userId, doc._id, doc.activeVersion).catch(() => false))) done++;
    }
    return done;
  }

  /** Version rows whose parent document no longer exists (crash during upload), plus their files. */
  async function reapOrphanVersions(): Promise<number> {
    const cutoff = new Date(Date.now() - deps.orphanGraceMs);
    const orphans = await DocumentVersion.aggregate<{ _id: unknown; storedName: string }>([
      { $match: { createdAt: { $lt: cutoff } } },
      { $lookup: { from: DocumentModel.collection.name, localField: 'documentId', foreignField: '_id', as: 'parent' } },
      { $match: { parent: { $size: 0 } } },
      { $project: { storedName: 1 } },
      { $limit: BATCH },
    ]);
    let done = 0;
    for (const o of orphans) {
      if (await removeStoredFile(o.storedName)) {
        await DocumentVersion.deleteOne({ _id: o._id });
        done++;
      }
    }
    return done;
  }

  /** Stored files that no version row references (crash between writing the file and the row, failed cleanups). */
  async function reapOrphanFiles(): Promise<number> {
    const files = (await listStoredFiles()).filter((f) => Date.now() - f.modifiedAt > deps.orphanGraceMs);
    let removed = 0;
    for (let i = 0; i < files.length; i += 200) {
      const batch = files.slice(i, i + 200);
      const known = new Set((await DocumentVersion.find({ storedName: { $in: batch.map((f) => f.name) } }).select('storedName')).map((v) => v.storedName));
      for (const f of batch) {
        if (!known.has(f.name) && (await removeStoredFile(f.name))) removed++;
      }
    }
    return removed;
  }

  async function runOnce() {
    const result = {
      staleProcessing: await deps.extraction.failStale(deps.staleProcessingMs),
      deletedPurged: await reapDeleted(),
      supersededPurged: await reapSuperseded(),
      orphanVersions: await reapOrphanVersions(),
      orphanFiles: await reapOrphanFiles(),
    };
    if (Object.values(result).some((n) => n > 0)) logger.info('Maintenance sweep finished', result);
    return result;
  }

  let timer: NodeJS.Timeout | undefined;
  let running = false;

  return {
    reapDeleted,
    reapSuperseded,
    reapOrphanVersions,
    reapOrphanFiles,
    runOnce,
    /** Periodic sweep; overlapping runs are skipped, errors never escape, and the timer never blocks shutdown. */
    start(intervalMs: number): void {
      if (timer) return;
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          await runOnce();
        } catch (err) {
          logger.error('Maintenance sweep failed', err);
        } finally {
          running = false;
        }
      };
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref();
      void tick();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}

export type MaintenanceService = ReturnType<typeof createMaintenanceService>;
