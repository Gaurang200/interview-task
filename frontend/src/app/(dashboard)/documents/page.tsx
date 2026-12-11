import { FileText } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';

export const metadata = { title: 'Documents' };

export default function DocumentsPage() {
  return (
    <>
      <PageHeader title="Documents" description="Upload and manage your documents." />
      <EmptyState icon={FileText} title="Documents coming soon" description="This screen has not been implemented yet." />
    </>
  );
}
