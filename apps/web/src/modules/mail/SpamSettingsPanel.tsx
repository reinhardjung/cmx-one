import type { SpamMode, SpamStatus } from '@cmx/contracts';
import { ErrorState, notify, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { SpamItems, SpamSenders } from './SpamResults';

const HINT: Record<SpamMode, string> = {
  off: 'Neue Mails werden nicht geprüft.',
  observe: 'Neue Mails unbekannter Absender werden geprüft, aber nicht verschoben.',
  move: 'Spam und Phishing von unbekannten Absendern kommen in den Spam-Ordner. Gelöscht wird nichts.',
};

/** Einstellungen → MailScan (Regel 125): was im eigenen Postfach erkannt wurde. Verwaltet wird unter System → MailScan. */
export function SpamSettingsPanel({ manage, onLeave }: { manage: boolean; onLeave: () => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value: s, error, reload } = useLoad<SpamStatus>(() => api.spam.status(), [api]);
  const [busy, setBusy] = useState(false);
  if (!s) return error ? <ErrorState message={errorMessage(error)} onRetry={reload} /> : null;
  const run = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await fn();
      notify.success(done);
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
      reload();
    }
  };
  return (
    <div className="space-y-4" data-testid="spam-settings">
      <p className="text-sm text-[var(--muted)]">
        {HINT[s.mode]}{' '}
        {manage ? (
          <a className="text-[var(--accent)] hover:underline" href={href('mailscan', 'system')} onClick={onLeave} data-testid="spam-manage">
            MailScan verwalten
          </a>
        ) : null}
      </p>
      <section className="space-y-2" data-testid="spam-items">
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
            <SpamItems items={s.items} busy={busy} onRestore={(x) => void run(() => api.spam.restore(x.id), x.action === 'moved' ? 'Zurück im Posteingang' : 'Als „kein Spam“ gemerkt')} />
          </>
        )}
      </section>
      {s.allowed.length ? (
        <section className="border-t border-[var(--border)] pt-4 space-y-2" data-testid="spam-allowed">
          <h3 className="font-semibold">Nie aussortieren</h3>
          <SpamSenders items={s.allowed} empty="" action="wieder prüfen" busy={busy} onRemove={(x) => void run(() => api.spam.removeSender(x.id), `${x.value} wird wieder geprüft`)} />
        </section>
      ) : null}
    </div>
  );
}
