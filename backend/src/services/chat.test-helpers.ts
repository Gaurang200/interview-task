import { Types } from 'mongoose';
import type { ChatStore, Citation, StoredMessage } from '../types/chat.types';
import type { SearchResult } from '../types/vector.types';
import type { LlmClient, LlmMessage } from './chat.service';

export const newId = (): string => new Types.ObjectId().toString();
export const NONCE = 'abc123def456';

export function result(over: Partial<SearchResult> & { content: string }): SearchResult {
  return {
    chunkId: newId(),
    documentId: newId(),
    documentName: 'contract.pdf',
    pageNumber: 1,
    pageEnd: 1,
    documentVersion: 1,
    score: 0.8,
    distance: 0.2,
    ...over,
  };
}

/** Scripted LLM that records every prompt it receives. */
export function fakeLlm(reply: string | ((messages: LlmMessage[]) => string | Promise<string>)) {
  const calls: LlmMessage[][] = [];
  const llm: LlmClient = {
    model: 'fake-llm',
    async complete(messages) {
      calls.push(messages);
      return typeof reply === 'string' ? reply : reply(messages);
    },
  };
  return { llm, calls };
}

export const modelJson = (answer: string, citations: Array<{ source: number; quote: string }>, found = true): string =>
  JSON.stringify({ found, answer, citations });

/** In-memory ChatStore with the same user-scoping rules as the MongoDB implementation. */
export class MemoryChatStore implements ChatStore {
  conversations = new Map<string, { userId: string; title: string }>();
  messages: Array<{ userId: string; conversationId: string; role: 'user' | 'assistant'; content: string; citations?: Citation[]; grounded?: boolean }> = [];
  pages = new Map<string, Array<{ pageNumber: number; text: string }>>(); // key: userId:documentId

  async conversationExists(userId: string, conversationId: string) {
    return this.conversations.get(conversationId)?.userId === userId;
  }
  async recentMessages(userId: string, conversationId: string, limit: number): Promise<StoredMessage[]> {
    if (limit <= 0) return [];
    return this.messages
      .filter((m) => m.userId === userId && m.conversationId === conversationId)
      .slice(-limit)
      .map(({ role, content }) => ({ role, content }));
  }
  async pageTexts(userId: string, documentId: string, _version: number, from: number, to: number) {
    return (this.pages.get(`${userId}:${documentId}`) ?? []).filter((p) => p.pageNumber >= from && p.pageNumber <= to);
  }
  async saveExchange(i: { userId: string; conversationId?: string; question: string; answer: string; citations: Citation[]; grounded: boolean; model: string }) {
    const conversationId = i.conversationId ?? newId();
    if (!i.conversationId) this.conversations.set(conversationId, { userId: i.userId, title: i.question.slice(0, 80) });
    this.messages.push({ userId: i.userId, conversationId, role: 'user', content: i.question });
    this.messages.push({ userId: i.userId, conversationId, role: 'assistant', content: i.answer, citations: i.citations, grounded: i.grounded });
    return { conversationId, messageId: newId() };
  }
}
