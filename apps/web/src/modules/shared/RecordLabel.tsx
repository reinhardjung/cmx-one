import type { Permission } from '@cmx/contracts';
import type { ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { pageInstalled } from '../../app/nav';
import { href } from '../../app/router';

/** Datensätze, die man in einem Auswahlfeld wählt: Seite, Bereich, Leserecht und Bezeichnungen für den Hinweis */
const RECORDS = {
  contact: { path: 'contacts', module: 'start', read: 'contacts.read', one: 'Kontakt', all: 'Alle Kontakte' },
  article: { path: 'articles', module: 'business', read: 'articles.read', one: 'Artikel', all: 'Alle Artikel' },
  project: { path: 'projects', module: 'projects', read: 'projects.read', one: 'Projekt', all: 'Alle Projekte' },
  task: { path: 'tasks', module: 'projects', read: 'tasks.read', one: 'Aufgabe', all: 'Alle Aufgaben' },
  ticket: { path: 'tickets', module: 'tickets', read: 'tickets.read', one: 'Ticket', all: 'Alle Tickets' },
  server: { path: 'servers', module: 'server', read: 'servers.read', one: 'Server', all: 'Alle Server' },
  instance: { path: 'instances', module: 'server', read: 'instances.read', one: 'Instanz', all: 'Alle Instanzen' },
  sshKey: { path: 'keys', module: 'server', read: 'sshkeys.read', one: 'SSH-Key', all: 'Alle SSH-Keys' },
  receipt: { path: 'receipts', module: 'business', read: 'receipts.read', one: 'Beleg', all: 'Alle Belege' },
  payment: { path: 'payments', module: 'business', read: 'payments.read', one: 'Zahlung', all: 'Alle Zahlungen' },
  bankAccount: { path: 'bank-accounts', module: 'business', read: 'payments.read', one: 'Bankkonto', all: 'Alle Bankkonten' },
  budget: { path: 'budget', module: 'business', read: 'budget.read', one: 'Budgetposten', all: 'Alle Budgetposten' },
  set: { path: 'inventory-sets', module: 'inventory', read: 'inventory.read', one: 'Set', all: 'Alle Sets' },
  displayTemplate: { path: 'display-templates', module: 'display', read: null, one: 'Vorlage', all: 'Alle Vorlagen' },
} as const satisfies Record<string, { path: string; module: string; read: Permission | null; one: string; all: string }>;
export type RecordKind = keyof typeof RECORDS;

/** Ziel des Labels: gewählter Datensatz, sonst die Liste. `list` filtert die Liste, `open` ergänzt die Adresse des Datensatzes. */
export function recordTarget(kind: RecordKind, id: string | null | undefined, { list, open }: { list?: Record<string, string>; open?: Record<string, string> } = {}) {
  const r = RECORDS[kind];
  return id ? { href: href(`${r.path}/${id}`, r.module, open), title: `${r.one} in neuem Tab öffnen` } : { href: href(r.path, r.module, list), title: `${r.all} in neuem Tab öffnen` };
}

/**
 * Label eines Auswahlfelds für Datensätze (29.12.2026, Regel 175): Der Klick öffnet den gewählten Datensatz, ohne Wahl die
 * Liste. Immer in einem neuen Tab, damit das offene Formular bleibt; kein Tab-Stopp. Darum gibt es daneben nie einen
 * eigenen Link „… öffnen“. Ohne Leserecht oder ohne das Paket bleibt es ein gewöhnliches Label.
 */
export function RecordLabel({ kind, id, list, open, children }: { kind: RecordKind; id: string | null | undefined; list?: Record<string, string>; open?: Record<string, string>; children: ReactNode }) {
  const can = useCan();
  const { packages } = useApp().settings;
  const r = RECORDS[kind];
  if ((r.read && !can(r.read)) || !pageInstalled(r.path, packages)) return <>{children}</>;
  const to = recordTarget(kind, id, { list, open });
  return (
    <a href={to.href} title={to.title} tabIndex={-1} target="_blank" rel="noopener" className="hover:text-[var(--accent)] hover:underline" onClick={(e) => e.stopPropagation()} data-testid={`label-${kind}`}>
      {children}
    </a>
  );
}
