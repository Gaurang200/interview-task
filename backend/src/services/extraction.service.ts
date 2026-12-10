import fs from 'fs/promises';
import { Types } from 'mongoose';
import { DocumentModel, DocumentPage, DocumentVersion, type DocumentVersionDoc } from '../models';
import type { ExtractedPage, ExtractionSummary } from '../types';
import { AppError } from '../utils/AppError';
import { ExtractionError } from '../utils/ExtractionError';
import { logger } from '../utils/logger';
import { resolveStoredPath } from '../utils/storage';
import type { ListPagesQuery } from '../validators/document.validator';
import { chunkService } from './chunk.service';
import { findLatestVersion, findLiveDocument } from './documentAccess';
import { pdfService } from './pdf.service';
import { textService } from './text.service';
import type { VectorService } from './vector.service';
import type { VersionDataPurger } from './versionData';

export interface ExtractionDeps {
  vector: Pick<VectorService, 'indexChunks'>;
  purger: VersionDataPurger;
  /** Recorded on each version so documents indexed with an old embedding model can be found later. */
  embeddingModel: string;
}

export function createExtractionService({ vector, purger, embeddingModel }: ExtractionDeps) {
  async function savePages(ver: DocumentVersionDoc, pages: ExtractedPage[]): Promise<void> {
    await DocumentPage.insertMany(
      pages.map((p) => ({ ...p, documentId: ver.documentId, userId: ver.userId, version: ver.version })),
      { ordered: true },
    );
  }

  async function runExtraction(ver: DocumentVersionDoc): Promise<ExtractionSummary> {
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(resolveStoredPath(ver.storedName));
    } catch {
      throw new ExtractionError('FILE_MISSING', 'Stored file could not be read');
    }

    if (ver.mimeType === 'application/pdf') {
      // Pages are persisted per batch, so long PDFs stream into MongoDB instead of accumulating in memory.
      const { pages: _ignored, ...summary } = await pdfService.extract(buffer, { onBatch: (pages) => savePages(ver, pages) });
      return summary;
    }
    if (ver.mimeType === 'text/plain') {
      const { pages, ...summary } = textService.extract(buffer);
      await savePages(ver, pages);
      return summary;
    }
    throw new ExtractionError('UNSUPPORTED_TYPE', `Unsupported file type: ${ver.mimeType}`);
  }

  /** Embed this version's chunks. Failure fails the version: "active" must imply "fully searchable". */
  async function indexVectors(ver: DocumentVersionDoc): Promise<number> {
    try {
      return await vector.indexChunks(
        { documentId: String(ver.documentId), userId: String(ver.userId), version: ver.version },
        chunkService.streamForVersion(ver),
      );
    } catch (err) {
      throw new ExtractionError('INDEXING_FAILED', `Embedding/indexing failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * THE ACTIVATION STEP. One conditional update of ONE document, which MongoDB applies atomically:
   *  - the document must still be live (not tombstoned) and owned by the version's owner;
   *  - the version must be newer than the current active one (monotonic: an older upload that happens to finish
   *    late can never roll the document back).
   * Returns false if either condition no longer holds; the caller then discards this version's data.
   */
  async function activate(ver: DocumentVersionDoc): Promise<boolean> {
    const res = await DocumentModel.updateOne(
      {
        _id: ver.documentId,
        userId: ver.userId,
        deletedAt: null,
        $or: [{ activeVersion: null }, { activeVersion: { $lt: ver.version } }],
      },
      { $set: { activeVersion: ver.version, originalName: ver.originalName, purgePending: true } },
    );
    return res.modifiedCount === 1;
  }

  /** Drop data of versions older than `keep`. Failure leaves purgePending=true so the sweeper retries it. */
  async function purgeSuperseded(userId: Types.ObjectId, documentId: Types.ObjectId, keep: number): Promise<boolean> {
    const ok = await purger.purgeVersionsBelow(userId, documentId, keep);
    if (ok) await DocumentModel.updateOne({ _id: documentId, userId, activeVersion: keep }, { $set: { purgePending: false } });
    return ok;
  }

  /** Background job for one version. Never throws; always leaves the document in a consistent state. */
  async function processVersion(ver: DocumentVersionDoc): Promise<void> {
    const startedAt = Date.now();
    try {
      const summary = await runExtraction(ver);
      const chunkCount = await chunkService.generateForVersion(ver);
      const vectorCount = await indexVectors(ver);

      // The version is marked COMPLETED *before* the pointer moves, so the pointer can never reference an
      // unfinished version (readers never see: active -> not completed).
      await DocumentVersion.updateOne(
        { _id: ver._id },
        {
          status: 'COMPLETED',
          extraction: { ...summary, chunkCount, vectorCount, embeddingModel, startedAt: new Date(startedAt), completedAt: new Date(), durationMs: Date.now() - startedAt },
        },
      );

      if (await activate(ver)) {
        await purgeSuperseded(ver.userId, ver.documentId, ver.version);
      } else if (await DocumentModel.exists({ _id: ver.documentId, activeVersion: ver.version })) {
        // Never discard the data of the version that is active, whatever path led here.
        logger.warn(`Version ${ver.version} of ${String(ver.documentId)} is already active; keeping its data`);
      } else {
        // Document was deleted meanwhile, or a newer version is already active. Our data is now garbage.
        logger.info(`Version ${ver.version} of ${String(ver.documentId)} was not activated; discarding its data`);
        await purger.purgeVersion(ver.userId, ver.documentId, ver.version);
      }
    } catch (err) {
      // If the failure happened around the activation write itself, the write may or may not have been applied.
      // Ask the database before deleting anything: never discard data of a version that is actually active.
      const isActive = await DocumentModel.exists({ _id: ver.documentId, activeVersion: ver.version }).catch(() => null);
      if (isActive) {
        logger.error(`Post-activation error for ${String(ver.documentId)} v${ver.version}; version is active, data kept`, err);
        return;
      }
      const known = err instanceof ExtractionError;
      if (!known) logger.error(`Processing crashed for ${String(ver.documentId)} v${ver.version}`, err);
      // Only THIS version's partial data goes. Whatever version is active keeps working.
      await purger.purgeVersion(ver.userId, ver.documentId, ver.version);
      await DocumentVersion.updateOne(
        { _id: ver._id, status: { $in: ['PROCESSING', 'COMPLETED'] } },
        {
          status: 'FAILED',
          extraction: {
            errorCode: known ? err.code : 'INTERNAL_ERROR',
            errorMessage: known ? err.message : 'Unexpected error during processing',
            startedAt: new Date(startedAt),
            completedAt: new Date(),
            durationMs: Date.now() - startedAt,
          },
        },
      ).catch((e: unknown) => logger.error('Failed to record processing failure', e));
    }
  }

  async function failProcessing(filter: Record<string, unknown>, errorCode: 'INTERRUPTED' | 'TIMEOUT', errorMessage: string): Promise<number> {
    const stuck = await DocumentVersion.find({ status: 'PROCESSING', ...filter }).select('documentId userId version');
    for (const v of stuck) {
      const res = await DocumentVersion.updateOne({ _id: v._id, status: 'PROCESSING' }, { status: 'FAILED', extraction: { errorCode, errorMessage } });
      if (res.modifiedCount === 1) await purger.purgeVersion(v.userId, v.documentId, v.version);
    }
    return stuck.length;
  }

  /** Load the document's active version, or explain why there is none yet. */
  async function requireActive(userId: Types.ObjectId, id: string): Promise<{ documentId: Types.ObjectId; version: number }> {
    const doc = await findLiveDocument(userId, id);
    if (doc.activeVersion == null) {
      const latest = await findLatestVersion(userId, doc._id);
      throw new AppError('Text is not available: no version of this document has finished processing', 409, {
        status: latest?.status,
        extraction: latest?.extraction,
      });
    }
    return { documentId: doc._id, version: doc.activeVersion };
  }

  return {
    /**
     * Process the LATEST version. Atomically claims it (UPLOADED/FAILED -> PROCESSING) so only one run can win,
     * then works in the background. `completion` resolves when the job is done (it never rejects).
     */
    async start(userId: Types.ObjectId, id: string): Promise<{ version: DocumentVersionDoc; completion: Promise<void> }> {
      const doc = await findLiveDocument(userId, id);
      const latest = await findLatestVersion(userId, doc._id);
      if (!latest) throw new AppError('Document has no uploaded version', 409);
      // Reprocessing the live version would wipe its data while it serves traffic. To refresh it, upload a new version.
      if (doc.activeVersion === latest.version) throw new AppError(`Version ${latest.version} is already active; upload a new version to replace it`, 409);

      const claimed = await DocumentVersion.findOneAndUpdate(
        { _id: latest._id, status: { $in: ['UPLOADED', 'FAILED'] } },
        { status: 'PROCESSING', extraction: { startedAt: new Date() } },
        { new: true },
      );
      if (!claimed) {
        throw new AppError(latest.status === 'PROCESSING' ? 'Processing already in progress' : `Version ${latest.version} is already processed`, 409);
      }
      // Clear leftovers of an earlier failed attempt of THIS version only (the active version is untouched).
      await purger.purgeVersion(userId, doc._id, claimed.version);
      return { version: claimed, completion: processVersion(claimed) };
    },

    /** After a crash/restart nothing can finish a PROCESSING version: fail it and drop its partial data. */
    async recoverInterrupted(): Promise<number> {
      const n = await failProcessing({}, 'INTERRUPTED', 'Processing was interrupted by a server restart; retry it');
      if (n > 0) logger.warn(`Marked ${n} interrupted version(s) as FAILED`);
      return n;
    },

    /** A job that has been PROCESSING implausibly long is stuck; release it so the document is not blocked forever. */
    failStale(olderThanMs: number): Promise<number> {
      return failProcessing({ 'extraction.startedAt': { $lt: new Date(Date.now() - olderThanMs) } }, 'TIMEOUT', 'Processing did not finish in time; retry it');
    },

    purgeSuperseded,

    async listPages(userId: Types.ObjectId, id: string, { page, limit }: ListPagesQuery) {
      const { documentId, version } = await requireActive(userId, id);
      const filter = { documentId, userId, version };
      const [items, total] = await Promise.all([
        DocumentPage.find(filter)
          .sort({ pageNumber: 1 })
          .skip((page - 1) * limit)
          .limit(limit),
        DocumentPage.countDocuments(filter),
      ]);
      return { items, page, limit, total, totalPages: Math.ceil(total / limit), version };
    },

    async getPage(userId: Types.ObjectId, id: string, pageNumber: number) {
      const { documentId, version } = await requireActive(userId, id);
      const page = await DocumentPage.findOne({ documentId, userId, version, pageNumber });
      if (!page) throw new AppError('Page not found', 404);
      return page;
    },

    async listChunks(userId: Types.ObjectId, id: string, query: ListPagesQuery) {
      const { version } = await requireActive(userId, id);
      return { ...(await chunkService.list(userId, id, version, query)), version };
    },
  };
}

export type ExtractionService = ReturnType<typeof createExtractionService>;
