import { Schema, model, Types, type HydratedDocument } from 'mongoose';

/**
 * The stable, logical document. Everything version-specific (file, status, extraction) lives in DocumentVersion.
 *
 * `activeVersion` is THE visibility switch: retrieval reads only this version. It is changed by one
 * conditional single-document update, which MongoDB applies atomically (no multi-document transaction needed).
 */
export interface IDocument {
  userId: Types.ObjectId;
  /** Name of the active version's file (or of the first upload until something is active). */
  originalName: string;
  /** Version that retrieval uses; null until the first version finishes processing. */
  activeVersion: number | null;
  /** Highest version number ever allocated (monotonic counter, may skip numbers after a failed upload). */
  latestVersion: number;
  /** True while data of superseded versions may still need purging (retried by the maintenance sweeper). */
  purgePending: boolean;
  /** Tombstone: set atomically on delete. A tombstoned document is invisible everywhere. */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentDoc = HydratedDocument<IDocument>;

const documentSchema = new Schema<IDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    originalName: { type: String, required: true, trim: true, maxlength: 255 },
    activeVersion: { type: Number, default: null, min: 1 },
    latestVersion: { type: Number, required: true, min: 1 },
    purgePending: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => ({
        id: String(ret._id),
        originalName: ret.originalName,
        activeVersion: ret.activeVersion ?? null,
        latestVersion: ret.latestVersion,
        createdAt: ret.createdAt,
        updatedAt: ret.updatedAt,
      }),
    },
  },
);

documentSchema.index({ userId: 1, deletedAt: 1, createdAt: -1 });
documentSchema.index({ deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: 'date' } } });
documentSchema.index({ purgePending: 1 }, { partialFilterExpression: { purgePending: true } });

export const DocumentModel = model<IDocument>('Document', documentSchema);
