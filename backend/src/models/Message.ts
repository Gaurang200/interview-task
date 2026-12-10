import { Schema, model, Types } from 'mongoose';

export interface IMessage {
  conversationId: Types.ObjectId;
  userId: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  /** Assistant messages only. */
  citations?: Array<Record<string, unknown>>;
  grounded?: boolean;
  model?: string;
  createdAt: Date;
}

// Prompts are never stored: only what the user asked and what the assistant answered (with its citations).
const messageSchema = new Schema<IMessage>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    citations: { type: [Schema.Types.Mixed], default: undefined },
    grounded: Boolean,
    model: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ userId: 1, conversationId: 1, createdAt: 1 });

export const Message = model<IMessage>('Message', messageSchema);
