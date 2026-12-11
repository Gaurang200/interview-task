'use client';

import { FileText } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/common/empty-state';
import { PageHeader } from '@/components/common/page-header';
import { useAuth } from '@/context/auth-context';

export default function DashboardPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={`Welcome, ${user?.name.split(' ')[0] ?? ''}`} description="Your ViralLens overview." />
      <EmptyState
        icon={FileText}
        title="Nothing to show yet"
        description="Upload a document to get started. Stats and recent activity will appear here."
        action={
          <Link href="/documents" className="text-sm font-medium text-brand-600 hover:underline">
            Go to documents
          </Link>
        }
      />
    </>
  );
}
