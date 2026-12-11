import { PageHeader } from '@/components/common/page-header';
import { DocumentsManager } from '@/components/documents/documents-manager';

export const metadata = { title: 'Documents' };

export default function DocumentsPage() {
  return (
    <>
      <PageHeader title="Documents" description="Upload, process and manage your documents." />
      <DocumentsManager />
    </>
  );
}
