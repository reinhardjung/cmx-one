import { WEBSCAN_STATE_TEXT, type Webscan, type WebscanState } from '@cmx/contracts';
import { Button, EmptyState, ErrorState, LoadingState, PageHeader, Radar, SectionCard, StatusChip, useFormat, type ColumnDef, type Tone } from '@cmx/core';
import { useApp, useCan } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useScanColumns } from './scan-ui';
import { ScannerLine } from './WebscanScanner';

const STATE_TONE: Record<WebscanState, Tone> = { new: 'neutral', waiting: 'warning', running: 'accent', done: 'success', failed: 'danger' };
const STATE_OPTIONS = (Object.keys(WEBSCAN_STATE_TEXT) as WebscanState[]).map((value) => ({ value, label: WEBSCAN_STATE_TEXT[value] }));
export const WebscanStateChip = ({ state }: { state: WebscanState }) => (
  <StatusChip tone={STATE_TONE[state]} dot>
    {WEBSCAN_STATE_TEXT[state]}
  </StatusChip>
);
const addresses = (n: Webscan) => [n.targets, n.domains].filter(Boolean).join(', ');

/** WebScan (Reiny 24.12.2026, seit 29.12.2026 gleich aufgebaut wie NetScan, Regeln 123 und 169): Liste, je Scan eine eigene Seite */
export function WebscanPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { addFn, registerNew } = useRegisterNew();
  const setup = useLoad(() => api.webscans.setup(), [api]);
  const [contact, article] = useScanColumns(api.webscans);
  const columns: ColumnDef<Webscan>[] = [
    contact!,
    { key: 'targets', label: 'Adressen', width: 240, render: addresses },
    article!,
    { key: 'state', label: 'Status', width: 150, filter: 'select', filterOptions: STATE_OPTIONS, render: (n) => <WebscanStateChip state={n.state} /> },
    { key: 'createdAt', label: 'Erstellt', width: 170, filter: 'date', render: (n) => fmt.dateTime(n.createdAt) },
    { key: 'finishedAt', label: 'Beendet', width: 170, filter: 'date', render: (n) => (n.finishedAt ? fmt.dateTime(n.finishedAt) : '–') },
  ];
  return (
    <div className="space-y-4" data-testid="page-webscan">
      <PageHeader title="WebScan" icon={Radar} subtitle="Internetanschluss und Domain eines Kunden von aussen prüfen. Das Ergebnis ist ein Bericht als PDF." onAdd={addFn ?? undefined} addLabel="WebScan: neu anlegen" />
      {setup.value ? <ScannerLine setup={setup.value} onChanged={setup.reload} /> : null}
      <ResourceListPage<Webscan>
        hideHeader
        listKey="webscan"
        pageKey="webscan"
        perm="files"
        entity="webscan"
        service={api.webscans}
        columns={columns}
        rowLabel={(n) => `WebScan ${n.customer}`}
        defaultSort={{ field: 'createdAt', direction: 'desc' }}
        onOpen={(n) => navigate(href(`webscan/${n.id}`, 'system'))}
        onNew={() => navigate(href('webscan/new', 'system'))}
        registerNew={registerNew}
        emptyTitle="Noch keine WebScans."
      />
    </div>
  );
}

/** Am externen Server: seine WebScans und „Jetzt scannen“ (Regel 123); nur Administration */
export function WebscanReportsCard({ serverId, dirty }: { serverId: string; dirty: boolean }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value, status, error, reload } = useLoad(() => api.webscans.list({ page: 1, pageSize: 100, filters: { targetServerId: serverId }, sort: { field: 'createdAt', direction: 'desc' }, includeArchived: true }), [api, serverId]);
  return (
    <SectionCard
      title="WebScan-Berichte"
      icon={Radar}
      actions={
        <Button variant="primary" size="sm" icon={Radar} isDisabled={dirty || !can('servers.write') || !can('files.write')} onPress={() => navigate(href('webscan/new', 'system', { server: serverId }))} data-testid="server-webscan">
          Jetzt scannen
        </Button>
      }
    >
      {status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !value ? (
        <LoadingState />
      ) : value.items.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {value.items.map((r) => (
            <li key={r.id} className="flex items-center gap-2 py-2" data-testid="webscan-run">
              <a className="min-w-0 flex-1 text-[var(--accent)] hover:underline" href={href(`webscan/${r.id}`, 'system')}>
                <span className="block font-medium break-words">{r.customer || addresses(r)}</span>
                <span className="block text-xs text-[var(--muted)] break-words">
                  {fmt.dateTime(r.finishedAt ?? r.createdAt)} · {addresses(r)}
                </span>
              </a>
              <WebscanStateChip state={r.state} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Noch keine Berichte" />
      )}
    </SectionCard>
  );
}
