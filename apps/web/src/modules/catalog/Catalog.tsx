import { DateField,
  ActionMenu,
  Button,
  Checkbox,
  ColumnConfigDialog,
  ConfirmDialog,
  CreatableSelect,
  DataTable,
  defaultColumnState,
  Dialog,
  EmptyState,
  ErrorState,
  FileDrop,
  ForbiddenState,
  FormGrid,
  IconButton,
  LoadingState,
  MiniProgress,
  notify,
  NumberField,
  PageHeader,
  Pencil,
  Plus,
  RadioGroup,
  SectionCard,
  SelectField,
  Settings,
  SimulatedBadge,
  StatTile,
  StatusChip,
  SubCard,
  SwitchField,
  Tabs,
  TextField,
  Trash2,
  Users,
  User,
  type ColumnDef,
  type PendingValue,
  type TableQueryState, LayoutGrid,
} from '@cmx/core';
import { useState } from 'react';
import { PAGE_TEXT } from '../../app/nav';
import { LightTextField } from '../shared/RichTextField';

interface Row {
  id: string;
  name: string;
  org: string;
  status: 'Aktiv' | 'Warnung';
}
const ROWS: Row[] = [
  { id: '1', name: 'Alex Sommer', org: 'Atelier Nord', status: 'Aktiv' },
  { id: '2', name: 'Kim Berger', org: 'Bergwerk Studio', status: 'Warnung' },
];

