/**
 * Wissen (Reiny 20.12.2026): Textbausteine und Anleitungen in einer Liste im Bereich Tickets. Ohne „Für Kunden
 * sichtbar“ ist ein Eintrag ein interner Textbaustein; mit dem Schalter erscheint er zusätzlich als Anleitung auf der
 * Hilfeseite help.<Domain>. Im Ticket fügt „Textbaustein einfügen“ den Text ins Antwortfeld ein (Platzhalter
 * ausgefüllt). Liste wie Kontakte, Editor-Seite zweispaltig nach Regel 33 – keine Dialoge.
 */
import { emptyKnowledgeEntry, helpEntryUrl, KNOWLEDGE_PLACEHOLDERS, knowledgeMatches, knowledgeReplyText, richTextToPlain, type KnowledgeEntry, type KnowledgeEntryInput, type KnowledgePlaceholder } from '@cmx/contracts';
import { BookOpen, Button, Dialog, EditorHeader, ErrorState, ForbiddenState, Globe, LoadingState, notify, SectionCard, StatusChip, SwitchField, TextField, useFormat, Users, type ColumnDef } from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { LookupField, UserField } from '../shared/fields';
import { RecordFiles } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { NotesCard } from '../shared/NotesCard';
import { RichTextField } from '../shared/RichTextField';
import { useEditor } from '../shared/useEditor';
import { EditorAside } from '../shared/EditorAside';

const back = () => navigate(href('knowledge', 'tickets'));

/** Adresse der Hilfeseite (einmal je Sitzung geladen) */
let helpUrlCache: Promise<string | null> | null = null;
export function useHelpUrl(): string | null {
  const { api } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    helpUrlCache ??= api.knowledge.info().then(
      (r) => r.helpUrl,
      () => null,
    );
    let alive = true;
    void helpUrlCache.then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [api]);
  return url;
}

export function KnowledgeList() {
  const { api, lookups } = useApp();
  const lookupLabel = useLookupLabel();
  const cats = lookups.filter((l) => l.type === 'ticket.knowledgeCategory' && l.active);
  const fmt = useFormat();
  const columns: ColumnDef<KnowledgeEntry>[] = [
    { key: 'title', label: 'Titel', width: 320, primary: true, render: (k) => <span className="font-semibold truncate">{k.title}</span> },
    { key: 'category', label: 'Kategorie', width: 180, filter: 'select', filterOptions: cats.map((c) => ({ value: c.label, label: c.label })), render: (k) => lookupLabel(k.categoryId) || '–' },
    {
      key: 'public',
      label: 'Für Kunden',
      width: 140,
      filter: 'select',
      filterOptions: [
        { value: 'sichtbar', label: 'sichtbar' },
        { value: 'intern', label: 'nur intern' },
      ],
      render: (k) => (k.public ? <StatusChip tone="success">sichtbar</StatusChip> : <StatusChip tone="neutral">nur intern</StatusChip>),
    },
    { key: 'keywords', label: 'Stichwörter', width: 220, render: (k) => <span className="truncate">{k.keywords}</span> },
    { key: 'body', label: 'Text', width: 320, defaultVisible: false, render: (k) => <span className="line-clamp-1">{richTextToPlain(k.body)}</span> },
    { key: 'updatedAt', label: 'Letzte Änderung', width: 170, filter: 'none', defaultVisible: false, render: (k) => fmt.dateTime(k.updatedAt) },
  ];
  return (
    <ResourceListPage<KnowledgeEntry>
      backup="knowledge"
      listKey="knowledge"
      pageKey="knowledge"
      perm="tickets"
      entity="knowledge"
      service={api.knowledge}
      columns={columns}
      rowLabel={(k) => k.title}
      defaultSort={{ field: 'title', direction: 'asc' }}
      rowHref={(k) => href(`knowledge/${k.id}`, 'tickets')}
      onNew={() => navigate(href('knowledge/new', 'tickets'))}
    />
  );
}

