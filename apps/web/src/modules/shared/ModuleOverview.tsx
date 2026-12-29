import type { ListQuery, ListResult, RecordMeta } from '@cmx/contracts';
import { Clock, Database, type LucideIcon, StatTile, TileCard, type TileColor, type Tone, useFormat } from '@cmx/core';
import { useEffect, type ReactNode } from 'react';
import { DashboardScope, DashGrid, DashTile, useDashboardConfig, useTileDrag } from '../../app/dashboard-config';
import { ReleasedTiles } from '../../app/released-tiles';
import { tileHere } from '../../app/tile-filters';
import { useDashboardTiles, useLoad, useOverviewScope } from '../../app/hooks';
import { cx } from '@cmx/core';
import { DashboardMenu } from './DashboardMenu';

/**
 * Modulübersicht wie CMX One (ModuleOverview): Kacheln über der Liste, einzeln ein-/ausblendbar über das Symbol
 * links vom Modulnamen. Jedes Modul hat mindestens „Bestand“ und „Zuletzt geändert“.
 */
export interface OverviewTileDef {
  key: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
  /** Themenfarbe; ohne Angabe nach der Bezeichnung (tileLook) */
  color?: TileColor;
  /** Karte mit Titel und Inhalt (Listen wie „Zuletzt geändert“) */
  render?: () => ReactNode;
  /** Klick auf Symbol, Titel oder Angabe: Liste mit allem, was die Kachel zählt (Regel 132) */
  onOpen?: () => void;
  /**
   * Kennzahl als kleine Kachel wie auf den Dashboards (StatTile): eine Zahl je Kachel, einzeln aus-/einblendbar und
   * verschiebbar (Entscheid 15.12.2026). Wird als React-Hook aufgerufen – darf useLoad/useSharedLoad verwenden.
   */
  stat?: () => StatValue | null;
}

export interface StatValue {
  value: ReactNode;
  hint?: ReactNode;
  /** Zustand als Schild mit Symbol und Wort (Regel 112) */
  tone?: Tone;
  badge?: ReactNode;
  spark?: number[];
  testId?: string;
}

/** „Einträge“ steht nicht sichtbar unter der Zahl (Reiny 22.12.2026), nur für Vorleseprogramme */
export const EntryUnit = ({ n }: { n: number }) => <span className="sr-only"> {n === 1 ? 'Eintrag' : 'Einträge'}</span>;

/** Kennzahl-Kachel einer Modulübersicht (Kurzform für OverviewTileDef mit `stat`) */
export const statTile = (key: string, label: string, stat: () => StatValue | null, color?: TileColor, onOpen?: () => void): OverviewTileDef => ({ key, label, icon: Database, stat, color, onOpen });

/**
 * Mehrere Kennzahl-Kacheln teilen sich dieselbe Abfrage: solange sie läuft, nur einmal an den Server.
 * Danach frisch laden (kein Zeitfenster über Date.now – sonst zeigt die Übersicht nach einer Änderung kurz alte Zahlen,
 * und bei fester Uhr im Test bliebe der Zwischenspeicher für immer).
 */
const shared = new Map<string, Promise<unknown>>();
export function useSharedLoad<T>(key: string, fn: () => Promise<T>, deps: unknown[]) {
  return useLoad(() => {
    const hit = shared.get(key);
    if (hit) return hit as Promise<T>;
    const p = fn();
    shared.set(key, p);
    const done = () => {
      if (shared.get(key) === p) shared.delete(key);
    };
    p.then(done, done);
    return p;
  }, deps);
}

