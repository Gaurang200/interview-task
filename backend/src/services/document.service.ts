import fs from 'fs/promises';
import { Types } from 'mongoose';
import { DocumentModel, DocumentVersion, type DocumentDoc, type DocumentVersionDoc, type IExtraction, type VersionStatus } from '../models';
import type { ListDocumentsQuery } from '../validators/document.validator';
import { AppError } from '../utils/AppError';
import { logger } from '../utils/logger';
import { removeStoredFile, resolveStoredPath } from '../utils/storage';
import { findLatestVersion, findLiveDocument } from './documentAccess';
import type { VersionDataPurger } from './versionData';

const PDF_MAGIC = Buffer.from('%PDF-');

/** Verify real content matches the claimed type (client MIME/extension can be spoofed). */
async function assertContentMatches(storedName: string, mimeType: string): Promise<void> {
  const handle = await fs.open(resolveStoredPath(storedName), 'r');
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytesRead);
    if (bytesRead === 0) throw new AppError('Uploaded file is empty', 400);
    if (mimeType === 'application/pdf' && !head.subarray(0, 5).equals(PDF_MAGIC)) {
      throw new AppError('File content is not a valid PDF', 415);
    }
    if (mimeType === 'text/plain' && head.includes(0)) {
      throw new AppError('File content is not valid plain text', 415);
    }
  } finally {
    await handle.close();
  }
}

export interface VersionView {
  version: number;
  originalName: string;
  mimeType: string;
  fileSize: number;
  status: VersionStatus;
  extraction?: IExtraction;
  uploadedAt: Date;
  updatedAt: Date;
  /** True for the single version retrieval currently uses. */
  isActive: boolean;
}

export interface DocumentView {
  id: string;
  originalName: string;
  /** The version retrieval uses; null until a version finishes processing. */
  activeVersion: number | null;
  /** Highest existing version number. */
  latestVersion: number;
  createdAt: Date;
  updatedAt: Date;
  /** Status of the newest version (what the user just uploaded). */
  status: VersionStatus;
  active: VersionView | null;
  latest: VersionView;
}

export interface DocumentServiceDeps {
  purger: VersionDataPurger;
  maxVersions: number;
}

