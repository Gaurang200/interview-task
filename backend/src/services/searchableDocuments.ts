import { DocumentModel } from '../models';
import type { DocumentLookup } from '../types/vector.types';

/**
 * MongoDB is the authority on what a user may search: documents they own that are not tombstoned and have an
 * active version. `activeVersion` is only ever set after that version finished processing, and it is the single
 * version whose vectors may be returned, so old and new versions can never mix.
 */
export const mongoDocumentLookup: DocumentLookup = {
  async findSearchable(userId, documentIds) {
    const docs = await DocumentModel.find({
      userId,
      deletedAt: null,
      activeVersion: { $ne: null },
      ...(documentIds && { _id: { $in: documentIds } }),
    })
      .select('originalName activeVersion')
      .lean();
    return docs.map((d) => ({ documentId: String(d._id), documentName: d.originalName, version: d.activeVersion as number }));
  },
};
