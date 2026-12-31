/**
 * Vorlagen der Displays (Regel 113): Kacheln auf einem Raster (quer 12 × 6, hoch 6 × 12). Rechts anklicken setzt eine
 * Kachel auf den ersten freien Platz, auf dem Bildschirm lässt sie sich verschieben und an den Ecken ziehen. „+“ neben
 * „Kacheln“ legt direkt eine neue an. Die mitgelieferten Vorlagen stehen als
 * gewöhnliche in der Liste (Regel 130), das Menü neben „+“ legt sie frisch an. Die Auswahl der Kacheln zeigt echte Werte.
 */
import {
  canPlace,
  displayTemplateIssues,
  EMPTY_TEMPLATE,
  freePlace,
  movePlace,
  publicBlock,
  READY_TEMPLATES,
  rearrange,
  TEMPLATE_DESIGNS,
  TEMPLATE_TILES_MAX,
  templateGrid,
  tileMinSize,
  tileSource,
  tileTypeLabel,
  type AvailableTileSource,
  type DisplayTemplate,
  type DisplayTemplateInput,
  type DisplayTile,
  type RecordMeta,
  type TemplateDesign,
  type TemplateFormat,
  type TemplatePlace,
  type TemplateUsage,
  ApiError,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Check, EditorHeader, ErrorState, ForbiddenState, LayoutGrid, LayoutTemplate, LoadingState, Monitor, notify, Pencil, Plus, SectionCard, SelectField, Tabs, TextField, X, type ColumnDef, labelOptions } from '@cmx/core';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useUnsavedGuard } from '../../app/hooks';
import { href, leaveGuard, navigate, useRoute } from '../../app/router';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { localListService } from '../shared/localList';
import { NotesCard } from '../shared/NotesCard';
import { ResourceListPage } from '../shared/ResourceListPage';
import { TemplatePreview, useCompany, useTileViews } from './TemplatePreview';
import { screenCell, SCREEN_GAP, TemplateScreen, type ScreenTile } from './TemplateScreen';
import { designClass, TILE_ICONS, TileCard } from './TileCard';
import { Choice, fieldError, TileEditor } from './Tiles';

const FORMATS: { key: TemplateFormat; label: string }[] = [
  { key: 'landscape', label: 'Quer' },
  { key: 'portrait', label: 'Hoch' },
];
const USAGES: { key: TemplateUsage; label: string }[] = [
  { key: 'public', label: 'Öffentlich' },
  { key: 'internal', label: 'Intern' },
];
const labelOf = (list: readonly { key: string; label: string }[], k: string) => list.find((x) => x.key === k)?.label ?? k;

export function TemplatesPage() {
  const [, id] = useRoute().segments;
  return id ? <TemplateEditor id={id} key={id} /> : <TemplatesList />;
}

/* ------------------------------------------------------------------------------- Liste */
type Row = DisplayTemplate & RecordMeta;
const toRow = (t: DisplayTemplate): Row => ({ ...t, createdBy: null, updatedBy: null, deletedAt: null, archived: false });

