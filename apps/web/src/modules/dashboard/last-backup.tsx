import type { BackupOverview } from '@cmx/contracts';
import { TileBadge } from '@cmx/core';

/** Kachel „Letzte Sicherung“ (Server und System): Alter und Zustand der neusten Sicherung, ab zwei Tagen „Prüfen“ */
export function lastBackup(b: BackupOverview) {
  const last = [...b.snapshots].sort((x, y) => y.at.localeCompare(x.at))[0];
  const at = last?.at ?? b.lastRunAt;
  const hours = at ? Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 3_600_000)) : null;
  return {
    at,
    age: hours == null ? 'keine' : hours < 48 ? `${hours} Std.` : `${Math.floor(hours / 24)} Tage`,
    badge: last && last.status !== 'ok' ? <TileBadge state="crit">Fehlgeschlagen</TileBadge> : hours == null || hours >= 48 ? <TileBadge state="warn">Prüfen</TileBadge> : <TileBadge state="ok">In Ordnung</TileBadge>,
  };
}