export function KnowledgeEditor({ id }: { id: string }) {
  const { api, session } = useApp();
  const can = useCan();
  const helpUrl = useHelpUrl();
  const ed = useEditor<KnowledgeEntry, KnowledgeEntryInput>(api.knowledge, id, () => ({ ...emptyKnowledgeEntry(), responsibleUserId: session.user.id }));
  const ro = !can('tickets.write');
  if (ed.status === 'loading') return <LoadingState rows={8} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="diesen Eintrag" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const d = ed.draft;
  const set = ed.update;
  const link = ed.record && helpUrl ? helpEntryUrl(helpUrl, ed.record.id) : null;
  return (
    <div className="pb-6" data-testid="knowledge-editor">
      <EditorHeader
        title={ed.isNew ? 'Neuer Eintrag' : d.title}
        subtitle="Wissen"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('knowledge/new', 'tickets'), { force: true })}
        addLabel="Wissen: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Eintrag"
            readOnly={ro}
            canDelete={can('tickets.delete')}
            dirty={ed.dirty}
            onDuplicate={(x) => api.knowledge.duplicate(x)}
            onArchive={(x, a) => api.knowledge.setArchived(x, a)}
            onRemove={(x, v) => api.knowledge.remove(x, v)}
            onDuplicated={(nid) => navigate(href(`knowledge/${nid}`, 'tickets'))}
            onDone={back}
            testIdPrefix="knowledge"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`knowledge/${s.id}`, 'tickets'), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Eintrag" icon={BookOpen}>
            <div className="space-y-3">
              <TextField label="Titel" required value={d.title} onChange={(v) => set({ title: v })} error={ed.fieldErrors.title} placeholder="z. B. Outlook: Postfach neu einrichten" disabled={ro} data-testid="knowledge-title" />
              <RichTextField label="Text" value={d.body} onChange={(v) => set({ body: v })} disabled={ro} testId="knowledge-body" />
              {ed.fieldErrors.body ? <p className="text-xs text-[var(--danger)]">{ed.fieldErrors.body}</p> : null}
              <p className="text-xs text-[var(--muted)]" data-testid="knowledge-placeholders">
                Platzhalter, die beim Einfügen ins Ticket ausgefüllt werden: {KNOWLEDGE_PLACEHOLDERS.map((p) => `{${p.key}}`).join(', ')}
              </p>
            </div>
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Wissen „${d.title}“`} />
        </div>
        <EditorAside className="min-w-0">
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title="Hilfeseite" icon={Globe}>
            <div className="space-y-2">
              <SwitchField label="Für Kunden sichtbar" checked={d.public} onChange={(v) => set({ public: v })} isDisabled={ro} />
              <p className="text-xs text-[var(--muted)]">{d.public ? 'Erscheint als Anleitung auf der Hilfeseite.' : 'Nur intern als Textbaustein für Antworten.'}</p>
              {d.public && link && !ed.dirty ? (
                <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm text-[var(--accent)] hover:underline break-all" data-testid="knowledge-help-link">
                  {link.replace(/^https?:\/\//, '')}
                </a>
              ) : null}
            </div>
          </SectionCard>
          <SectionCard title="Zuordnung" icon={BookOpen}>
            <div className="space-y-3">
              <LookupField label="Kategorie" type="ticket.knowledgeCategory" value={d.categoryId} onChange={(v) => set({ categoryId: v as string | null })} pending={ed.pending} setPending={ed.setPending} disabled={ro} manageTable testId="knowledge-category" />
              <TextField label="Stichwörter" value={d.keywords} onChange={(v) => set({ keywords: v })} error={ed.fieldErrors.keywords} hint="für die Suche, durch Komma getrennt" disabled={ro} data-testid="knowledge-keywords" />
            </div>
          </SectionCard>
          <RecordFiles title="Bilder und Dateien" fileIds={d.fileIds} onChange={(fileIds) => set({ fileIds })} link={ed.record ? `knowledge:${ed.record.id}` : undefined} disabled={ro} />
        </EditorAside>
      </div>
    </div>
  );
}

/**
 * „Textbaustein einfügen“ (Antwortfeld im Ticket): Suche über Titel, Stichwörter und Text; der gewählte Eintrag wird
 * mit ausgefüllten Platzhaltern eingefügt und bleibt bis zum Senden änderbar.
 */
export function KnowledgePicker({ open, onClose, values, onPick }: { open: boolean; onClose: () => void; values: Partial<Record<KnowledgePlaceholder, string | null>>; onPick: (text: string) => void }) {
  const { api } = useApp();
  const lookupLabel = useLookupLabel();
  const helpUrl = useHelpUrl();
  const [items, setItems] = useState<KnowledgeEntry[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setQ('');
    setSel(null);
    setError('');
    api.knowledge.list({ page: 1, pageSize: 500, sort: { field: 'title', direction: 'asc' } }).then(
      (r) => setItems(r.items),
      (e) => setError(errorMessage(e)),
    );
  }, [api, open]);
  const shown = useMemo(() => (items ?? []).filter((k) => knowledgeMatches(k, q)), [items, q]);
  const cur = shown.find((k) => k.id === sel) ?? shown[0] ?? null;
  const text = (k: KnowledgeEntry) => knowledgeReplyText(k, { ...values, Link: k.public && helpUrl ? helpEntryUrl(helpUrl, k.id) : '' });
  const pick = (k: KnowledgeEntry | null) => {
    if (!k) return;
    onPick(text(k));
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Textbaustein einfügen"
      size="lg"
      testId="knowledge-picker"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button variant="primary" isDisabled={!cur} onPress={() => pick(cur)} data-testid="knowledge-picker-insert">
            Einfügen
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 min-h-[360px]">
        <input
          className="cmx-field h-9 min-h-9 w-full"
          autoFocus
          placeholder="Suchen in Titel, Stichwörtern und Text …"
          aria-label="Textbausteine durchsuchen"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(null))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              pick(cur);
            }
          }}
          data-testid="knowledge-picker-search"
        />
        {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
        {!items && !error ? <p className="text-sm text-[var(--muted)]">Wird geladen …</p> : null}
        {items && !shown.length ? <p className="text-sm text-[var(--muted)]">{items.length ? 'Nichts gefunden.' : 'Noch keine Einträge unter Tickets → Wissen.'}</p> : null}
        {shown.length ? (
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] min-h-0">
            <ul className="max-h-[50vh] overflow-auto rounded-xl border border-[var(--border)]" data-testid="knowledge-picker-list">
              {shown.slice(0, 100).map((k, i, all) => (
                <li key={k.id}>
                  <button
                    type="button"
                    className={`w-full text-left px-3 py-1.5 text-sm ${i < all.length - 1 ? 'border-b border-[var(--separator)]' : ''} ${cur?.id === k.id ? 'bg-[var(--default)]' : 'hover:bg-[var(--default)]'}`}
                    onClick={() => setSel(k.id)}
                    onDoubleClick={() => pick(k)}
                    data-testid="knowledge-picker-item"
                  >
                    <span className="block font-semibold truncate">{k.title}</span>
                    <span className="block text-xs text-[var(--muted)] truncate">
                      {[lookupLabel(k.categoryId), k.public ? 'für Kunden sichtbar' : 'intern'].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="rounded-xl border border-[var(--border)] p-3 text-sm whitespace-pre-wrap break-words max-h-[50vh] overflow-auto bg-[var(--surface-secondary)]" data-testid="knowledge-picker-preview">
              {cur ? text(cur) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Platzhalterwerte eines Tickets (Kontakt, Nummer, Betreff, eigener Name) */
export function useTicketPlaceholders(ticket: { number?: string | null; subject: string; contactId: string | null } | null): Partial<Record<KnowledgePlaceholder, string | null>> {
  const { api, session } = useApp();
  const [contact, setContact] = useState<{ first: string; last: string; name: string } | null>(null);
  const cid = ticket?.contactId ?? null;
  useEffect(() => {
    if (!cid) return setContact(null);
    let alive = true;
    api.contacts.get(cid).then(
      (c) => alive && setContact({ first: c.firstName ?? '', last: c.lastName ?? '', name: c.kind === 'organization' ? c.companyName || c.displayName || '' : [c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName || '' }),
      () => alive && setContact(null),
    );
    return () => {
      alive = false;
    };
  }, [api, cid]);
  return { Vorname: contact?.first ?? '', Nachname: contact?.last ?? '', Name: contact?.name ?? '', Ticketnummer: ticket?.number ?? '', Betreff: ticket?.subject ?? '', 'Mein Name': session.user.displayName };
}

