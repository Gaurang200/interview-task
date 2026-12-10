import fs from 'fs/promises';
import { Types } from 'mongoose';
import { DocumentModel, DocumentPage, type DocumentDoc } from '../models';
import type { ListDocumentsQuery } from '../validators/document.validator';
import { vectorService } from './retrieval';
import { logger } from '../utils/logger';
import { chunkService } from './chunk.service';
import { AppError } from '../utils/AppError';
import { removeStoredFile, resolveStoredPath } from '../utils/storage';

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

/** Fetch a document only if it belongs to the user; otherwise 404 (never reveals existence). */
async function findOwned(userId: Types.ObjectId, id: string): Promise<DocumentDoc> {
  const doc = await DocumentModel.findOne({ _id: id, userId });
  if (!doc) throw new AppError('Document not found', 404);
  return doc;
}

export const documentService = {
  async upload(userId: Types.ObjectId, file: Express.Multer.File | undefined): Promise<DocumentDoc> {
    if (!file) throw new AppError('No file uploaded. Send a multipart field named "file"', 400);
    try {
      await assertContentMatches(file.filename, file.mimetype);
      return await DocumentModel.create({
        userId,
        originalName: file.originalname.slice(0, 255),
        storedName: file.filename,
        mimeType: file.mimetype,
        fileSize: file.size,
      });
    } catch (err) {
      await removeStoredFile(file.filename); // no orphaned files on failure
      throw err;
    }
  },

  async list(userId: Types.ObjectId, { page, limit }: ListDocumentsQuery) {
    const filter = { userId };
    const [items, total] = await Promise.all([
      DocumentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      DocumentModel.countDocuments(filter),
    ]);
    return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
  },

  getById: findOwned,

  async delete(userId: Types.ObjectId, id: string): Promise<void> {
    const doc = await findOwned(userId, id);
    if (doc.status === 'PROCESSING') throw new AppError('Cannot delete a document while extraction is running', 409);
    await DocumentPage.deleteMany({ documentId: doc._id });
    await chunkService.deleteForDocument(userId, doc._id);
    await doc.deleteOne();
    // MongoDB is authoritative: even if this fails, search validates against MongoDB so the document stays invisible.
    await vectorService.deleteDocument(doc.id).catch((e: unknown) => logger.error(`Orphaned vectors for deleted document ${doc.id}`, e));
    await removeStoredFile(doc.storedName);
  },
};
