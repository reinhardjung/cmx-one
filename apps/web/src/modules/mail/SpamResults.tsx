import type { SpamItem, SpamSender } from '@cmx/contracts';
import { Button, IconButton, Trash2, useFormat } from '@cmx/core';

const VERDICT: Record<SpamItem['verdict'], string> = { spam: 'Spam', phishing: 'Phishing', blocked: 'Gesperrt' };
const ACTION: Record<SpamItem['action'], string> = { none: 'nur erkannt', moved: 'im Spam-Ordner', restored: 'kein Spam' };

/** Erkannte Mails eines Postfachs mit „Kein Spam“ */
export function SpamItems({ items, busy, onRestore }: { items: SpamItem[]; busy: boolean; onRestore: (x: SpamItem) => void }) {
  const fmt = useFormat();
  if (!items.length) return <p className="text-sm text-[var(--muted)]">Bisher nichts erkannt.</p>;
  return (
    <ul className="divide-y divide-[var(--separator)] max-h-96 overflow-y-auto">
      {items.map((x) => (
        <li key={x.id} className="py-1.5 flex items-center gap-3 text-sm" data-testid="spam-item">
          <div className="min-w-0 flex-1">
            <div className="font-medium truncate">{x.subject || '(ohne Betreff)'}</div>
            <div className="text-xs text-[var(--muted)] truncate" title={x.fromAddress}>
              {x.fromName ? `${x.fromName} · ` : ''}
              {x.fromAddress}
            </div>
            <div className="text-xs text-[var(--muted)]">
              {VERDICT[x.verdict]}, {ACTION[x.action]} · {fmt.dateTime(x.createdAt)}
              {x.reason ? ` · ${x.reason}` : ''}
            </div>
          </div>
          {x.action !== 'restored' ? (
            <Button size="sm" onPress={() => onRestore(x)} isDisabled={busy} data-testid="spam-restore">
              Kein Spam
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Adressen und Domains mit Knopf zum Entfernen (Sperrliste, „Nie aussortieren“) */
export function SpamSenders({ items, empty, action, busy, onRemove }: { items: SpamSender[]; empty: string; action: string; busy: boolean; onRemove: (s: SpamSender) => void }) {
  if (!items.length) return <p className="text-sm text-[var(--muted)]">{empty}</p>;
  return (
    <ul className="divide-y divide-[var(--separator)] max-h-56 overflow-y-auto">
      {items.map((s) => (
        <li key={s.id} className="py-1 flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={s.value}>
            {s.value}
          </span>
          <IconButton icon={Trash2} label={`${s.value}: ${action}`} onPress={() => onRemove(s)} isDisabled={busy} />
        </li>
      ))}
    </ul>
  );
}
