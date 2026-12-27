import { Button, Dialog, SelectField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { CopyRow } from '../files/WebDavAccess';
import { bookLabel, useAddressBooks } from './AddressBooks';

/** Hostname einer CardDAV-Adresse (iPhone fragt nur nach dem Server) */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * „CardDAV-Zugang“ (17.12.2026) – gleich aufgebaut wie „WebDAV-Zugang“ bei den Dateien: zeigt, was man auf dem iPhone
 * oder in einem anderen Programm einträgt, damit die Kontakte dort erscheinen. Die Kontakte liegen über den Abgleich
 * (Einstellungen → Adressbücher) im Mailserver (Stalwart); Geräte verbinden sich direkt mit dem Mailserver.
 */
export function CardDavAccessDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { books } = useAddressBooks();
  const synced = (books ?? []).filter((b) => b.sync?.enabled && b.sync.url);
  const [bookId, setBookId] = useState<string | null>(null);
  useEffect(() => {
    if (open && !synced.some((b) => b.id === bookId)) setBookId(synced[0]?.id ?? null);
  }, [open, synced, bookId]);
  const book = synced.find((b) => b.id === bookId) ?? null;

  return (
    <Dialog open={open} onClose={onClose} title="CardDAV-Zugang" size="lg" testId="carddav-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-[var(--muted)]">
          Mit CardDAV erscheinen die Kontakte auf dem iPhone und in anderen Programmen (Mac Kontakte, Thunderbird, Outlook mit CardDAV). Die Adressbücher werden mit dem Mailserver abgeglichen; Änderungen auf dem Gerät kommen beim nächsten Abgleich zurück in CMX One. Anmeldung mit den Zugangsdaten des Postfachs.
        </p>
        {books === null ? (
          <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
        ) : !synced.length ? (
          <p className="text-sm rounded-lg border border-[var(--border)] px-3 py-2" data-testid="carddav-none">
            Noch kein Adressbuch wird mit dem Mailserver abgeglichen. Einrichten unter Einstellungen → Adressbücher („Abgleich mit Stalwart“).
          </p>
        ) : (
          <>
            <SelectField searchable label="Adressbuch" value={bookId} onChange={(v) => v && setBookId(v)} options={synced.map((b) => ({ value: b.id, label: bookLabel(b) }))} data-testid="carddav-book" />
            {book?.sync ? (
              <>
                <CopyRow label="Server" value={hostOf(book.sync.url)} testId="carddav-server" />
                <CopyRow label="Adressbuch-Adresse (andere Programme)" value={book.sync.url} testId="carddav-url" />
                <CopyRow label="Benutzername" value={book.sync.username} testId="carddav-username" />
                <p className="text-xs text-[var(--muted)]">Passwort: das Passwort dieses Postfachs. Es wird hier nicht angezeigt.</p>
              </>
            ) : null}
          </>
        )}
        <div className="grid gap-3 md:grid-cols-2 text-sm">
          <div>
            <strong>Mit dem iPhone verbinden</strong>
            <ol className="list-decimal pl-5 text-[var(--muted)]">
              <li>Einstellungen → Apps → Kontakte → Accounts → „Account hinzufügen“.</li>
              <li>„Andere“ → „CardDAV-Account hinzufügen“ wählen.</li>
              <li>Server, Benutzername und Passwort eintragen und „Weiter“ wählen.</li>
            </ol>
          </div>
          <div>
            <strong>Mit anderen Programmen verbinden</strong>
            <ol className="list-decimal pl-5 text-[var(--muted)]">
              <li>Im Programm ein CardDAV-Adressbuch bzw. einen CardDAV-Account hinzufügen.</li>
              <li>Die Adressbuch-Adresse (oder nur den Server) einfügen.</li>
              <li>Mit Benutzername und Passwort des Postfachs anmelden.</li>
            </ol>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
