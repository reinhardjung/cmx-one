import { joinLight, lightToPlain, type Note } from '@cmx/contracts';
import { DateField, IconButton, NotebookPen, nowTime, SectionCard, StickyNote, SubCard, TextField, Ticket, todayIso, useFormat, type PendingValue } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { href, navigate } from '../../app/router';
import { LookupField } from './fields';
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

/** Notizen-Kachel wie bei Kontakten (Betreff, Datum, Uhrzeit, Notiztext; „+“ und Papierkorb), dazu „Als Ticket erstellen“ */
export function NotesCard({
  notes,
  onChange,
  pending,
  setPending,
  disabled,
  origin,
  contactId,
  serverId,
}: {
  notes: Note[];
  onChange: (notes: Note[]) => void;
  pending: PendingValue[];
  setPending: (p: PendingValue[]) => void;
  disabled?: boolean;
  origin: string;
  contactId?: string | null;
  serverId?: string | null;
}) {
  return (
    <SectionCard title="Notizen" icon={StickyNote} warm onAdd={disabled ? undefined : () => onChange([newNoteEntry(), ...notes])} addLabel="Notiz hinzufügen">
      {notes.length === 0 ? <p className="text-sm text-[var(--muted)]">Keine Notizen.</p> : null}
      <div className="space-y-3" data-testid="notes-card">
        {notes.map((n) => {
          const up = (patch: Partial<Note>) => onChange(notes.map((x) => (x.id === n.id ? { ...x, ...patch } : x)));
          return (
            <SubCard key={n.id} title="Notiz" icon={NotebookPen} trailing={<NoteTicketButton note={n} origin={origin} contactId={contactId} serverId={serverId} />} onRemove={disabled ? undefined : () => onChange(notes.filter((x) => x.id !== n.id))}>
              <div className="grid gap-3 md:grid-cols-3">
                <LookupField label="Betreff" type="contact.noteSubject" value={n.subjectId} onChange={(v) => up({ subjectId: v as string | null })} pending={pending} setPending={setPending} disabled={disabled} />
                <DateField label="Datum" value={n.date} onChange={(v) => up({ date: v })} disabled={disabled} />
                <TextField label="Uhrzeit" type="time" value={n.time} onChange={(v) => up({ time: v })} disabled={disabled} />
              </div>
              <LightTextField label="Notiztext" className="mt-3" rows={4} value={n.text} onChange={(v) => up({ text: v })} disabled={disabled} />
            </SubCard>
          );
        })}
      </div>
    </SectionCard>
  );
}
