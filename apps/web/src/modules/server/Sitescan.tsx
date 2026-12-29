import { SITESCAN_MAX_SCORE, SITESCAN_STATE_TEXT, type Sitescan, type SitescanState } from '@cmx/contracts';
import { Gauge, PageHeader, StatusChip, useFormat, type ColumnDef, type Tone } from '@cmx/core';
import { useApp } from '../../app/context';
import { href, navigate } from '../../app/router';
import { useRegisterNew } from '../inventory/inventoryCommon';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useScanColumns } from './scan-ui';

const STATE_TONE: Record<SitescanState, Tone> = { new: 'neutral', running: 'accent', review: 'warning', done: 'success', failed: 'danger' };
const STATE_OPTIONS = (Object.keys(SITESCAN_STATE_TEXT) as SitescanState[]).map((value) => ({ value, label: SITESCAN_STATE_TEXT[value] }));
export const SitescanStateChip = ({ state }: { state: SitescanState }) => (
  <StatusChip tone={STATE_TONE[state]} dot>
    {SITESCAN_STATE_TEXT[state]}
  </StatusChip>
);

/** SiteScan (28.12.2026, Reiny, Regel 160): Bringt die Website dem Kunden etwas? */
export function SitescanPage() {
  const { api } = useApp();
  const fmt = useFormat();
  const { addFn, registerNew } = useRegisterNew();
  const [customer, article] = useScanColumns(api.sitescans);
  const columns: ColumnDef<Sitescan>[] = [
    customer!,
    { key: 'address', label: 'Website', width: 220, render: (n) => n.address },
    article!,
    { key: 'state', label: 'Status', width: 150, filter: 'select', filterOptions: STATE_OPTIONS, render: (n) => <SitescanStateChip state={n.state} /> },
    { key: 'score', label: 'Punkte', width: 110, render: (n) => (n.score === null ? '–' : `${n.score} von ${SITESCAN_MAX_SCORE}`) },
    { key: 'scannedAt', label: 'Gescannt', width: 170, filter: 'date', render: (n) => (n.scannedAt ? fmt.dateTime(n.scannedAt) : '–') },
    { key: 'createdAt', label: 'Erstellt', width: 170, filter: 'date', render: (n) => fmt.dateTime(n.createdAt) },
  ];
  return (
    <div className="space-y-4" data-testid="page-sitescan">
      <PageHeader title="SiteScan" icon={Gauge} subtitle="Website eines Kunden prüfen: vier Fragen, Tempo und Google. Das Ergebnis ist ein Bericht als PDF." onAdd={addFn ?? undefined} addLabel="SiteScan: neu anlegen" />
      <ResourceListPage<Sitescan>
        hideHeader
        listKey="sitescan"
        pageKey="sitescan"
        perm="files"
        entity="sitescan"
        service={api.sitescans}
        columns={columns}
        rowLabel={(n) => `SiteScan ${n.address}`}
        defaultSort={{ field: 'createdAt', direction: 'desc' }}
        onOpen={(n) => navigate(href(`sitescan/${n.id}`, 'system'))}
        onNew={() => navigate(href('sitescan/new', 'system'))}
        registerNew={registerNew}
        emptyTitle="Noch keine SiteScans."
      />
    </div>
  );
}
