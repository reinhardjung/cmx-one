import { joinLight, lightEmpty, lightFromPlain, type CommentEntity, type KnowledgePlaceholder, type RecordComment } from '@cmx/contracts';
import { ArrowRight, Button, ConfirmDialog, IconButton, MessageSquare, notify, Pencil, SectionCard, StatusChip, TextQuote, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { KnowledgePicker } from '../projects/Knowledge';
import { LightText, LightTextField } from './RichTextField';

/**
 * Kommentare wie CMX Projects (Altversion): intern oder öffentlich, eigene bearbeiten/löschen, Administration alle.
 * Jede Änderung bleibt im Audit-Protokoll nachvollziehbar. Öffentliche Antworten werden mit der Mail-Integration versandt.
 */
export function CommentsCard({
  entity,
  entityId,
  perm,
  canComment = true,
  mail,
  events,
  reloadKey,
  templates,
}: {
  entity: CommentEntity;
  entityId: string;
  perm: 'tasks' | 'tickets' | 'projects';
  /** Freigabe je Eintrag: mindestens „Kommentieren“ */
  canComment?: boolean;
  /** Tickets: Versand öffentlicher Antworten per E-Mail (E-Mail-Eingang) */
  mail?: {
    compose: ReactNode;
    afterAdd: (c: RecordComment) => Promise<void>;
    badge: (c: RecordComment) => ReactNode;
    action: (c: RecordComment) => ReactNode;
  };
  /** G28: weitere Ereignisse (Statuswechsel) – dann gemeinsamer „Verlauf“ mit Filter statt „Kommentare“ */
  events?: TimelineEvent[];
  /** Neu laden (z. B. nach dem Speichern des Eintrags) */
  reloadKey?: unknown;
  /** Tickets (20.12.2026): „Textbaustein einfügen“ aus Wissen, mit diesen Platzhalterwerten */
  templates?: Partial<Record<KnowledgePlaceholder, string | null>>;
}) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [items, setItems] = useState<RecordComment[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [visibility, setVisibility] = useState<RecordComment['visibility']>('internal');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [confirm, setConfirm] = useState<RecordComment | null>(null);
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [picker, setPicker] = useState(false);
  const write = can(`${perm}.write` as never) && canComment;
  const load = () => api.comments.list(entity, entityId).then(setItems, (e) => setError(errorMessage(e)));
  useEffect(() => {
    setItems(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, entity, entityId, reloadKey]);
  const mine = (c: RecordComment) => c.authorUserId === session.user.id || session.user.role === 'admin';

  const add = async () => {
    if (lightEmpty(text)) return;
    setBusy(true);
    try {
      const c = await api.comments.add(entity, entityId, text, visibility);
      setText('');
      await mail?.afterAdd(c);
      await load();
    } catch (e) {
      notify.error('Kommentar nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const renderComment = (c: RecordComment) => (
    <li key={c.id} className="rounded-xl border border-[var(--border)] p-3" data-testid="comment">
      <div className="flex items-center gap-2 text-xs text-[var(--muted)] mb-1">
        <span className="font-semibold text-[var(--foreground)]">{c.authorName}</span>
        <span>{fmt.dateTime(c.createdAt)}</span>
        {c.editedAt ? <span>· bearbeitet</span> : null}
        <StatusChip tone={c.visibility === 'public' ? 'warning' : 'neutral'}>{c.externalEmail ? 'Kundenantwort' : c.visibility === 'public' ? 'Öffentliche Antwort' : 'Intern'}</StatusChip>
        {mail?.badge(c)}
        <span className="ml-auto inline-flex">
          {write ? mail?.action(c) : null}
          {write && mine(c) && !c.externalEmail ? <IconButton icon={Pencil} size="sm" label="Kommentar bearbeiten" onPress={() => setEdit({ id: c.id, text: c.text })} tooltip={false} /> : null}
          {write && mine(c) ? <IconButton icon={Trash2} size="sm" label="Kommentar löschen" onPress={() => setConfirm(c)} tooltip={false} /> : null}
        </span>
      </div>
      {edit?.id === c.id ? (
        <div className="space-y-2">
          <LightTextField aria-label="Kommentar bearbeiten" rows={3} value={edit.text} onChange={(v) => setEdit({ ...edit, text: v })} />
          <div className="flex justify-end gap-2">
            <Button size="sm" onPress={() => setEdit(null)}>
              Abbrechen
            </Button>
            <Button
              size="sm"
              variant="primary"
              isDisabled={lightEmpty(edit.text)}
              onPress={async () => {
                try {
                  await api.comments.edit(edit.id, edit.text);
                  setEdit(null);
                  await load();
                } catch (e) {
                  notify.error('Korrektur nicht gespeichert', errorMessage(e));
                }
              }}
            >
              Korrektur speichern
            </Button>
          </div>
        </div>
      ) : (
        <LightText value={c.text} />
      )}
    </li>
  );

  return (
    <SectionCard title={events ? 'Verlauf' : 'Kommentare'} icon={MessageSquare}>
      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
      {events ? (
        <div role="radiogroup" aria-label="Verlauf filtern" className="flex flex-wrap gap-1.5 mb-3" data-testid="timeline-filter">
          {TIMELINE_FILTERS.map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={filter === v}
              onClick={() => setFilter(v)}
              className={`rounded-full px-2.5 py-0.5 text-xs border ${filter === v ? 'bg-[var(--accent)] text-[var(--accent-foreground)] border-[var(--accent)] font-semibold' : 'border-[var(--border)] hover:bg-[var(--default)]'}`}
            >
              {l}
            </button>
          ))}
        </div>
      ) : null}
      {!items ? (
        <p className="text-sm text-[var(--muted)]">{events ? 'Verlauf wird geladen …' : 'Kommentare werden geladen …'}</p>
      ) : !items.length && !events?.length ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Kommentare.</p>
      ) : (
        <ul className="space-y-3 mb-3" data-testid={events ? 'timeline' : 'comments'}>
          {merge(items, events ?? [])
            .filter((x) => matches(x, filter))
            .map((x) =>
              x.kind === 'event' ? (
                <li key={x.e.key} className="flex items-center gap-2 text-xs text-[var(--muted)] px-1" data-testid="timeline-status">
                  <span className="size-5 rounded-full grid place-items-center bg-[var(--surface-secondary)] shrink-0" aria-hidden>
                    <ArrowRight size={12} />
                  </span>
                  <span className="text-[var(--foreground)]">{x.e.label}</span>
                  {x.e.by ? <span>· {x.e.by}</span> : null}
                  <span className="ml-auto tabular-nums whitespace-nowrap">{fmt.dateTime(x.e.at)}</span>
                </li>
              ) : (
                renderComment(x.c)
              ),
            )}
        </ul>
      )}
      {write ? (
        <div className="space-y-2">
          <LightTextField aria-label="Kommentar hinzufügen" placeholder="Kommentar hinzufügen …" rows={3} value={text} onChange={setText} data-testid="comment-text" />
          <div className="flex flex-wrap items-center gap-2">
            <span role="radiogroup" aria-label="Sichtbarkeit" className="inline-flex rounded-lg border border-[var(--border)] overflow-hidden">
              {(
                [
                  ['internal', 'Nur intern'],
                  ['public', 'Öffentliche Antwort'],
                ] as const
              ).map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={visibility === v}
                  onClick={() => setVisibility(v)}
                  className={visibility === v ? 'px-2.5 py-1 text-xs font-semibold bg-[var(--accent)] text-[var(--accent-foreground)]' : 'px-2.5 py-1 text-xs hover:bg-[var(--default)]'}
                  data-testid={`comment-visibility-${v}`}
                >
                  {l}
                </button>
              ))}
            </span>
            {templates && can('tickets.read') ? <IconButton icon={TextQuote} size="sm" label="Textbaustein einfügen" onPress={() => setPicker(true)} data-testid="comment-insert-template" /> : null}
            {visibility === 'public' ? mail?.compose : null}
            <span className="flex-1" />
            <Button variant="primary" size="sm" onPress={() => void add()} isPending={busy} isDisabled={lightEmpty(text)} data-testid="comment-add">
              Kommentieren
            </Button>
          </div>
        </div>
      ) : null}
      {templates ? <KnowledgePicker open={picker} onClose={() => setPicker(false)} values={templates} onPick={(t) => setText((cur) => (lightEmpty(cur) ? lightFromPlain(t) : joinLight([cur.trimEnd(), lightFromPlain(t)], 1)))} /> : null}
      <ConfirmDialog
        open={!!confirm}
        title="Kommentar löschen?"
        message="Diesen Kommentar löschen? Die Änderung bleibt im Audit-Protokoll nachvollziehbar."
        confirmLabel="Löschen"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm!;
          setConfirm(null);
          try {
            await api.comments.remove(c.id);
            await load();
          } catch (e) {
            notify.error('Löschen fehlgeschlagen', errorMessage(e));
          }
        }}
      />
    </SectionCard>
  );
}

