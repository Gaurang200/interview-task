import { Types } from 'mongoose';
import { DocumentModel, DocumentVersion, type DocumentDoc, type DocumentVersionDoc } from '../models';
import { AppError } from '../utils/AppError';

/**
 * The only way services load a document by id. Requires ownership AND no tombstone, so a deleted document
 * is indistinguishable from one that never existed (404), starting at the instant it is tombstoned.
 */
export async function findLiveDocument(userId: Types.ObjectId | string, id: string): Promise<DocumentDoc> {
  const doc = await DocumentModel.findOne({ _id: id, userId, deletedAt: null });
  if (!doc) throw new AppError('Document not found', 404);
  return doc;
}

/** Highest version that actually exists (the counter on Document may have gaps after failed uploads). */
export function findLatestVersion(userId: Types.ObjectId | string, documentId: Types.ObjectId | string): Promise<DocumentVersionDoc | null> {
  return DocumentVersion.findOne({ documentId, userId }).sort({ version: -1 });
}
