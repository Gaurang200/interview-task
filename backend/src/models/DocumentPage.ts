import { Schema, model, Types } from 'mongoose';

export interface IDocumentPage {
  documentId: Types.ObjectId;
  userId: Types.ObjectId;
  version: number;
  pageNumber: number;
  text: string;
  tables: string[][][];
  charCount: number;
}

// One row per page keeps every record far below Mongo's 16 MB limit, however long the source is.
const documentPageSchema = new Schema<IDocumentPage>(
  {
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    version: { type: Number, required: true, min: 1 },
    pageNumber: { type: Number, required: true, min: 1 },
    text: { type: String, default: '' },
    tables: { type: Schema.Types.Mixed, default: [] },
    charCount: { type: Number, default: 0 },
  },
  {
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => ({
        pageNumber: ret.pageNumber,
        text: ret.text,
        tables: ret.tables,
        charCount: ret.charCount,
      }),
    },
  },
);

// Pages belong to one version, so two versions of a document can coexist without colliding.
documentPageSchema.index({ documentId: 1, version: 1, pageNumber: 1 }, { unique: true });

export const DocumentPage = model<IDocumentPage>('DocumentPage', documentPageSchema);
