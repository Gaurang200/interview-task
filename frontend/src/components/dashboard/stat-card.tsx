import type { LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function StatCard({ label, value, icon: Icon, tone = 'text-brand-600 bg-brand-50' }: { label: string; value: number | string; icon: LucideIcon; tone?: string }) {
  return (
    <Card className="flex items-center gap-4">
      <div className={cn('rounded-lg p-2.5', tone)}>
        <Icon className="h-5 w-5" aria-hidden />
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums leading-none">{value}</p>
        <p className="mt-1 text-sm text-slate-500">{label}</p>
      </div>
    </Card>
  );
}