/** Eine Kennzahl-Kachel im Raster der Übersicht: × blendet sie aus, mit offenem Schloss verschiebbar */
function StatColumn({ def, onHide }: { def: OverviewTileDef; onHide: () => void }) {
  const scope = useOverviewScope();
  const drag = useTileDrag(`${scope}:${def.key}`);
  const v = def.stat!();
  return (
    <div className={cx('relative min-w-0', drag.className)} {...drag.props} data-testid={`overview-${def.key}`}>
      <div className={cx('h-full', drag.edit && 'pointer-events-none select-none')}>
        <StatTile
          label={def.label}
          value={<span data-testid={v?.testId}>{v ? v.value : '…'}</span>}
          hint={v?.hint ?? def.hint}
          tone={v?.tone}
          badge={v?.badge}
          spark={v?.spark}
          color={def.color}
          onPress={def.onOpen}
          onRemove={onHide}
        />
      </div>
    </div>
  );
}

/** Kennzahl für KpiTiles */
export interface KpiItem {
  key: string;
  label: string;
  value?: ReactNode;
  /** Karte mit Titel und Inhalt (TileCard) statt einer Kennzahl, doppelt so breit */
  card?: ReactNode;
  hint?: ReactNode;
  testId?: string;
  onPress?: () => void;
  /** Zustand als Schild mit Symbol und Wort (Regel 112) */
  tone?: Tone;
}
/**
 * Kennzahl-Kacheln einer Seite ohne Modulübersicht (Assistent, Backup, Websites, Display …): gleiche StatTile wie
 * überall, jede einzeln aus-/einblendbar (× bzw. Einstellungs-Symbol im Seitenkopf) und verschiebbar (15.12.2026).
 */
export function KpiTiles({ scope, label, items, testId }: { scope: string; label: string; items: KpiItem[]; testId?: string }) {
  return (
    <DashboardScope id={scope} label={label} kind="dashboard">
      <DashGrid className="mb-4" testId={testId}>
        {items.map((i) => (
          <DashTile key={i.key} id={i.key} label={i.label} kind={i.card ? 'list' : undefined}>
            {i.card ?? <StatTile label={i.label} value={i.value} hint={i.hint} testId={i.testId} onPress={i.onPress} tone={i.tone} />}
          </DashTile>
        ))}
      </DashGrid>
    </DashboardScope>
  );
}

/** Karte wie die Dashboard-Karten (Panel): Symbol, Titel, Beschreibung, Inhalt */
export function OverviewCard({ title, icon, hint, testId, onOpen, children }: { title: string; icon?: LucideIcon; hint?: string; testId?: string; onOpen?: () => void; children: ReactNode }) {
  return (
    <TileCard title={title} icon={icon} hint={hint} testId={testId} onOpen={onOpen}>
      {children}
    </TileCard>
  );
}

/**
 * Übersicht über den Listen – einheitlich mit den Dashboards (Entscheid 14.12.2026): jede Kachel ist eine eigene
 * Karte wie die Dashboard-Karten (Titel, Beschreibung, × oben rechts), nebeneinander im Raster ohne Lücken (Regel 110).
 */
