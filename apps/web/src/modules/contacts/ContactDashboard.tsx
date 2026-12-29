import { PAYMENT_TONE } from '../shared/status-tones';
import { regionTimeZone, contactListName, receiptTotals, type Contact, type Instance, type PaymentStatus, type Receipt, type Server } from '@cmx/contracts';
import { OverviewStrip, StripColumn } from '../shared/ModuleOverview';
import { ContactLink } from '../shared/fields';
import { Boxes, CalendarDays, formatMoney, Receipt as ReceiptIcon, Server as ServerIcon, StatusChip, useFormat, type Tone, type LucideIcon } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { openTile, tileHere } from '../../app/tile-filters';
import { listAll } from '../projects/boards';
import { contactEvents } from './contact-events';

const PAY: Record<PaymentStatus, { label: string; tone: Tone }> = {
  not_recorded: { label: 'Nicht erfasst', tone: PAYMENT_TONE.not_recorded },
  open: { label: 'Offen', tone: PAYMENT_TONE.open },
  partial: { label: 'Teilbezahlt', tone: PAYMENT_TONE.partial },
  paid: { label: 'Bezahlt', tone: PAYMENT_TONE.paid },
  overdue: { label: 'Überfällig', tone: PAYMENT_TONE.overdue },
};

interface Data {
  contacts: Contact[];
  receipts: Receipt[];
  servers: Server[];
  instances: Instance[];
}