export function createDocumentService({ purger, maxVersions }: DocumentServiceDeps) {
  const viewOf = (v: DocumentVersionDoc, activeVersion: number | null | undefined): VersionView => ({
    ...(v.toJSON() as unknown as Omit<VersionView, 'isActive'>),
    isActive: activeVersion === v.version,
  });

  /** Attach version details to documents with one query for the whole page. */
  async function toViews(userId: Types.ObjectId, docs: DocumentDoc[]): Promise<DocumentView[]> {
    if (docs.length === 0) return [];
    const versions = await DocumentVersion.find({ userId, documentId: { $in: docs.map((d) => d._id) } }).sort({ version: -1 });
    const byDoc = new Map<string, DocumentVersionDoc[]>();
    for (const v of versions) byDoc.set(String(v.documentId), [...(byDoc.get(String(v.documentId)) ?? []), v]);

    return docs.flatMap((doc): DocumentView[] => {
      const list = byDoc.get(String(doc._id)) ?? [];
      const latest = list[0]; // sorted newest first
      if (!latest) return []; // orphaned shell (crashed upload); invisible until the sweeper removes it
      const active = list.find((v) => v.version === doc.activeVersion);
      return [{
        id: doc.id,
        originalName: doc.originalName,
        activeVersion: doc.activeVersion ?? null,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        latestVersion: latest.version,
        status: latest.status,
        active: active ? viewOf(active, doc.activeVersion) : null,
        latest: viewOf(latest, doc.activeVersion),
      }];
    });
  }

  /**
   * Delete everything belonging to a tombstoned document. Idempotent and retryable at any point.
   *
   * Order matters (consistency without transactions):
   *   1. derived data (vectors, chunks, pages), 2. physical files, 3. only then the metadata rows.
   * The rows are what lets a retry find the files, so they are removed last, and only if every earlier step
   * succeeded. If anything fails the tombstone stays and the sweeper retries; the document stays invisible.
   */
  async function purgeDocument(doc: DocumentDoc): Promise<boolean> {
    let ok = await purger.purgeAll(doc.userId, doc._id);
    const versions = await DocumentVersion.find({ documentId: doc._id, userId: doc.userId }).select('storedName');
    for (const v of versions) {
      if (!(await removeStoredFile(v.storedName))) ok = false;
    }
    if (!ok) return false;
    await DocumentVersion.deleteMany({ documentId: doc._id, userId: doc.userId });
    // Guard: only ever hard-delete a row that carries the tombstone.
    await DocumentModel.deleteOne({ _id: doc._id, userId: doc.userId, deletedAt: { $ne: null } });
    return true;
  }

  function versionRecord(documentId: Types.ObjectId, userId: Types.ObjectId, version: number, file: Express.Multer.File) {
    return {
      documentId,
      userId,
      version,
      originalName: file.originalname.slice(0, 255),
      storedName: file.filename,
      mimeType: file.mimetype,
      fileSize: file.size,
    };
  }

  return {
    /** Create a new logical document with version 1 (status UPLOADED; call extract to process it). */
    async upload(userId: Types.ObjectId, file: Express.Multer.File | undefined): Promise<DocumentView> {
      if (!file) throw new AppError('No file uploaded. Send a multipart field named "file"', 400);
      const documentId = new Types.ObjectId();
      try {
        await assertContentMatches(file.filename, file.mimetype);
        // Version row first, then the parent: a crash in between leaves an invisible orphan row (no parent
        // means no access path) that the sweeper removes, never a visible document without a file.
        await DocumentVersion.create(versionRecord(documentId, userId, 1, file));
        await DocumentModel.create({ _id: documentId, userId, originalName: file.originalname.slice(0, 255), latestVersion: 1 });
      } catch (err) {
        await DocumentVersion.deleteOne({ documentId, userId, version: 1 }).catch(() => undefined);
        await removeStoredFile(file.filename); // partial upload: no orphaned file
        throw err;
      }
      const [view] = await toViews(userId, [await findLiveDocument(userId, String(documentId))]);
      return view as DocumentView;
    },

    /** Upload a newer version of an existing document. The active version keeps serving until this one is processed. */
    async uploadVersion(userId: Types.ObjectId, id: string, file: Express.Multer.File | undefined): Promise<{ document: DocumentView; version: VersionView }> {
      if (!file) throw new AppError('No file uploaded. Send a multipart field named "file"', 400);
      try {
        const doc = await findLiveDocument(userId, id);
        if (doc.latestVersion >= maxVersions) throw new AppError(`A document can have at most ${maxVersions} versions`, 409);
        if (await DocumentVersion.exists({ documentId: doc._id, userId, status: 'PROCESSING' })) {
          throw new AppError('A version of this document is still being processed; wait for it to finish', 409);
        }
        await assertContentMatches(file.filename, file.mimetype);

        // Atomic allocation: $inc is applied to one document atomically, so concurrent uploads get distinct numbers.
        // The filter re-checks the tombstone, so a document deleted in the meantime allocates nothing.
        const bumped = await DocumentModel.findOneAndUpdate({ _id: doc._id, userId, deletedAt: null }, { $inc: { latestVersion: 1 } }, { new: true });
        if (!bumped) throw new AppError('Document not found', 404);

        const created = await DocumentVersion.create(versionRecord(doc._id, userId, bumped.latestVersion, file));
        const [view] = await toViews(userId, [bumped]);
        return { document: view as DocumentView, version: viewOf(created, bumped.activeVersion) };
      } catch (err) {
        await removeStoredFile(file.filename); // partial upload: no orphaned file
        throw err;
      }
    },

    async list(userId: Types.ObjectId, { page, limit }: ListDocumentsQuery) {
      const filter = { userId, deletedAt: null };
      const [docs, total] = await Promise.all([
        DocumentModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit),
        DocumentModel.countDocuments(filter),
      ]);
      return { items: await toViews(userId, docs), page, limit, total, totalPages: Math.ceil(total / limit) };
    },

    async getById(userId: Types.ObjectId, id: string): Promise<DocumentView> {
      const doc = await findLiveDocument(userId, id);
      const [view] = await toViews(userId, [doc]);
      if (!view) throw new AppError('Document not found', 404);
      return view;
    },

    async listVersions(userId: Types.ObjectId, id: string): Promise<VersionView[]> {
      const doc = await findLiveDocument(userId, id);
      const versions = await DocumentVersion.find({ documentId: doc._id, userId }).sort({ version: -1 });
      return versions.map((v) => viewOf(v, doc.activeVersion));
    },

    /** Cheap ownership/tombstone check used before accepting a file upload (so no bytes are written for strangers). */
    async assertAccessible(userId: Types.ObjectId, id: string): Promise<void> {
      await findLiveDocument(userId, id);
    },

    /**
     * Permanently delete a document: files, chunks, embeddings and all metadata.
     *
     * Step 1 is a single atomic tombstone write. From that instant every read path (list, get, pages, chunks,
     * search, chat) refuses the document, because they all require `deletedAt: null`. Step 2 is the physical
     * purge. If it cannot finish (e.g. LanceDB is down) the document is already gone for users, and the
     * maintenance sweeper completes the purge later: `cleanup: 'pending'`.
     */
    async delete(userId: Types.ObjectId, id: string): Promise<{ cleanup: 'complete' | 'pending' }> {
      const doc = await DocumentModel.findOneAndUpdate({ _id: id, userId, deletedAt: null }, { $set: { deletedAt: new Date() } }, { new: true });
      if (!doc) throw new AppError('Document not found', 404);
      try {
        return { cleanup: (await purgeDocument(doc)) ? 'complete' : 'pending' };
      } catch (err) {
        logger.error(`Purge of deleted document ${doc.id} failed; the sweeper will retry`, err);
        return { cleanup: 'pending' };
      }
    },

    purgeDocument,
    findLatestVersion,
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
