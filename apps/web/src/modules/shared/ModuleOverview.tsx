import type { ListQuery, ListResult, RecordMeta } from '@cmx/contracts';
import { Clock, Database, type LucideIcon, useFormat, X } from '@cmx/core';
import type { ReactNode } from 'react';
import { useDashboardTiles, useLoad } from '../../app/hooks';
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
  render: () => ReactNode;
}

export function OverviewCard({ title, icon: Icon, hint, testId, children }: { title: string; icon: LucideIcon; hint?: string; testId?: string; children: ReactNode }) {
  return (
    <div className="cmx-card p-4 min-w-0" data-testid={testId}>
      <div className="flex items-center gap-2 mb-2">
        <span className="size-8 rounded-lg grid place-items-center bg-[var(--cmx-icon-tile)] text-[var(--accent)]" aria-hidden>
          <Icon size={16} />
        </span>
        <h2 className="font-semibold">{title}</h2>
        {hint ? <span className="ml-auto text-xs text-[var(--muted)]">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

/** G24: kompakte Kennzahlenleiste (eine Zeile) statt grosser Kacheln */
export function MetricLine({ items }: { items: { label: string; value: ReactNode; testId?: string; tone?: 'danger' }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm" data-testid="metric-line">
      {items.map((m) => (
        <div key={m.label} className="flex flex-col">
          <dt className="text-xs text-[var(--muted)]">{m.label}</dt>
          <dd className={`text-xl font-semibold tabular-nums ${m.tone === 'danger' ? 'text-[var(--danger)]' : ''}`} data-testid={m.testId}>
            {m.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Übersichtsleiste wie CMX One (ModuleOverview / Kontakt-Dashboard): eine Karte, darin die Kacheln als Spalten
 * nebeneinander, jede mit Titel und × oben rechts.
 */
export function OverviewStrip({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  return (
    <section className="cmx-card mb-4 p-4 grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] min-w-0" aria-label={label} data-testid={testId}>
      {children}
    </section>
  );
}
export function StripColumn({ title, hint, testId, onHide, children }: { title: string; hint?: ReactNode; testId?: string; onHide?: () => void; children: ReactNode }) {
  return (
    <div className="relative min-w-0 pr-10" data-testid={testId}>
      <h2 className="text-base font-semibold mb-1">{title}</h2>
      {hint ? <p className="text-xs text-[var(--muted)] mb-2">{hint}</p> : <div className="mb-2" />}
      {children}
      {onHide ? (
        <button
          type="button"
          aria-label={`Kachel ${title} ausblenden`}
          title="Kachel ausblenden"
          onClick={onHide}
          className="absolute top-0 right-0 size-7 rounded-full border border-[var(--border)] bg-[var(--surface)] grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)] hover:bg-[var(--default)]"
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
        {visible.map((t) => (
          <StripColumn key={t.key} title={t.label} hint={t.hint} testId={`overview-${t.key}`} onHide={() => d.hide(t.key)}>
            {t.render()}
          </StripColumn>
        ))}
      </OverviewStrip>
    ) : null,
  };
}

type Svc<T> = { list(q: ListQuery): Promise<ListResult<T>> };
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-1">{children}</p>;

/** Bestand: Anzahl Einträge (im Rahmen der Seite, z. B. Reiter/Ablage). */
export function CountTile<T>({ service, filters, reloadKey, unit = 'Einträge' }: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; unit?: string }) {
  const { value } = useLoad(() => service.list({ page: 1, pageSize: 1, filters }), [service, JSON.stringify(filters ?? {}), reloadKey]);
  return (
    <p className="text-2xl font-semibold tabular-nums" data-testid="overview-count-value">
      {value ? value.total : '…'} <span className="text-sm font-normal text-[var(--muted)]">{unit}</span>
    </p>
  );
}

/** Zuletzt geändert: die sechs jüngsten Änderungen, Klick öffnet den Eintrag. */
export function RecentTile<T extends RecordMeta>({ service, filters, reloadKey, label, detail, onOpen }: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void }) {
  const fmt = useFormat();
  const { value } = useLoad(() => service.list({ page: 1, pageSize: 6, filters, sort: { field: 'updatedAt', direction: 'desc' } }), [service, JSON.stringify(filters ?? {}), reloadKey]);
  if (!value) return <Empty>Wird geladen …</Empty>;
  if (!value.items.length) return <Empty>Noch keine Einträge.</Empty>;
  return (
    <ul className="space-y-1.5 text-sm">
      {value.items.map((r) => (
        <li key={r.id} className="flex items-center gap-2 min-w-0">
          <button type="button" className="truncate text-left hover:text-[var(--accent)] hover:underline flex-1 min-w-0" onClick={() => onOpen?.(r)} disabled={!onOpen}>
            {label(r) || '–'}
          </button>
          {detail?.(r) ? <span className="text-xs text-[var(--muted)] truncate max-w-[40%]">{detail(r)}</span> : null}
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">{fmt.date(r.updatedAt.slice(0, 10))}</span>
        </li>
      ))}
    </ul>
  );
}

/** Standardkacheln jedes Moduls */
export function defaultOverviewTiles<T extends RecordMeta>(o: { service: Svc<T>; filters?: Record<string, string>; reloadKey?: unknown; label: (r: T) => string; detail?: (r: T) => string; onOpen?: (r: T) => void }): OverviewTileDef[] {
  return [
    { key: 'count', label: 'Bestand', icon: Database, render: () => <CountTile service={o.service} filters={o.filters} reloadKey={o.reloadKey} /> },
    { key: 'recent', label: 'Zuletzt geändert', icon: Clock, render: () => <RecentTile service={o.service} filters={o.filters} reloadKey={o.reloadKey} label={o.label} detail={o.detail} onOpen={o.onOpen} /> },
  ];
}
