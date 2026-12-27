import { NETSCAN_COMMAND, NETSCAN_FILE, NETSCAN_VERSION, type NetscanCheck, type NetscanNetwork, type NetscanOverview, type NetscanOwner } from '@cmx/contracts';
import { Button, ChevronDown, cx, Download, EmptyState, ErrorState, FileDrop, FileText, IconButton, LoadingState, Network, notify, PageHeader, SectionCard, SelectField, Terminal, Upload, useFormat } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href } from '../../app/router';
import { CopyRow } from '../files/WebDavAccess';
import { saveBlob } from '../files/FileContent';
import { activeContactOption, useContactOptions } from '../shared/fields';

const FREE = 'free';

/**
 * NetScan (Reiny 24.12.2026, Regel 124): Skript auf dem Mac im Netz des Kunden laufen lassen, Ergebnisdatei hier
 * hochladen, angeben wessen Netz es ist, PDF erhalten. „Netze“ zeigt, wann welches Netz von wem gescannt wurde.
 */
export function NetscanPage() {
  const { api } = useApp();
  const can = useCan();
  const { value, status, error, reload } = useLoad<NetscanOverview>(() => api.netscan.overview(), [api]);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<{ file: File; check: NetscanCheck } | null>(null);
  const fmt = useFormat();

  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  const script = async () => {
    try {
      saveBlob(new Blob([(await api.netscan.script()).content], { type: 'text/x-shellscript' }), NETSCAN_FILE);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      setUpload({ file, check: await api.netscan.check(file) });
    } catch (e) {
      notify.error('Datei nicht gelesen', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const create = async (owner: NetscanOwner) => {
    setBusy(true);
    try {
      const r = await api.netscan.create(upload!.file, owner);
      notify.success('Bericht erstellt', `${r.devices} Geräte, ${r.findings} Hinweise.`);
      setUpload(null);
      reload();
      await download({ id: r.fileId, name: r.name });
    } catch (e) {
      notify.error('Bericht nicht erstellt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="page-netscan">
      <PageHeader title="NetScan" icon={Network} subtitle="Netzwerk eines Kunden von innen prüfen. Das Ergebnis ist ein Bericht als PDF." />
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="1. Im Netz des Kunden scannen" icon={Terminal}>
          <div className="space-y-3">
            <p className="text-sm text-[var(--muted)]">Skript (Version {NETSCAN_VERSION}) herunterladen, auf dem Mac das Programm Terminal öffnen und diese Zeile einfügen. Der Scan dauert meist 10 bis 20 Minuten, danach liegt eine ZIP-Datei neben dem Skript.</p>
            <Button icon={Download} variant="secondary" isDisabled={!can('files.write')} onPress={() => void script()} data-testid="netscan-download">
              Skript herunterladen
            </Button>
            <CopyRow label="Mac (auch Linux)" value={NETSCAN_COMMAND} testId="netscan-command" />
            <p className="text-sm text-[var(--muted)]">Der Scan testet alle Geräte auch auf bekannte Lücken. Er verändert nichts, der Kunde muss aber damit einverstanden sein. Alte Drucker oder Kameras können dabei hängen bleiben und brauchen dann einen Neustart.</p>
          </div>
        </SectionCard>
        <SectionCard title="2. Ergebnis hochladen" icon={Upload}>
          {upload ? (
            <OwnerForm key={upload.file.name + upload.check.scannedAt} check={upload.check} busy={busy} onCancel={() => setUpload(null)} onSubmit={(o) => void create(o)} />
          ) : (
            <FileDrop
              onFiles={(f) => void read(f[0])}
              accept=".zip,.json,application/zip,application/json"
              multiple={false}
              isDisabled={busy || !can('files.write')}
              hint={busy ? 'Datei wird gelesen …' : 'ZIP-Datei von NetScan hier ablegen'}
            />
          )}
        </SectionCard>
      </div>
      <SectionCard title="Netze" icon={Network}>
        {status === 'error' ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !value ? (
          <LoadingState />
        ) : value.networks.length || value.older.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {value.networks.map((n) => (
              <NetworkRow key={n.id} network={n} onDownload={(f) => void download(f)} />
            ))}
            {value.older.map((r) => (
              <li key={r.id} className="py-2 flex items-center gap-2" data-testid="netscan-older">
                <div className="flex-1 min-w-0">
                  <div className="font-medium break-words">{r.name.replace(/\.pdf$/i, '')}</div>
                  <div className="text-xs text-[var(--muted)]">Früherer Bericht ohne Netzadresse · erstellt {fmt.dateTime(r.createdAt)}</div>
                </div>
                <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => void download(r)} data-testid="netscan-pdf" />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Noch keine Netze" />
        )}
      </SectionCard>
    </div>
  );
}

/** Zeit des Scans ohne Zeitzone: so, wie sie auf dem Rechner beim Kunden stand */
function useScanTime() {
  const fmt = useFormat();
  return (t: string) => `${fmt.date(t.slice(0, 10))} - ${t.slice(11, 16)}`;
}

/** Was in der Datei steht, und wessen Netz es ist: Kontakt wählen oder Namen eingeben */
function OwnerForm({ check, busy, onCancel, onSubmit }: { check: NetscanCheck; busy: boolean; onCancel: () => void; onSubmit: (o: NetscanOwner) => void }) {
  const time = useScanTime();
  const { known } = check;
  const [edited, setEdited] = useState<NetscanOwner | null>(null);
  const contacts = useContactOptions((c) => activeContactOption(c, (edited ?? known)?.contactId ?? null));
  // beim Scannen eingegebener Name: genau dieser Kontakt, sonst als freier Name
  const named = contacts.find((c) => c.label.trim().toLowerCase() === check.name.toLowerCase());
  const owner = edited ?? known ?? (named ? { networkId: null, contactId: named.value, name: named.label } : { networkId: null, contactId: null, name: check.name });
  return (
    <form
      className="space-y-3"
      data-testid="netscan-owner"
      onSubmit={(e) => {
        e.preventDefault();
        if (owner.contactId || owner.name) onSubmit(owner);
      }}
    >
      <p className="text-sm" data-testid="netscan-facts">
        Netz <strong>{check.cidr}</strong>
        <span className="text-[var(--muted)]">
          {check.router ? ` · Router ${check.router}` : ''} · gescannt {time(check.scannedAt)} · {check.devices} Geräte
        </span>
      </p>
      <div>
        <SelectField
          label="Wessen Netz?"
          value={owner.contactId ?? (owner.name ? FREE : null)}
          onChange={(v) => v !== FREE && setEdited({ networkId: null, contactId: v, name: contacts.find((c) => c.value === v)?.label ?? '' })}
          options={[
            ...(!owner.contactId && owner.name ? [{ value: FREE, label: owner.name, group: 'Freier Name' }] : []),
            ...contacts.map((c) => ({ value: c.value, label: c.label, group: 'Kontakte' })),
            ...(owner.contactId && !contacts.some((c) => c.value === owner.contactId) ? [{ value: owner.contactId, label: owner.name, group: 'Kontakte' }] : []),
          ]}
          onFreeText={(name) => setEdited({ networkId: null, contactId: null, name })}
          placeholder="Kunde suchen oder Namen eingeben"
          isDisabled={busy}
          data-testid="netscan-customer"
        />
        <p className="mt-1 text-xs text-[var(--muted)]">{known && !edited ? 'Dieses Netz wurde schon einmal gescannt. Stimmt der Kunde noch?' : 'Bei einem Kontakt liegt der Bericht auch dort unter Dateien.'}</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onPress={onCancel} isDisabled={busy}>
          Abbrechen
        </Button>
        <Button type="submit" variant="primary" icon={FileText} isPending={busy} isDisabled={!owner.contactId && !owner.name} data-testid="netscan-create">
          Bericht erstellen
        </Button>
      </div>
    </form>
  );
}

/** Ein Netz mit dem letzten Scan; Klick zeigt alle */
function NetworkRow({ network: n, onDownload }: { network: NetscanNetwork; onDownload: (f: { id: string; name: string }) => void }) {
  const time = useScanTime();
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  return (
    <li className="py-2" data-testid="netscan-network">
      <button type="button" className="w-full flex items-center gap-2 text-left rounded-lg" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="netscan-network-toggle">
        <span className="flex-1 min-w-0">
          <span className="block font-medium break-words">{n.name}</span>
          <span className="block text-xs text-[var(--muted)]">
            {n.cidr} · zuletzt {time(n.scans[0]!.scannedAt)} · {n.scans.length === 1 ? '1 Scan' : `${n.scans.length} Scans`}
          </span>
        </span>
        <ChevronDown size={16} className={cx('shrink-0 text-[var(--muted)]', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div className="mt-2 ps-3 border-s-2 border-[var(--separator)]">
          {n.contactId ? (
            <a className="text-xs text-[var(--accent)] hover:underline" href={href(`contacts/${n.contactId}`, 'start')}>
              Kontakt öffnen
            </a>
          ) : null}
          <ul className="divide-y divide-[var(--separator)]">
            {n.scans.map((s) => (
              <li key={s.id} className="py-2 flex items-center gap-2" data-testid="netscan-scan">
                <div className="flex-1 min-w-0">
                  <div>
                    {time(s.scannedAt)} · {s.devices} Geräte, {s.findings} Hinweise
                  </div>
                  <div className="text-xs text-[var(--muted)] break-words">
                    Hochgeladen {fmt.dateTime(s.uploadedAt)}
                    {s.uploadedBy ? ` von ${s.uploadedBy}` : ''}
                    {s.router ? ` · Router ${s.router}` : ''}
                  </div>
                </div>
                {s.reportFile ? <IconButton icon={FileText} label="Bericht (PDF) herunterladen" size="sm" onPress={() => onDownload(s.reportFile!)} data-testid="netscan-pdf" /> : null}
                {s.dataFile ? <IconButton icon={Download} label="Ergebnisdatei herunterladen" size="sm" onPress={() => onDownload(s.dataFile!)} data-testid="netscan-data" /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}
