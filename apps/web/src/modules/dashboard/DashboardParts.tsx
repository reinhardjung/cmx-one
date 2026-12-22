import { type HealthStatus, type ListQuery, type ListResult } from '@cmx/contracts';
import { Check, Clock, Copy, StatTile, TileBadge, TileCard, type TileColor, type TileState, useFormat, type LucideIcon } from '@cmx/core';
import { useState, type ReactNode } from 'react';
import { DashTile } from '../../app/dashboard-config';

export const ALL = { page: 1, pageSize: 1000 };
export type Svc<T> = { list(q: ListQuery): Promise<ListResult<T>> };

/* ------------------------------------------------------------------------------- Bausteine */
export const tone = (s: HealthStatus | string) => (s === 'active' || s === 'done' ? 'success' : s === 'warning' ? 'warning' : s === 'error' ? 'danger' : 'neutral');
export const TONE_CLS: Record<string, string> = {
  success: 'text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_8%,var(--surface))]',
  warning: 'text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_8%,var(--surface))]',
  danger: 'text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,var(--surface))]',
  neutral: 'text-[var(--muted)] bg-[var(--background)]',
  accent: 'text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]',
};
export const DOT: Record<string, string> = { success: 'bg-[var(--success)]', warning: 'bg-[var(--warning)]', danger: 'bg-[var(--danger)]', neutral: 'bg-[var(--muted)]', accent: 'bg-[var(--accent)]' };

const BADGE_STATE: Record<string, TileState> = { success: 'ok', warning: 'warn', danger: 'crit' };
export function Badge({ label, t }: { label: string; t: string }) {
  return (
    <TileBadge state={BADGE_STATE[t] ?? 'neutral'} testId="dash-badge">
      {label}
    </TileBadge>
  );
}
export const IconBox = ({ icon: Icon, size = 20 }: { icon: LucideIcon; size?: number }) => (
  <span className="cmx-tile-icon" aria-hidden>
    <Icon size={size} />
  </span>
);
export function NameLink({ children, onPress, label }: { children: ReactNode; onPress: () => void; label?: string }) {
  return (
    <button type="button" aria-label={label} className="text-left max-w-full hover:text-[var(--accent)] hover:underline underline-offset-[3px]" onClick={onPress}>
      {children}
    </button>
  );
}

/** Kennzahl eines Dashboards; ohne onPress als reine Anzeige, footer für eine Statusmarke */
export function Metric({ id, label, value, detail, sub, icon, color, badge, spark, onPress, footer, testId }: { id: string; label: string; value: ReactNode; detail?: ReactNode; sub?: ReactNode; icon?: LucideIcon; color?: TileColor; badge?: ReactNode; spark?: number[]; onPress?: () => void; footer?: ReactNode; testId?: string }) {
  return (
    <DashTile id={`metric-${id}`} label={label} hideLabel={`Kachel ${label} ausblenden`}>
      <StatTile label={label} value={value} sub={sub} hint={detail} icon={icon} color={color} badge={badge ?? footer} spark={spark} onPress={onPress} testId={testId ?? `tile-${id}`} />
    </DashTile>
  );
}

/** Karte mit Titel und Beschreibung (Original: Panel) */
export function Panel({ id, title, description, onTitlePress, icon, color, children, className = '', testId }: { id: string; title: string; description?: ReactNode; onTitlePress?: () => void; icon?: LucideIcon; color?: TileColor; children: ReactNode; className?: string; testId?: string }) {
  return (
    <DashTile id={`panel-${id}`} label={title} className={className} kind="list">
      <TileCard title={title} titleNode={onTitlePress ? <NameLink onPress={onTitlePress}>{title}</NameLink> : undefined} hint={description} icon={icon} color={color} testId={testId ?? `panel-${id}`}>
        {children}
      </TileCard>
    </DashTile>
  );
}
export const EmptyBox = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-[var(--border)] p-6 text-center text-sm text-[var(--muted)]">{children}</div>;

export function Resource({ label, value, icon: Icon, progress = false }: { label: string; value: number | null | undefined; icon: LucideIcon; progress?: boolean }) {
  const v = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  const t = v == null ? 'neutral' : progress ? 'accent' : v >= 90 ? 'danger' : v >= 70 ? 'warning' : 'success';
  return (
    <div className="py-1.5" title={v == null ? 'Keine aktuelle Messung' : `${v} %`}>
      <div className="flex items-center justify-between text-xs text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <Icon size={13} aria-hidden />
          {label}
        </span>
        <strong className={v == null ? 'text-[var(--muted)]' : 'text-[var(--foreground)]'}>{v == null ? '—' : `${v} %`}</strong>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-[var(--background)] overflow-hidden" role={v == null ? undefined : 'meter'} aria-label={v == null ? undefined : label} aria-valuenow={v ?? undefined} aria-valuemin={0} aria-valuemax={100}>
        <span className={`block h-full rounded-full ${DOT[t]}`} style={{ width: `${v ?? 0}%` }} />
      </div>
    </div>
  );
}

export function Hostname({ value }: { value: string }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'err'>('idle');
  return (
    <div className="group flex items-center gap-1.5 mt-[7px] text-xs text-[var(--muted)] min-w-0">
      <span className="truncate">{value || 'Kein Hostname'}</span>
      {value ? (
        <button
          type="button"
          aria-label={`Hostname ${value} kopieren`}
          title={copied === 'ok' ? 'Kopiert' : 'Hostname kopieren'}
          className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[var(--accent)]"
          onClick={() =>
            navigator.clipboard.writeText(value).then(
              () => setCopied('ok'),
              () => setCopied('err'),
            )
          }
        >
          {copied === 'ok' ? <Check size={13} /> : <Copy size={13} />}
        </button>
      ) : null}
      {copied === 'err' ? <span className="text-[var(--danger)]">Kopieren nicht möglich.</span> : null}
    </div>
  );
}

export function RecordTime({ label, value }: { label: string; value: string | null | undefined }) {
  const fmt = useFormat();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
      <Clock size={12} aria-hidden />
      {label} {value ? fmt.dateTime(value) : 'nicht hinterlegt'}
    </span>
  );
}
