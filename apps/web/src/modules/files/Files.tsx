import { regionNumber, lightToPlain } from '@cmx/contracts';
import type { AuditEntry, FileArea, FileRecord } from '@cmx/contracts';
import { Briefcase, Button, DateField, FolderKanban, IconButton, Image, Layers, LifeBuoy, Mail, Plug, Search, FileDropArea, Upload, UploadList, FileText, FileVideo, formatBytes, notify, SelectField, StatusChip, TextField, useFormat, X, type ColumnDef, type LucideIcon, stopOnInvalidDate } from '@cmx/core';
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { href, useRoute } from '../../app/router';
import { tileHere } from '../../app/tile-filters';
import { statTile, useSharedLoad, type OverviewTileDef } from '../shared/ModuleOverview';
import { LookupField } from '../shared/fields';
import { useUploads } from '../shared/RecordFiles';
import { ResourceListPage } from '../shared/ResourceListPage';
import { useTileOpened } from '../shared/useTileFilter';
import { FileContentActions, FileProcessingStatus, FileRevisions, VideoPlayer } from './FileContent';
import { WebDavAccessDialog } from './WebDavAccess';
import { DRAG_FILES, FolderPath, folderPath, FolderTree, useFolders } from './FolderBar';
import { LightTextField } from '../shared/RichTextField';

export const FILE_AREAS: Record<string, FileArea | null> = {
  files: null,
  images: 'images',
  videos: 'videos',
  'files-projects': 'projects',
  'files-support': 'support',
  'files-emails': 'emails',
  'files-business': 'business',
  'files-office': 'office',
  // DMS ist das ganze Modul Dateien (Entscheid 15.12.2026): alte Lesezeichen zeigen alle Dateien
  'files-dms': null,
};

const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '–');

function Thumb({ f, size = 28 }: { f: FileRecord; size?: number }) {
  if (f.previewUrl && f.mimeType.startsWith('image/'))
    return <img src={f.previewUrl} alt="" width={size} height={size} className="rounded object-cover shrink-0" style={{ width: size, height: size }} />;
  const Icon = f.mimeType.startsWith('video/') ? FileVideo : FileText;
  return (
    <span className="rounded bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center shrink-0" style={{ width: size, height: size }} aria-hidden>
      <Icon size={size * 0.55} />
    </span>
  );
}

/** Zieladresse eines verknüpften Datensatzes ("<entity>:<id>") für die Spalte „Zugeordnet“ */
const LINK_ROUTES: Record<string, [string, string]> = {
  contact: ['contacts', 'start'],
  article: ['articles', 'business'],
  receipt: ['receipts', 'business'],
  project: ['projects', 'projects'],
  ticket: ['tickets', 'tickets'],
  inventory: ['inventory', 'inventory'],
  server: ['servers', 'server'],
  knowledge: ['knowledge', 'tickets'],
};
function linkTarget(link: string): string | null {
  const i = link.indexOf(':');
  const route = LINK_ROUTES[link.slice(0, i)];
  return route && i > 0 ? href(`${route[0]}/${link.slice(i + 1)}`, route[1]) : null;
}

