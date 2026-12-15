import type { ReactNode } from 'react';
import { AdminShell } from '@/components/shell';

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <AdminShell area="platform">{children}</AdminShell>;
}
