'use client';
import { Section } from './sections';
import type { Kind } from './shell';

/** Client boundary between the server page (which checks the address) and the sections (which use the portal context). */
export function SectionView({ kind, section }: { kind: Kind; section: string }) {
  return <Section kind={kind} section={section} />;
}
