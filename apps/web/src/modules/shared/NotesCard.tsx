import { joinLight, lightToPlain, type Note } from '@cmx/contracts';
import { DateField, IconButton, NotebookPen, nowTime, SectionCard, SelectField, StickyNote, SubCard, TextField, Ticket, todayIso, useFormat, type PendingValue } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { href, navigate } from '../../app/router';
import { LookupField, useCreateLookup } from './fields';
import { LightTextField } from './RichTextField';

const newId = () => crypto.randomUUID();
export const newNoteEntry = (): Note => ({ id: newId(), subjectId: null, date: todayIso(), time: nowTime(), text: '' });

/** Länge des Notiztexts, der in die Adresse des neuen Tickets passt (Rest wird gekürzt) */
const MAX_TICKET_TEXT = 8000;

/**
 * „Als Ticket erstellen“ (17.12.2026): in jeder Notizen-Kachel öffnet ein Symbol ein neues Ticket mit Betreff und Text der
 * Notiz; Kontakt bzw. Server sind gleich verknüpft. Gespeichert wird das Ticket erst im Ticket-Editor.
 */
export function NoteTicketButton({ note, origin, contactId, serverId }: { note: Note; origin: string; contactId?: string | null; serverId?: string | null }) {
  const { lookups } = useApp();
  const can = useCan();
  const fmt = useFormat();
  if (!can('tickets.write')) return null;
  const subjectLabel = note.subjectId ? (lookups.find((l) => l.id === note.subjectId)?.label ?? '') : '';
  const firstLine = lightToPlain(note.text, { links: false }).trim().split('\n')[0]?.trim() ?? '';
  const subject = (subjectLabel || firstLine || 'Notiz').slice(0, 120);
  const body = note.text.trim().length > MAX_TICKET_TEXT ? `${lightToPlain(note.text).trim().slice(0, MAX_TICKET_TEXT)}\n…` : note.text.trim();
  const stamp = [note.date ? fmt.date(note.date) : '', note.time].filter(Boolean).join(' ');
  const text = joinLight([body, `— Aus der Notiz${stamp ? ` vom ${stamp}` : ''} zu ${origin}`], 1).trim();
  return (
    <IconButton
      icon={Ticket}
      label="Als Ticket erstellen"
      size="sm"
      isDisabled={!note.text.trim() && !subjectLabel}
      onPress={() => navigate(href('tickets/new', 'tickets', { subject, text, ...(contactId ? { contact: contactId } : {}), ...(serverId ? { server: serverId } : {}) }))}
      data-testid="note-to-ticket"
    />
  );
}

/**
 * Kachel „Interne Notizen“ (Regel 106): in allen Editoren dieselbe, links zuunterst. Betreff, Datum, Uhrzeit, Notiztext;
 * „+“, „Als Ticket erstellen“ und Papierkorb. Nur fürs Team, nie für Kunden.
 */
export function NotesCard({
  notes = [],
  onChange,
  pending,
  setPending,
  disabled,
  ownOnly,
  errors,
  origin,
  contactId,
  serverId,
}: {
  notes: Note[] | undefined;
  onChange: (notes: Note[]) => void;
  /** Neue Betreffe erst beim Speichern anlegen (useEditor); ohne diese Angaben sofort */
  pending?: PendingValue[];
  setPending?: (p: PendingValue[]) => void;
  disabled?: boolean;
  /** Freigabe „Kommentieren“: eigene Notizen schreiben, fremde nur lesen */
  ownOnly?: boolean;
  /** Feldfehler des Editors, Schlüssel „notes.0.date“ */
  errors?: Record<string, string>;
  origin: string;
  contactId?: string | null;
  serverId?: string | null;
}) {
  const { session, users, lookups } = useApp();
  const createLookup = useCreateLookup();
  const add = () => onChange([{ ...newNoteEntry(), authorUserId: session.user.id }, ...notes]);
  return (
    <SectionCard title="Interne Notizen" icon={StickyNote} warm onAdd={disabled ? undefined : add} addLabel="Interne Notiz hinzufügen">
      {notes.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Notizen.</p> : null}
      <div className="space-y-3" data-testid="notes-card">
        {notes.map((n, i) => {
          const up = (patch: Partial<Note>) => onChange(notes.map((x) => (x.id === n.id ? { ...x, ...patch } : x)));
          const ro = disabled || (ownOnly && n.authorUserId !== session.user.id);
          const author = users.find((u) => u.id === n.authorUserId)?.displayName;
          const err = (f: string) => errors?.[`notes.${i}.${f}`];
          return (
            <SubCard key={n.id} title={author ? `Notiz · ${author}` : 'Notiz'} icon={NotebookPen} trailing={<NoteTicketButton note={n} origin={origin} contactId={contactId} serverId={serverId} />} onRemove={ro ? undefined : () => onChange(notes.filter((x) => x.id !== n.id))}>
              <div className="grid gap-3 md:grid-cols-3">
                {pending && setPending ? (
                  <LookupField label="Betreff" type="contact.noteSubject" value={n.subjectId} onChange={(v) => up({ subjectId: v as string | null })} pending={pending} setPending={setPending} error={err('subjectId')} disabled={ro} />
                ) : (
                  <SelectField searchable label="Betreff" value={n.subjectId} onChange={(v) => up({ subjectId: v })} options={lookups.filter((l) => l.type === 'contact.noteSubject' && (l.active || l.id === n.subjectId)).map((l) => ({ value: l.id, label: l.label }))} error={err('subjectId')} isDisabled={ro} onCreate={ro ? undefined : createLookup('contact.noteSubject')} />
                )}
                <DateField label="Datum" value={n.date} onChange={(v) => up({ date: v })} error={err('date')} disabled={ro} />
                <TextField label="Uhrzeit" type="time" value={n.time} onChange={(v) => up({ time: v })} error={err('time')} disabled={ro} />
              </div>
              <LightTextField label="Notiztext" className="mt-3" rows={4} value={n.text} onChange={(v) => up({ text: v })} error={err('text')} disabled={ro} />
            </SubCard>
          );
        })}
      </div>
    </SectionCard>
  );
}
