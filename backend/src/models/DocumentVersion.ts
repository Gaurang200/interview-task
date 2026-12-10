import { Schema, model, Types, type HydratedDocument } from 'mongoose';
import type { ExtractionErrorCode } from '../utils/ExtractionError';

export const VERSION_STATUSES = ['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export interface IExtraction {
  method?: 'pdf' | 'txt';
  pageMode?: 'native' | 'form-feed' | 'virtual';
  pageCount?: number;
  charCount?: number;
  tableCount?: number;
  chunkCount?: number;
  vectorCount?: number;
  embeddingModel?: string;
  emptyPages?: number[];
  warnings?: string[];
  errorCode?: ExtractionErrorCode;
  errorMessage?: string;
  startedAt?: Date;
  completedAt?: Date;
  durationMs?: number;
}

/** One uploaded file of a logical Document, with its own processing state. */
export interface IDocumentVersion {
  documentId: Types.ObjectId;
  userId: Types.ObjectId;
  version: number;
  originalName: string;
  storedName: string;
  mimeType: string;
  fileSize: number;
  status: VersionStatus;
  extraction?: IExtraction;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentVersionDoc = HydratedDocument<IDocumentVersion>;

const extractionSchema = new Schema<IExtraction>(
  {
    method: { type: String, enum: ['pdf', 'txt'] },
    pageMode: { type: String, enum: ['native', 'form-feed', 'virtual'] },
    pageCount: Number,
    charCount: Number,
    tableCount: Number,
    chunkCount: Number,
    vectorCount: Number,
    embeddingModel: String,
    emptyPages: [Number],
    warnings: [String],
    errorCode: String,
    errorMessage: String,
    startedAt: Date,
    completedAt: Date,
    durationMs: Number,
  },
  { _id: false },
);

const documentVersionSchema = new Schema<IDocumentVersion>(
  {
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, required: true, min: 1 },
    originalName: { type: String, required: true, trim: true, maxlength: 255 },
    storedName: { type: String, required: true, unique: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true, min: 0 },
    status: { type: String, enum: VERSION_STATUSES, default: 'UPLOADED', required: true },
    extraction: { type: extractionSchema, default: undefined },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => ({
        version: ret.version,
        originalName: ret.originalName,
        mimeType: ret.mimeType,
        fileSize: ret.fileSize,
        status: ret.status,
        extraction: ret.extraction,
        uploadedAt: ret.createdAt,
        updatedAt: ret.updatedAt,
        // storedName (physical file name) is never exposed
      }),
    },
  },
);

documentVersionSchema.index({ documentId: 1, version: 1 }, { unique: true });
documentVersionSchema.index({ userId: 1, documentId: 1 });
documentVersionSchema.index({ status: 1 });

export const DocumentVersion = model<IDocumentVersion>('DocumentVersion', documentVersionSchema);
