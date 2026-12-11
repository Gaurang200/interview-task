import { MessageSquare } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';

export const metadata = { title: 'Chat' };

export default function ChatPage() {
  return (
    <>
      <PageHeader title="Chat" description="Ask questions about your documents." />
      <EmptyState icon={MessageSquare} title="Chat coming soon" description="This screen has not been implemented yet." />
    </>
  );
}