function TemplatesList() {
  const { api } = useApp();
  const admin = useCan()('settings.manage');
  const { value, reload } = useLoad<DisplayTemplate[]>(() => (admin ? api.displayTemplates.list() : Promise.resolve([])), [api, admin]);
  const rows = useRef<Row[]>([]);
  rows.current = (value ?? []).map(toRow);
  const signature = rows.current.map((r) => `${r.id}:${r.version}`).join('|');
  const service = useMemo(() => {
    const text = (r: Row, k: string) => (k === 'format' ? labelOf(FORMATS, r.format) : k === 'usage' ? labelOf(USAGES, r.usage) : k === 'tiles' ? String(r.tiles.length) : k === 'usedOn' ? r.usedOn.map((u) => u.name).join(', ') : String((r as unknown as Record<string, unknown>)[k] ?? ''));
    return localListService<Row>({
      rows: () => rows.current,
      text,
      search: (r) => r.name,
      sortValue: (r, k) => (k === 'tiles' ? r.tiles.length : text(r, k)),
      remove: async (id) => {
        await api.displayTemplates.remove(id);
        reload();
      },
      duplicate: async (id) => {
        const t = toRow(await api.displayTemplates.duplicate(id));
        reload();
        return t;
      },
      what: 'Vorlagen',
    });
  }, [api, reload]);
  if (!admin) return <ForbiddenState what="die Vorlagen (nur Administration)" />;
  const open = (id: string) => navigate(href(`display-templates/${id}`, 'display'));
  const copyReady = async (key: string) => {
    try {
      open((await api.displayTemplates.copyReady(key)).id);
    } catch (e) {
      notify.error('Vorlage nicht angelegt', errorMessage(e));
    }
  };
  const columns: ColumnDef<Row>[] = [
    { key: 'name', label: 'Name', width: 260, primary: true, render: (t) => <span className="truncate">{t.name}</span> },
    { key: 'usage', label: 'Einsatz', width: 130, filter: 'suggest', filterOptions: labelOptions(USAGES.map((x) => x.label)), render: (t) => labelOf(USAGES, t.usage) },
    { key: 'format', label: 'Format', width: 120, filter: 'suggest', filterOptions: labelOptions(FORMATS.map((x) => x.label)), render: (t) => labelOf(FORMATS, t.format) },
    { key: 'tiles', label: 'Kacheln', width: 120, render: (t) => t.tiles.length },
    { key: 'usedOn', label: 'Displays', width: 240, render: (t) => <span className="truncate">{t.usedOn.map((u) => u.name).join(', ') || '–'}</span> },
  ];
  return (
    <ResourceListPage<Row>
      listKey="display-templates"
      pageKey="display-templates"
      perm="settings"
      entity="display_template"
      service={service}
      columns={columns}
      rowLabel={(t) => t.name}
      rowHref={(t) => href(`display-templates/${t.id}`, 'display')}
      onNew={() => open('new')}
      addActions={[
        { key: 'empty', label: 'Leere Vorlage', icon: Plus, onAction: () => open('new') },
        ...READY_TEMPLATES.map((r) => ({ key: r.key, label: `Mitgelieferte „${r.name}“ frisch anlegen`, icon: LayoutTemplate, onAction: () => void copyReady(r.key) })),
      ]}
      defaultSort={{ field: 'name', direction: 'asc' }}
      defaultView="grid"
      reloadKey={signature}
      noArchive
      permanentDelete
      emptyTitle="Noch keine Vorlagen."
      renderCard={(t) => (
        <>
          <span className="block font-semibold truncate">{t.name}</span>
          <span className="block text-sm text-[var(--muted)] truncate mb-3">{`${labelOf(USAGES, t.usage)} · ${t.usedOn.length === 1 ? '1 Display' : `${t.usedOn.length} Displays`}`}</span>
          <div className={t.format === 'portrait' ? '-mr-8 max-w-[45%]' : '-mr-8'}>
            <TemplatePreview template={t} />
          </div>
        </>
      )}
    />
  );
}

/* ------------------------------------------------------------------------------- Editor */
type Drag = { id: string; mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; px: number; py: number; from: TemplatePlace[]; scale: number };

