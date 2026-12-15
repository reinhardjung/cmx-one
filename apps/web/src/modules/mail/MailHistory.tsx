import type { MailHistory, MailSummary } from '@cmx/contracts';
import { ArrowDown, ArrowUp, Mail, SectionCard, useFormat } from '@cmx/core';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { openWebmail } from '../../app/nav';

/**
 * E-Mail-Verlauf eines Kontakts (15.12.2026): ein- und ausgehende E-Mails mit seinen Adressen aus dem eigenen
 * Postfach (Posteingang und Gesendet, nur lesend), neueste zuerst, dazu „letzter Kontakt“ je Richtung.
 */
export function MailHistoryCard({ addresses }: { addresses: string[] }) {
  const { api } = useApp();
  const fmt = useFormat();
  const list = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter((a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a)))].slice(0, 3);
  const { value, status } = useLoad(async () => (list.length ? Promise.all(list.map((a) => api.mailbox.history(a))) : ([] as MailHistory[])), [api, list.join(',')]);
  if (!list.length) return null;
  const configured = value?.some((h) => h.configured) ?? true;
  const items: MailSummary[] = (value ?? []).flatMap((h) => h.items).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, 12);
  const max = (k: 'lastIn' | 'lastOut') => (value ?? []).map((h) => h[k]).filter((x): x is string => !!x).sort().at(-1) ?? null;
  const lastIn = max('lastIn');
  const lastOut = max('lastOut');
  const error = value?.find((h) => h.error)?.error;
  const dt = (v: string | null) => (v ? fmt.dateTime(v).replace(', ', ' ') : '–');
  return (
    <SectionCard title="E-Mail-Verlauf" icon={Mail}>
      <div data-testid="contact-mail-history">
        {!configured ? (
          <p className="text-sm text-[var(--muted)]">Für dich ist kein Postfach verbunden.</p>
        ) : (
          <>
            <p className="text-xs text-[var(--muted)] mb-3">
              Letzte E-Mail von {list.length > 1 ? 'diesem Kontakt' : list[0]}: <strong className="text-[var(--foreground)]">{dt(lastIn)}</strong> · an ihn: <strong className="text-[var(--foreground)]">{dt(lastOut)}</strong>
            </p>
            {error ? <p className="text-sm text-[var(--danger)] mb-2">{error}</p> : null}
            {status === 'loading' && !value ? (
              <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
            ) : items.length ? (
              <ul className="divide-y divide-[var(--separator)]">
                {items.map((m) => (
                  <li key={`${m.folder}-${m.uid}-${m.fromAddress}`} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
                    {m.folder === 'sent' ? <ArrowUp size={14} className="text-[var(--muted)] shrink-0" aria-label="gesendet" /> : <ArrowDown size={14} className="text-[var(--accent)] shrink-0" aria-label="empfangen" />}
                    <button type="button" className={`truncate text-left hover:underline min-w-0 flex-1 ${m.seen || m.folder === 'sent' ? '' : 'font-semibold'}`} onClick={() => openWebmail()} title="Im Webmail öffnen">
                      {m.subject}
                    </button>
                    <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{dt(m.date)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Keine E-Mails mit {list.join(', ')} im Postfach.</p>
            )}
          </>
        )}
      </div>
    </SectionCard>
  );
}
