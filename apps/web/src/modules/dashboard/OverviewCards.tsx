import { contactListName, favoriteLinkIssue, receiptTotals, type Contact, type FavoriteLink, type Receipt, type Task, type TileSize, type UnreadMailbox } from '@cmx/contracts';
import { X, Button, CalendarDays, Clock, ExternalLink, formatMoney, IconButton, Link as LinkIcon, Mail, notify, Plus, Receipt as ReceiptIcon, RefreshCw, todayIso, Trash2, Users, useFormat, Wallet, type LucideIcon } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { contactEvents } from '../contacts/ContactDashboard';
import { listAll } from '../projects/boards';
import { receiptOverview } from '../receipts/ReceiptDashboard';
import type { TileKey } from './tiles';

/** Einträge je Kachelgrösse – höchstens 6 in jeder Listen-Kachel (einheitlich, 15.12.2026). */
export const LIMIT: Record<TileSize, number> = { small: 3, medium: 6, large: 6 };
const SIZE_LABEL: Record<TileSize, string> = { small: 'klein', medium: 'mittel', large: 'gross' };
/**
 * Breite je Kachelgrösse im gemeinsamen Raster (6 Spalten ab md, 12 ab xl):
 * klein = ein Viertel, mittel = ein Drittel, gross = ganze Breite. Auf dem Handy immer ganze Breite.
 */
const SPAN: Record<TileSize, string> = { small: 'md:col-span-2 xl:col-span-3', medium: 'md:col-span-3 xl:col-span-4', large: 'md:col-span-6 xl:col-span-12' };

/** Nächste Termine: offene Aufgaben mit Fälligkeit ab heute, Meilensteine hervorgehoben. */
export function upcomingTasks(tasks: Task[], today: string): Task[] {
  return tasks
    .filter((t) => !t.deletedAt && !t.archived && t.status !== 'done' && t.dueDate && t.dueDate >= today)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.title.localeCompare(b.title, 'de-CH'));
}

