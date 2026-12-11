import { apiClient } from '@/lib/api-client';
import type { ApiSuccess, ChatAnswer, ChatMessage, Conversation } from '@/types';

export const chatService = {
  async ask(input: { question: string; conversationId?: string; documentIds?: string[] }): Promise<ChatAnswer> {
    // Answers involve retrieval plus an LLM call, so allow far longer than the default 30s.
    const { data } = await apiClient.post<ApiSuccess<ChatAnswer>>('/chat/ask', input, { timeout: 120_000 });
    return data.data;
  },
  async listConversations(): Promise<Conversation[]> {
    const { data } = await apiClient.get<ApiSuccess<{ conversations: Conversation[] }>>('/chat/conversations');
    return data.data.conversations;
  },
  async getConversation(id: string): Promise<{ conversation: Conversation; messages: ChatMessage[] }> {
    const { data } = await apiClient.get<ApiSuccess<{ conversation: Conversation; messages: ChatMessage[] }>>(`/chat/conversations/${id}`);
    return data.data;
  },
  async deleteConversation(id: string): Promise<void> {
    await apiClient.delete(`/chat/conversations/${id}`);
  },
};
