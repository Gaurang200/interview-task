import { Schema, model, Types, type HydratedDocument } from 'mongoose';
import type { ExtractionErrorCode } from '../utils/ExtractionError';

export const DOCUMENT_STATUSES = ['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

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

export interface IDocument {
  userId: Types.ObjectId;
  originalName: string;
  storedName: string;
  mimeType: string;
  fileSize: number;
  status: DocumentStatus;
  version: number;
  extraction?: IExtraction;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentDoc = HydratedDocument<IDocument>;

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

const documentSchema = new Schema<IDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    originalName: { type: String, required: true, trim: true, maxlength: 255 },
    storedName: { type: String, required: true, unique: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true, min: 0 },
    status: { type: String, enum: DOCUMENT_STATUSES, default: 'UPLOADED', required: true },
    version: { type: Number, default: 1, min: 1 },
    extraction: { type: extractionSchema, default: undefined },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        // Internal storage details are never exposed to clients.
        delete ret._id;
        delete ret.__v;
        delete ret.storedName;
        return ret;
      },
    },
  },
);

documentSchema.index({ userId: 1, createdAt: -1 });

export const DocumentModel = model<IDocument>('Document', documentSchema);