/** CMX-Core-Katalog: zentrale Komponenten und Zustände (Phase 1, visuelle Prüfgrundlage). */
export function Catalog() {
  const [text, setText] = useState('Beispiel');
  const [long, setLong] = useState('');
  const [num, setNum] = useState<number | null>(12.5);
  const [sel, setSel] = useState<'a' | 'b' | null>('a');
  const [chk, setChk] = useState(true);
  const [radio, setRadio] = useState<'x' | 'y'>('x');
  const [sw, setSw] = useState(false);
  const [tab, setTab] = useState<'a' | 'b'>('a');
  const [pending, setPending] = useState<PendingValue[]>([]);
  const [multi, setMulti] = useState<string[]>(['1']);
  const [single, setSingle] = useState<string | null>(null);
  const [dlg, setDlg] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [cols, setCols] = useState(false);
  const [tableState, setTableState] = useState<'ready' | 'loading' | 'error' | 'forbidden' | 'empty'>('ready');
  const [q, setQ] = useState<TableQueryState>({ page: 1, pageSize: 25, filters: {} });
  const [selected, setSelected] = useState<string[]>([]);
  const columns: ColumnDef<Row>[] = [
    { key: 'name', label: 'Name', width: 200, primary: true, render: (r) => r.name },
    { key: 'org', label: 'Organisation', width: 200, render: (r) => r.org },
    { key: 'status', label: 'Status', width: 140, render: (r) => <StatusChip tone={r.status === 'Aktiv' ? 'success' : 'warning'}>{r.status}</StatusChip> },
  ];
  const [colState, setColState] = useState(defaultColumnState(columns));
  const opts = [
    { id: '1', label: 'Kunde' },
    { id: '2', label: 'Team' },
  ];
  const t = PAGE_TEXT.catalog!;
  return (
    <div className="space-y-6 pb-10" data-testid="page-catalog">
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <SectionCard title="Schaltflächen" icon={LayoutGrid}>
        <div className="flex flex-wrap gap-2 items-center">
          <Button variant="primary">Speichern</Button>
          <Button>Abbrechen</Button>
          <Button variant="secondary">Sekundär</Button>
          <Button variant="tertiary">Tertiär</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Löschen</Button>
          <Button variant="danger-soft">Gefahr leicht</Button>
          <Button isDisabled>Deaktiviert</Button>
          <Button variant="primary" isPending>
            Speichert …
          </Button>
          <IconButton icon={Plus} label="Hinzufügen" />
          <IconButton icon={Pencil} label="Bearbeiten" variant="outline" />
          <IconButton icon={Settings} label="Aktiv" isActive />
          <IconButton icon={Trash2} label="Deaktiviert" isDisabled />
          <ActionMenu
            actions={[
              { key: 'e', label: 'Bearbeiten', icon: Pencil, onAction: () => notify.info('Bearbeiten') },
              { key: 'd', label: 'Löschen', icon: Trash2, danger: true, onAction: () => notify.error('Löschen') },
            ]}
          />
        </div>
      </SectionCard>
      <SectionCard title="Formularfelder" icon={LayoutGrid}>
        <FormGrid cols={3}>
          <TextField label="Textfeld" required value={text} onChange={setText} />
          <TextField label="Mit Fehler" value="" onChange={() => undefined} error="Dieses Feld ist erforderlich." />
          <TextField label="Deaktiviert" value="nicht änderbar" onChange={() => undefined} disabled />
          <NumberField label="Zahl" value={num} onChange={setNum} />
          <DateField label="Datum" value="2026-11-26" onChange={() => undefined} />
          <TextField label="Mit Hinweis" value="" onChange={() => undefined} hint="Zusätzliche Erklärung" />
          <SelectField label="Auswahl" value={sel} onChange={setSel} options={[{ value: 'a', label: 'Option A' }, { value: 'b', label: 'Option B' }]} />
          <CreatableSelect label="Creatable (mehrfach)" type="demo" options={opts} pending={pending} onPendingChange={setPending} multiple value={multi} onChange={(v) => setMulti((v as string[]) ?? [])} canCreate />
          <CreatableSelect label="Creatable (ohne Anlegerecht)" type="demo" options={opts} pending={pending} onPendingChange={setPending} value={single} onChange={(v) => setSingle(v as string | null)} canCreate={false} />
        </FormGrid>
        <LightTextField label="Mehrzeilig" className="mt-3" value={long} onChange={setLong} />
        <div className="mt-4 flex flex-wrap gap-6 items-end">
          <Checkbox label="Checkbox" checked={chk} onChange={setChk} />
          <Checkbox label="Deaktiviert" checked={false} onChange={() => undefined} isDisabled />
          <RadioGroup label="Radio" value={radio} onChange={setRadio} options={[{ value: 'x', label: 'Erste' }, { value: 'y', label: 'Zweite' }]} />
          <SwitchField label="Schalter" checked={sw} onChange={setSw} />
        </div>
        {pending.length ? <p className="mt-2 text-xs text-[var(--muted)]">Vorgemerkt (wird erst beim Speichern angelegt): {pending.map((p) => p.label).join(', ')}</p> : null}
      </SectionCard>
      <SectionCard title="Status, Fortschritt, Kacheln" icon={LayoutGrid}>
        <div className="flex flex-wrap gap-2 items-center">
          <StatusChip>Neutral</StatusChip>
          <StatusChip tone="accent">Kunde</StatusChip>
          <StatusChip tone="success">Aktiv</StatusChip>
          <StatusChip tone="warning">Warnung</StatusChip>
          <StatusChip tone="danger">Fehler</StatusChip>
          <MiniProgress value={34} label="RAM" />
          <MiniProgress value={84} label="RAM" />
          <MiniProgress value={94} label="RAM" />
          <SimulatedBadge />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile value={6} label="Kontakte" hint="Personen und Organisationen" icon={Users} onRemove={() => undefined} />
        </div>
        <div className="mt-4">
          <Tabs label="Beispielreiter" selected={tab} onChange={setTab} tabs={[{ key: 'a', label: 'Allgemein' }, { key: 'b', label: 'Server', count: 6 }]} />
        </div>
      </SectionCard>
      <SectionCard title="Unterkarte" icon={LayoutGrid} onAdd={() => undefined}>
        <SubCard title="Ansprechpartner 1 · Ada" icon={User} isDefault onRemove={() => undefined}>
          <FormGrid cols={3}>
            <TextField label="Vorname" value="Ada" onChange={() => undefined} />
            <TextField label="Nachname" value="" onChange={() => undefined} />
          </FormGrid>
        </SubCard>
      </SectionCard>
      <SectionCard title="Tabelle (Referenzmuster Kontakte)" icon={LayoutGrid}>
        <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Tabellenzustand">
          {(['ready', 'loading', 'empty', 'error', 'forbidden'] as const).map((s) => (
            <Button key={s} size="sm" variant={tableState === s ? 'primary' : 'outline'} onPress={() => setTableState(s)}>
              {{ ready: 'Daten', loading: 'Laden', empty: 'Leer', error: 'Fehler', forbidden: 'Keine Rechte' }[s]}
            </Button>
          ))}
          <Button size="sm" onPress={() => setCols(true)}>
            Spalten konfigurieren
          </Button>
        </div>
        <DataTable<Row>
          listKey="catalog"
          caption="Beispieltabelle"
          columns={columns}
          columnState={colState}
          rows={tableState === 'empty' ? [] : ROWS}
          total={tableState === 'empty' ? 0 : ROWS.length}
          rowKey={(r) => r.id}
          query={q}
          onQueryChange={setQ}
          status={tableState === 'empty' ? 'ready' : tableState}
          errorMessage="Simulierter Fehler"
          onRetry={() => setTableState('ready')}
          selected={selected}
          onSelectedChange={setSelected}
          rowActions={() => [{ key: 'x', label: 'Bearbeiten', onAction: () => undefined }]}
        />
        <ColumnConfigDialog open={cols} onClose={() => setCols(false)} columns={columns} state={colState} onSave={setColState} />
      </SectionCard>
      <SectionCard title="Zustände" icon={LayoutGrid}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="cmx-subcard">
            <LoadingState rows={2} />
          </div>
          <div className="cmx-subcard">
            <EmptyState description="Lege einen ersten Eintrag an." action={<Button variant="primary">Anlegen</Button>} />
          </div>
          <div className="cmx-subcard">
            <ErrorState message="Der Server antwortet nicht." onRetry={() => undefined} />
          </div>
          <div className="cmx-subcard">
            <ForbiddenState />
          </div>
        </div>
      </SectionCard>
      <SectionCard title="Dialoge, Meldungen, Upload" icon={LayoutGrid}>
        <div className="flex flex-wrap gap-2">
          <Button onPress={() => setDlg(true)}>Dialog öffnen</Button>
          <Button onPress={() => setConfirm(true)}>Bestätigung</Button>
          <Button onPress={() => notify.success('Gespeichert')}>Erfolgsmeldung</Button>
          <Button onPress={() => notify.error('Fehler', 'Details zum Fehler')}>Fehlermeldung</Button>
        </div>
        <div className="mt-4 max-w-md">
          <FileDrop onFiles={(f) => notify.info(`${f.length} Datei(en) abgelegt`)} uploads={[{ key: 'a', name: 'Bericht.pdf', progress: 60, state: 'uploading' }, { key: 'b', name: 'Foto.png', progress: 100, state: 'done' }, { key: 'c', name: 'tool.exe', progress: 0, state: 'error', error: 'Dateityp nicht erlaubt' }]} />
        </div>
        <Dialog open={dlg} onClose={() => setDlg(false)} title="Beispieldialog" footer={<Button variant="primary" onPress={() => setDlg(false)}>OK</Button>}>
          <p className="text-sm">Ergänzende Dialoge sind modal; Hauptdatensätze werden auf eigenen Seiten bearbeitet.</p>
        </Dialog>
        <ConfirmDialog open={confirm} title="Wirklich löschen?" message="Dieser Vorgang verschiebt den Eintrag in den Papierkorb." danger confirmLabel="Löschen" onClose={() => setConfirm(false)} onConfirm={() => setConfirm(false)} />
      </SectionCard>
    </div>
  );
}
