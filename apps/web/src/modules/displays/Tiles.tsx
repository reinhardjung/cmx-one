/**
 * Kacheln der Displays (Regel 113): Liste und Editor. Eine Kachel entsteht in vier Schritten: Datenquelle, welche genau,
 * was anzeigen, Typ. „Typ“ zeigt dieselben echten Werte in jeder passenden Darstellung, die Auswahl erscheint gross in
 * der Vorschau. Im Vorlagen-Editor läuft derselbe Editor an Ort und Stelle (`embedded`), dessen Entwurf bleibt erhalten.
 */
import {
  ApiError,
  EMPTY_TILE,
  fitTile,
  TEMPLATE_DESIGNS,
  TILE_LIMITS,
  TILE_PERIODS,
  tileMetric,
  tilePeriodsFor,
  tileSource,
  tileTitle,
  tileTypeLabel,
  type AvailableTileSource,
  type DisplayTile,
  tileTypesFor,
  type DisplayTileInput,
  type RecordMeta,
  type TemplateDesign,
  type TilePeriod,
  type TileView, TILE_SOURCES, TILE_TYPES,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import {
  BarChart3,
  CreatableSelect,
  Database,
  EditorHeader,
  ErrorState,
  Eye,
  ForbiddenState,
  Gauge,
  LayoutDashboard,
  LoadingState,
  notify,
  NumberField,
  SectionCard,
  SelectField,
  SwitchField,
  Tabs,
  TextField,
  type ColumnDef, labelOptions,
} from '@cmx/core';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { localListService } from '../shared/localList';
import { NotesCard } from '../shared/NotesCard';
import { ResourceListPage } from '../shared/ResourceListPage';
import { designClass, TileCard } from './TileCard';
import { LightTextField } from '../shared/RichTextField';

type Row = DisplayTile & RecordMeta;
const toRow = (t: DisplayTile): Row => ({ ...t, createdBy: null, updatedBy: null, deletedAt: null, archived: false });
export const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
/** Schalter mit zwei oder drei Möglichkeiten, mit Beschriftung wie ein Feld */
export function Choice<K extends string>({ label, value, options, onChange, testId }: { label: string; value: K; options: readonly { key: K; label: string }[]; onChange: (k: K) => void; testId?: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <span className="cmx-label">{label}</span>
      <Tabs variant="pills" label={label} selected={value} onChange={onChange} tabs={options.map((o) => ({ key: o.key, label: o.label }))} />
    </div>
  );
}
/** Vorschau einer Kachel auf dem Hintergrund des Designs; Höhe folgt der Breite */
function Stage({ design, view, className, ratio = '3 / 2' }: { design: TemplateDesign; view: TileView | undefined; className?: string; ratio?: string }) {
  return (
    <div className={`${designClass(design)} ${className ?? ''}`} style={{ aspectRatio: ratio }}>
      {view ? <TileCard view={view} /> : <div className="cmx-tile" aria-hidden />}
    </div>
  );
}

export function TilesPage() {
  const [, id] = useRoute().segments;
  return id ? <TileEditor id={id} key={id} /> : <TilesList />;
}

/* ------------------------------------------------------------------------------- Liste */
function TilesList() {
  const { api } = useApp();
  const admin = useCan()('settings.manage');
  const { value, reload } = useLoad<DisplayTile[]>(() => (admin ? api.displayTiles.list() : Promise.resolve([])), [api, admin]);
  const ids = (value ?? []).map((t) => t.id);
  // Kachelansicht: jede Kachel mit ihren echten Werten
  const views = useLoad(async () => {
    const out: { id: string; view: TileView }[] = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await api.displayTiles.views(ids.slice(i, i + 100), 'internal')));
    return new Map(out.map((v) => [v.id, v.view]));
  }, [api, ids.join()]);
  const rows = useRef<Row[]>([]);
  rows.current = (value ?? []).map(toRow);
  const signature = rows.current.map((r) => `${r.id}:${r.version}`).join('|');
  const service = useMemo(() => {
    const text = (r: Row, k: string) =>
      k === 'source' ? (tileSource(r.source)?.label ?? '') : k === 'metric' ? (tileMetric(r.source, r.metric)?.label ?? '') : k === 'type' ? tileTypeLabel(r.type) : k === 'dashboard' ? (r.dashboard ? 'Ja' : 'Nein') : k === 'usedIn' ? r.usedIn.map((u) => u.name).join(', ') : String((r as unknown as Record<string, unknown>)[k] ?? '');
    return localListService<Row>({
      rows: () => rows.current,
      text,
      search: (r) => ['name', 'source', 'metric', 'type'].map((k) => text(r, k)).join(' '),
      remove: async (id) => {
        await api.displayTiles.remove(id);
        reload();
      },
      duplicate: async (id) => {
        const t = toRow(await api.displayTiles.duplicate(id));
        reload();
        return t;
      },
      what: 'Kacheln',
    });
  }, [api, reload]);
  if (!admin) return <ForbiddenState what="die Kacheln (nur Administration)" />;
  const columns: ColumnDef<Row>[] = [
    { key: 'name', label: 'Name', width: 260, primary: true, render: (t) => <span className="truncate">{t.name}</span> },
    { key: 'source', label: 'Datenquelle', width: 180, filter: 'suggest', filterOptions: labelOptions(TILE_SOURCES.map((x) => x.label)), render: (t) => tileSource(t.source)?.label ?? '–' },
    { key: 'metric', label: 'Zeigt', width: 230, filter: 'suggest', filterOptions: labelOptions(TILE_SOURCES.flatMap((x) => x.metrics.map((m) => m.label))), render: (t) => tileMetric(t.source, t.metric)?.label ?? '–' },
    { key: 'type', label: 'Typ', width: 160, filter: 'suggest', filterOptions: labelOptions(TILE_TYPES.map((x) => x.label)), render: (t) => tileTypeLabel(t.type) },
    { key: 'dashboard', label: 'Für Dashboards', width: 150, filter: 'suggest', filterOptions: labelOptions(['Ja', 'Nein']), render: (t) => (t.dashboard ? 'Ja' : 'Nein') },
    { key: 'usedIn', label: 'Vorlagen', width: 220, render: (t) => <span className="truncate">{t.usedIn.map((u) => u.name).join(', ') || '–'}</span> },
  ];
  return (
    <ResourceListPage<Row>
      listKey="display-tiles"
      pageKey="display-tiles"
      perm="settings"
      entity="display_tile"
      service={service}
      columns={columns}
      rowLabel={(t) => t.name}
      rowHref={(t) => href(`display-tiles/${t.id}`, 'display')}
      onNew={() => navigate(href('display-tiles/new', 'display'))}
      defaultSort={{ field: 'name', direction: 'asc' }}
      defaultView="grid"
      reloadKey={`${signature}#${views.value?.size ?? 0}`}
      noArchive
      permanentDelete
      emptyTitle="Noch keine Kacheln."
      renderCard={(t) => (
        <>
          <span className="block font-semibold truncate mb-3">{t.name}</span>
          <Stage design="light" view={views.value?.get(t.id)} className="-mr-8" />
        </>
      )}
    />
  );
}

