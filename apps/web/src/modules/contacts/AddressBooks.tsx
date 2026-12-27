import {
  ADDRESS_BOOK_KIND_HINT,
  ADDRESS_BOOK_KIND_TEXT,
  CONTACT_SYNC_TEXT,
  SYNC_CONFLICT_TEXT,
  SYNC_RESOLUTION_TEXT,
  SYNC_RUN_TEXT,
  type AddressBook,
  type Contact,
  type ContactSyncInfo,
  type SyncCardSummary,
  type SyncResolution,
} from '@cmx/contracts';
import {
  AlertTriangle,
  BookUser,
  Button,
  ConfirmDialog,
  IconButton,
  notify,
  Pencil,
  Plus,
  RefreshCw,
  SectionCard,
  SelectField,
  StatusChip,
  Trash2,
  useFormat,
  type Tone,
} from '@cmx/core';
import { useCallback, useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { originParam } from '../shared/backTo';

/**
 * 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart (CardDAV).
 * Das Adressbuch bestimmt, wer einen Kontakt sieht; der Abgleich überträgt nur gemeinsame Standardkontaktdaten.
 * Konflikte werden nie still aufgelöst – entschieden wird im Kontakt.
 */
/* ------------------------------------------------------------------------------- gemeinsamer Zwischenspeicher */
let cache: Promise<AddressBook[]> | null = null;
const listeners = new Set<() => void>();
export function invalidateAddressBooks() {
  cache = null;
  for (const l of listeners) l();
}

export function useAddressBooks(): { books: AddressBook[] | null; reload: () => void } {
  const { api } = useApp();
  const [books, setBooks] = useState<AddressBook[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  useEffect(() => {
    let live = true;
    cache ??= api.addressBooks.list();
    cache.then(
      (b) => live && setBooks(b),
      () => {
        cache = null;
        if (live) setBooks([]);
      },
    );
    return () => {
      live = false;
    };
  }, [api, tick]);
  return { books, reload: invalidateAddressBooks };
}

export const bookLabel = (b: Pick<AddressBook, 'name' | 'kind'>) => `${b.name} (${ADDRESS_BOOK_KIND_TEXT[b.kind]})`;

export const SYNC_TONE: Record<ContactSyncInfo['state'], Tone> = { synced: 'success', pending: 'neutral', conflict: 'warning', failed: 'danger' };
export const RUN_TONE: Record<string, Tone> = { never: 'neutral', running: 'accent', ok: 'success', error: 'danger' };

/* ------------------------------------------------------------------------------- Kontakt: Adressbuch-Kachel */
export function AddressBookCard({ value, onChange, disabled, sync, error }: { value: string; onChange: (id: string) => void; disabled?: boolean; sync?: ContactSyncInfo | null; error?: string }) {
  const { books } = useAddressBooks();
  const fmt = useFormat();
  const current = books?.find((b) => b.id === value);
  const options = (books ?? []).map((b) => ({ value: b.id, label: bookLabel(b) }));
  // Buch eines Kontakts bleibt anzeigbar, auch bevor die Liste geladen ist
  if (value && !options.some((o) => o.value === value)) options.push({ value, label: 'Adressbuch' });
  return (
    <SectionCard title="Adressbuch" icon={BookUser}>
      <SelectField searchable label={undefined} aria-label="Adressbuch" required value={value} onChange={(v) => v && onChange(v)} options={options} isDisabled={disabled} error={error} data-testid="field-address-book" />
      {current ? <p className="mt-2 text-xs text-[var(--muted)]">{ADDRESS_BOOK_KIND_HINT[current.kind]}</p> : null}
      {sync ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-testid="contact-sync-state">
          <span className="text-[var(--muted)]">Stalwart:</span>
          <StatusChip tone={SYNC_TONE[sync.state]}>{CONTACT_SYNC_TEXT[sync.state]}</StatusChip>
          {sync.syncedAt ? <span className="text-xs text-[var(--muted)]">zuletzt {fmt.dateTime(sync.syncedAt)}</span> : null}
          {sync.error ? <p className="basis-full text-xs text-[var(--danger)]">{sync.error}</p> : null}
        </div>
      ) : null}
    </SectionCard>
  );
}

/* ------------------------------------------------------------------------------- Kontakt: Konfliktentscheid */
function Summary({ title, s, testId }: { title: string; s: SyncCardSummary | null; testId: string }) {
  const row = (label: string, v: string | string[]) => {
    const list = Array.isArray(v) ? v : v ? [v] : [];
    return (
      <div className="grid grid-cols-[6.5rem_1fr] gap-2">
        <dt className="text-[var(--muted)]">{label}</dt>
        <dd className="min-w-0 break-words">{list.length ? list.join(', ') : '–'}</dd>
      </div>
    );
  };
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 min-w-0" data-testid={testId}>
      <h4 className="font-semibold mb-2">{title}</h4>
      {s ? (
        <dl className="space-y-1 text-sm">
          {row('Name', s.name)}
          {s.organization ? row('Organisation', s.organization) : null}
          {row('E-Mail', s.emails)}
          {row('Telefon', s.phones)}
          {row('Adresse', s.addresses)}
        </dl>
      ) : (
        <p className="text-sm text-[var(--muted)]">Gelöscht</p>
      )}
    </div>
  );
}