/** G28: Ereignis im gemeinsamen Verlauf (z. B. Statuswechsel) */
export interface TimelineEvent {
  key: string;
  at: string;
  label: string;
  by?: string;
}
type TimelineFilter = 'all' | 'replies' | 'notes' | 'status';
const TIMELINE_FILTERS: [TimelineFilter, string][] = [
  ['all', 'Alles'],
  ['replies', 'Antworten'],
  ['notes', 'Interne Notizen'],
  ['status', 'Statuswechsel'],
];
type TimelineItem = { kind: 'comment'; at: string; c: RecordComment } | { kind: 'event'; at: string; e: TimelineEvent };
/** Chronologisch (älteste zuerst); bei gleicher Zeit der Statuswechsel vor dem Kommentar */
function merge(comments: RecordComment[], events: TimelineEvent[]): TimelineItem[] {
  return [...events.map((e) => ({ kind: 'event' as const, at: e.at, e })), ...comments.map((c) => ({ kind: 'comment' as const, at: c.createdAt, c }))].sort(
    (a, b) => a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === 'event' ? -1 : 1),
  );
}
function matches(x: TimelineItem, f: TimelineFilter) {
  if (f === 'all') return true;
  if (x.kind === 'event') return f === 'status';
  const reply = x.c.visibility === 'public' || !!x.c.externalEmail;
  return f === 'replies' ? reply : f === 'notes' ? !reply : false;
}
