import { DocumentModel } from '../models';
import type { DocumentLookup } from '../types/vector.types';

/**
 * MongoDB is the authority on what a user may search: documents they own whose extraction COMPLETED
 * (deleted documents no longer exist here), each at its current `version`.
 */
export const mongoDocumentLookup: DocumentLookup = {
  async findSearchable(userId, documentIds) {
    const docs = await DocumentModel.find({
      userId,
      status: 'COMPLETED',
      ...(documentIds && { _id: { $in: documentIds } }),
    })
      .select('originalName version')
      .lean();
    return docs.map((d) => ({ documentId: String(d._id), documentName: d.originalName, version: d.version }));
  },
};
