'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { FileText, Menu, MessageSquare, RotateCw } from 'lucide-react';
import { ChatSidebar } from '@/components/chat/chat-sidebar';
import { CitationDialog } from '@/components/chat/citation-dialog';
import { MessageBubble, TypingIndicator } from '@/components/chat/message-bubble';
import { MessageComposer } from '@/components/chat/message-composer';
import { EmptyState } from '@/components/common/empty-state';
import { ErrorState } from '@/components/common/error-state';
import { Spinner } from '@/components/common/spinner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useChat } from '@/hooks/use-chat';
import { useDocuments } from '@/hooks/use-documents';
import { getErrorMessage } from '@/lib/api-client';
import type { Citation, Conversation } from '@/types';

export function ChatWorkspace() {
  const { data: docData } = useDocuments({ limit: 100 });
  const documents = docData?.items ?? null;
  const [selected, setSelected] = useState<string[]>([]);
  // Drop selections for documents that no longer exist or are not searchable.
  const validSelected = useMemo(
    () => selected.filter((id) => documents?.some((d) => d.id === id && d.activeVersion !== null)),
    [selected, documents],
  );

  const chat = useChat(validSelected);
  const [panelOpen, setPanelOpen] = useState(false);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [toDelete, setToDelete] = useState<Conversation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.messages.length, chat.sending, chat.failure]);

  const readyCount = documents?.filter((d) => d.activeVersion !== null).length ?? 0;
  const activeTitle = chat.conversations.find((c) => c.id === chat.activeId)?.title;
  const noReadyDocs = documents !== null && readyCount === 0;

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await chat.remove(toDelete.id);
      setToDelete(null);
    } catch (e) {
      setDeleteError(getErrorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    // Bleeds to the edges of the shell's padded <main> and fills the viewport below the 3.5rem top bar.
    <div className="-m-4 flex h-[calc(100dvh-3.5rem)] bg-slate-50 sm:-m-6 lg:-m-8">
      <ChatSidebar
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        conversations={chat.conversations}
        conversationsError={chat.listError}
        activeId={chat.activeId}
        onNew={chat.startNew}
        onOpen={(id) => void chat.open(id)}
        onDelete={(c) => {
          setDeleteError(null);
          setToDelete(c);
        }}
        documents={documents}
        selected={validSelected}
        onToggleDocument={(id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
        onClearSelection={() => setSelected([])}
      />

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
          <button onClick={() => setPanelOpen(true)} aria-label="Open conversations and documents" className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden">
            <Menu className="h-5 w-5" aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{activeTitle ?? 'New conversation'}</h1>
          <span className="hidden shrink-0 text-xs text-slate-500 sm:block">
            {validSelected.length ? `${validSelected.length} document${validSelected.length > 1 ? 's' : ''} selected` : `${readyCount} document${readyCount === 1 ? '' : 's'} ready`}
          </span>
        </header>

        <div className="flex-1 overflow-y-auto px-3 py-6 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {chat.loadingConversation && <Spinner label="Loading conversation…" />}
            {chat.conversationError && <ErrorState message={chat.conversationError} onRetry={chat.activeId ? () => void chat.open(chat.activeId as string) : undefined} />}

            {!chat.loadingConversation && !chat.conversationError && chat.messages.length === 0 && !chat.sending && (
              noReadyDocs ? (
                <EmptyState
                  icon={FileText}
                  title="Upload a document to start"
                  description="Answers come only from your processed documents. Upload a PDF or TXT file and wait for it to be ready."
                  action={
                    <Link href="/documents" className="text-sm font-medium text-brand-600 hover:underline">
                      Go to documents
                    </Link>
                  }
                />
              ) : (
                <EmptyState
                  icon={MessageSquare}
                  title="Ask your documents anything"
                  description="Every answer is grounded in your documents and cites the page it came from. If the answer isn't there, you'll be told."
                />
              )
            )}

            {chat.messages.map((m) => (
              <MessageBubble key={m.id} message={m} onCitation={setCitation} />
            ))}
            {chat.sending && <TypingIndicator />}

            {chat.failure && (
              <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
                <span>{chat.failure.message}</span>
                <Button variant="secondary" className="shrink-0" onClick={() => void chat.send(chat.failure!.question, { retry: true })}>
                  <RotateCw className="h-4 w-4" aria-hidden /> Retry
                </Button>
              </div>
            )}
            <div ref={bottom} />
          </div>
        </div>

        <MessageComposer onSend={(q) => void chat.send(q)} disabled={chat.sending || chat.loadingConversation} />
      </section>

      <CitationDialog citation={citation} onClose={() => setCitation(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        title="Delete conversation?"
        description={
          <>
            <span className="font-medium text-slate-900">{toDelete?.title}</span> and all of its messages will be permanently removed.
          </>
        }
        confirmLabel="Delete"
        loading={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
