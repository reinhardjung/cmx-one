import { DAV_FOLDERS, type AppPassword, type FileArea } from '@cmx/contracts';
import { Button, Check, ConfirmDialog, Copy, Dialog, notify, Plug, SelectField, TextField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { ADAPTER_KIND } from '../../adapters';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

/** WebDAV-Adresse einer Ablage (bzw. aller Ablagen) */
export const davUrl = (area: FileArea | 'all', path: string[] = []) => {
  const name = area === 'all' ? null : DAV_FOLDERS.find(([a]) => a === area)?.[1];
  return `${location.origin}/dav/${[...(name ? [name] : []), ...path].map(encodeURIComponent).join('/')}${path.length ? '' : name ? '/' : ''}`;
};

export function CopyRow({ label, value, testId }: { label: string; value: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-[var(--muted)]">{label}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={copied ? Check : Copy}
          aria-label={`${label} kopieren`}
          onPress={() =>
            void navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              () => notify.error('Kopieren fehlgeschlagen', 'Du kannst den Text markieren und kopieren.'),
            )
          }
        >
          {copied ? 'Kopiert' : 'Kopieren'}
        </Button>
      </div>
      <code className="block rounded-lg bg-[var(--default)] px-3 py-2 text-sm break-all" data-testid={testId}>
        {value}
      </code>
    </div>
  );
}

/**
 * 6.4 „WebDAV-Zugang“ wie Altversion (WebDavAccess): Serveradresse je Ablage, Benutzername (E-Mail),
 * Anwendungspasswörter erstellen (nur einmal sichtbar), widerrufen, Verbindung prüfen; Anleitung Mac/Windows.
 */
