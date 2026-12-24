import { spamCanMove, spamSenderValue, type SpamItem, type SpamMode, type SpamSender, type SpamStatus } from '@cmx/contracts';
import { Button, IconButton, notify, SelectField, TextField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

const VERDICT: Record<SpamItem['verdict'], string> = { spam: 'Spam', phishing: 'Phishing', blocked: 'Gesperrt' };
const ACTION: Record<SpamItem['action'], string> = { none: 'nur erkannt', moved: 'im Spam-Ordner', restored: 'kein Spam' };
const HINT: Record<SpamMode, string> = {
  off: 'Neue Mails werden nicht geprüft. Die Sperrliste gilt trotzdem.',
  observe: 'Die KI zeigt unten, was sie aussortieren würde. Verschoben wird nichts.',
  move: 'Spam und Phishing kommen in den Spam-Ordner. Gelöscht wird nichts.',
};

function Senders({ items, empty, action, busy, onRemove }: { items: SpamSender[]; empty: string; action: string; busy: boolean; onRemove: (s: SpamSender) => void }) {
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

/** Einstellungen → Spamfilter (Regel 124): Betriebsart und Sperrliste (Administration), Erkanntes im eigenen Postfach */
export function SpamSettingsPanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [s, setS] = useState<SpamStatus | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.spam.status().then(
      (x) => live && setS(x),
      (e) => notify.error('Spamfilter nicht geladen', errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (!s) return null;
  const run = async (fn: () => Promise<SpamStatus>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      setS(await fn());
      notify.success(done);
      return true;
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const valid = spamSenderValue(value);
  const block = async () => {
    if (valid && (await run(() => api.spam.block(value), `${valid} gesperrt`))) setValue('');
  };
  const strong = spamCanMove(s.model);
  return (
    <div className="space-y-5" data-testid="spam-settings">
      <section className="space-y-2">
        <h3 className="font-semibold">KI-Prüfung</h3>
        {manage ? (
          <div className="max-w-xs">
            <SelectField<SpamMode>
              label="Neue Mails von unbekannten Absendern"
              value={s.mode}
              required
              onChange={(m) => m && m !== s.mode && void run(() => api.spam.saveMode(m), 'Spamfilter gespeichert')}
              options={[
                { value: 'off', label: 'Nicht prüfen' },
                ...(s.model || s.mode === 'observe' ? [{ value: 'observe' as const, label: 'Nur beobachten' }] : []),
                ...(strong || s.mode === 'move' ? [{ value: 'move' as const, label: 'Aussortieren' }] : []),
              ]}
              isDisabled={busy}
              data-testid="spam-mode"
            />
          </div>
        ) : null}
        <p className="text-sm text-[var(--muted)]">{HINT[s.mode]}</p>
        <p className="text-xs text-[var(--muted)]" data-testid="spam-model">
          {s.model
            ? strong
              ? `Modell ${s.model}, läuft auf deinem Server. Kontakte, VIP und Personen, denen du schon geschrieben hast, werden nie geprüft.`
              : `Das Modell ${s.model} ist zu klein zum Aussortieren. Nötig ist mindestens qwen2.5:7b.`
            : 'Keine KI eingerichtet. Die Sperrliste funktioniert trotzdem.'}
        </p>
      </section>
      {manage ? (
        <section className="border-t border-[var(--border)] pt-4 space-y-2" data-testid="spam-blocked">
          <h3 className="font-semibold">Gesperrte Absender</h3>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void block();
            }}
          >
            <div className="min-w-0 flex-1">
              <TextField label="Adresse oder Domain" value={value} onChange={setValue} placeholder="z. B. werbung@beispiel.ch oder beispiel.ch" autoComplete="off" data-testid="spam-value" />
            </div>
            <Button type="submit" variant="primary" isDisabled={!valid || busy} data-testid="spam-block">
              Sperren
            </Button>
          </form>
          <Senders items={s.blocked} empty="Noch niemand gesperrt." action="Sperre aufheben" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `Sperre von ${x.value} aufgehoben`)} />
          <p className="text-xs text-[var(--muted)]">
            Gilt für alle Postfächer, eine Domain auch für ihre Unterdomains.{' '}
            {s.server === 'none' ? 'Mails gesperrter Absender kommen in den Spam-Ordner.' : s.server === 'active' ? 'Der eigene Mailserver weist diese Mails ab. In Postfächern bei anderen Anbietern kommen sie in den Spam-Ordner.' : s.server === 'pending' ? 'Wird gerade an den Mailserver übertragen.' : ''}
          </p>
          {s.server === 'error' ? (
            <p className="text-sm text-[var(--danger)]" role="alert">
              Der Mailserver hat die Sperrliste nicht übernommen: {s.serverError}
            </p>
          ) : null}
        </section>
      ) : null}
      <section className="border-t border-[var(--border)] pt-4 space-y-2" data-testid="spam-items">
        <h3 className="font-semibold">In deinem Postfach erkannt</h3>
        {!s.mailbox.configured ? (
          <p className="text-sm text-[var(--muted)]">Für dich ist kein Postfach verbunden (Einstellungen → Postfach).</p>
        ) : (
          <>
            <p className="text-xs text-[var(--muted)]">
              7 Tage: {s.checkedWeek} geprüft, {s.spamWeek} erkannt{s.mailbox.checkedAt ? ` · zuletzt ${fmt.dateTime(s.mailbox.checkedAt)}` : ''}
            </p>
            {s.mailbox.error ? (
              <p className="text-sm text-[var(--danger)]" role="alert">
                {s.mailbox.error}
              </p>
            ) : null}
            {s.items.length ? (
              <ul className="divide-y divide-[var(--separator)] max-h-96 overflow-y-auto">
                {s.items.map((x) => (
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
                      <Button size="sm" onPress={() => void run(() => api.spam.restore(x.id), x.action === 'moved' ? 'Zurück im Posteingang' : 'Als „kein Spam“ gemerkt')} isDisabled={busy} data-testid="spam-restore">
                        Kein Spam
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Bisher nichts erkannt.</p>
            )}
          </>
        )}
      </section>
      {s.allowed.length ? (
        <section className="border-t border-[var(--border)] pt-4 space-y-2" data-testid="spam-allowed">
          <h3 className="font-semibold">Nie aussortieren (dein Postfach)</h3>
          <Senders items={s.allowed} empty="" action="wieder prüfen" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `${x.value} wird wieder geprüft`)} />
        </section>
      ) : null}
    </div>
  );
}