export function SyncConflictBanner({ contact, onResolved }: { contact: Contact; onResolved: (c: Contact | null) => void }) {
  const { api } = useApp();
  const can = useCan();
  const [busy, setBusy] = useState<SyncResolution | null>(null);
  const c = contact.sync?.conflict;
  if (!c) return null;
  const decide = async (r: SyncResolution) => {
    setBusy(r);
    try {
      const out = await api.addressBooks.resolveConflict(contact.id, r);
      notify.success('Konflikt entschieden', SYNC_RESOLUTION_TEXT[c.kind][r]);
      invalidateAddressBooks();
      onResolved(out);
    } catch (e) {
      notify.error('Entscheid nicht übernommen', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section role="alert" className="mb-4 rounded-xl border border-[var(--warning)] bg-[var(--warning-soft)] p-4 text-sm" data-testid="sync-conflict">
      <div className="flex items-start gap-2 mb-3">
        <AlertTriangle size={18} className="text-[var(--warning)] shrink-0 mt-0.5" aria-hidden />
        <div>
          <p className="font-semibold">Abgleichkonflikt mit Stalwart ({contact.sync?.bookName})</p>
          <p>{SYNC_CONFLICT_TEXT[c.kind]} Bis zu deinem Entscheid überträgt der Abgleich diesen Kontakt in keine Richtung.</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 mb-3">
        <Summary title="In CMX" s={c.local} testId="sync-conflict-local" />
        <Summary title="In Stalwart" s={c.remote} testId="sync-conflict-remote" />
      </div>
      {can('contacts.write') ? (
        <div className="flex flex-wrap gap-2 justify-end">
          <Button size="sm" onPress={() => void decide('remote')} isPending={busy === 'remote'} isDisabled={!!busy} data-testid="sync-take-remote">
            {SYNC_RESOLUTION_TEXT[c.kind].remote}
          </Button>
          <Button size="sm" variant="primary" onPress={() => void decide('local')} isPending={busy === 'local'} isDisabled={!!busy} data-testid="sync-keep-local">
            {SYNC_RESOLUTION_TEXT[c.kind].local}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------------------- Kontaktliste: Buchauswahl */
export function AddressBookFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { books } = useAddressBooks();
  // Liste geöffnet: aktuelle Anzahl je Buch
  useEffect(() => invalidateAddressBooks(), []);
  if (!books || books.length < 1) return null;
  return (
    <SelectField
      searchable
      label="Adressbuch"
      value={value || 'all'}
      onChange={(v) => onChange(!v || v === 'all' ? '' : v)}
      allowEmpty={false}
      options={[{ value: 'all', label: 'Alle Adressbücher' }, ...books.map((b) => ({ value: b.id, label: `${bookLabel(b)} · ${b.contactCount}` }))]}
      className="w-full sm:w-64"
      data-testid="address-book-filter"
    />
  );
}

/* ------------------------------------------------------------------------------- Einstellungen → Adressbücher */
/** `onLeave` schliesst die Einstellungen, bevor die Editor-Seite öffnet (Regel 111). */
export function AddressBooksPanel({ onLeave }: { onLeave: () => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { books } = useAddressBooks();
  const mod = useRoute().params.get('module') ?? 'start';
  const open = (id: string) => (onLeave(), navigate(href(`address-books/${id}`, mod, originParam())));
  const [removing, setRemoving] = useState<AddressBook | null>(null);
  const [busy, setBusy] = useState('');
  const run = async (b: AddressBook, what: 'test' | 'run') => {
    setBusy(`${what}:${b.id}`);
    try {
      if (what === 'test') {
        const r = await api.addressBooks.testSync(b.id);
        (r.ok ? notify.success : notify.error)(r.ok ? 'Verbindung in Ordnung' : 'Verbindung fehlgeschlagen', r.message);
      } else {
        const r = await api.addressBooks.runSync(b.id);
        if (r.sync?.state === 'error') notify.error('Abgleich fehlgeschlagen', r.sync.error ?? '');
        else notify.success('Abgleich ausgeführt', r.sync?.last?.message ?? '');
      }
      invalidateAddressBooks();
    } catch (e) {
      notify.error(what === 'test' ? 'Test fehlgeschlagen' : 'Abgleich fehlgeschlagen', errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <section className="space-y-3" data-testid="address-books">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex items-center gap-2">
          <BookUser size={18} className="text-[var(--accent)]" aria-hidden /> Adressbücher
        </h3>
        <span className="flex-1" />
        {can('contacts.write') ? (
          <Button size="sm" variant="primary" onPress={() => open('new')} data-testid="book-add">
            <Plus size={16} aria-hidden /> Adressbuch
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-[var(--muted)]">
        Jeder Kontakt gehört zu genau einem Adressbuch. Globale Bücher sehen alle mit Kontaktrecht, Team-Bücher nur die Mitglieder der Gruppe, private nur du selbst. Optional gleicht CMX ein Buch mit einem
        Stalwart-Adressbuch ab (CardDAV): übertragen werden die gemeinsamen Standardfelder (Name, Organisation, E-Mail, Telefon, Adressen, Geburtstag, Kategorien). Kontakte bleiben auch ohne Stalwart
        vollständig bearbeitbar.
      </p>
      {!books ? null : (
        <ul className="space-y-2">
          {books.map((b) => (
            <li key={b.id} className="rounded-xl border border-[var(--border)] p-3 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="book-item">
              <div className="min-w-0 flex-1">
                <div className="font-medium flex flex-wrap items-center gap-2">
                  {b.name}
                  <StatusChip tone="accent">{ADDRESS_BOOK_KIND_TEXT[b.kind]}</StatusChip>
                  {b.isDefault ? <StatusChip>Standard</StatusChip> : null}
                  {b.sync ? <StatusChip tone={b.sync.enabled ? RUN_TONE[b.sync.state] : 'neutral'}>{b.sync.enabled ? `Stalwart: ${SYNC_RUN_TEXT[b.sync.state]}` : 'Stalwart: deaktiviert'}</StatusChip> : null}
                  {b.sync?.conflicts ? <StatusChip tone="warning">{b.sync.conflicts} Konflikt{b.sync.conflicts === 1 ? '' : 'e'}</StatusChip> : null}
                </div>
                <div className="text-sm text-[var(--muted)] break-all">
                  {b.contactCount} Kontakt{b.contactCount === 1 ? '' : 'e'}
                  {b.sync?.url ? ` · ${b.sync.url}` : ''}
                  {b.sync?.lastRunAt ? ` · zuletzt ${fmt.dateTime(b.sync.lastRunAt)}` : ''}
                </div>
                {b.sync?.last?.message && b.sync.state !== 'error' ? <div className="text-sm text-[var(--muted)]">{b.sync.last.message}</div> : null}
                {b.sync?.state === 'error' && b.sync.error ? <div className="text-sm text-[var(--danger)]">{b.sync.error}</div> : null}
              </div>
              {b.canManage ? (
                <>
                  <Button size="sm" onPress={() => open(b.id)} data-testid="book-sync">
                    Stalwart-Abgleich
                  </Button>
                  {b.sync ? (
                    <Button size="sm" onPress={() => void run(b, 'test')} isPending={busy === `test:${b.id}`} data-testid="book-test">
                      Verbindung testen
                    </Button>
                  ) : null}
                  {b.sync ? (
                    <Button size="sm" onPress={() => void run(b, 'run')} isPending={busy === `run:${b.id}`} isDisabled={!b.sync.enabled} data-testid="book-run">
                      <RefreshCw size={14} aria-hidden /> Jetzt abgleichen
                    </Button>
                  ) : null}
                  <IconButton icon={Pencil} label={`${b.name} bearbeiten`} onPress={() => open(b.id)} data-testid="book-edit" />
                  {!b.isDefault ? <IconButton icon={Trash2} label={`${b.name} löschen`} onPress={() => setRemoving(b)} data-testid="book-remove" /> : null}
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <RemoveBookDialog book={removing} books={books ?? []} onClose={() => setRemoving(null)} />
    </section>
  );
}

export function RemoveBookDialog({ book, books, onClose, onRemoved }: { book: AddressBook | null; books: AddressBook[]; onClose: () => void; onRemoved?: () => void }) {
  const { api } = useApp();
  const targets = books.filter((b) => b.id !== book?.id);
  const [target, setTarget] = useState<string | null>(null);
  const reset = useCallback(() => setTarget(targets.find((b) => b.isDefault)?.id ?? targets[0]?.id ?? null), [targets]);
  useEffect(() => {
    if (book) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);
  return (
    <ConfirmDialog
      open={!!book}
      title={`Adressbuch „${book?.name ?? ''}“ löschen?`}
      confirmLabel="Löschen"
      danger
      onClose={onClose}
      onConfirm={async () => {
        if (!book || !target) return;
        try {
          await api.addressBooks.remove(book.id, target);
          notify.success('Adressbuch gelöscht', `Die Kontakte liegen jetzt in „${books.find((b) => b.id === target)?.name ?? ''}“.`);
          invalidateAddressBooks();
          onClose();
          onRemoved?.();
        } catch (e) {
          notify.error('Nicht gelöscht', errorMessage(e));
        }
      }}
      message={
      <div className="space-y-3">
        <p>
          {book?.contactCount ?? 0} Kontakt{book?.contactCount === 1 ? '' : 'e'} werden in das gewählte Adressbuch verschoben und sind danach für dessen Leserkreis sichtbar. Ein eingerichteter Abgleich wird
          entfernt; die Karten in Stalwart bleiben bestehen.
        </p>
        <SelectField searchable label="Kontakte verschieben nach" required value={target} onChange={setTarget} options={targets.map((b) => ({ value: b.id, label: bookLabel(b) }))} data-testid="book-remove-target" />
      </div>
      }
    />
  );
}