export function OverviewStrip({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  // meldet sich beim Seitenkopf an: Schloss zum Verschieben der Kacheln (Entscheid 14.12.2026)
  const { addStrip } = useDashboardConfig();
  useEffect(() => {
    addStrip(1);
    return () => addStrip(-1);
  }, [addStrip]);
  return (
    <DashGrid className="mb-5" label={label} testId={testId}>
      {children}
      <ReleasedTiles board={useOverviewScope()} />
    </DashGrid>
  );
}
/** Kachel der Übersicht; mit `tileKey` per Drag & Drop verschiebbar, solange das Schloss offen ist. */
export function StripColumn({ title, hint, testId, onHide, onOpen, tileKey, icon, color, children }: { title: string; icon?: LucideIcon; color?: TileColor; hint?: ReactNode; testId?: string; onHide?: () => void; onOpen?: () => void; tileKey?: string; children: ReactNode }) {
  const scope = useOverviewScope();
  const drag = useTileDrag(`${scope}:${tileKey ?? title}`, 'list');
  const movable = !!tileKey;
  return (
    <div className={cx('relative min-w-0', movable && drag.className)} {...(movable ? drag.props : {})} data-testid={testId}>
      <TileCard title={title} hint={hint} icon={icon} color={color} onOpen={onOpen} onRemove={onHide} className={movable && drag.edit ? 'pointer-events-none select-none' : undefined}>
        {children}
      </TileCard>
    </div>
  );
}

/** Übersicht über der Liste: sichtbare Kacheln in der Übersichtsleiste; Symbol links vom Modulnamen öffnet die Konfiguration. */
export function useModuleOverview(module: string, tiles: OverviewTileDef[], _opts: { compact?: boolean } = {}) {
  const d = useDashboardTiles(module, tiles.map((t) => ({ key: t.key, label: t.label })));
  const visible = tiles.filter((t) => d.show(t.key));
  return {
    menu: tiles.length ? <DashboardMenu d={d} /> : undefined,
    view: d.any ? (
      <OverviewStrip label="Modulübersicht" testId="module-overview">
        {visible.map((t) =>
          // Kennzahlen: je Zahl eine kleine Kachel wie auf den Dashboards; Listen: Karte mit Titel
          t.stat ? (
            <StatColumn key={t.key} def={t} onHide={() => d.hide(t.key)} />
          ) : (
            <StripColumn key={t.key} tileKey={t.key} title={t.label} icon={t.icon === Database ? undefined : t.icon} color={t.color} hint={t.hint} testId={`overview-${t.key}`} onOpen={t.onOpen} onHide={() => d.hide(t.key)}>
              {t.render?.()}
            </StripColumn>
          ),
        )}
      </OverviewStrip>
    ) : null,
  };
}

type Svc<T> = { list(q: ListQuery): Promise<ListResult<T>> };
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-1">{children}</p>;

/** Zuletzt geändert: die sechs jüngsten Änderungen, Klick öffnet den Eintrag. */
export function RecentTile<T extends RecordMeta>({ service, filters, reloadKey, label, detail, onOpen, rowHref }: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void; rowHref?: (r: T) => string | undefined }) {
  const fmt = useFormat();
  const { value } = useLoad(() => service.list({ page: 1, pageSize: 6, filters, sort: { field: 'updatedAt', direction: 'desc' } }), [service, JSON.stringify(filters ?? {}), reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  if (!value.items.length) return <Empty>Noch keine Einträge.</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {value.items.map((r) => (
        <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
          <button type="button" data-entry={rowHref?.(r) ? '' : undefined} className="font-medium truncate text-left hover:underline min-w-0 flex-1" onClick={() => onOpen?.(r)} disabled={!onOpen}>
            {label(r) || '–'}
          </button>
          {detail?.(r) ? <span className="text-xs text-[var(--muted)] truncate max-w-[40%]">{detail(r)}</span> : null}
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{fmt.dateTime(r.updatedAt)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Standardkacheln jedes Moduls */
export function defaultOverviewTiles<T extends RecordMeta>(o: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void; rowHref?: (r: T) => string | undefined; /** Liste steht auf einer anderen Seite oder in einem Reiter */ openList?: (tile: 'all' | 'recent') => () => void }): OverviewTileDef[] {
  const openList = o.openList ?? ((tile: 'all' | 'recent') => tileHere(tile));
  return [
    {
      key: 'count',
      label: 'Bestand',
      icon: Database,
      onOpen: openList('all'),
      stat: () => {
        const { value } = useLoad(() => o.service.list({ page: 1, pageSize: 1, filters: o.filters }), [o.service, JSON.stringify(o.filters ?? {}), o.reloadKey]);
        return value ? { value: <>{value.total}<EntryUnit n={value.total} /></>, testId: 'overview-count-value' } : null;
      },
    },
    { key: 'recent', label: 'Zuletzt geändert', icon: Clock, onOpen: openList('recent'), render: () => <RecentTile service={o.service} filters={o.filters} reloadKey={o.reloadKey} label={o.label} detail={o.detail} onOpen={o.onOpen} rowHref={o.rowHref} /> },
  ];
}
