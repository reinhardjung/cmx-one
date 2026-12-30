import type { ReceiptInbox } from '@cmx/contracts';
import { Button, Inbox, notify, Plus, StatusChip, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { originParam } from '../shared/backTo';

/** Einstellungen → Belege: Postfächer, aus denen Lieferantenbelege übernommen werden (Regel 133). Nur Administration. */
export function ReceiptInboxesPanel({ onLeave }: { onLeave: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const mod = useRoute().params.get('module') ?? 'start';
  const [items, setItems] = useState<ReceiptInbox[] | null>(null);
  useEffect(() => void api.receiptInboxes.list().then(setItems, (e) => notify.error('Belegeingang nicht geladen', errorMessage(e))), [api]);
  const open = (id: string) => (onLeave(), navigate(href(`receipt-inboxes/${id}`, mod, originParam())));
  return (
    <section className="space-y-3" data-testid="receipt-inboxes">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex items-center gap-2">
          <Inbox size={18} className="text-[var(--accent)]" aria-hidden /> Belegeingang
        </h3>
        <span className="flex-1" />
        <Button size="sm" variant="primary" onPress={() => open('new')} data-testid="receipt-inbox-add">
          <Plus size={16} aria-hidden /> Postfach
        </Button>
      </div>
      <p className="text-sm text-[var(--muted)]">
        PDF-Rechnungen und andere Belege von Lieferanten, die neu in diesen Postfächern eintreffen, liegen danach als Entwurf unter Belege und als Datei unter Business. Die Mails bleiben unverändert, gebucht oder bezahlt wird nichts.
      </p>
      {!items ? null : !items.length ? (
        <p className="text-sm text-[var(--muted)]">Noch kein Postfach eingerichtet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((b) => (
            <li key={b.id} className="rounded-xl border border-[var(--border)] p-3" data-testid="receipt-inbox-item">
              <div className="font-medium flex items-center gap-2">
                <button type="button" data-entry="" className="truncate text-left hover:underline" onClick={() => open(b.id)}>
                  {b.label}
                </button>
                <StatusChip tone={!b.enabled ? 'neutral' : b.lastError ? 'danger' : 'success'}>{!b.enabled ? 'Deaktiviert' : b.lastError ? 'Fehler' : 'Aktiv'}</StatusChip>
              </div>
              <div className="text-sm text-[var(--muted)] break-all">
                {b.username} · {b.lastPollAt ? `zuletzt geprüft ${fmt.dateTime(b.lastPollAt)}` : 'noch nie geprüft'}
              </div>
              {b.lastError ? <div className="text-sm text-[var(--danger)]">{b.lastError}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
