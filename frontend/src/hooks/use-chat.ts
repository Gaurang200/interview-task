'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@/lib/api-client';
import { chatService } from '@/services/chat.service';
import type { ChatMessage, Conversation } from '@/types';

export interface SendFailure {
  question: string;
  message: string;
}

/** Conversation list, the open conversation's messages, and the ask/delete actions. */
export function useChat(documentIds: string[]) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<SendFailure | null>(null);

  // Incremented whenever the user switches conversation, so late responses for a previous view are dropped.
  const view = useRef(0);
  const sendingRef = useRef(false);

  const refreshList = useCallback(async () => {
    try {
      setConversations(await chatService.listConversations());
      setListError(null);
    } catch (e) {
      setListError(getErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    chatService
      .listConversations()
      .then((list) => {
        if (cancelled) return;
        setConversations(list);
        setListError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setListError(getErrorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const startNew = useCallback(() => {
    view.current++;
    setActiveId(null);
    setMessages([]);
    setFailure(null);
    setConversationError(null);
    setLoadingConversation(false);
  }, []);

  const open = useCallback(async (id: string) => {
    const mine = ++view.current;
    setActiveId(id);
    setMessages([]);
    setFailure(null);
    setConversationError(null);
    setLoadingConversation(true);
    try {
      const { messages: history } = await chatService.getConversation(id);
      if (view.current === mine) setMessages(history);
    } catch (e) {
      if (view.current === mine) setConversationError(getErrorMessage(e));
    } finally {
      if (view.current === mine) setLoadingConversation(false);
    }
  }, []);

  const send = useCallback(
    async (question: string, { retry = false } = {}) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      const mine = view.current;
      const conversationId = activeId ?? undefined;
      setFailure(null);
      setSending(true);
      if (!retry) setMessages((m) => [...m, { id: `local-${crypto.randomUUID()}`, role: 'user', content: question }]);
      try {
        const answer = await chatService.ask({
          question,
          conversationId,
          documentIds: documentIds.length ? documentIds : undefined,
        });
        if (view.current === mine) {
          setActiveId(answer.conversationId);
          setMessages((m) => [
            ...m,
            { id: answer.messageId, role: 'assistant', content: answer.answer, citations: answer.citations, grounded: answer.grounded },
          ]);
        }
        void refreshList();
      } catch (e) {
        if (view.current === mine) setFailure({ question, message: getErrorMessage(e) });
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [activeId, documentIds, refreshList],
  );

  const remove = useCallback(
    async (id: string) => {
      await chatService.deleteConversation(id);
      if (id === activeId) startNew();
      setConversations((list) => list.filter((c) => c.id !== id));
    },
    [activeId, startNew],
  );

  return { conversations, listError, activeId, messages, loadingConversation, conversationError, sending, failure, send, open, startNew, remove, refreshList };
}