/* ------------------------------------------------------------------------------- Editor */
/** Typen mit eigenem Inhalt: ohne Zeitraum, Grenzwerte oder Überschrift */
const PLAIN = ['clock', 'weather', 'text', 'camera'];
const NO_LIMITS = [...PLAIN, 'table', 'stacked'];

export function TileEditor({ id, embedded }: { id: string; embedded?: { onDone: (t: DisplayTile | null) => void } }) {
  const { api } = useApp();
  const admin = useCan()('settings.manage');
  const isNew = id === 'new';
  const [rec, setRec] = useState<DisplayTile | null>(null);
  const [d, setD] = useState<DisplayTileInput>(EMPTY_TILE);
  const [base, setBase] = useState(() => JSON.stringify(EMPTY_TILE));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, d);
  const [saving, setSaving] = useState(false);
  const [design, setDesign] = useState<TemplateDesign>('light');
  const sources = useLoad<AvailableTileSource[]>(() => (admin ? api.displayTiles.sources() : Promise.resolve([])), [api, admin]);
  const [views, setViews] = useState<TileView[]>([]);
  const [previewError, setPreviewError] = useState('');

  const apply = (r: DisplayTile) => {
    const { id: _i, usedIn: _u, createdAt: _c, updatedAt: _a, version: _v, ...input } = r;
    const next = { ...input, notes: r.notes ?? [] };
    setRec(r);
    setD(next);
    setBase(JSON.stringify(next));
  };
  useEffect(() => {
    if (isNew || !admin) return;
    api.displayTiles.get(id).then(
      (r) => (apply(r), setStatus('ready')),
      (e) => (setLoadError(errorMessage(e)), setStatus('error')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id]);
  // Vorschau: neu rechnen, wenn sich etwas an den Daten ändert (kurz warten, solange getippt wird)
  const camera = d.source === 'cameras';
  const pick = camera && !d.subjects.length;
  const { name: _n, notes: _o, title: _t, dashboard: _d, type: _y, text: _x, ...dataPart } = d;
  const signature = JSON.stringify({ ...dataPart, subjects: d.subjects.map((s) => s.id) });
  useEffect(() => {
    if (!admin || status !== 'ready' || pick) return;
    let alive = true;
    const t = setTimeout(() => {
      api.displayTiles.preview({ ...d, notes: undefined }).then(
        (v) => alive && (setViews(v), setPreviewError('')),
        (e) => alive && setPreviewError(errorMessage(e)),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, admin, status, pick, signature]);

  const dirty = status === 'ready' && JSON.stringify(d) !== base;
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  useUnsavedGuard(dirty, () => saveRef.current());
  if (!admin) return <ForbiddenState what="die Kacheln (nur Administration)" />;
  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error') return <ErrorState message={loadError} />;

  const back = () => (embedded ? embedded.onDone(null) : navigate(href('display-tiles', 'display')));
  const set = (p: Partial<DisplayTileInput>) => setD((x) => ({ ...x, ...p }));
  /** neue Quelle oder neuer Messwert: Typ, Zeitraum und Richtung passen sich an, ein noch vorgegebener Name auch */
  const refit = (p: Partial<DisplayTileInput>) =>
    setD((x) => {
      const own = x.name.trim() && x.name !== tileMetric(x.source, x.metric)?.label;
      const next = fitTile({ ...x, ...p, ...(p.source || p.metric ? { warn: null, crit: null, target: null } : {}) });
      const m = tileMetric(next.source, next.metric);
      return { ...next, better: p.source || p.metric ? (m?.better ?? next.better) : next.better, name: own ? x.name : (m?.label ?? x.name) };
    });
  const src = tileSource(d.source)!;
  const avail = sources.value?.find((s) => s.key === d.source);
  const metric = tileMetric(d.source, d.metric)!;
  // aus dem Messwert, nicht aus der Vorschau: die Auswahl steht sofort und schiebt beim Laden nichts nach unten
  const types = tileTypesFor(metric);
  const periods = tilePeriodsFor(metric, d.type);
  // gespeicherte Auswahl bleibt lesbar, auch wenn es die Quelle oder den Datensatz nicht mehr gibt
  const sourceOptions = [...(sources.value ?? []).map((s) => s.key), ...(sources.value && !avail ? [d.source] : [])].map((k) => ({ value: k, label: tileSource(k)!.label }));
  const metricOptions = src.metrics.filter((m) => !avail || avail.metrics.includes(m.key) || m.key === d.metric).map((m) => ({ value: m.key, label: m.label }));
  const known = avail?.subjects ?? [];
  const subjectOptions = [...known, ...d.subjects.filter((s) => !known.some((k) => k.id === s.id)).map((s) => ({ id: s.id, label: avail ? `${s.label} (gibt es nicht mehr)` : s.label }))];
  const chosen = views.find((v) => v.type === d.type);
  const shown = (v: TileView | undefined): TileView | undefined => v && { ...v, title: tileTitle(d), text: d.text || (v.type === 'text' ? 'Dein Text' : ''), better: d.better, warn: d.warn, crit: d.crit, target: d.target };

  const save = async (): Promise<DisplayTile | null> => {
    setSaving(true);
    setErr(null);
    try {
      const r = await api.displayTiles.save(rec?.id, d, rec?.version);
      apply(r);
      leaveGuard.markSaved();
      notify.success('Gespeichert');
      if (embedded) embedded.onDone(r);
      else if (isNew) navigate(href(`display-tiles/${r.id}`, 'display'), { replace: true });
      return r;
    } catch (e) {
      setErr(e);
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  saveRef.current = save;
  const used = rec?.usedIn.length ?? 0;
  const message = pick ? 'Bitte rechts eine Kamera wählen.' : previewError;
  const field = (node: ReactNode) => <div>{node}</div>;

  return (
    <div className="pb-6" data-testid="tile-editor">
      <EditorHeader
        title={isNew ? 'Neue Kachel' : rec?.name || 'Kachel'}
        subtitle={used ? `Kachel · verwendet in ${used === 1 ? '1 Vorlage' : `${used} Vorlagen`}` : 'Kachel'}
        onAdd={embedded ? undefined : () => navigate(href('display-tiles/new', 'display'), { force: true })}
        addLabel="Kachel: neu anlegen"
        dirty={dirty}
        onBack={back}
        onCancel={() => (dirty && rec && !embedded ? (apply(rec), notify.info('Änderungen verworfen')) : back())}
        onSave={() => void save()}
        saving={saving}
        extraActions={
          embedded ? undefined : (
            <EditorActions
              record={rec}
              noun="Kachel"
              readOnly={false}
              canDelete
              dirty={dirty}
              onDuplicate={(rid) => api.displayTiles.duplicate(rid)}
              onRemove={(rid) => api.displayTiles.remove(rid)}
              onDuplicated={(rid) => navigate(href(`display-tiles/${rid}`, 'display'))}
              onDone={back}
              permanent={{ label: 'Kachel löschen', question: 'Kachel löschen?', message: 'Die Kachel wird endgültig gelöscht.', done: 'Kachel gelöscht' }}
              testIdPrefix="tile"
            />
          )
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Vorschau" icon={Eye} actions={<Tabs variant="pills" label="Design der Vorschau" selected={design} onChange={setDesign} tabs={TEMPLATE_DESIGNS.map((x) => ({ key: x.key, label: x.label }))} />}>
            <div className={`${designClass(design)} rounded-2xl p-6 grid place-items-center`} style={{ background: 'var(--t-scene)' }} data-testid="tile-preview">
              {message ? <p className="py-24 text-sm" style={{ color: 'var(--t-sec)' }}>{message}</p> : <Stage design={design} view={shown(chosen)} className="w-full max-w-[600px]" ratio="16 / 9" />}
            </div>
          </SectionCard>
          {types.length > 1 && !pick ? (
            <SectionCard title="Typ" icon={BarChart3}>
              <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" role="radiogroup" aria-label="Typ" data-testid="tile-types">
                {types.map(({ key }) => {
                  const on = key === d.type;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setD((x) => fitTile({ ...x, type: key }))}
                      className={`rounded-2xl border-2 p-2 text-sm font-medium cursor-pointer ${on ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)] hover:bg-[var(--default)]'}`}
                      data-testid={`tile-type-${key}`}
                    >
                      <Stage design={design} view={shown(views.find((v) => v.type === key))} className="pointer-events-none" />
                      <span className="block pt-2 pb-1">{tileTypeLabel(key)}</span>
                    </button>
                  );
                })}
              </div>
              {fieldError(err, 'type') ? <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{fieldError(err, 'type')}</p> : null}
            </SectionCard>
          ) : null}
          <NotesCard notes={d.notes ?? []} onChange={(notes) => set({ notes })} errors={err instanceof ApiError ? Object.fromEntries(err.fieldErrors.map((f) => [f.field, f.message])) : undefined} origin={`Kachel „${d.name}“`} />
        </div>
        <EditorAside>
          <SectionCard title="Daten" icon={Database}>
            <div className="space-y-3">
              {field(<TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={fieldError(err, 'name')} maxLength={TILE_LIMITS.name} autoFocus={isNew} data-testid="tile-name" />)}
              {field(<SelectField label="Datenquelle" required allowEmpty={false} value={d.source} onChange={(v) => v && v !== d.source && refit({ source: v, subjects: [], metric: sources.value?.find((s) => s.key === v)?.metrics[0] ?? '' })} options={sourceOptions} error={fieldError(err, 'source')} data-testid="tile-source" />)}
              {src.subject
                ? field(
                    <CreatableSelect
                      multiple
                      label={`Welche ${src.subject.label}`}
                      type="search"
                      options={subjectOptions}
                      pending={[]}
                      onPendingChange={() => undefined}
                      canCreate={false}
                      value={d.subjects.map((s) => s.id)}
                      onChange={(v) => set({ subjects: ((v as string[] | null) ?? []).map((sid) => d.subjects.find((s) => s.id === sid) ?? { id: sid, label: known.find((k) => k.id === sid)?.label ?? '' }) })}
                      placeholder={src.subject.all}
                      error={fieldError(err, 'subjects')}
                      data-testid="tile-subjects"
                    />,
                  )
                : null}
              {metricOptions.length > 1 ? field(<SelectField label="Was anzeigen" required allowEmpty={false} value={d.metric} onChange={(v) => v && v !== d.metric && refit({ metric: v })} options={metricOptions} error={fieldError(err, 'metric')} data-testid="tile-metric" />) : null}
              {d.type === 'text' ? field(<LightTextField label="Text" required rows={4} value={d.text} onChange={(v) => set({ text: v })} error={fieldError(err, 'text')} data-testid="tile-text" />) : null}
              {periods.length ? field(<SelectField<TilePeriod> label="Zeitraum" required allowEmpty={false} value={d.period} onChange={(v) => v && set({ period: v })} options={periods.map((p) => ({ value: p, label: TILE_PERIODS.find((x) => x.key === p)!.label }))} error={fieldError(err, 'period')} data-testid="tile-period" />) : null}
              {d.type !== 'text' && d.type !== 'clock' ? field(<TextField label="Überschrift" value={d.title} onChange={(v) => set({ title: v })} placeholder={metric.label} error={fieldError(err, 'title')} maxLength={TILE_LIMITS.title} data-testid="tile-title" />) : null}
              {d.type === 'number' && metric.kind !== 'now' ? field(<SwitchField label="Mit dem Zeitraum davor vergleichen" checked={d.compare} onChange={(v) => set({ compare: v })} />) : null}
            </div>
          </SectionCard>
          {NO_LIMITS.includes(d.type) ? null : (
            <SectionCard title="Grenzwerte" icon={Gauge}>
              <div className="space-y-3">
                <Choice label="Gut ist" value={d.better} options={[{ key: 'less', label: 'Weniger' }, { key: 'more', label: 'Mehr' }]} onChange={(v) => set({ better: v })} testId="tile-better" />
                <div className="grid grid-cols-2 gap-3">
                  <NumberField label={d.better === 'less' ? 'Gelb ab' : 'Gelb bis'} value={d.warn} onChange={(v) => set({ warn: v })} error={fieldError(err, 'warn')} data-testid="tile-warn" />
                  <NumberField label={d.better === 'less' ? 'Rot ab' : 'Rot bis'} value={d.crit} onChange={(v) => set({ crit: v })} error={fieldError(err, 'crit')} data-testid="tile-crit" />
                </div>
                {d.type === 'number' || d.type === 'gauge' ? <NumberField label="Ziel" required={d.type === 'gauge' && metric.unit !== 'percent'} value={d.target} onChange={(v) => set({ target: v })} error={fieldError(err, 'target')} data-testid="tile-target" /> : null}
              </div>
            </SectionCard>
          )}
          <SectionCard title="Dashboards" icon={LayoutDashboard}>
            <div data-testid="tile-dashboard">
              <SwitchField label="Für Dashboards freigeben" checked={d.dashboard} onChange={(v) => set({ dashboard: v })} />
            </div>
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
