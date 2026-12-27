/**
 * Newsletter (Listmonk, 16.12.2026, Regel 60): Seite in Business (Kennzahlen, Listen, letzte Kampagnen; kein Knopf „Listmonk öffnen“, 21.12.2026)
 * und Karte „Newsletter“ am Kontakt (Listen zuordnen). Einwilligung, Abmeldung und Versand bleiben in Listmonk.
 */
import { listmonkLink, NEWSLETTER_SUBSCRIPTION_TEXT, type NewsletterContact, type NewsletterSubscriptionStatus } from '@cmx/contracts';
import { Checkbox, ErrorState, ForbiddenState, List, LoadingState, TileCard, Newspaper, PageHeader, SectionCard, SimulatedBadge, StatusChip, notify, useFormat } from '@cmx/core';
import { useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { OverviewLockButton } from '../../app/dashboard-config';
import { SendersLink } from '../shared/Mailbox';
import { KpiTiles } from '../shared/ModuleOverview';

const TONE: Record<NewsletterSubscriptionStatus, 'success' | 'warning' | 'neutral'> = { confirmed: 'success', unconfirmed: 'warning', unsubscribed: 'neutral' };
const CAMPAIGN_TEXT: Record<string, string> = { draft: 'Entwurf', scheduled: 'Geplant', running: 'Läuft', paused: 'Pausiert', cancelled: 'Abgebrochen', finished: 'Versendet' };

/** Zeile einer Karte: öffnet ihre Seite in Listmonk im neuen Tab; ohne Adresse nur Text */
function Row({ url, className = '', children }: { url: string; className?: string; children: ReactNode }) {
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`${className} py-2 hover:bg-[var(--default)]`}>
      {children}
    </a>
  ) : (
    <div className={`${className} py-2`}>{children}</div>
  );
}