/** Bereiche der einheitlichen Dateien-Seite (Entscheid 15.12.2026): Herkunft der Dateien, links als Auswahl mit Anzahl */
const AREAS: { key: FileArea | null; label: string; icon: LucideIcon }[] = [
  { key: null, label: 'Alle', icon: Layers },
  { key: 'projects', label: 'Projekte', icon: FolderKanban },
  { key: 'support', label: 'Support', icon: LifeBuoy },
  { key: 'emails', label: 'E-Mails', icon: Mail },
  { key: 'business', label: 'Business', icon: Briefcase },
  { key: 'office', label: 'Office', icon: FileText },
];
const AREA_LABEL: Record<FileArea, string> = { files: 'Allgemein', images: 'Bilder', videos: 'Videos', projects: 'Projekte', support: 'Support', emails: 'E-Mails', business: 'Business', office: 'Office', dms: 'Allgemein' };
/** Typ der Datei (Bilder und Videos sind Typen, keine eigenen Bereiche mehr) */
type Kind = 'dokument' | 'bild' | 'video';
const KINDS: { key: Kind; label: string; icon: LucideIcon }[] = [
  { key: 'dokument', label: 'Dokumente', icon: FileText },
  { key: 'bild', label: 'Bilder', icon: Image },
  { key: 'video', label: 'Videos', icon: FileVideo },
];
type KindMode = 'on' | 'ex';
const SEARCH_CONTENT_KEY = 'cmx:files-search-content';
/** Treffer nur über den Inhalt (Name, Korrespondent, Beschreibung enthalten den Suchtext nicht) → Marke „im Inhalt“ */
const foundInContentOnly = (f: FileRecord, q: string) => {
  const t = q.trim().toLocaleLowerCase('de-CH');
  if (!t) return false;
  return ![f.name, f.correspondent ?? '', lightToPlain(f.description)].some((x) => x.toLocaleLowerCase('de-CH').includes(t));
};
/** Filterwert für den Server: „nur“-Typen haben Vorrang; sonst alle ausser den ausgeschlossenen; leer = alle */
function kindFilterOf(state: Partial<Record<Kind, KindMode>>): string {
  const all = KINDS.map((t) => t.key);
  const on = all.filter((k) => state[k] === 'on');
  const shown = on.length ? on : all.filter((k) => state[k] !== 'ex');
  if (shown.length === all.length) return '';
  return shown.length ? shown.join(',') : 'keiner';
}
const kindSummary = (state: Partial<Record<Kind, KindMode>>): string => {
  const on = KINDS.filter((t) => state[t.key] === 'on');
  const ex = KINDS.filter((t) => state[t.key] === 'ex');
  if (on.length) return `Nur ${on.map((t) => t.label).join(' und ')}`;
  if (ex.length) return `Alles ausser ${ex.map((t) => t.label).join(' und ')}`;
  return 'Alle Typen';
};
/** Alte Seiten (Lesezeichen, Navigation früherer Versionen) öffnen die gleiche Seite mit passendem Filter */
const START: Record<string, { area: FileArea | null; kind: Kind | null }> = {
  images: { area: null, kind: 'bild' },
  videos: { area: null, kind: 'video' },
  'files-projects': { area: 'projects', kind: null },
  'files-support': { area: 'support', kind: null },
  'files-emails': { area: 'emails', kind: null },
  'files-business': { area: 'business', kind: null },
  'files-office': { area: 'office', kind: null },
};

/** Kennzahlen oben: Bestand, neu diese Woche, Speicher, ohne Zuordnung – je eine Kachel wie überall */
function useFileFigures(tick: number) {
  const { api, settings } = useApp();
  const { value } = useSharedLoad(
    `files-figures-${tick}`,
    async () => {
      const [all, unlinked, newest] = await Promise.all([
        api.files.list({ page: 1, pageSize: 1 }),
        api.files.list({ page: 1, pageSize: 1, filters: { linked: 'nein' } }),
        api.files.list({ page: 1, pageSize: 200, sort: { field: 'uploadedAt', direction: 'desc' } }),
      ]);
      const since = Date.now() - 7 * 86_400_000;
      const week = newest.items.filter((f) => Date.parse(f.uploadedAt) >= since).length;
      return { total: all.total, unlinked: unlinked.total, week: week === 200 ? '200+' : String(week) };
    },
    [api, tick],
  );
  return value ? { ...value, used: settings.storageUsedBytes, quota: settings.storageQuotaBytes } : null;
}
const fileStats = (tick: number): OverviewTileDef[] => [
  statTile('f-total', 'Bestand', () => {
    const f = useFileFigures(tick);
    return f && { value: regionNumber(f.total), hint: 'Dateien in allen Bereichen', testId: 'files-total' };
  }, undefined, tileHere('all')),
  statTile('f-week', 'Neu diese Woche', () => {
    const f = useFileFigures(tick);
    return f && { value: f.week, hint: 'hochgeladen in 7 Tagen' };
  }, undefined, tileHere('week')),
  statTile('f-storage', 'Speicher', () => {
    const f = useFileFigures(tick);
    return f && { value: formatBytes(f.used), hint: f.quota ? `von ${formatBytes(f.quota)}` : 'belegt' };
  }, undefined, tileHere('all')),
  statTile('f-unlinked', 'Ohne Zuordnung', () => {
    const f = useFileFigures(tick);
    return f && { value: f.unlinked, hint: 'keinem Kontakt, Ticket oder Projekt zugeordnet', testId: 'files-unlinked' };
  }, undefined, tileHere('unlinked')),
];