/** Kontakt-Dashboard über der Kontaktliste – bezogen auf markierte, sonst gefilterte Kontakte (wie Altversion). */
export const CONTACT_DASHBOARD_TILES = [{ key: 'events', label: 'Kontakttermine' }, { key: 'receipts', label: 'Belege' }, { key: 'infra', label: 'Infrastruktur' }];
export function ContactDashboard({ filters, selected, reloadKey, show = () => true, hide }: { filters: Record<string, string>; selected: string[]; reloadKey: unknown; show?: (key: string) => boolean; hide?: (key: string) => void }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const key = JSON.stringify([filters, [...selected].sort(), reloadKey]);
  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    const t = setTimeout(async () => {
      try {
        const contacts = selected.length ? await Promise.all(selected.slice(0, 200).map((id) => api.contacts.get(id))) : await listAll(api.contacts, filters);
        const ids = new Set(contacts.map((c) => c.id));
        const [receipts, servers, instances] = await Promise.all([
          listAll(api.receipts, {}).catch(() => [] as Receipt[]),
          listAll(api.servers, {}).catch(() => [] as Server[]),
          listAll(api.instances, {}).catch(() => [] as Instance[]),
        ]);
        if (!alive) return;
        setData({
          contacts,
          receipts: receipts.filter((r) => r.contactId && ids.has(r.contactId)).sort((a, b) => b.receiptDate.localeCompare(a.receiptDate)),
          servers: servers.filter((s) => s.contactId && ids.has(s.contactId)),
          instances: instances.filter((s) => s.contactId && ids.has(s.contactId)),
        });
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key]);

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: regionTimeZone() });
  const events = data ? contactEvents(data.contacts, today).slice(0, 6) : [];
  const name = (id: string | null) => data?.contacts.find((c) => c.id === id);
  const state = (loading: string, empty: string, n: number) => (error ? <Empty>Derzeit nicht verfügbar: {error}</Empty> : !data ? <Empty>{loading}</Empty> : !n ? <Empty>{empty}</Empty> : null);
  // bezogen auf markierte oder gefilterte Kontakte: genau diese auch in der Liste
  const some = selected.length > 0 || Object.keys(filters).length > 0;
  const ids = (xs: (string | null)[]) => [...new Set(xs)].join('|');
  const ofContacts = (rows: { contactId: string | null }[]) => (some && rows.length ? `contacts:${ids(rows.map((r) => r.contactId))}` : 'known-contact');
  const scopeText = selected.length ? `${selected.length} markierte Kontakte` : Object.keys(filters).length ? 'Gefilterte Kontakte' : 'Alle Kontakte';

  return (
    <OverviewStrip label="Kontakt-Dashboard" testId="contact-dashboard">
      {show('events') ? (
      <Tile tileKey="events" onHide={hide ? () => hide('events') : undefined} title="Kontakttermine" icon={CalendarDays} hint={scopeText} onOpen={tileHere(some && events.length ? `events,ids:${ids(contactEvents(data!.contacts, today).map((e) => e.contactId))}` : 'events')} testId="dash-events">
        {state('Kontakttermine werden geladen …', 'Keine Kontakttermine vorhanden.', events.length) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {events.map((e) => (
              <li key={`${e.contactId}:${e.type}`} className="py-1.5 flex items-center gap-2 text-sm">
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`contacts/${e.contactId}`, 'start'))}>
                  {e.name}
                </button>
                <span className="text-[var(--muted)] shrink-0">
                  {e.type}
                  {e.years > 0 ? ` · ${e.years} J.` : ''}
                </span>
                <span className="ml-auto shrink-0 tabular-nums">{e.date === today ? <StatusChip tone="accent">heute</StatusChip> : fmt.date(e.date)}</span>
              </li>
            ))}
          </ul>
        )}
      </Tile>
      ) : null}
      {show('receipts') ? (
      <Tile tileKey="receipts" onHide={hide ? () => hide('receipts') : undefined} title="Belege" icon={ReceiptIcon} hint={data ? `${data.receipts.length} zugeordnet` : undefined} onOpen={openTile('receipts', ofContacts(data?.receipts ?? []))} testId="dash-receipts">
        {state('Belege werden geladen …', 'Keine zugeordneten Belege vorhanden.', data?.receipts.length ?? 0) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {data!.receipts.slice(0, 6).map((r) => {
              const t = receiptTotals(r);
              return (
                <li key={r.id} className="py-1.5 text-sm">
                  <div className="flex items-center gap-2">
                    <button type="button" data-entry="" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`receipts/${r.id}`, 'business'))}>
                      {r.number || 'Entwurf'} · {r.subject}
                    </button>
                    <span className="ml-auto shrink-0 tabular-nums">{formatMoney(t.gross, r.currency)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <ContactLink id={r.contactId} className="truncate">{contactListName(name(r.contactId) ?? ({} as Contact))}</ContactLink>
                    <span className="ml-auto">{r.dueDate ? `fällig ${fmt.date(r.dueDate)}` : fmt.date(r.receiptDate)}</span>
                    <StatusChip tone={PAY[r.paymentStatus].tone}>{PAY[r.paymentStatus].label}</StatusChip>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Tile>
      ) : null}
      {show('infra') ? (
      <Tile tileKey="infra" onHide={hide ? () => hide('infra') : undefined} title="Infrastruktur" icon={ServerIcon} hint={data ? `${data.servers.length} Server · ${data.instances.length} Instanzen` : undefined} onOpen={data && !data.servers.length && data.instances.length ? openTile('instances', ofContacts(data.instances)) : openTile('servers', ofContacts(data?.servers ?? []))} testId="dash-infra">
        {state('Infrastruktur wird geladen …', 'Keine zugeordnete Infrastruktur vorhanden.', (data?.servers.length ?? 0) + (data?.instances.length ?? 0)) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {[...data!.servers.map((s) => ({ id: s.id, kind: 'Server' as const, name: s.name, sub: s.hostname, contactId: s.contactId, path: `servers/${s.id}` })), ...data!.instances.map((s) => ({ id: s.id, kind: 'Instanz' as const, name: s.name, sub: s.domain, contactId: s.contactId, path: `instances/${s.id}` }))]
              .slice(0, 6)
              .map((x) => (
                <li key={x.id} className="py-1.5 text-sm">
                  <div className="flex items-center gap-2">
                    {x.kind === 'Server' ? <ServerIcon size={14} className="text-[var(--muted)] shrink-0" /> : <Boxes size={14} className="text-[var(--muted)] shrink-0" />}
                    <button type="button" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(x.path, 'server'))}>
                      {x.name}
                    </button>
                    <span className="ml-auto text-xs text-[var(--muted)] shrink-0">{x.kind}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)] pl-[22px]">
                    <span className="truncate">{x.sub}</span>
                    <ContactLink id={x.contactId} className="ml-auto truncate max-w-[50%]">{contactListName(name(x.contactId) ?? ({} as Contact))}</ContactLink>
                  </div>
                </li>
              ))}
          </ul>
        )}
      </Tile>
      ) : null}
    </OverviewStrip>
  );
}

function Tile({ title, icon, hint, testId, onOpen, onHide, tileKey, children }: { title: string; icon?: LucideIcon; hint?: string; testId: string; onOpen?: () => void; onHide?: () => void; tileKey?: string; children: ReactNode }) {
  return (
    // drei Kacheln (Kontakttermine, Belege, Infrastruktur) auf einer Zeile (15.12.2026)
    <StripColumn title={title} icon={icon} hint={hint} testId={testId} onOpen={onOpen} onHide={onHide} tileKey={tileKey}>
      {children}
    </StripColumn>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
