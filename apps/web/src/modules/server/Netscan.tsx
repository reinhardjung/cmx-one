import { NETSCAN_STATE_TEXT, type Netscan, type NetscanNetwork, type NetscanOverview, type NetscanState } from '@cmx/contracts';
import { ChevronDown, cx, Download, ErrorState, FileText, IconButton, LoadingState, Network, notify, PageHeader, SectionCard, StatusChip, useFormat, type ColumnDef, type Tone } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { saveBlob } from '../files/FileContent';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useScanColumns } from './scan-ui';
import { useContactOptions } from '../shared/fields';

const STATE_TONE: Record<NetscanState, Tone> = { new: 'neutral', running: 'accent', done: 'success', failed: 'danger', expired: 'warning' };
const STATE_OPTIONS = (Object.keys(NETSCAN_STATE_TEXT) as NetscanState[]).map((value) => ({ value, label: NETSCAN_STATE_TEXT[value] }));
export const NetscanStateChip = ({ state }: { state: NetscanState }) => (
  <StatusChip tone={STATE_TONE[state]} dot>
    {NETSCAN_STATE_TEXT[state]}
  </StatusChip>
);

/**
 * NetScan (Regeln 124 und 150): Netzscans mit Link für Kunden, darunter „Netze“ mit allen Scans: wann welches Netz gescannt wurde.
 */
export function NetscanPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const [contact, article] = useScanColumns(api.netscans);
  const { addFn, registerNew } = useRegisterNew();
  const { value, status, error, reload } = useLoad<NetscanOverview>(() => api.netscan.overview(), [api]);
  const download = async (f: { id: string; name: string }) => {
    try {
      saveBlob(await api.files.content(f.id), f.name);
    } catch (e) {
      notify.error('Download fehlgeschlagen', errorMessage(e));
    }
  };
  const columns: ColumnDef<Netscan>[] = [
    contact!,
    article!,
    { key: 'state', label: 'Status', width: 150, filter: 'select', filterOptions: STATE_OPTIONS, render: (n) => <NetscanStateChip state={n.state} /> },
    { key: 'createdAt', label: 'Erstellt', width: 170, filter: 'date', render: (n) => fmt.dateTime(n.createdAt) },
    { key: 'finishedAt', label: 'Beendet', width: 170, filter: 'date', render: (n) => (n.finishedAt ? fmt.dateTime(n.finishedAt) : '–') },
  ];
  return (
    <div className="space-y-4" data-testid="page-netscan">
      <PageHeader title="NetScan" icon={Network} subtitle="Netzwerk eines Kunden von innen prüfen. Das Ergebnis ist ein Bericht als PDF." onAdd={addFn ?? undefined} addLabel="Netzscan: neu anlegen" />
      <ResourceListPage<Netscan>
        hideHeader
        listKey="netscan"
        pageKey="netscan"
        perm="files"
        entity="netscan"
        service={api.netscans}
        columns={columns}
        rowLabel={(n) => `Netzscan ${n.customer}`}
        defaultSort={{ field: 'createdAt', direction: 'desc' }}
        onOpen={(n) => navigate(href(`netscan/${n.id}`, 'system'))}
        onNew={() => navigate(href('netscan/new', 'system'))}
        registerNew={registerNew}
        emptyTitle="Noch keine Netzscans."
      />
      {status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !value ? (
        <LoadingState />
      ) : value.networks.length || value.older.length ? (
        <SectionCard title="Netze" icon={Network}>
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
        </SectionCard>
      ) : null}
    </div>
  );
}

/** Zeit des Scans ohne Zeitzone: so, wie sie auf dem Rechner beim Kunden stand */
function useScanTime() {
  const fmt = useFormat();
  return (t: string) => `${fmt.date(t.slice(0, 10))} - ${t.slice(11, 16)}`;
}

/** Kontakt des Netzes: Der Name selbst ist der Link (Regel 175) */
function NetworkContact({ id }: { id: string }) {
  const name = useContactOptions().find((c) => c.value === id)?.label;
  return name ? (
    <a className="text-xs hover:text-[var(--accent)] hover:underline" href={href(`contacts/${id}`, 'start')} data-testid="netscan-network-contact">
      {name}
    </a>
  ) : null;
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
          {n.contactId ? <NetworkContact id={n.contactId} /> : null}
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