/** Linke Spalte: Bereiche mit Anzahl, darunter die Ordner des gewählten Bereichs – eine Kachel */
function AreaPanel({ area, onArea, tick, children }: { area: FileArea | null; onArea: (a: FileArea | null) => void; tick: number; children: ReactNode }) {
  const { api } = useApp();
  const { value: counts } = useLoad(
    () => Promise.all(AREAS.map((a) => api.files.list({ page: 1, pageSize: 1, ...(a.key ? { filters: { area: a.key } } : {}) }).then((r) => r.total))),
    [api, tick],
  );
  return (
    <div className="cmx-card p-2" data-testid="file-areas">
      <div className="px-1 pb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Bereiche</div>
      <ul className="space-y-0.5">
        {AREAS.map((a, i) => {
          const active = area === a.key;
          return (
            <li key={a.label}>
              <button
                type="button"
                onClick={() => onArea(a.key)}
                aria-current={active ? 'true' : undefined}
                className={`w-full flex items-center gap-2 rounded-lg px-1.5 min-h-9 text-sm text-left transition-colors ${active ? 'bg-[var(--cmx-icon-tile)] text-[var(--accent)] font-semibold' : 'hover:bg-[var(--default)]'}`}
                data-testid={`file-area-${a.key ?? 'all'}`}
              >
                <a.icon size={16} className="shrink-0" aria-hidden />
                <span className="flex-1 truncate">{a.label}</span>
                <span className={`text-xs tabular-nums ${active ? '' : 'text-[var(--muted)]'}`}>{counts ? regionNumber(counts[i]!) : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-[var(--separator)] my-2" />
      {children}
    </div>
  );
}

export function FilesPage({ pageKey }: { pageKey: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const lookupLabel = useLookupLabel();
  const start = START[pageKey] ?? { area: null, kind: null };
  const [area, setArea] = useState<FileArea | null>(start.area);
  // Typ: Symbol-Gruppe mit drei Zuständen je Typ (16.12.2026): 1. Klick „nur“, 2. Klick „ausser“, 3. Klick neutral
  const [kindState, setKindState] = useState<Partial<Record<Kind, KindMode>>>(start.kind ? { [start.kind]: 'on' } : {});
  const cycleKind = (k: Kind) =>
    setKindState((cur) => {
      const next = { ...cur };
      const s = cur[k];
      if (!s) next[k] = 'on';
      else if (s === 'on') next[k] = 'ex';
      else delete next[k];
      return next;
    });
  const kindFilter = kindFilterOf(kindState);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  // „Auch im Inhalt suchen“ (16.12.2026): Symbol im Suchfeld, je Browser gemerkt; aus = nur im Dateinamen
  const [inContent, setInContentState] = useState(() => (typeof localStorage === 'undefined' ? true : localStorage.getItem(SEARCH_CONTENT_KEY) !== '0'));
  const setInContent = (v: boolean) => {
    setInContentState(v);
    try {
      localStorage.setItem(SEARCH_CONTENT_KEY, v ? '1' : '0');
    } catch {
      /* privater Modus */
    }
  };
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText), 300);
    return () => clearTimeout(t);
  }, [searchText]);
  const [k, setK] = useState(0);
  const [detail, setDetail] = useState<FileRecord | null>(null);
  const [dav, setDav] = useState(false);
  // Ordner gehören zu einem Bereich; „Alle“ zeigt die allgemeinen Ordner
  const folderArea: FileArea = area ?? 'files';
  // `folder=<id>` in der Adresse: aus einer Meldung direkt in den Ordner (Regel 133)
  const linkedFolder = useRoute().params.get('folder');
  const [folder, setFolder] = useState<string | null>(linkedFolder);
  useEffect(() => void (linkedFolder && (setArea(start.area), setFolder(linkedFolder))), [linkedFolder, start.area]);
  // `file=<id>`: von einer Kachel direkt zu dieser Datei (Regel 185)
  const linkedFile = useRoute().params.get('file');
  useEffect(() => {
    if (!linkedFile) return;
    let alive = true;
    api.files.get(linkedFile).then((f) => alive && setDetail(f), (e) => alive && notify.error('Datei nicht geöffnet', errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [api, linkedFile]);
  const [folderTick, setFolderTick] = useState(0);
  const folders = useFolders(folderArea, folderTick);
  const { uploads, start: upload, cancel } = useUploads(() => setK((x) => x + 1), { area: area ?? (folder ? 'files' : undefined), folderId: folder ?? undefined });
  const selectedRef = useRef<string[]>([]);
  const canUpload = can('files.write');
  // von einer Kachel geöffnet: Sie zählt alle Bereiche, also Bereich, Ordner, Typ und Suche zurücksetzen
  useTileOpened(() => {
    setArea(null);
    setFolder(null);
    setKindState({});
    setSearchText('');
  });
  const pickArea = (a: FileArea | null) => (setArea(a), setFolder(null));
  const dragProps = (f: FileRecord) =>
    canUpload
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            const ids = selectedRef.current.includes(f.id) ? selectedRef.current : [f.id];
            e.dataTransfer.setData(DRAG_FILES, JSON.stringify(ids));
            e.dataTransfer.effectAllowed = 'move';
          },
        }
      : {};
  const columns: ColumnDef<FileRecord>[] = [
    {
      key: 'name',
      label: 'Name',
      width: 340,
      primary: true,
      render: (f) => (
        <span className="inline-flex items-center gap-2 min-w-0" {...dragProps(f)}>
          <span className="truncate">{f.name}</span>
          {search && inContent && foundInContentOnly(f, search) ? (
            <span className="shrink-0 rounded-full bg-[var(--cmx-icon-tile)] px-2 py-0.5 text-[11px] font-normal text-[var(--accent)]" data-testid="file-hit-content">
              im Inhalt
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'area', label: 'Bereich', width: 130, filter: 'none', render: (f) => <span className="text-[var(--muted)]">{AREA_LABEL[f.area]}</span> },
    {
      key: 'linked',
      label: 'Zugeordnet',
      width: 200,
      sortable: false,
      render: (f) => {
        if (!f.links.length) return <span className="text-[var(--muted)]">–</span>;
        const text = `${f.linkTitle || `${f.links.length} Verknüpfung${f.links.length === 1 ? '' : 'en'}`}${f.links.length > 1 && f.linkTitle ? ` +${f.links.length - 1}` : ''}`;
        // Issue 10: Klick auf den zugeordneten Datensatz (z. B. Beleg) öffnet ihn direkt
        const target = linkTarget(f.links[0]);
        return target ? (
          <a href={target} className="text-[var(--accent)] truncate hover:underline" onClick={(e) => e.stopPropagation()} data-testid="file-linked-open">
            {text}
          </a>
        ) : (
          <span className="text-[var(--accent)] truncate">{text}</span>
        );
      },
    },
    { key: 'modifiedAt', label: 'Geändert', width: 170, filter: 'date', render: (f) => fmt.dateTime(f.modifiedAt) },
    { key: 'type', label: 'Dateityp', width: 120, defaultVisible: false, render: (f) => <span className="text-[var(--muted)]">{ext(f.name)}</span> },
    { key: 'size', label: 'Grösse', width: 120, filter: 'none', defaultVisible: false, render: (f) => formatBytes(f.sizeBytes) },
    { key: 'uploadedAt', label: 'Hochgeladen', width: 170, filter: 'date', defaultVisible: false, render: (f) => fmt.dateTime(f.uploadedAt) },
    {
      key: 'tags',
      label: 'Tags',
      width: 160,
      defaultVisible: false,
      render: (f) => (
        <span className="flex flex-wrap gap-1">
          {f.tagIds.map((t) => (
            <StatusChip key={t} tone="accent">
              {lookupLabel(t)}
            </StatusChip>
          ))}
        </span>
      ),
    },
  ];
  const pickRef = useRef<HTMLInputElement>(null);
  const filters: Record<string, string> = { ...(area ? { area } : {}), ...(folder ? { folder } : {}), ...(kindFilter ? { kind: kindFilter } : {}), ...(search && !inContent ? { name: search } : {}) };
  return (
    <FileDropArea onFiles={upload} isDisabled={!canUpload}>
      <input
        ref={pickRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Dateien auswählen"
        data-testid="file-input"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) upload(picked);
        }}
      />
      <UploadList uploads={uploads} onCancel={cancel} className="mb-3" />
      <ResourceListPage<FileRecord>
        listKey="files-all"
        pageKey="files"
        perm="files"
        entity="file"
        exportResource="files"
        service={api.files}
        columns={columns}
        rowLabel={(f) => f.name}
        baseFilters={Object.keys(filters).length ? filters : undefined}
        search={inContent ? search : ''}
        reloadKey={`${k}-${inContent ? 'c' : 'n'}-${area ?? 'all'}-${folder ?? 'root'}-${kindFilter || 'all'}`}
        defaultView={start.kind === 'bild' || start.kind === 'video' ? 'grid' : 'list'}
        overview={() => fileStats(k)}
        headerActions={
          <>
            <label className="relative hidden md:block w-[min(460px,40vw)]">
              <span className="sr-only">Alle Dateien durchsuchen</span>
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" aria-hidden />
              <input
                className="cmx-field h-10 w-full pl-9 pr-16 text-sm"
                placeholder={inContent ? 'Alle Dateien durchsuchen (Name, Inhalt, Kontakt, Projekt)' : 'Dateinamen durchsuchen'}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setSearchText(''))}
                data-testid="files-search"
              />
              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                <button
                  type="button"
                  aria-pressed={inContent}
                  aria-label="Auch im Inhalt suchen"
                  title={inContent ? 'Sucht auch im Inhalt (Text in Dokumenten und Bildern) – Klick: nur im Namen' : 'Sucht nur im Namen – Klick: auch im Inhalt'}
                  onClick={(e) => {
                    e.preventDefault();
                    setInContent(!inContent);
                  }}
                  className={`grid size-7 place-items-center rounded-full transition-colors ${inContent ? 'bg-[var(--cmx-icon-tile)] text-[var(--accent)]' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]'}`}
                  data-testid="files-search-content"
                >
                  <FileText size={15} aria-hidden />
                </button>
                {searchText ? (
                  <button type="button" aria-label="Suche leeren" onClick={() => setSearchText('')} className="grid size-7 place-items-center text-[var(--muted)] hover:text-[var(--foreground)]">
                    <X size={14} aria-hidden />
                  </button>
                ) : null}
              </span>
            </label>
            {canUpload ? (
              <Button variant="outline" icon={Upload} onPress={() => pickRef.current?.click()} data-testid="files-upload">
                Hochladen
              </Button>
            ) : null}
          </>
        }
        asideStart={(ctx) => {
          selectedRef.current = ctx.selected;
          return (
            <AreaPanel area={area} onArea={pickArea} tick={k}>
              <FolderTree embedded area={folderArea} current={folder} onOpen={setFolder} folders={folders} onChanged={() => setFolderTick((x) => x + 1)} onFilesMoved={() => setK((x) => x + 1)} />
            </AreaPanel>
          );
        }}
        toolbarStart={(ctx) => <FolderPath current={folder} onOpen={setFolder} folders={folders} selected={ctx.selected} onMoved={() => setK((x) => x + 1)} />}
        asideEnd={detail ? <FilePanel key={detail.id} file={detail} onClose={() => setDetail(null)} onChanged={(f) => (setDetail(f), setK((x) => x + 1))} /> : undefined}
        defaultSort={{ field: 'modifiedAt', direction: 'desc' }}
        // ältere Fassung aus der Liste (noch nicht neu geladen) überschreibt die gerade gespeicherte nicht
        onOpen={(f) => setDetail((d) => (d && d.id === f.id && d.version > f.version ? d : f))}
        toolbarEnd={
          <>
            <div className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5" role="group" aria-label={`Dateityp: ${kindSummary(kindState)}`} title={kindSummary(kindState)} data-testid="file-kinds">
              {KINDS.map((t) => {
                const s = kindState[t.key];
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={s === 'on' ? true : s === 'ex' ? 'mixed' : false}
                    aria-label={s === 'on' ? `Nur ${t.label}` : s === 'ex' ? `Ausser ${t.label}` : t.label}
                    title={s === 'on' ? `Nur ${t.label} – Klick: ausser ${t.label}` : s === 'ex' ? `Ausser ${t.label} – Klick: zurücksetzen` : `${t.label} – Klick: nur ${t.label}`}
                    onClick={() => cycleKind(t.key)}
                    className={`relative grid size-8 place-items-center rounded-full transition-colors ${s === 'on' ? 'bg-[var(--cmx-icon-tile)] text-[var(--accent)]' : s === 'ex' ? 'bg-[var(--danger-soft)] text-[var(--danger)]' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]'}`}
                    data-state={s ?? 'off'}
                    data-testid={`file-kind-${t.key}`}
                  >
                    <t.icon size={16} aria-hidden />
                    {s === 'ex' ? <span aria-hidden className="pointer-events-none absolute left-1.5 right-1.5 top-1/2 h-[1.5px] -rotate-[35deg] bg-[var(--danger)]" /> : null}
                  </button>
                );
              })}
            </div>
            <IconButton icon={Plug} label="WebDAV-Zugang" variant="outline" onPress={() => setDav(true)} data-testid="tb-webdav" />
          </>
        }
        emptyTitle={search ? 'Keine Treffer' : 'Noch keine Dateien'}
        emptyDescription={search ? `Nichts gefunden für „${search}“.` : 'Dateien einfach hierher ziehen.'}
        renderCard={(f) => (
          <div {...dragProps(f)}>
            <div className="aspect-[4/3] rounded-lg overflow-hidden bg-[var(--default)] grid place-items-center mb-2">
              {f.previewUrl && f.mimeType.startsWith('image/') ? <img src={f.previewUrl} alt="" className="w-full h-full object-cover" draggable={false} /> : <Thumb f={f} size={40} />}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="truncate font-medium flex-1">{f.name}</span>
              <span className="text-xs text-[var(--muted)] whitespace-nowrap">{formatBytes(f.sizeBytes)}</span>
            </div>
          </div>
        )}
      />
      <WebDavAccessDialog open={dav} onClose={() => setDav(false)} initialArea={folderArea} />
    </FileDropArea>
  );
}

const TEXT_MIME = /^(text\/|application\/(json|xml|x-yaml|yaml|csv)$)/;
const PREVIEW_TEXT_MAX = 2 * 1024 * 1024;
const PREVIEW_PDF_MAX = 25 * 1024 * 1024;

/**
 * G22: Vorschau je Typ – Bild, Video, PDF (eingebettet) und Text (als reiner Text, nie als HTML ausgeführt).
 * Inhalte werden nur bis zu einer Grösse geladen; sonst Hinweis aufs Herunterladen.
 */
function FilePreview({ file }: { file: FileRecord }) {
  const { api } = useApp();
  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.mimeType === 'application/pdf';
  const isText = TEXT_MIME.test(file.mimeType);
  const want = (isImage && !file.previewUrl) || (isPdf && file.sizeBytes <= PREVIEW_PDF_MAX) || (isText && file.sizeBytes <= PREVIEW_TEXT_MAX);
  const [state, setState] = useState<{ url?: string; text?: string; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!want) return;
    let alive = true;
    let url: string | undefined;
    setState(null);
    api.files.content(file.id).then(
      async (blob) => {
        if (!alive) return;
        if (isText) return setState({ text: (await blob.text()).slice(0, 20_000) });
        url = URL.createObjectURL(isPdf ? new Blob([blob], { type: 'application/pdf' }) : blob);
        setState({ url });
      },
      () => alive && setState({ failed: true }),
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, file.id, file.revision, want, isText, isPdf]);
  // ein hier gelesenes Handbuch steht auch in der Kachel „Handbücher“ vorn; andere Dateien merkt der Server nicht
  useEffect(() => {
    if (isPdf) api.handbooks.viewed(file.id).catch(() => undefined);
  }, [api, file.id, isPdf]);
  const box = 'rounded-xl bg-[var(--default)] overflow-hidden';
  if (file.mimeType.startsWith('video/')) return <VideoPlayer file={file} />;
  if (isImage && (file.previewUrl || state?.url))
    return (
      <div className={`${box} grid place-items-center`} data-testid="file-preview" data-kind="image">
        <img src={file.previewUrl ?? state!.url} alt={`Vorschau ${file.name}`} className="w-full max-h-[50dvh] object-contain" />
      </div>
    );
  if (want && !state)
    return (
      <div className={`${box} h-40 grid place-items-center text-sm text-[var(--muted)]`} data-testid="file-preview" data-kind="loading">
        Vorschau wird geladen …
      </div>
    );
  if (isPdf && state?.url)
    return (
      <div className={box} data-testid="file-preview" data-kind="pdf">
        <iframe title={`PDF-Vorschau ${file.name}`} src={state.url} className="w-full h-[60dvh] border-0 bg-white" />
      </div>
    );
  if (isText && state?.text !== undefined)
    return (
      <pre className={`${box} p-3 text-xs max-h-[50dvh] overflow-auto whitespace-pre-wrap break-words`} data-testid="file-preview" data-kind="text">
        {state.text || '(leer)'}
      </pre>
    );
  return (
    <div className={`${box} h-40 flex flex-col items-center justify-center gap-2 text-sm text-[var(--muted)] text-center px-4`} data-testid="file-preview" data-kind="none">
      <Thumb f={file} size={48} />
      {state?.failed ? 'Für diese Datei ist kein Inhalt verfügbar.' : want || isImage ? 'Keine Vorschau verfügbar.' : isPdf || isText ? 'Zu gross für die Vorschau – bitte herunterladen.' : 'Keine Vorschau für diesen Dateityp – bitte herunterladen.'}
    </div>
  );
}

