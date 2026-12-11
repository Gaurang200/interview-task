import { Types } from 'mongoose';
import { Conversation, Message } from '../models';
import { AppError } from '../utils/AppError';

const MAX_CONVERSATIONS = 100;

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Read/delete access to a user's own conversations. Every query names the user, so other users' data is unreachable. */
export const conversationService = {
  /** Most recently active first. */
  async list(userId: Types.ObjectId): Promise<ConversationSummary[]> {
    const rows = await Conversation.find({ userId }).sort({ updatedAt: -1 }).limit(MAX_CONVERSATIONS).lean();
    return rows.map((c) => ({ id: String(c._id), title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt }));
  },

  /** A conversation with its full message history, oldest first. 404 for missing and for other users' ids alike. */
  async get(userId: Types.ObjectId, id: string) {
    const conv = await Conversation.findOne({ _id: id, userId }).lean();
    if (!conv) throw new AppError('Conversation not found', 404);
    const messages = await Message.find({ conversationId: conv._id, userId }).sort({ createdAt: 1, _id: 1 }).lean();
    return {
      conversation: { id: String(conv._id), title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt },
      messages: messages.map((m) => ({
        id: String(m._id),
        role: m.role,
        content: m.content,
        citations: m.citations ?? [],
        grounded: m.grounded,
        createdAt: m.createdAt,
      })),
    };
  },

  /** Permanently removes the conversation and its messages. */
  async delete(userId: Types.ObjectId, id: string): Promise<void> {
    const conv = await Conversation.findOneAndDelete({ _id: id, userId });
    if (!conv) throw new AppError('Conversation not found', 404);
    await Message.deleteMany({ conversationId: conv._id, userId });
  },
};