/** Aktuelle Kontakte: zuletzt geändert zuerst, ohne Archiv. */
export const recentContacts = (contacts: Contact[]) => contacts.filter((c) => !c.archived && !c.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

type Data = { contacts: Contact[]; receipts: Receipt[]; tasks: Task[] };

export function OverviewCards({ visible, onRemove, lead }: { visible: Set<TileKey>; onRemove: (k: TileKey) => void; lead?: LeadCard[] }) {
  const { api, prefs, updatePrefs } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const want = {
    contacts: can('contacts.read') && (visible.has('anniversaries') || visible.has('recentContacts')),
    receipts: can('receipts.read') && (visible.has('recentReceipts') || visible.has('unpaidInvoices')),
    tasks: can('tasks.read') && visible.has('appointments'),
  };
  useEffect(() => {
    let alive = true;
    Promise.all([want.contacts ? listAll(api.contacts, {}) : [], want.receipts ? listAll(api.receipts, {}) : [], want.tasks ? listAll(api.tasks, {}) : []]).then(
      ([contacts, receipts, tasks]) => alive && setData({ contacts, receipts, tasks }),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, want.contacts, want.receipts, want.tasks]);

  const size = (k: TileKey): TileSize => prefs.tileSizes?.[k] ?? 'medium';
  const setSize = (k: TileKey, s: TileSize) => void updatePrefs({ tileSizes: { ...(prefs.tileSizes ?? {}), [k]: s } });
  const today = todayIso();
  const cname = (id: string | null) => {
    const c = id ? data?.contacts.find((x) => x.id === id) : undefined;
    return c ? contactListName(c) : '';
  };
  const body = (k: TileKey, empty: string, rows: ReactNode[]) =>
    error ? <Empty>Derzeit nicht verfügbar: {error}</Empty> : !data ? <Empty>Wird geladen …</Empty> : !rows.length ? <Empty>{empty}</Empty> : <ul className="divide-y divide-[var(--separator)]">{rows.slice(0, LIMIT[size(k)])}</ul>;
  const card = (k: TileKey, title: string, icon: LucideIcon, children: ReactNode, hint?: string) =>
    visible.has(k) ? (
      <Card key={k} tileKey={k} title={title} icon={icon} hint={hint} size={size(k)} onSize={(s) => setSize(k, s)} onRemove={() => onRemove(k)}>
        {children}
      </Card>
    ) : null;
  const ov = data ? receiptOverview(data.receipts) : null;
  const events = data ? contactEvents(data.contacts, today) : [];

  return (
    <div className="grid gap-4 mt-4 grid-cols-1 md:grid-cols-6 xl:grid-cols-12 grid-flow-row-dense" data-testid="overview-cards">
      {(lead ?? [])
        .filter((l) => visible.has(l.key))
        .map((l) => (
          <Card key={l.key} tileKey={l.key} title={l.title} icon={l.icon} hint={l.hint} size={size(l.key)} onSize={(s) => setSize(l.key, s)} onRemove={() => onRemove(l.key)}>
            {l.render(size(l.key))}
          </Card>
        ))}
      {card(
        'appointments',
        'Nächste Termine',
        CalendarDays,
        body(
          'appointments',
          'Keine anstehenden Termine.',
          (data ? upcomingTasks(data.tasks, today) : []).map((t) => (
            <Row key={t.id} onOpen={() => navigate(href(`tasks/${t.id}`, 'projects'))} title={t.title} detail={t.isMilestone ? 'Meilenstein' : 'Aufgabe'} right={fmt.date(t.dueDate)} />
          )),
        ),
        'Fällige Aufgaben und Meilensteine',
      )}
      {card(
        'anniversaries',
        'Jahrestage',
        Clock,
        body(
          'anniversaries',
          'Keine Jahrestage in den nächsten Wochen.',
          events.map((e) => <Row key={`${e.contactId}-${e.type}`} onOpen={() => navigate(href(`contacts/${e.contactId}`, 'start'))} title={e.name} detail={e.type} right={e.date === today ? 'heute' : fmt.date(e.date)} />),
        ),
      )}
      {card(
        'recentContacts',
        'Aktuelle Kontakte',
        Users,
        body(
          'recentContacts',
          'Noch keine Kontakte.',
          (data ? recentContacts(data.contacts) : []).map((c) => <Row key={c.id} onOpen={() => navigate(href(`contacts/${c.id}`, 'start'))} title={contactListName(c)} detail={c.kind === 'organization' ? 'Organisation' : 'Person'} right={fmt.date(c.updatedAt.slice(0, 10))} />),
        ),
      )}
      {visible.has('unreadMail') ? (
        <Card tileKey="unreadMail" title="Neue E-Mails" icon={Mail} size={size('unreadMail')} onSize={(sz) => setSize('unreadMail', sz)} onRemove={() => onRemove('unreadMail')}>
          <UnreadMail limit={LIMIT[size('unreadMail')]} />
        </Card>
      ) : null}
      {visible.has('favoriteLinks') ? (
        <Card tileKey="favoriteLinks" title="Lieblinks" icon={LinkIcon} size={size('favoriteLinks')} onSize={(s) => setSize('favoriteLinks', s)} onRemove={() => onRemove('favoriteLinks')}>
          <FavoriteLinks links={prefs.favoriteLinks ?? []} limit={LIMIT[size('favoriteLinks')] * 2} onChange={(favoriteLinks) => updatePrefs({ favoriteLinks })} />
        </Card>
      ) : null}
      {card(
        'recentReceipts',
        'Letzte Belege',
        ReceiptIcon,
        body(
          'recentReceipts',
          'Noch keine Belege.',
          (ov?.recent ?? []).map((r) => <Row key={r.id} onOpen={() => navigate(href(`receipts/${r.id}`, 'business'))} title={r.subject || r.number} detail={[r.number, cname(r.contactId)].filter(Boolean).join(' · ')} right={formatMoney(receiptTotals(r).gross, r.currency)} />),
        ),
      )}
      {card(
        'unpaidInvoices',
        'Offene Rechnungen',
        Wallet,
        body(
          'unpaidInvoices',
          'Keine offenen Rechnungen.',
          (ov?.unpaid ?? []).map((r) => <Row key={r.id} onOpen={() => navigate(href(`receipts/${r.id}`, 'business'))} title={r.number || r.subject} detail={[cname(r.contactId), r.dueDate ? `fällig ${fmt.date(r.dueDate)}` : ''].filter(Boolean).join(' · ')} right={formatMoney(receiptTotals(r).open, r.currency)} danger={r.paymentStatus === 'overdue'} />),
        ),
      )}
    </div>
  );
}

/** Kachel aus dem Dashboard (Serverstatus, Projekte, Dateien) im selben Kachelrahmen */
export interface LeadCard {
  key: TileKey;
  title: string;
  icon: LucideIcon;
  hint?: string;
  render: (size: TileSize) => ReactNode;
}

function Card({ tileKey, title, hint, size, onSize, onRemove, children }: { tileKey: TileKey; title: string; icon?: LucideIcon; hint?: string; size: TileSize; onSize: (s: TileSize) => void; onRemove: () => void; children: ReactNode }) {
  // Originalstil (Dashboard-Panel): Titel ohne Symbol, × oben rechts; Grössenwahl der Altversion (Portal) bleibt erhalten
  return (
    <section className={`cmx-card relative p-5 min-w-0 ${SPAN[size]}`} data-testid={`tile-${tileKey}`} data-size={size} aria-label={title}>
      <header className="flex items-start gap-2 mb-3 pr-8">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.02em] truncate">{title}</h2>
          {hint ? <p className="mt-1 text-xs text-[var(--muted)]">{hint}</p> : null}
        </div>
        <select className="text-xs bg-transparent text-[var(--muted)] rounded-md border border-[var(--border)] px-1.5 py-0.5" aria-label={`Kachelgrösse ${title}`} value={size} onChange={(e) => onSize(e.target.value as TileSize)} data-testid="tile-size">
          {(Object.keys(SIZE_LABEL) as TileSize[]).map((s) => (
            <option key={s} value={s}>
              {SIZE_LABEL[s]}
            </option>
          ))}
        </select>
      </header>
      <button type="button" onClick={onRemove} aria-label={`Kachel ${title} ausblenden`} title="Kachel ausblenden" className="absolute top-1.5 right-1.5 size-7 rounded-full border border-[var(--border)] bg-[var(--surface)] grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)]">
        <X size={14} aria-hidden />
      </button>
      {children}
    </section>
  );
}

export function Row({ title, detail, right, onOpen, danger }: { title: string; detail?: string; right?: string; onOpen: () => void; danger?: boolean }) {
  return (
    <li className="py-1.5 flex items-center gap-2 text-sm min-w-0">
      <button type="button" className="font-medium truncate text-left hover:underline min-w-0 shrink-0 max-w-[60%]" onClick={onOpen}>
        {title}
      </button>
      {detail ? <span className={`text-xs truncate min-w-0 ${danger ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>{detail}</span> : null}
      {right ? <span className="ml-auto tabular-nums shrink-0 text-[var(--muted)]">{right}</span> : null}
    </li>
  );
}

/** Altversion „Lieblinks“: Bezeichnung + Link, persönlich, in eigener Reihenfolge; nur http(s). */
function FavoriteLinks({ links, limit, onChange }: { links: FavoriteLink[]; limit: number; onChange: (l: FavoriteLink[]) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('https://');
  const issue = favoriteLinkIssue({ title, url });
  const save = async (next: FavoriteLink[], ok: string) => {
    try {
      await onChange(next);
      notify.success(ok);
      return true;
    } catch (e) {
      notify.error('Lieblinks nicht gespeichert', errorMessage(e));
      return false;
    }
  };
  return (
    <div data-testid="favorite-links">
      {links.length ? (
        <ul className="divide-y divide-[var(--separator)]">
          {links.slice(0, limit).map((l) => (
            <li key={l.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="favorite-link">
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-medium truncate hover:underline">
                {l.title}
              </a>
              <span className="text-xs text-[var(--muted)] truncate">{l.url.replace(/^https?:\/\//, '')}</span>
              <span className="ml-auto" />
              <IconButton icon={Trash2} size="sm" variant="ghost" label={`${l.title} entfernen`} onPress={() => void save(links.filter((x) => x.id !== l.id), 'Lieblink entfernt')} tooltip={false} />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Noch keine Lieblinks gespeichert.</Empty>
      )}
      {adding ? (
        <form
          className="mt-2 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (issue) return;
            void save([...links, { id: crypto.randomUUID(), title: title.trim(), url }], 'Lieblink gespeichert').then((ok) => {
              if (!ok) return;
              setAdding(false);
              setTitle('');
              setUrl('https://');
            });
          }}
        >
          <input className="cmx-field h-9 min-h-9" placeholder="Bezeichnung" aria-label="Bezeichnung" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} data-testid="favorite-title" autoFocus />
          <input className="cmx-field h-9 min-h-9" placeholder="https://…" aria-label="Link" value={url} onChange={(e) => setUrl(e.target.value)} type="url" data-testid="favorite-url" />
          {title && issue ? <p className="text-xs text-[var(--danger)]">{issue}</p> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" onPress={() => setAdding(false)}>
              Abbrechen
            </Button>
            <Button size="sm" variant="primary" type="submit" isDisabled={!!issue} data-testid="favorite-save">
              Speichern
            </Button>
          </div>
        </form>
      ) : (
        <Button size="sm" variant="ghost" icon={Plus} className="mt-2" onPress={() => setAdding(true)} data-testid="favorite-add">
          Link hinzufügen
        </Button>
      )}
    </div>
  );
}

const UNREAD_REFRESH_MS = 2 * 60_000;

/** Altversion Portal „Neue E-Mails“: ungelesene Nachrichten des persönlichen Postfachs (nur lesend). */
function UnreadMail({ limit }: { limit: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [box, setBox] = useState<UnreadMailbox | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = (refresh = false) =>
    api.mailbox.unread(refresh).then(
      (v) => (setBox(v), setError('')),
      (e) => setError(errorMessage(e)),
    );
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), UNREAD_REFRESH_MS);
    const changed = () => void load(true);
    window.addEventListener('cmx:mailbox-changed', changed);
    return () => {
      clearInterval(t);
      window.removeEventListener('cmx:mailbox-changed', changed);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  const when = (d: string | null) => {
    if (!d) return '';
    const t = new Date(d);
    if (t.toDateString() === new Date().toDateString()) return t.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
    return fmt.date(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
  };
  if (error) return <Empty>Derzeit nicht verfügbar: {error}</Empty>;
  if (!box) return <Empty>Ungelesene E-Mails werden geladen …</Empty>;
  if (!box.configured)
    return (
      <div data-testid="unread-mail">
        <Empty>Noch kein Postfach verbunden.</Empty>
        <Button size="sm" variant="ghost" onPress={() => window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: 'mailbox' }))} data-testid="unread-setup">
          Postfach einrichten
        </Button>
      </div>
    );
  return (
    <div data-testid="unread-mail">
      <div className="flex items-center gap-2 text-xs text-[var(--muted)] mb-1">
        <span data-testid="unread-count">{box.unread === 0 ? 'Keine ungelesenen E-Mails' : box.unread === 1 ? '1 ungelesene E-Mail' : `${box.unread} ungelesene E-Mails`}</span>
        <span className="ml-auto" />
        {box.webmailUrl ? (
          <a href={box.webmailUrl} target="cmx-webmail" rel="noopener" className="inline-flex items-center gap-1 text-[var(--accent)]" data-testid="unread-webmail">
            Postfach öffnen <ExternalLink size={12} aria-hidden />
          </a>
        ) : null}
        <IconButton
          icon={RefreshCw}
          size="sm"
          label="Jetzt prüfen"
          isDisabled={busy}
          onPress={async () => {
            setBusy(true);
            await load(true);
            setBusy(false);
          }}
          tooltip={false}
        />
      </div>
      {box.error ? <p className="text-sm text-[var(--danger)] py-1">{box.error}</p> : null}
      {box.items.length ? (
        <ul className="divide-y divide-[var(--separator)]">
          {box.items.slice(0, limit).map((m) => (
            <li key={m.uid} className="py-1.5 flex items-center gap-2 text-sm min-w-0" data-testid="unread-item">
              <span className="font-medium truncate shrink-0 max-w-[40%]" title={m.fromAddress}>
                {m.fromName || m.fromAddress}
              </span>
              <span className="text-[var(--muted)] truncate min-w-0">{m.subject}</span>
              <span className="ml-auto tabular-nums shrink-0 text-xs text-[var(--muted)]">{when(m.date)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
