import type { ListQuery, ListResult, RecordMeta } from '@cmx/contracts';
import { Clock, Database, type LucideIcon, StatTile, type Tone, useFormat, X } from '@cmx/core';
import { useEffect, type ReactNode } from 'react';
import { DashboardScope, DashTile, useDashboardConfig, useTileDrag } from '../../app/dashboard-config';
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
  /** Karte mit Titel und Inhalt (Listen wie „Zuletzt geändert“) */
  render?: () => ReactNode;
  /**
   * Kennzahl als kleine Kachel wie auf den Dashboards (StatTile): eine Zahl je Kachel, einzeln aus-/einblendbar und
   * verschiebbar (Entscheid 15.12.2026). Wird als React-Hook aufgerufen – darf useLoad/useSharedLoad verwenden.
   */
  stat?: () => StatValue | null;
}

export interface StatValue {
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'danger';
  testId?: string;
}

/** Kennzahl-Kachel einer Modulübersicht (Kurzform für OverviewTileDef mit `stat`) */
export const statTile = (key: string, label: string, stat: () => StatValue | null): OverviewTileDef => ({ key, label, icon: Database, stat });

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
          value={
            <span className={v?.tone === 'danger' ? 'text-[var(--danger)]' : undefined} data-testid={v?.testId}>
              {v ? v.value : '…'}
            </span>
          }
          hint={v?.hint ?? def.hint}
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
  value: ReactNode;
  hint?: ReactNode;
  testId?: string;
  onPress?: () => void;
  /** Zustandsfarbe der Kachel wie die Zustands-Tags (Regel 92) */
  tone?: Tone;
}
/**
 * Kennzahl-Kacheln einer Seite ohne Modulübersicht (Assistent, Backup, Websites, Display …): gleiche StatTile wie
 * überall, jede einzeln aus-/einblendbar (× bzw. Einstellungs-Symbol im Seitenkopf) und verschiebbar (15.12.2026).
 */
export function KpiTiles({ scope, label, items, testId }: { scope: string; label: string; items: KpiItem[]; testId?: string }) {
  return (
    <DashboardScope id={scope} label={label} kind="dashboard">
      <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(210px,1fr))] mb-4" data-testid={testId}>
        {items.map((i) => (
          <DashTile key={i.key} id={i.key} label={i.label}>
            <StatTile label={i.label} value={i.value} hint={i.hint} testId={i.testId} onPress={i.onPress} tone={i.tone} />
          </DashTile>
        ))}
      </div>
    </DashboardScope>
  );
}

/** Karte wie die Dashboard-Karten (Panel): Titel, Beschreibung, Inhalt – ohne eigenes Symbol (einheitlich, 14.12.2026) */
export function OverviewCard({ title, hint, testId, children }: { title: string; icon?: LucideIcon; hint?: string; testId?: string; children: ReactNode }) {
  return (
    <section className="cmx-card p-5 min-w-0" aria-label={title} data-testid={testId}>
      <header className="mb-[18px] pr-8">
        <h2 className="text-[15px] font-semibold tracking-[-0.02em]">{title}</h2>
        {hint ? <p className="mt-[7px] text-xs text-[var(--muted)] leading-normal">{hint}</p> : null}
      </header>
      {children}
    </section>
  );
}

/**
 * Übersicht über den Listen – einheitlich mit den Dashboards (Entscheid 14.12.2026): jede Kachel ist eine eigene
 * Karte wie die Dashboard-Karten (Titel, Beschreibung, × oben rechts), nebeneinander im Raster.
 */