/** G22: Seitenleiste rechts mit Vorschau, Details und Tags (ersetzt den Dialog); unter 2xl als Schublade. */
function FilePanel({ file, onClose, onChanged }: { file: FileRecord; onClose: () => void; onChanged: (f: FileRecord) => void }) {
  const { api, refreshLookups } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [name, setName] = useState(file.name);
  const [tags, setTags] = useState<string[]>(file.tagIds);
  // 6.4 DMS-Angaben wie Altversion (Metadaten)
  const [docType, setDocType] = useState<string | null>(file.documentTypeId);
  const [correspondent, setCorrespondent] = useState(file.correspondent);
  const [docDate, setDocDate] = useState(file.documentDate ?? '');
  const [description, setDescription] = useState(file.description);
  const [area, setArea] = useState<FileArea>(file.area);
  const [folderId, setFolderId] = useState<string | null>(file.folderId);
  const [pending, setPending] = useState<{ tempId: string; type: string; label: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const folders = useFolders(area, file.id);
  // neue Fassung von aussen (Version hochgeladen, wiederhergestellt) → Felder nachführen
  const [seen, setSeen] = useState(file.version);
  if (file.version > seen) {
    setSeen(file.version);
    setName(file.name);
    setTags(file.tagIds);
    setDocType(file.documentTypeId);
    setCorrespondent(file.correspondent);
    setDocDate(file.documentDate ?? '');
    setDescription(file.description);
    setArea(file.area);
    setFolderId(file.folderId);
    setPending([]);
  }
  const ro = !can('files.write');
  const save = async () => {
    if (stopOnInvalidDate()) return;
    setSaving(true);
    try {
      const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = file;
      (void createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived);
      const saved = await api.files.save({ id, expectedVersion: version, data: { ...rest, name, tagIds: tags, area, folderId, documentTypeId: docType, correspondent: correspondent.trim(), documentDate: docDate || null, description, modifiedAt: new Date().toISOString() }, pendingLookups: pending });
      // neu angelegte Tags/Dokumenttypen sofort mit Namen anzeigen
      if (pending.length) await refreshLookups();
      notify.success('Datei gespeichert');
      onChanged(saved);
    } catch (e) {
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] overflow-y-auto bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl 2xl:z-auto 2xl:max-w-none 2xl:shadow-none 2xl:border 2xl:rounded-2xl 2xl:sticky 2xl:top-4 2xl:bottom-auto 2xl:right-auto 2xl:max-h-[calc(100dvh-2rem)]"
      aria-label={`Datei ${file.name}`}
      data-testid="file-panel"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--surface)] border-b border-[var(--border)] px-4 py-3">
        <h2 className="font-semibold truncate flex-1" title={file.name}>
          {file.name}
        </h2>
        <IconButton icon={X} size="sm" label="Vorschau schliessen" onPress={onClose} data-testid="file-panel-close" />
      </div>
      <div className="p-4 space-y-4">
        <FilePreview file={file} />
        <FileContentActions file={file} onReplaced={onChanged} />
        <div className="space-y-3">
          <TextField label="Dateiname" value={name} onChange={setName} disabled={ro} />
          <LookupField label="Tags" type="file.tag" multiple value={tags} onChange={(v) => setTags((v as string[]) ?? [])} pending={pending} setPending={setPending} disabled={ro} />
          <SelectField
            label="Ablage"
            required
            value={area}
            onChange={(v) => v && (setArea(v), v !== area && setFolderId(null))}
            isDisabled={ro}
            options={[
              { value: 'files', label: 'Dateien' },
              { value: 'images', label: 'Bilder' },
              { value: 'videos', label: 'Videos' },
              { value: 'projects', label: 'Projekte' },
              { value: 'support', label: 'Support' },
              { value: 'emails', label: 'E-Mails' },
              { value: 'business', label: 'Business' },
              { value: 'office', label: 'Office' },
            ]}
          />
          <SelectField
            label="Ordner"
            value={folderId ?? 'root'}
            onChange={(v) => setFolderId(!v || v === 'root' ? null : v)}
            isDisabled={ro}
            options={[
              { value: 'root', label: 'Oberste Ebene' },
              ...folders
                .map((f) => ({
                  value: f.id,
                  label: folderPath(folders, f.id)
                    .map((x) => x.name)
                    .join(' / '),
                }))
                .sort((a, b) => a.label.localeCompare(b.label, 'de-CH')),
            ]}
            data-testid="file-folder"
          />
          <LookupField label="Dokumenttyp" type="file.documentType" value={docType} onChange={(v) => setDocType((v as string | null) ?? null)} pending={pending} setPending={setPending} disabled={ro} testId="file-document-type" />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Korrespondent" value={correspondent} onChange={setCorrespondent} disabled={ro} maxLength={255} data-testid="file-correspondent" />
            <DateField label="Dokumentdatum" value={docDate} onChange={setDocDate} disabled={ro} data-testid="file-document-date" />
          </div>
          <LightTextField label="Beschreibung" value={description} onChange={setDescription} disabled={ro} data-testid="file-description" />
        </div>
        <dl className="text-sm grid grid-cols-[120px_1fr] gap-y-1">
          <dt className="text-[var(--muted)]">Grösse</dt>
          <dd>{formatBytes(file.sizeBytes)}</dd>
          <dt className="text-[var(--muted)]">Typ</dt>
          <dd className="break-all">{file.mimeType}</dd>
          <dt className="text-[var(--muted)]">Hochgeladen</dt>
          <dd>{fmt.dateTime(file.uploadedAt)}</dd>
          <dt className="text-[var(--muted)]">Letzte Änderung</dt>
          <dd>{fmt.dateTime(file.modifiedAt)}</dd>
          <dt className="text-[var(--muted)]">Version</dt>
          <dd data-testid="file-revision">{file.revision}</dd>
          <dt className="text-[var(--muted)]">Verknüpfungen</dt>
          <dd>{file.links.length ? file.links.join(', ') : 'keine'}</dd>
        </dl>
        <FileProcessingStatus file={file} />
        <FileRevisions file={file} onRestored={onChanged} />
        <FileHistory id={file.id} version={file.version} />
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 bg-[var(--surface)] border-t border-[var(--border)] px-4 py-3">
        <Button onPress={onClose}>Schliessen</Button>
        {!ro ? (
          <Button variant="primary" onPress={() => void save()} isPending={saving} data-testid="file-save">
            Speichern
          </Button>
        ) : null}
      </div>
    </aside>
  );
}

/** Änderungsverlauf je Datei (hochgeladen, umbenannt, verschoben, Tags, Papierkorb …), neueste zuerst. */
function FileHistory({ id, version }: { id: string; version: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  useEffect(() => {
    let alive = true;
    api.audit('file', id).then(
      (r) => alive && setItems(r),
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [api, id, version]);
  return (
    <section className="border-t border-[var(--border)] pt-3" data-testid="file-history">
      <h3 className="text-sm font-semibold mb-2">Änderungsverlauf</h3>
      {items === null ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : items.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {items.slice(0, 20).map((h) => (
            <li key={h.id} className="py-1.5">
              <div>{h.summary}</div>
              <div className="text-xs text-[var(--muted)]">
                {fmt.dateTime(h.at)} · {h.actorName}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Noch keine Einträge.</p>
      )}
    </section>
  );
}

/** Tresor: Einrichtung / gesperrt / entsperrt (Fixture-Referenz). Kryptografie selbst folgt mit dem Backend und ist hier simuliert. */

export { VaultPage } from './Vault';