export function NewsletterPage() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value: o, status, error, reload } = useLoad(() => api.newsletter.overview(), [api]);
  if (!can('settings.manage')) return <ForbiddenState what="den Newsletter (nur Administration)" />;
  // Kacheln und Zeilen öffnen genau ihre Seite in Listmonk (Regeln 60 und 132), im neuen Tab wie das Symbol der Fusszeile
  const link = (path: string) => listmonkLink(o?.url ?? '', path);
  const open = (path: string) => (o?.url ? () => void window.open(link(path), '_blank', 'noopener,noreferrer') : undefined);
  const last = o?.campaigns.find((c) => c.status === 'finished');
  return (
    <div data-testid="page-newsletter">
      <PageHeader
        title="Newsletter"
        subtitle="Listmonk · Listen, Einwilligungen und Kampagnen. Kontakte ordnest Du am Kontakt den Listen zu."
        badge={o?.simulated ? <SimulatedBadge /> : undefined}
        actions={<OverviewLockButton />}
      />
      {status === 'loading' ? <LoadingState rows={3} /> : null}
      {status === 'error' ? <ErrorState title="Listmonk nicht erreichbar" message={errorMessage(error)} onRetry={reload} /> : null}
      {o && !o.configured && !o.simulated ? (
        <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]" data-testid="newsletter-not-connected">
          Listmonk ist nicht angebunden. Die Installation richtet es mit dem Dienst „newsletter“ ein (services/setup.sh).
        </p>
      ) : null}
      {o?.sending === false ? (
        <p role="status" className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm" data-testid="newsletter-off">
          Der Versand ist ausgeschaltet: Der Newsletter braucht ein eigenes Konto bei Amazon SES, über deinen Mailserver geht er nie. <SendersLink>Wähle es in den Einstellungen unter „E-Mail-Absender“.</SendersLink>
        </p>
      ) : null}
      {o && (o.configured || o.simulated) ? (
        <>
          <KpiTiles
            scope="newsletter-page"
            label="Newsletter"
            testId="newsletter-kpis"
            items={[
              { key: 'subscribers', label: 'Abonnenten', value: o.subscribers, hint: 'in Listmonk', onPress: open('subscribers') },
              { key: 'lists', label: 'Listen', value: o.lists.length, hint: o.lists.map((l) => l.name).slice(0, 3).join(', ') || '—', onPress: open('lists') },
              { key: 'last', label: 'Letzte Kampagne', value: last?.name ?? 'keine', hint: last ? `${last.sent} versendet · ${last.views} geöffnet · ${last.clicks} Klicks` : '—', onPress: open(last ? `campaigns/${last.id}` : 'campaigns') },
              // Listmonk 6.2 filtert nach Abmeldung nur innerhalb einer Liste, darum alle Abonnenten
              { key: 'unsub', label: 'Abgemeldet', value: o.unsubscribed, hint: o.blocklisted ? `${o.blocklisted} gesperrt` : 'Abmeldungen aus Listen', onPress: open('subscribers') },
            ]}
          />
          <div className="grid gap-4 lg:grid-cols-2">
            <TileCard title="Listen" icon={List} testId="newsletter-lists" onOpen={open('lists')}>
              {o.lists.length ? (
                <ul className="divide-y divide-[var(--separator)] text-sm">
                  {o.lists.map((l) => (
                    <li key={l.id}>
                      <Row url={link(`subscribers/lists/${l.id}`)} className="flex items-center gap-2">
                        <span className="font-medium">{l.name}</span>
                        <span className="text-xs text-[var(--muted)]">{l.optin === 'double' ? 'Double-Opt-in' : 'Single-Opt-in'} · {l.type === 'public' ? 'öffentlich' : 'privat'}</span>
                        <span className="ml-auto tabular-nums">{l.subscriberCount}</span>
                      </Row>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">Noch keine Listen. Listen legst Du in Listmonk an.</p>
              )}
            </TileCard>
            <TileCard title="Letzte Kampagnen" testId="newsletter-campaigns" onOpen={open('campaigns')}>
              {o.campaigns.length ? (
                <ul className="divide-y divide-[var(--separator)] text-sm">
                  {o.campaigns.map((c) => (
                    <li key={c.id}>
                      <Row url={link(`campaigns/${c.id}`)} className="block">
                        <div className="flex items-center gap-2">
                          <span className="font-medium truncate">{c.name}</span>
                          <StatusChip tone={c.status === 'finished' ? 'success' : c.status === 'running' ? 'accent' : 'neutral'}>{CAMPAIGN_TEXT[c.status] ?? c.status}</StatusChip>
                        </div>
                        <div className="text-xs text-[var(--muted)]">
                          {c.at ? `${fmt.dateTime(c.at)} · ` : ''}
                          {c.sent} versendet · {c.views} geöffnet · {c.clicks} Klicks
                        </div>
                      </Row>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--muted)]">Noch keine Kampagnen.</p>
              )}
            </TileCard>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Karte am Kontakt: Listen an- und abwählen (sofort gespeichert); Abmeldungen aus Listmonk gesperrt */
const HISTORY_TEXT = { view: 'geöffnet', click: 'Link geklickt', bounce: 'nicht zustellbar' } as const;

export function NewsletterCard({ contactId, ro }: { contactId: string; ro: boolean }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, setValue, status } = useLoad<NewsletterContact>(() => api.newsletter.contact(contactId), [api, contactId]);
  const [busy, setBusy] = useState(false);
  if (status !== 'ready' || !value || (!value.configured && !value.simulated)) return null;
  const subOf = (id: number) => value.lists.find((l) => l.id === id);
  const active = value.lists.filter((l) => l.status !== 'unsubscribed').map((l) => l.id);
  const blocked = value.status === 'blocklisted';
  const toggle = async (id: number, on: boolean) => {
    setBusy(true);
    try {
      setValue(await api.newsletter.setContact(contactId, { listIds: on ? [...active, id] : active.filter((x) => x !== id) }));
      notify.success(on ? 'Für den Newsletter angemeldet' : 'Vom Newsletter entfernt', on ? 'Listmonk schickt bei Double-Opt-in eine Bestätigungsmail.' : undefined);
    } catch (e) {
      notify.error('Newsletter nicht geändert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard title="Newsletter" icon={Newspaper}>
      <div data-testid="contact-newsletter">
        {!value.email ? (
          <p className="text-sm text-[var(--muted)]">Für den Newsletter braucht der Kontakt eine E-Mail-Adresse.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-[var(--muted)]">
              {value.email}
              {blocked ? ' · in Listmonk gesperrt' : ''}
              {value.simulated ? ' · Testdaten' : ''}
            </p>
            {value.available.length ? (
              <ul className="space-y-1.5">
                {value.available.map((l) => {
                  const s = subOf(l.id);
                  const unsub = s?.status === 'unsubscribed';
                  return (
                    <li key={l.id} className="flex items-center gap-2" data-testid={`newsletter-list-${l.id}`}>
                      <Checkbox label={l.name} checked={!!s && !unsub} onChange={(v) => void toggle(l.id, v)} isDisabled={ro || busy || unsub || (blocked && !s)} />
                      {s ? (
                        <span className="ml-auto">
                          <StatusChip tone={TONE[s.status]}>{NEWSLETTER_SUBSCRIPTION_TEXT[s.status]}</StatusChip>
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Noch keine Listen in Listmonk.</p>
            )}
            {value.lists.some((l) => l.status === 'unsubscribed') ? <p className="mt-2 text-xs text-[var(--muted)]">Abgemeldete Listen lassen sich nur durch die Person selbst wieder abonnieren.</p> : null}
            {value.history.length ? (
              <div className="mt-3 border-t border-[var(--separator)] pt-2" data-testid="newsletter-history">
                <p className="text-xs font-medium mb-1">Verlauf</p>
                <ul className="space-y-1 text-xs">
                  {value.history.slice(0, 10).map((h, i) => (
                    <li key={`${h.at}-${i}`} className="flex gap-2 min-w-0">
                      <span className="text-[var(--muted)] whitespace-nowrap">{fmt.dateTime(h.at)}</span>
                      <span className="truncate" title={h.detail || undefined}>
                        {HISTORY_TEXT[h.kind]} · {h.campaign || 'Kampagne'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </SectionCard>
  );
}
