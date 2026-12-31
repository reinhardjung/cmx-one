import { ADDRESS_BOOK_KIND_HINT, ADDRESS_BOOK_KIND_TEXT, ApiError, SYNC_RUN_TEXT, type AddressBook, type AddressBookInput, type AddressBookKind, type AddressBookSyncInput, type RecordMeta } from '@cmx/contracts';
import { BookUser, Button, Checkbox, ConfirmDialog, EditorHeader, ErrorState, Eye, FormGrid, IconButton, LoadingState, notify, RefreshCw, SectionCard, SelectField, StatusChip, TextField, Trash2, useFormat } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { useBackToSettings } from '../shared/backTo';
import { EditorAside } from '../shared/EditorAside';
import { useAddLookupInTab } from '../shared/fields';
import { useEditor } from '../shared/useEditor';
import { invalidateAddressBooks, RemoveBookDialog, RUN_TONE, useAddressBooks } from './AddressBooks';

type BookRecord = AddressBook & RecordMeta;
interface BookDraft extends AddressBookInput {
  /** Formular des Abgleichs; null bei neuen Büchern */
  syncForm: AddressBookSyncInput | null;
}
const syncForm = (b: AddressBook): AddressBookSyncInput => ({ enabled: b.sync?.enabled ?? true, url: b.sync?.url ?? '', username: b.sync?.username ?? '' });
const asRecord = (b: AddressBook) => ({ ...b, syncForm: syncForm(b) }) as unknown as BookRecord;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Adressbuch mit Stalwart-Abgleich auf eigener Seite (Regel 111), geöffnet aus Einstellungen → Adressbücher. */
export function AddressBookEditor({ id }: { id: string }) {
  const { api, lookups, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const mod = useRoute().params.get('module') ?? 'start';
  const { back, extra } = useBackToSettings('addressBooks');
  const { books } = useAddressBooks();
  const [removing, setRemoving] = useState<AddressBook | null>(null);
  const [askSyncRemove, setAskSyncRemove] = useState(false);
  const service = useMemo(() => {
    // Buch und Abgleich sind am Server zwei Schritte: Stand des letzten gelungenen merken, damit nach einem Fehler
    // im Abgleich ein zweites Speichern nicht am eigenen ersten Schritt scheitert.
    let last: AddressBook | null = null;
    return {
      get: async (rid: string) => {
        const b = (await api.addressBooks.list()).find((x) => x.id === rid);
        if (!b) throw new ApiError('not_found', 'Adressbuch nicht gefunden.');
        last = b;
        return asRecord(b);
      },
      save: async ({ id: rid, data }: { id?: string; expectedVersion?: number; data: BookDraft }) => {
        const input: AddressBookInput = { name: data.name, kind: data.kind, groupId: data.groupId };
        try {
          if (!rid || !last || !same(input, { name: last.name, kind: last.kind, groupId: last.groupId })) last = await api.addressBooks.save(rid ?? null, input, last?.version);
          if (rid && data.syncForm && !same(data.syncForm, syncForm(last))) last = await api.addressBooks.saveSync(rid, data.syncForm);
          return asRecord(last);
        } finally {
          invalidateAddressBooks();
        }
      },
    };
  }, [api]);
  const ed = useEditor<BookRecord, BookDraft>(service, id, () => ({ name: '', kind: 'private', groupId: null, syncForm: null }));
  const addGroup = useAddLookupInTab('project.group', 'Gruppe');
  const groups = useMemo(() => lookups.filter((l) => l.type === 'project.group').sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH')), [lookups]);
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status !== 'ready') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const rec = ed.record;
  const d = ed.draft;
  const set = ed.update;
  const s = d.syncForm;
  const setSync = (p: Partial<AddressBookSyncInput>) => set((x) => ({ ...x, syncForm: x.syncForm && { ...x.syncForm, ...p } }));
  const ro = !can('contacts.write') || (!!rec && !rec.canManage);
  const kinds = (['global', 'team', 'private'] as AddressBookKind[]).filter((k) => rec || session.user.role === 'admin' || k === 'private');
  const removeSync = async () => {
    if (!rec) return;
    try {
      await api.addressBooks.saveSync(rec.id, { enabled: false, url: '', username: '', password: '' });
      notify.success('Abgleich entfernt', 'Kontakte bleiben in CMX und in Stalwart erhalten.');
      invalidateAddressBooks();
      ed.reload();
    } catch (e) {
      notify.error('Nicht entfernt', errorMessage(e));
    }
  };
  return (
    <div className="pb-6" data-testid="book-editor">
      <EditorHeader
        title={d.name || (ed.isNew ? 'Neues Adressbuch' : 'Adressbuch')}
        subtitle={rec ? `Adressbuch · ${rec.contactCount} Kontakt${rec.contactCount === 1 ? '' : 'e'}` : 'Adressbuch'}
        onAdd={!can('contacts.write') ? undefined : ed.isNew ? ed.reset : () => navigate(href('address-books/new', mod, extra), { force: true })}
        addLabel="Adressbuch: neu anlegen"
        extraActions={!ro && !rec?.isDefault ? <IconButton icon={Trash2} label="Adressbuch löschen" isDisabled={!rec || ed.dirty} onPress={() => setRemoving(rec)} data-testid="book-delete" /> : null}
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const saved = await ed.save();
                if (saved && ed.isNew) navigate(href(`address-books/${saved.id}`, mod, extra), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Adressbuch" icon={BookUser}>
            <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} maxLength={80} error={ed.fieldErrors.name} disabled={ro} data-testid="book-name" />
          </SectionCard>
          <SectionCard title="Stalwart-Abgleich" icon={RefreshCw}>
            {!s || ro ? (
              <p className="text-sm text-[var(--muted)]">{ro ? 'Den Abgleich richtet ein, wer das Adressbuch verwaltet.' : 'Der Abgleich lässt sich nach dem ersten Speichern einrichten.'}</p>
            ) : (
              <div className="space-y-4" data-testid="book-sync-form">
                <Checkbox label="Abgleich aktiv (alle 5 Minuten)" checked={s.enabled} onChange={(v) => setSync({ enabled: v })} data-testid="book-sync-enabled" />
                <FormGrid cols={2}>
                  <TextField
                    label="CardDAV-Adresse des Stalwart-Adressbuchs"
                    value={s.url}
                    onChange={(v) => setSync({ url: v })}
                    placeholder="https://mail.example.ch/dav/card/name/default/"
                    error={ed.fieldErrors.url}
                    className="sm:col-span-2"
                    data-testid="book-sync-url"
                  />
                  <TextField label="Benutzername" value={s.username} onChange={(v) => setSync({ username: v })} autoComplete="off" error={ed.fieldErrors.username} data-testid="book-sync-user" />
                  <TextField
                    label="App-Passwort"
                    type="password"
                    autoComplete="new-password"
                    value={s.password ?? ''}
                    onChange={(v) => setSync({ password: v || undefined })}
                    placeholder={rec?.sync?.hasPassword ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
                    error={ed.fieldErrors.password}
                    data-testid="book-sync-password"
                  />
                </FormGrid>
                <ul className="text-sm text-[var(--muted)] list-disc pl-5 space-y-1">
                  <li>Nur verschlüsselte Verbindungen (https) mit gültigem Zertifikat. Das Passwort wird verschlüsselt gespeichert und nie angezeigt.</li>
                  <li>Ändert sich ein Kontakt nur auf einer Seite, wird er übertragen. Wurde er auf beiden Seiten unterschiedlich geändert, entscheidest du im Kontakt.</li>
                  <li>In Stalwart gelöschte Kontakte landen in CMX im Papierkorb. Foto, Notiz und andere Zusatzangaben in Stalwart bleiben erhalten.</li>
                  <li>Kundennummer, MWST-Nummer, Tätigkeiten, Notizen und Zusatzfelder bleiben ausschliesslich in CMX.</li>
                </ul>
                {rec?.sync ? (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <StatusChip tone={rec.sync.enabled ? RUN_TONE[rec.sync.state] : 'neutral'}>{rec.sync.enabled ? SYNC_RUN_TEXT[rec.sync.state] : 'deaktiviert'}</StatusChip>
                    {rec.sync.lastRunAt ? <span className="text-[var(--muted)]">zuletzt {fmt.dateTime(rec.sync.lastRunAt)}</span> : null}
                    <span className="flex-1" />
                    <Button size="sm" className="text-[var(--danger)]" isDisabled={ed.dirty} onPress={() => setAskSyncRemove(true)} data-testid="book-sync-remove">
                      Abgleich entfernen
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </SectionCard>
        </div>
        <EditorAside>
          <SectionCard title="Sichtbarkeit" icon={Eye}>
            <div className="space-y-3">
              <SelectField
                label="Art"
                required
                value={d.kind}
                onChange={(v) => v && set({ kind: v, groupId: v === 'team' ? d.groupId : null })}
                options={kinds.map((k) => ({ value: k, label: ADDRESS_BOOK_KIND_TEXT[k] }))}
                isDisabled={!!rec || ro}
                error={ed.fieldErrors.kind}
                data-testid="book-kind"
              />
              {d.kind === 'team' ? (
                <SelectField label="Gruppe" required value={d.groupId} onChange={(v) => set({ groupId: v })} options={groups.map((g) => ({ value: g.id, label: g.label }))} action={ro ? undefined : addGroup} isDisabled={ro} error={ed.fieldErrors.groupId} data-testid="book-group" />
              ) : null}
              <p className="text-sm text-[var(--muted)]">{ADDRESS_BOOK_KIND_HINT[d.kind]}</p>
            </div>
          </SectionCard>
        </EditorAside>
      </div>
      <RemoveBookDialog book={removing} books={books ?? []} onClose={() => setRemoving(null)} onRemoved={back} />
      <ConfirmDialog
        open={askSyncRemove}
        title="Abgleich entfernen?"
        message="Kontakte bleiben in CMX und in Stalwart erhalten."
        confirmLabel="Entfernen"
        danger
        onConfirm={() => (setAskSyncRemove(false), void removeSync())}
        onClose={() => setAskSyncRemove(false)}
      />
    </div>
  );
}
