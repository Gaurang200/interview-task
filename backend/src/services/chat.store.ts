import { Types } from 'mongoose';
import { Conversation, DocumentPage, Message } from '../models';
import type { ChatStore } from '../types/chat.types';

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);

/** MongoDB implementation. Every query names the user, so one user's conversations are never visible to another. */
export const mongoChatStore: ChatStore = {
  async conversationExists(userId, conversationId) {
    return (await Conversation.exists({ _id: oid(conversationId), userId: oid(userId) })) !== null;
  },

  async recentMessages(userId, conversationId, limit) {
    if (limit <= 0) return [];
    const rows = await Message.find({ conversationId: oid(conversationId), userId: oid(userId) })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('role content')
      .lean();
    return rows.reverse().map((m) => ({ role: m.role, content: m.content }));
  },

  async pageTexts(userId, documentId, version, from, to) {
    const pages = await DocumentPage.find({
      documentId: oid(documentId),
      userId: oid(userId),
      version,
      pageNumber: { $gte: from, $lte: to },
    })
      .sort({ pageNumber: 1 })
      .select('pageNumber text')
      .lean();
    return pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
  },

  async saveExchange({ userId, conversationId, question, answer, citations, grounded, model }) {
    const uid = oid(userId);
    let convId: Types.ObjectId;
    if (conversationId) {
      convId = oid(conversationId);
      await Conversation.updateOne({ _id: convId, userId: uid }, { $currentDate: { updatedAt: true } });
    } else {
      const created = await Conversation.create({ userId: uid, title: question.replace(/\s+/g, ' ').slice(0, 80) });
      convId = created._id;
    }

    const base = { conversationId: convId, userId: uid };
    await Message.create({ ...base, role: 'user', content: question });
    const reply = await Message.create({
      ...base,
      role: 'assistant',
      content: answer,
      citations: citations.map((c) => ({ ...c })),
      grounded,
      model,
    });
    return { conversationId: String(convId), messageId: String(reply._id) };
  },
};