export function OverviewStrip({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  // meldet sich beim Seitenkopf an: Schloss zum Verschieben der Kacheln (Entscheid 14.12.2026)
  const { addStrip } = useDashboardConfig();
  useEffect(() => {
    addStrip(1);
    return () => addStrip(-1);
  }, [addStrip]);
  return (
    <section className="mb-5 grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] min-w-0" aria-label={label} data-testid={testId}>
      {children}
    </section>
  );
}
/** Kachel der Übersicht; mit `tileKey` per Drag & Drop verschiebbar, solange das Schloss offen ist. */
export function StripColumn({ title, hint, testId, onHide, tileKey, third: _third, children }: { title: string; hint?: ReactNode; testId?: string; onHide?: () => void; tileKey?: string; /** drei Listen-Kacheln auf einer Zeile (statt zwei) */ third?: boolean; children: ReactNode }) {
  const scope = useOverviewScope();
  const drag = useTileDrag(`${scope}:${tileKey ?? title}`);
  const movable = !!tileKey;
  return (
    // Listen-Kacheln über zwei Spalten, Kennzahlen (StatColumn) je eine – auf breiten Bildschirmen drei Listen nebeneinander (15.12.2026)
    <div className={cx('relative min-w-0 sm:col-span-2', movable && drag.className)} {...(movable ? drag.props : {})} data-testid={testId}>
      <section className={cx('cmx-card p-5 min-w-0 h-full', movable && drag.edit && 'pointer-events-none select-none')} aria-label={title}>
        <header className="mb-[18px] pr-8">
          <h2 className="text-[15px] font-semibold tracking-[-0.02em]">{title}</h2>
          {hint ? <p className="mt-[7px] text-xs text-[var(--muted)] leading-normal">{hint}</p> : null}
        </header>
        {children}
      </section>
      {onHide ? (
        <button
          type="button"
          aria-label={`Kachel ${title} ausblenden`}
          title="Kachel ausblenden"
          onClick={onHide}
          className="absolute top-1.5 right-1.5 z-[2] size-7 rounded-full border border-[var(--border)] bg-[var(--surface)] grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)] hover:bg-[var(--default)]"
        >
          <X size={14} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

/** Übersicht über der Liste: sichtbare Kacheln in der Übersichtsleiste; Symbol links vom Modulnamen öffnet die Konfiguration. */
export function useModuleOverview(module: string, tiles: OverviewTileDef[], _opts: { compact?: boolean } = {}) {
  const d = useDashboardTiles(module, tiles.map((t) => ({ key: t.key, label: t.label })));
  const visible = tiles.filter((t) => d.show(t.key));
  return {
    menu: tiles.length ? <DashboardMenu d={d} /> : undefined,
    view: visible.length ? (
      <OverviewStrip label="Modulübersicht" testId="module-overview">
        {visible.map((t) =>
          // Kennzahlen: je Zahl eine kleine Kachel wie auf den Dashboards; Listen: Karte mit Titel
          t.stat ? (
            <StatColumn key={t.key} def={t} onHide={() => d.hide(t.key)} />
          ) : (
            <StripColumn key={t.key} tileKey={t.key} title={t.label} hint={t.hint} testId={`overview-${t.key}`} onHide={() => d.hide(t.key)}>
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
export function RecentTile<T extends RecordMeta>({ service, filters, reloadKey, label, detail, onOpen }: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void }) {
  const fmt = useFormat();
  const { value } = useLoad(() => service.list({ page: 1, pageSize: 6, filters, sort: { field: 'updatedAt', direction: 'desc' } }), [service, JSON.stringify(filters ?? {}), reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  if (!value.items.length) return <Empty>Noch keine Einträge.</Empty>;
  return (
    <ul className="divide-y divide-[var(--separator)]">
      {value.items.map((r) => (
        <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm min-w-0">
          <button type="button" className="font-medium truncate text-left hover:underline min-w-0 flex-1" onClick={() => onOpen?.(r)} disabled={!onOpen}>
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
export function defaultOverviewTiles<T extends RecordMeta>(o: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void }): OverviewTileDef[] {
  return [
    {
      key: 'count',
      label: 'Bestand',
      icon: Database,
      stat: () => {
        const { value } = useLoad(() => o.service.list({ page: 1, pageSize: 1, filters: o.filters }), [o.service, JSON.stringify(o.filters ?? {}), o.reloadKey]);
        return value ? { value: value.total, hint: 'Einträge', testId: 'overview-count-value' } : null;
      },
    },
    { key: 'recent', label: 'Zuletzt geändert', icon: Clock, render: () => <RecentTile service={o.service} filters={o.filters} reloadKey={o.reloadKey} label={o.label} detail={o.detail} onOpen={o.onOpen} /> },
  ];
}
