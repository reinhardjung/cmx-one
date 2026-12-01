import { type CommentEntity, type RecordComment } from '@cmx/contracts';
import { Button, ConfirmDialog, IconButton, MessageSquare, notify, Pencil, SectionCard, StatusChip, TextArea, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';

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
}: {
  entity: CommentEntity;
  entityId: string;
  perm: 'tasks' | 'tickets' | 'projects';
  /** Freigabe je Eintrag: mindestens „Kommentieren“ */
  canComment?: boolean;
  /** Tickets: Versand öffentlicher Antworten per E-Mail (E-Mail-Eingang) */
  mail?: { compose: ReactNode; afterAdd: (c: RecordComment) => Promise<void>; badge: (c: RecordComment) => ReactNode; action: (c: RecordComment) => ReactNode };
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
  const write = can(`${perm}.write` as never) && canComment;
  const load = () => api.comments.list(entity, entityId).then(setItems, (e) => setError(errorMessage(e)));
  useEffect(() => {
    setItems(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, entity, entityId]);
  const mine = (c: RecordComment) => c.authorUserId === session.user.id || session.user.role === 'admin';

  const add = async () => {
    if (!text.trim()) return;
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

  return (
    <SectionCard title="Kommentare" icon={MessageSquare}>
      {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
      {!items ? (
        <p className="text-sm text-[var(--muted)]">Kommentare werden geladen …</p>
      ) : !items.length ? (
        <p className="text-sm text-[var(--muted)]">Noch keine Kommentare.</p>
      ) : (
        <ul className="space-y-3 mb-3" data-testid="comments">
          {items.map((c) => (
            <li key={c.id} className="rounded-xl border border-[var(--border)] p-3" data-testid="comment">
              <div className="flex items-center gap-2 text-xs text-[var(--muted)] mb-1">
                <span className="font-semibold text-[var(--foreground)]">{c.authorName}</span>
                <span>{fmt.dateTime(c.createdAt)}</span>
                {c.editedAt ? <span>· bearbeitet</span> : null}
                <StatusChip tone={c.visibility === 'public' ? 'warning' : 'neutral'}>{c.externalEmail ? 'Kundenantwort' : c.visibility === 'public' ? 'Öffentliche Antwort' : 'Intern'}</StatusChip>
                {mail?.badge(c)}
                <span className="ml-auto inline-flex">
                  {write ? mail?.action(c) : null}
                  {write && mine(c) && !c.externalEmail ? (
                    <IconButton icon={Pencil} size="sm" label="Kommentar bearbeiten" onPress={() => setEdit({ id: c.id, text: c.text })} tooltip={false} />
                  ) : null}
                  {write && mine(c) ? <IconButton icon={Trash2} size="sm" label="Kommentar löschen" onPress={() => setConfirm(c)} tooltip={false} /> : null}
                </span>
              </div>
              {edit?.id === c.id ? (
                <div className="space-y-2">
                  <TextArea aria-label="Kommentar bearbeiten" rows={3} value={edit.text} onChange={(v) => setEdit({ ...edit, text: v })} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" onPress={() => setEdit(null)}>
                      Abbrechen
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      isDisabled={!edit.text.trim()}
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
                <p className="text-sm whitespace-pre-wrap break-words">{c.text}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {write ? (
        <div className="space-y-2">
          <TextArea aria-label="Kommentar hinzufügen" placeholder="Kommentar hinzufügen …" rows={3} value={text} onChange={setText} data-testid="comment-text" />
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
            {visibility === 'public' ? mail?.compose : null}
            <span className="flex-1" />
            <Button variant="primary" size="sm" onPress={() => void add()} isPending={busy} isDisabled={!text.trim()} data-testid="comment-add">
              Kommentieren
            </Button>
          </div>
        </div>
      ) : null}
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