export function WebDavAccessDialog({ open, onClose, initialArea }: { open: boolean; onClose: () => void; initialArea: FileArea }) {
  const { api, session } = useApp();
  const fmt = useFormat();
  const [area, setArea] = useState<FileArea | 'all'>(initialArea);
  const [items, setItems] = useState<AppPassword[] | null>(null);
  const [label, setLabel] = useState('');
  const [labelError, setLabelError] = useState('');
  const [created, setCreated] = useState<{ password: string; username: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [revoke, setRevoke] = useState<AppPassword | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const simulated = ADAPTER_KIND === 'mock';
  const server = davUrl(area);
  const username = created?.username ?? session.user.email;

  useEffect(() => {
    if (!open) return;
    setArea(initialArea);
    setCreated(null);
    setCheck(null);
    let alive = true;
    api.appPasswords.list().then(
      (r) => alive && setItems(r),
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [api, open, initialArea]);

  const create = async () => {
    setBusy(true);
    setLabelError('');
    try {
      const r = await api.appPasswords.create(label);
      setCreated({ password: r.password, username: r.username });
      setItems((x) => [r.item, ...(x ?? [])]);
      setLabel('');
      setCheck(null);
    } catch (e) {
      setLabelError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!created) return;
    setCheck(null);
    try {
      const bytes = new TextEncoder().encode(`${created.username}:${created.password}`);
      const res = await fetch(server, {
        method: 'PROPFIND',
        credentials: 'omit',
        cache: 'no-store',
        headers: { Authorization: `Basic ${btoa(String.fromCharCode(...bytes))}`, Depth: '0', 'Content-Type': 'application/xml' },
        body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
      });
      setCheck(
        res.status === 207
          ? { ok: true, text: 'Verbindung erfolgreich. WebDAV ist erreichbar.' }
          : { ok: false, text: res.status === 401 ? 'Das Anwendungspasswort wurde abgelehnt. Erstelle bei Bedarf einen neuen Zugang.' : 'Die WebDAV-Verbindung konnte nicht hergestellt werden.' },
      );
    } catch {
      setCheck({ ok: false, text: 'Der WebDAV-Server konnte nicht erreicht werden.' });
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="WebDAV-Zugang" size="lg" testId="webdav-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-[var(--muted)]">
          Mit WebDAV bindest du die Ablagen als Laufwerk ein (Finder, Windows-Explorer) und bearbeitest Dokumente direkt in deinen Programmen. Jede Speicherung wird eine neue Version. Anmeldung mit deiner E-Mail-Adresse und einem Anwendungspasswort – nie mit deinem Pocket-ID-Zugang.
        </p>
        {simulated ? (
          <p className="text-sm rounded-lg border border-[var(--border)] px-3 py-2" data-testid="webdav-simulated">
            Frontend Edition: Anwendungspasswörter werden nur simuliert; WebDAV ist erst mit dem Server erreichbar.
          </p>
        ) : null}
        <SelectField
          label="Bereich"
          value={area}
          onChange={(v) => v && (setArea(v as FileArea | 'all'), setCheck(null))}
          options={[{ value: 'all', label: 'Alle Ablagen' }, ...DAV_FOLDERS.map(([a, n]) => ({ value: a, label: n }))]}
          data-testid="webdav-area"
        />
        <CopyRow label="Serveradresse" value={server} testId="webdav-server" />
        <CopyRow label="Benutzername" value={username} testId="webdav-username" />
        {created ? (
          <div className="rounded-xl border border-[var(--accent)] p-3 space-y-2" data-testid="webdav-created">
            <CopyRow label="Anwendungspasswort" value={created.password} testId="webdav-password" />
            <p className="text-xs text-[var(--muted)]">Dieses Anwendungspasswort wird nur einmal angezeigt. Speichere es jetzt, z. B. im Schlüsselbund beim Verbinden.</p>
            {!simulated ? (
              <Button icon={Plug} onPress={() => void verify()} data-testid="webdav-check">
                Verbindung prüfen
              </Button>
            ) : null}
            {check ? (
              <p role={check.ok ? 'status' : 'alert'} className={`text-sm ${check.ok ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`} data-testid="webdav-check-result">
                {check.text}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-3 md:grid-cols-2 text-sm">
          <div>
            <strong>Mit dem Mac verbinden</strong>
            <ol className="list-decimal pl-5 text-[var(--muted)]">
              <li>Im Finder ⌘K drücken („Mit Server verbinden“).</li>
              <li>Die Serveradresse einfügen und „Verbinden“ wählen.</li>
              <li>Mit Benutzername und Anwendungspasswort anmelden.</li>
            </ol>
          </div>
          <div>
            <strong>Mit Windows verbinden</strong>
            <ol className="list-decimal pl-5 text-[var(--muted)]">
              <li>Im Explorer „Dieser PC → Netzlaufwerk verbinden“ wählen.</li>
              <li>Die Serveradresse als Ordner eintragen.</li>
              <li>„Verbindung mit anderen Anmeldeinformationen“ wählen und anmelden.</li>
            </ol>
          </div>
        </div>

        <section className="border-t border-[var(--border)] pt-3 space-y-3" data-testid="app-passwords">
          <h3 className="text-sm font-semibold">Anwendungspasswörter</h3>
          <div className="flex flex-wrap items-end gap-2">
            <TextField label="Bezeichnung" value={label} onChange={(v) => (setLabel(v), setLabelError(''))} error={labelError || null} placeholder="z. B. MacBook Finder" maxLength={80} className="flex-1 min-w-[14rem]" data-testid="app-password-label" />
            <Button variant="primary" isPending={busy} isDisabled={!label.trim()} onPress={() => void create()} data-testid="app-password-create">
              Anwendungspasswort erstellen
            </Button>
          </div>
          {items === null ? (
            <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
          ) : items.length ? (
            <ul className="divide-y divide-[var(--separator)] text-sm">
              {items.map((p) => (
                <li key={p.id} className="py-1.5 flex items-center gap-3" data-testid="app-password-item">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{p.label}</div>
                    <div className="text-xs text-[var(--muted)]">
                      Erstellt {fmt.dateTime(p.createdAt)} · {p.lastUsedAt ? `zuletzt verwendet ${fmt.dateTime(p.lastUsedAt)}` : 'noch nicht verwendet'}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" icon={Trash2} onPress={() => setRevoke(p)} aria-label={`${p.label} widerrufen`} data-testid="app-password-revoke">
                    Widerrufen
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-[var(--muted)]">Noch keine Anwendungspasswörter.</p>
          )}
        </section>
      </div>
      {revoke ? (
        <ConfirmDialog
          open
          title="Anwendungspasswort widerrufen?"
          message={`Geräte, die „${revoke.label}“ verwenden, verlieren sofort den WebDAV-Zugang.`}
          confirmLabel="Widerrufen"
          danger
          onClose={() => setRevoke(null)}
          onConfirm={async () => {
            const p = revoke;
            setRevoke(null);
            try {
              await api.appPasswords.revoke(p.id);
              setItems((x) => (x ?? []).filter((i) => i.id !== p.id));
              notify.success('Anwendungspasswort widerrufen');
            } catch (e) {
              notify.error('Widerrufen fehlgeschlagen', errorMessage(e));
            }
          }}
        />
      ) : null}
    </Dialog>
  );
}
