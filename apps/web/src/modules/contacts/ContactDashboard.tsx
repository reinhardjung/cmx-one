import { contactListName, receiptTotals, type Contact, type Instance, type PaymentStatus, type Receipt, type Server } from '@cmx/contracts';
import { Boxes, CalendarDays, formatMoney, Receipt as ReceiptIcon, Server as ServerIcon, StatusChip, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { listAll } from '../projects/boards';

export type ContactEventType = 'Geburtstag' | 'Firmengründung' | 'Kunde seit';
export interface ContactEvent {
  contactId: string;
  name: string;
  type: ContactEventType;
  /** nächstes Datum (YYYY-MM-DD) */
  date: string;
  /** Jahre seit dem ursprünglichen Datum */
  years: number;
}

const valid = (v: string | null | undefined) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
};

/**
 * Altversion „Kontakttermine“: nächste Geburtstage, Firmengründungen und „Kunde seit“-Jahrestage. Ein 29. Februar
 * wiederholt sich nur an einem echten 29. Februar (kein erfundener 28.2./1.3.).
 */
export function contactEvents(contacts: Contact[], today: string): ContactEvent[] {
  const year = Number(today.slice(0, 4));
  const out: ContactEvent[] = [];
  for (const c of contacts) {
    const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
    const fields: [ContactEventType, string | null | undefined][] = [
      ['Geburtstag', c.kind === 'person' ? p?.birthday : null],
      ['Firmengründung', c.foundedOn],
      ['Kunde seit', c.customerSince],
    ];
    for (const [type, raw] of fields) {
      const orig = valid(raw);
      if (!orig) continue;
      const start = Math.max(year, Number(orig.slice(0, 4)));
      for (let y = start; y <= start + 8; y++) {
        const d = `${String(y).padStart(4, '0')}${orig.slice(4)}`;
        if (d < today || !valid(d)) continue;
        out.push({ contactId: c.id, name: contactListName(c), type, date: d, years: y - Number(orig.slice(0, 4)) });
        break;
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'de-CH'));
}

const PAY: Record<PaymentStatus, { label: string; tone: Tone }> = {
  not_recorded: { label: 'Nicht erfasst', tone: 'neutral' },
  open: { label: 'Offen', tone: 'warning' },
  partial: { label: 'Teilbezahlt', tone: 'warning' },
  paid: { label: 'Bezahlt', tone: 'success' },
  overdue: { label: 'Überfällig', tone: 'danger' },
};

interface Data {
  contacts: Contact[];
  receipts: Receipt[];
  servers: Server[];
  instances: Instance[];
}

/** Kontakt-Dashboard über der Kontaktliste – bezogen auf markierte, sonst gefilterte Kontakte (wie Altversion). */
export const CONTACT_DASHBOARD_TILES = [{ key: 'events', label: 'Kontakttermine' }, { key: 'receipts', label: 'Belege' }, { key: 'infra', label: 'Infrastruktur' }];
const COLS = ['', 'md:grid-cols-1', 'md:grid-cols-2', 'md:grid-cols-3'];
export function ContactDashboard({ filters, selected, reloadKey, show = () => true }: { filters: Record<string, string>; selected: string[]; reloadKey: unknown; show?: (key: string) => boolean }) {
  const visibleCount = CONTACT_DASHBOARD_TILES.filter((t) => show(t.key)).length;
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

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
  const events = data ? contactEvents(data.contacts, today).slice(0, 8) : [];
  const name = (id: string | null) => data?.contacts.find((c) => c.id === id);
  const state = (loading: string, empty: string, n: number) => (error ? <Empty>Derzeit nicht verfügbar: {error}</Empty> : !data ? <Empty>{loading}</Empty> : !n ? <Empty>{empty}</Empty> : null);
  const scopeText = selected.length ? `${selected.length} markierte Kontakte` : Object.keys(filters).length ? 'Gefilterte Kontakte' : 'Alle Kontakte';

  return (
    <section className={`grid gap-4 mb-4 ${COLS[visibleCount]}`} aria-label="Kontakt-Dashboard" data-testid="contact-dashboard">
      {show('events') ? (
      <Tile title="Kontakttermine" icon={CalendarDays} hint={scopeText} testId="dash-events">
        {state('Kontakttermine werden geladen …', 'Keine Kontakttermine vorhanden.', events.length) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {events.map((e) => (
              <li key={`${e.contactId}:${e.type}`} className="py-1.5 flex items-center gap-2 text-sm">
                <button type="button" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`contacts/${e.contactId}`, 'start'))}>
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
      <Tile title="Belege" icon={ReceiptIcon} hint={data ? `${data.receipts.length} zugeordnet` : undefined} testId="dash-receipts">
        {state('Belege werden geladen …', 'Keine zugeordneten Belege vorhanden.', data?.receipts.length ?? 0) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {data!.receipts.slice(0, 6).map((r) => {
              const t = receiptTotals(r);
              return (
                <li key={r.id} className="py-1.5 text-sm">
                  <div className="flex items-center gap-2">
                    <button type="button" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`receipts/${r.id}`, 'business'))}>
                      {r.number || 'Entwurf'} · {r.subject}
                    </button>
                    <span className="ml-auto shrink-0 tabular-nums">{formatMoney(t.gross, r.currency)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                    <span className="truncate">{contactListName(name(r.contactId) ?? ({} as Contact))}</span>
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
      <Tile title="Infrastruktur" icon={ServerIcon} hint={data ? `${data.servers.length} Server · ${data.instances.length} Instanzen` : undefined} testId="dash-infra">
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
                    <span className="ml-auto truncate max-w-[50%]">{contactListName(name(x.contactId) ?? ({} as Contact))}</span>
                  </div>
                </li>
              ))}
          </ul>
        )}
      </Tile>
      ) : null}
    </section>
  );
}

function Tile({ title, icon: Icon, hint, testId, children }: { title: string; icon: typeof CalendarDays; hint?: string; testId: string; children: ReactNode }) {
  return (
    <div className="cmx-card p-4 min-w-0" data-testid={testId}>
      <div className="flex items-center gap-2 mb-2">
        <span className="size-8 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)]" aria-hidden>
          <Icon size={16} />
        </span>
        <h2 className="font-semibold">{title}</h2>
        {hint ? <span className="ml-auto text-xs text-[var(--muted)]">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