function TemplateEditor({ id }: { id: string }) {
  const { api } = useApp();
  const admin = useCan()('settings.manage');
  const isNew = id === 'new';
  const [rec, setRec] = useState<DisplayTemplate | null>(null);
  const [d, setD] = useState<DisplayTemplateInput>(EMPTY_TEMPLATE);
  const [base, setBase] = useState(() => JSON.stringify(EMPTY_TEMPLATE));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, d);
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  /** nur für die Vorschau: Hell oder Dunkel wählt das Display */
  const [design, setDesign] = useState<TemplateDesign>('dark');
  /** Kachel-Editor an Ort und Stelle: Kennung oder „new“ */
  const [tileId, setTileId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const tiles = useLoad<DisplayTile[]>(() => (admin ? api.displayTiles.list() : Promise.resolve([])), [api, admin, tick]);
  const sources = useLoad<AvailableTileSource[]>(() => (admin ? api.displayTiles.sources() : Promise.resolve([])), [api, admin]);
  const views = useTileViews(d.tiles.map((t) => t.tileId), d.usage, [tick]);
  const gallery = useTileViews((tiles.value ?? []).map((t) => t.id), 'internal', [tick]);
  const company = useCompany();
  const drag = useRef<Drag | null>(null);

  const apply = (r: DisplayTemplate) => {
    const next: DisplayTemplateInput = { name: r.name, usage: r.usage, format: r.format, tiles: r.tiles, notes: r.notes ?? [] };
    setRec(r);
    setD(next);
    setBase(JSON.stringify(next));
  };
  useEffect(() => {
    if (isNew || !admin) return;
    api.displayTemplates.get(id).then(
      (r) => (apply(r), setStatus('ready')),
      (e) => (setLoadError(errorMessage(e)), setStatus('error')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id]);
  const dirty = status === 'ready' && JSON.stringify(d) !== base;
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  useUnsavedGuard(dirty, () => saveRef.current());
  if (!admin) return <ForbiddenState what="die Vorlagen (nur Administration)" />;
  if (status === 'loading') return <LoadingState rows={6} />;
  if (status === 'error') return <ErrorState message={loadError} />;

  const all = tiles.value ?? [];
  const tileOf = (tid: string) => all.find((t) => t.id === tid);
  const typeOf = (tid: string) => tileOf(tid)?.type ?? 'number';
  const publicCameras = new Set(sources.value?.find((s) => s.key === 'cameras')?.publicSubjects ?? []);
  const set = (p: Partial<DisplayTemplateInput>) => setD((x) => ({ ...x, ...p }));
  const back = () => navigate(href('display-templates', 'display'));
  const add = (t: DisplayTile) => {
    if (d.tiles.length >= TEMPLATE_TILES_MAX) return notify.info('Vorlage ist voll', `Höchstens ${TEMPLATE_TILES_MAX} Kacheln.`);
    const box = freePlace(d.tiles, d.format, t.type);
    if (!box) return notify.info('Kein freier Platz', 'Bitte zuerst eine Kachel verkleinern oder entfernen.');
    set({ tiles: [...d.tiles, { tileId: t.id, ...box }] });
    setSel(t.id);
  };
  const remove = (tid: string) => {
    set({ tiles: d.tiles.filter((t) => t.tileId !== tid) });
    setSel((s) => (s === tid ? null : s));
  };
  /** Grösse ändern: braucht es Platz nach links oder oben, rückt die Kachel nach */
  const sized = (p: TemplatePlace, w: number, h: number): TemplatePlace[] | null => {
    const g = templateGrid(d.format);
    return movePlace(d.tiles, p.tileId, { x: Math.min(p.x, g.cols - w), y: Math.min(p.y, g.rows - h), w, h }, d.format);
  };
  const setFormat = (format: TemplateFormat) => {
    const next = rearrange(d.tiles, format, typeOf);
    if (next.length < d.tiles.length) notify.info('Nicht alle Kacheln haben Platz', `${d.tiles.length - next.length} entfernt. „Abbrechen“ holt den gespeicherten Stand zurück.`);
    set({ format, tiles: next });
  };

  const save = async (): Promise<DisplayTemplate | null> => {
    setSaving(true);
    setErr(null);
    try {
      const issues = displayTemplateIssues(d, tileOf, publicCameras);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      const r = await api.displayTemplates.save(rec?.id, d, rec?.version);
      apply(r);
      leaveGuard.markSaved();
      notify.success('Gespeichert');
      if (isNew) navigate(href(`display-templates/${r.id}`, 'display'), { replace: true });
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

  if (tileId)
    return (
      <TileEditor
        id={tileId}
        embedded={{
          onDone: (t) => {
            const isNewTile = tileId === 'new';
            setTileId(null);
            if (!t) return;
            setTick((x) => x + 1);
            if (isNewTile) add(t);
          },
        }}
      />
    );

  /* Verschieben und Grösse ziehen: gerechnet wird immer ab dem Stand beim Anfassen */
  const start = (e: PointerEvent, p: string, mode: Drag['mode'], scale: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    (e.currentTarget.closest('[data-place]') as HTMLElement | null)?.focus({ preventScroll: true });
    setSel(p);
    drag.current = { id: p, mode, px: e.clientX, py: e.clientY, from: d.tiles, scale };
  };
  const move = (e: PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const cell = screenCell(d.format);
    const dx = Math.round((e.clientX - g.px) / (cell.stepX * g.scale));
    const dy = Math.round((e.clientY - g.py) / (cell.stepY * g.scale));
    const p = g.from.find((t) => t.tileId === g.id)!;
    const grid = templateGrid(d.format);
    const min = tileMinSize(typeOf(g.id));
    let box = { x: p.x, y: p.y, w: p.w, h: p.h };
    if (g.mode === 'move') box = { ...box, x: Math.max(0, Math.min(grid.cols - p.w, p.x + dx)), y: Math.max(0, Math.min(grid.rows - p.h, p.y + dy)) };
    else {
      if (g.mode === 'ne' || g.mode === 'se') box.w = Math.max(min.w, Math.min(grid.cols - p.x, p.w + dx));
      else {
        box.x = Math.max(0, Math.min(p.x + p.w - min.w, p.x + dx));
        box.w = p.x + p.w - box.x;
      }
      if (g.mode === 'sw' || g.mode === 'se') box.h = Math.max(min.h, Math.min(grid.rows - p.y, p.h + dy));
      else {
        box.y = Math.max(0, Math.min(p.y + p.h - min.h, p.y + dy));
        box.h = p.y + p.h - box.y;
      }
    }
    const next = movePlace(g.from, g.id, box, d.format);
    if (next) set({ tiles: next });
  };
  const end = () => (drag.current = null);
  const key = (e: KeyboardEvent, p: TemplatePlace) => {
    if (e.key === 'Delete' || e.key === 'Backspace') return e.preventDefault(), remove(p.tileId);
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const min = tileMinSize(typeOf(p.tileId));
    const box = e.shiftKey ? { ...p, w: Math.max(min.w, p.w + step[0]!), h: Math.max(min.h, p.h + step[1]!) } : { ...p, x: p.x + step[0]!, y: p.y + step[1]! };
    const next = movePlace(d.tiles, p.tileId, { x: box.x, y: box.y, w: box.w, h: box.h }, d.format);
    if (next) set({ tiles: next });
  };
  const wrap = (t: ScreenTile, card: ReactNode, scale: number) => {
    const on = sel === t.key;
    const name = tileOf(t.key)?.name ?? 'Kachel';
    const z = 1 / Math.max(scale, 0.05);
    return (
      <div
        data-place={t.key}
        role="group"
        tabIndex={0}
        data-selected={on || undefined}
        aria-label={`${name}, ${t.w} × ${t.h}`}
        className="absolute inset-0 touch-none cursor-move outline-none group"
        onPointerDown={(e) => start(e, t.key, 'move', scale)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onFocus={() => setSel(t.key)}
        onKeyDown={(e) => key(e, { tileId: t.key, x: t.x, y: t.y, w: t.w, h: t.h })}
        data-testid="placed-tile"
      >
        <div className="size-full pointer-events-none">{card}</div>
        {on ? <div className="absolute pointer-events-none" style={{ inset: -4 * z, borderRadius: 24 + 4 * z, border: `${3 * z}px solid var(--accent)` }} /> : null}
        {on ? (
          <span className="absolute pointer-events-none font-semibold text-white bg-[var(--accent)]" style={{ left: '50%', bottom: -11 * z, transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontSize: 12 * z, padding: `${2 * z}px ${8 * z}px`, borderRadius: 6 * z }} data-testid="tile-size">
            {t.w} × {t.h}
          </span>
        ) : null}
        {on
          ? (['nw', 'ne', 'sw', 'se'] as const).map((c) => (
              <span
                key={c}
                onPointerDown={(e) => start(e, t.key, c, scale)}
                className="absolute rounded-full bg-white border-[var(--accent)] touch-none"
                style={{ width: 14 * z, height: 14 * z, borderWidth: 3 * z, borderStyle: 'solid', cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize', [c[0] === 'n' ? 'top' : 'bottom']: -9 * z, [c[1] === 'w' ? 'left' : 'right']: -9 * z }}
                data-testid={`handle-${c}`}
              />
            ))
          : null}
        <button
          type="button"
          aria-label={`${name} entfernen`}
          title="Entfernen"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => (e.stopPropagation(), remove(t.key))}
          className={`absolute grid place-items-center rounded-full bg-[var(--surface)] text-[var(--foreground)] border border-[var(--border)] shadow cursor-pointer ${on ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
          style={{ width: 24 * z, height: 24 * z, top: 8 * z, right: 8 * z }}
          data-testid="remove-tile"
        >
          <X size={14 * z} aria-hidden />
        </button>
      </div>
    );
  };

  const used = rec?.usedOn.length ?? 0;
  const place = d.tiles.find((t) => t.tileId === sel);
  const chosen = place && tileOf(place.tileId);
  const grid = templateGrid(d.format);
  const sizes = (axis: 'w' | 'h') => {
    if (!place) return [];
    const min = tileMinSize(typeOf(place.tileId))[axis];
    return Array.from({ length: (axis === 'w' ? grid.cols : grid.rows) - min + 1 }, (_, i) => min + i)
      .filter((n) => n === place[axis] || sized(place, axis === 'w' ? n : place.w, axis === 'h' ? n : place.h))
      .map((n) => ({ value: String(n), label: String(n) }));
  };
  const setSize = (w: number, h: number) => {
    const next = place && sized(place, w, h);
    if (next) set({ tiles: next });
  };
  const q = search.trim().toLocaleLowerCase('de-CH');
  const list = all.filter((t) => !q || `${t.name} ${tileTypeLabel(t.type)} ${tileSource(t.source)?.label ?? ''}`.toLocaleLowerCase('de-CH').includes(q));
  const groups = [...new Set(list.map((t) => t.source))].map((key) => ({ key, label: tileSource(key)?.label ?? key, tiles: list.filter((t) => t.source === key) })).sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  const Icon = chosen ? (TILE_ICONS[chosen.source] ?? LayoutGrid) : LayoutGrid;
  const cell = screenCell(d.format);

  return (
    <div className="pb-6" data-testid="template-editor">
      <EditorHeader
        title={isNew ? 'Neue Vorlage' : rec?.name || 'Vorlage'}
        subtitle={used ? `Vorlage · ${used === 1 ? '1 Display' : `${used} Displays`}` : 'Vorlage'}
        onAdd={() => navigate(href('display-templates/new', 'display'), { force: true })}
        addLabel="Vorlage: neu anlegen"
        dirty={dirty}
        onBack={back}
        onCancel={() => (dirty && rec ? (apply(rec), setSel(null), notify.info('Änderungen verworfen')) : back())}
        onSave={() => void save()}
        saving={saving}
        extraActions={
          <EditorActions
            record={rec}
            noun="Vorlage"
            readOnly={false}
            canDelete
            dirty={dirty}
            onDuplicate={(rid) => api.displayTemplates.duplicate(rid)}
            onRemove={(rid) => api.displayTemplates.remove(rid)}
            onDuplicated={(rid) => navigate(href(`display-templates/${rid}`, 'display'))}
            onDone={back}
            permanent={{ label: 'Vorlage löschen', question: 'Vorlage löschen?', message: 'Die Vorlage wird endgültig gelöscht. Ihre Kacheln bleiben.', done: 'Vorlage gelöscht' }}
            testIdPrefix="template"
          />
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Vorlage" icon={LayoutTemplate}>
            <div className="flex flex-wrap gap-4 items-start">
              <TextField label="Name" required value={d.name} onChange={(v) => set({ name: v })} error={fieldError(err, 'name')} maxLength={80} autoFocus={isNew} className="flex-1 basis-56" data-testid="template-name" />
              <Choice label="Format" value={d.format} options={FORMATS} onChange={setFormat} testId="template-format" />
              <Choice label="Einsatz" value={d.usage} options={USAGES} onChange={(usage) => set({ usage })} testId="template-usage" />
            </div>
            {fieldError(err, 'usage') ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{fieldError(err, 'usage')}</p> : null}
          </SectionCard>
          <SectionCard title="Bildschirm" icon={Monitor} onAdd={() => setTileId('new')} addLabel="Neue Kachel anlegen" actions={<Tabs variant="pills" label="Design der Vorschau" selected={design} onChange={setDesign} tabs={TEMPLATE_DESIGNS.map((x) => ({ key: x.key, label: x.label }))} />}>
            <div className={d.format === 'portrait' ? 'max-w-[560px] mx-auto' : undefined}>
              <TemplateScreen
                design={design}
                format={d.format}
                company={company}
                tiles={d.tiles.map((p) => ({ key: p.tileId, x: p.x, y: p.y, w: p.w, h: p.h, view: views?.get(p.tileId) ?? null }))}
                wrapTile={wrap}
                className="rounded-2xl"
                overlay={() => (
                  // leere Felder als feine Rahmen, damit das Raster sichtbar ist
                  <div className="absolute pointer-events-none" aria-hidden style={{ left: cell.left, top: cell.top, right: cell.left, bottom: 0 }}>
                    {Array.from({ length: grid.cols * grid.rows }, (_, i) => ({ x: i % grid.cols, y: Math.floor(i / grid.cols), w: 1, h: 1 }))
                      .filter((b) => canPlace(b, d.tiles, d.format))
                      .map((b) => (
                        <i key={`${b.x}-${b.y}`} className="absolute" style={{ left: b.x * cell.stepX, top: b.y * cell.stepY, width: cell.stepX - SCREEN_GAP, height: cell.stepY - SCREEN_GAP, borderRadius: 20, border: '2px dashed color-mix(in srgb, var(--t-sec) 35%, transparent)' }} />
                      ))}
                    {!d.tiles.length && tiles.status === 'ready' ? (
                      <p className="absolute inset-0 grid place-items-center text-center" style={{ fontSize: 34, color: 'var(--t-sec)', padding: '0 12%' }}>
                        <span style={{ background: 'var(--t-card)', padding: '28px 44px', borderRadius: 24 }}>Kachel in der Liste antippen oder mit „+“ eine neue anlegen</span>
                      </p>
                    ) : null}
                  </div>
                )}
              />
            </div>
            {fieldError(err, 'tiles') ? <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{fieldError(err, 'tiles')}</p> : null}
          </SectionCard>
          <NotesCard notes={d.notes ?? []} onChange={(notes) => set({ notes })} errors={err instanceof ApiError ? Object.fromEntries(err.fieldErrors.map((f) => [f.field, f.message])) : undefined} origin={`Vorlage „${d.name}“`} />
        </div>
        <EditorAside>
          {place && chosen ? (
            <SectionCard title={chosen.name} icon={Icon}>
              <div className="grid grid-cols-2 gap-3" data-testid="tile-place">
                <SelectField label="Breite" required allowEmpty={false} value={String(place.w)} onChange={(v) => v && setSize(Number(v), place.h)} options={sizes('w')} data-testid="tile-width" />
                <SelectField label="Höhe" required allowEmpty={false} value={String(place.h)} onChange={(v) => v && setSize(place.w, Number(v))} options={sizes('h')} data-testid="tile-height" />
              </div>
              <Button variant="ghost" size="sm" className="mt-3" onPress={() => setTileId(chosen.id)} data-testid="tile-edit">
                <Pencil size={14} aria-hidden /> Kachel bearbeiten
              </Button>
            </SectionCard>
          ) : null}
          <SectionCard title="Kacheln" icon={LayoutGrid} onAdd={() => setTileId('new')} addLabel="Neue Kachel anlegen">
            {all.length > 6 ? <TextField aria-label="Kacheln suchen" placeholder="Suchen" value={search} onChange={setSearch} className="mb-2" data-testid="tile-search" /> : null}
            {tiles.status === 'ready' && !all.length ? <p className="text-sm text-[var(--muted)]">Noch keine Kacheln. „+“ legt die erste an.</p> : null}
            <div className="max-h-[640px] overflow-y-auto cmx-scrollbar-thin -mx-2 px-2 pb-1 space-y-4" data-testid="tile-list">
              {groups.map((g) => (
                <section key={g.key}>
                  <h3 className="text-xs font-semibold text-[var(--muted)] mb-2">{g.label}</h3>
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-3">
                    {g.tiles.map((t) => {
                      const on = d.tiles.some((p) => p.tileId === t.id);
                      const why = d.usage === 'public' ? publicBlock(t, publicCameras) : null;
                      const view = gallery?.get(t.id);
                      return (
                        <li key={t.id} className="min-w-0">
                          <button
                            type="button"
                            disabled={!!why && !on}
                            onClick={() => (on ? setSel(t.id) : add(t))}
                            title={t.name}
                            className="group/option relative block w-full text-left rounded-xl cursor-pointer disabled:cursor-default disabled:opacity-50"
                            aria-label={on ? `${t.name} auswählen` : `${t.name} hinzufügen`}
                            data-testid="tile-option"
                            data-on={on || undefined}
                          >
                            <span className={`${designClass(design)} block rounded-xl overflow-hidden ring-2 ring-offset-2 ring-offset-[var(--surface)] ${sel === t.id ? 'ring-[var(--accent)]' : 'ring-transparent'}`} style={{ aspectRatio: '3 / 2', ['--t-shadow' as string]: 'none' }} aria-hidden>
                              {view ? <TileCard view={view} /> : <span className="cmx-tile" />}
                            </span>
                            {why && !on ? null : (
                              <span className={`absolute right-1.5 top-1.5 size-6 grid place-items-center rounded-full shadow ${on ? 'bg-[var(--accent)] text-white' : 'bg-white text-[#141a2b] sm:opacity-0 group-hover/option:opacity-100 group-focus-visible/option:opacity-100'}`} aria-hidden>
                                {on ? <Check size={14} /> : <Plus size={14} />}
                              </span>
                            )}
                            <span className={`block mt-1.5 text-xs truncate ${sel === t.id ? 'font-semibold' : 'font-medium'}`}>{t.name}</span>
                            <span className="block text-xs text-[var(--muted)] truncate">{why ? `Nur intern: ${why}` : tileTypeLabel(t.type)}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
