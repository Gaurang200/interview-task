import { Schema, model, Types } from 'mongoose';

export interface IChunk {
  documentId: Types.ObjectId;
  userId: Types.ObjectId;
  documentVersion: number;
  chunkIndex: number;
  pageNumber: number;
  pageEnd: number;
  text: string;
  tokenCount: number;
  createdAt: Date;
}

const chunkSchema = new Schema<IChunk>(
  {
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    documentVersion: { type: Number, required: true, min: 1 },
    chunkIndex: { type: Number, required: true, min: 0 },
    pageNumber: { type: Number, required: true, min: 1 },
    pageEnd: { type: Number, required: true, min: 1 },
    text: { type: String, required: true },
    tokenCount: { type: Number, required: true, min: 0 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => ({
        id: String(ret._id),
        documentId: ret.documentId,
        documentVersion: ret.documentVersion,
        chunkIndex: ret.chunkIndex,
        pageNumber: ret.pageNumber,
        pageEnd: ret.pageEnd,
        text: ret.text,
        tokenCount: ret.tokenCount,
      }),
    },
  },
);

// One chunk per position per document version.
chunkSchema.index({ documentId: 1, documentVersion: 1, chunkIndex: 1 }, { unique: true });
// Every user-facing read is scoped by user first.
chunkSchema.index({ userId: 1, documentId: 1, documentVersion: 1 });

/**
 * Tenant-isolation guard: every query/update/delete on chunks MUST name exactly one user.
 * An unscoped (or multi-user, e.g. `$in`) filter is a programming error and fails loudly
 * instead of silently returning or touching another user's chunks.
 * (Aggregations are not covered by query middleware; any aggregate must start with a userId $match.)
 */
chunkSchema.pre(
  ['find', 'findOne', 'countDocuments', 'distinct', 'deleteOne', 'deleteMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete'],
  function () {
    const userId: unknown = this.getFilter().userId;
    if (!(userId instanceof Types.ObjectId) && typeof userId !== 'string') {
      throw new Error('Chunk queries must be scoped to a single userId');
    }
  },
);

export const Chunk = model<IChunk>('Chunk', chunkSchema);
