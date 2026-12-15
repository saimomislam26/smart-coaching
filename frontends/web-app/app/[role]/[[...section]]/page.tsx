import { notFound } from 'next/navigation';
import { SectionView } from '@/components/portal/section-view';
import type { Kind } from '@/components/portal/shell';

const ALLOWED: Record<Kind, string[]> = {
  student: ['', 'classes', 'attendance', 'fees', 'account'],
  guardian: ['', 'children', 'classes', 'attendance', 'fees', 'account'],
  teacher: ['', 'classes', 'take', 'leave', 'account'],
};

export default async function Page({ params }: { params: Promise<{ role: string; section?: string[] }> }) {
  const { role, section } = await params;
  const kind = role as Kind; const key = section?.[0] ?? '';
  if (!(kind in ALLOWED) || (section?.length ?? 0) > 1 || !ALLOWED[kind].includes(key)) notFound();
  return <SectionView kind={kind} section={key} />;
}
