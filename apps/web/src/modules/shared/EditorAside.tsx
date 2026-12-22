import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { cx } from '@cmx/core';
import { CustomFieldsCard, ContactCard } from './fields';
import { RecordFiles } from './RecordFiles';

/** Feste Plätze der rechten Spalte (Regel 104); alle übrigen Kacheln stehen zwischen „Dateien“ und „Zusatzfelder“. */
export type AsideSlot = 'contact' | 'responsible' | 'files' | 'customFields';
const RANK: Record<AsideSlot | 'other', number> = { contact: 0, responsible: 1, files: 2, other: 3, customFields: 4 };
const SLOT_BY_TITLE: Record<string, AsideSlot> = { Kontakt: 'contact', Zuständig: 'responsible', Dateien: 'files', Zusatzfelder: 'customFields' };

/** Weist einer Kachel mit anderem Titel ihren Platz zu, z. B. „Zuordnung“ mit Kunde und Verantwortlichem im Inventar. */
export function AsideCard({ children }: { slot: AsideSlot; children: ReactNode }) {
  return <>{children}</>;
}

function slotOf(node: ReactNode): AsideSlot | 'other' {
  if (!isValidElement(node)) return 'other';
  const { type, props } = node as ReactElement<{ title?: unknown; slot?: AsideSlot }>;
  if (type === AsideCard) return props.slot ?? 'other';
  if (type === ContactCard) return 'contact';
  if (type === RecordFiles) return 'files';
  if (type === CustomFieldsCard) return 'customFields';
  return (typeof props.title === 'string' ? SLOT_BY_TITLE[props.title] : undefined) ?? 'other';
}

/** Kacheln in der Reihenfolge von Regel 104; gleichrangige behalten ihre Reihenfolge aus dem Editor. */
export function sortAside(children: ReactNode, responsibleFirst = false): ReactNode[] {
  const rank = responsibleFirst ? { ...RANK, responsible: RANK.contact, contact: RANK.responsible } : RANK;
  return Children.toArray(children).sort((a, b) => rank[slotOf(a)] - rank[slotOf(b)]);
}

/**
 * Rechte Spalte aller Editoren (Regel 104): Kontakt, Zuständig, Dateien, übrige Kacheln, Zusatzfelder zuletzt.
 * Sortiert wird das DOM (nicht nur per CSS), damit Tabulator und Handy-Ansicht dieselbe Reihenfolge haben.
 * `responsibleFirst`: Zuständig vor Kontakt (Beleg-Editor, Regel 108).
 * Die Kacheln müssen direkte Kinder sein, nicht in einem Fragment.
 */
export function EditorAside({ children, className, responsibleFirst, 'data-testid': testId }: { children: ReactNode; className?: string; responsibleFirst?: boolean; 'data-testid'?: string }) {
  return (
    <div className={cx('space-y-4', className)} data-testid={testId}>
      {sortAside(children, responsibleFirst)}
    </div>
  );
}
