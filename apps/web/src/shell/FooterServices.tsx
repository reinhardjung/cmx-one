import { SYSTEM_HEALTH_TEXT, type ExternalServiceStatus, type HealthState, type SystemStatus } from '@cmx/contracts';
import { Activity, BarChart3, Button, Cctv, Dialog, Download, Gauge, IconButton, Laptop, Mail, MonitorPlay, Newspaper, RefreshCw, Server, Shield, SimulatedBadge, StatusChip, Terminal, Video, useFormat, type LucideIcon } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../app/context';
import { serviceInstalled } from '../app/nav';

const ICONS: Record<string, LucideIcon> = {
  uptime: Activity,
  servers: Server,
  patch: Download,
  security: Shield,
  devices: Laptop,
  terminal: Terminal,
  meet: Video,
  video: Cctv,
  display: MonitorPlay,
  mail: Mail,
  newsletter: Newspaper,
  visitors: BarChart3,
};
/**
 * Farbe des ganzen Symbols statt eines Punkts (17.12.2026, Regel 71): grau = nicht installiert, rot = funktioniert nicht,
 * gelb = noch nicht korrekt konfiguriert, blau = Update verfügbar, grün = alles in Ordnung.
 */
type Level = 'grey' | 'red' | 'yellow' | 'blue' | 'green';
const LEVEL_RANK: Record<Level, number> = { grey: 0, green: 1, blue: 2, yellow: 3, red: 4 };
const LEVEL_CLASS: Record<Level, string> = {
  grey: 'text-[var(--muted)] opacity-60',
  red: 'text-[var(--danger)]',
  yellow: 'text-[var(--warning)]',
  blue: 'text-[var(--accent)]',
  green: 'text-[var(--success)]',
};
const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};
export function levelOf(s: ExternalServiceStatus): Level {
  if (s.state === 'not_installed' || s.state === 'simulated') return 'grey';
  if (s.state === 'unavailable') return 'red';
  if (s.configured === false) return 'yellow';
  if (s.version && s.latestVersion && newer(s.latestVersion, s.version)) return 'blue';
  return 'green';
}
function levelText(s: ExternalServiceStatus, l: Level): string {
  if (l === 'grey') return s.state === 'simulated' ? 'simuliert (Vorschau ohne Server)' : 'nicht installiert';
  if (l === 'red') return 'funktioniert nicht (nicht erreichbar)';
  if (l === 'yellow') return 'läuft, aber noch nicht korrekt konfiguriert';
  if (l === 'blue') return `Update verfügbar (${s.latestVersion})`;
  return 'alles in Ordnung';
}
const nameOf = (s: ExternalServiceStatus) => `${s.integration}${s.version ? ` ${s.version}` : ''}`;
/** Vorabversion als Zusatzinfo (22.12.2026): ändert die Farbe nicht und gilt nicht als Update */
function previewText(s: ExternalServiceStatus, l: Level): string {
  if (!s.latestPreview || (l !== 'green' && l !== 'blue')) return '';
  const kind = /beta/i.test(s.latestPreview) ? 'Beta' : /alpha/i.test(s.latestPreview) ? 'Alpha' : 'Vorabversion';
  return `, ${kind} ${s.latestPreview} verfügbar`;
}
export function tipOf(s: ExternalServiceStatus): string {
  const l = levelOf(s);
  return `${nameOf(s)} – ${levelText(s, l)}${previewText(s, l)}`;
}

/**
 * Footer-Symbole der eingerichteten Dienste (deploy/services). Klick öffnet die Oberfläche des Dienstes in einem neuen Tab;
 * der Punkt zeigt die Erreichbarkeit. Ohne Adresse (Vorschau ohne Server) zeigt ein Dialog die simulierte Schnittstelle.
 */
export function FooterServices() {
  const { api, settings } = useApp();
  const can = useCan();
  const [items, setItems] = useState<ExternalServiceStatus[]>([]);
  const [sel, setSel] = useState<ExternalServiceStatus | null>(null);
  useEffect(() => {
    const load = () => api.integrations.status().then(setItems, () => setItems([]));
    void load();
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    // nach einem Update-Lauf (System → Updates) sofort neu laden, Regel 93
    window.addEventListener('cmx:updates-changed', load);
    return () => (clearInterval(t), window.removeEventListener('cmx:updates-changed', load));
  }, [api]);
  // 17.12.2026: Webmail (Bulwark) hat kein eigenes Symbol mehr (öffnet über „Mail“ im Menü); das Mail-Symbol zeigt
  // Stalwart und Bulwark zusammen – die schlechtere Farbe gilt (läuft einer nicht, ist es rot).
  const web = items.find((s) => s.key === 'webmail');
  const shown = items
    .filter((s) => s.key !== 'webmail' && serviceInstalled(s.key, settings.packages))
    .map((s) => {
      const parts = s.key === 'mail' && web && web.state !== 'not_installed' ? [s, web] : [s];
      const level = parts.map(levelOf).reduce((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a));
      const tip = parts.map(tipOf).join(' · ');
      return { s, level, tip };
    });
  // Regel 97: ohne Tool (keine Tool-Gruppe) und ohne Systemstatus nichts zeigen – die Fusszeile bleibt wie bisher
  if (!shown.length && !can('settings.manage')) return null;
  return (
    <>
      <div className="flex items-center gap-0.5 overflow-x-auto" data-testid="footer-services">
        <SystemStatusButton />
        {shown.map(({ s, level, tip }) => {
          const Icon = ICONS[s.key] ?? Activity;
          const open = () => (s.url ? window.open(s.url, '_blank', 'noopener,noreferrer') : setSel(s));
          return (
            <span key={s.key} className={`relative inline-flex ${LEVEL_CLASS[level]}`} data-testid={`footer-service-${s.key}`} data-state={s.state} data-level={level}>
              <IconButton icon={Icon} label={tip} size="sm" onPress={open} className="!text-current" />
            </span>
          );
        })}
      </div>
      <Dialog open={!!sel} onClose={() => setSel(null)} title={sel?.integration ?? ''} size="sm" testId="service-dialog">
        {sel ? (
          <div className="space-y-3 text-sm">
            <p>
              {sel.label}: <strong>{sel.integration}</strong>
            </p>
            {sel.state === 'unavailable' ? <StatusChip tone="danger">Nicht erreichbar</StatusChip> : sel.state === 'not_installed' ? <StatusChip tone="neutral">Nicht installiert</StatusChip> : <SimulatedBadge />}
            <p className="text-[var(--muted)]">{sel.detail}</p>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

const DOT: Record<HealthState, string> = { healthy: 'bg-[var(--success)]', warning: 'bg-[var(--warning)]', critical: 'bg-[var(--danger)]', unknown: 'bg-[var(--muted)]' };
const TONE = { healthy: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral' } as const;
const REFRESH_MS = 60_000;

/** Altversion Fusszeile (Administration): Systemstatus mit Ampel, Klick zeigt die einzelnen Prüfungen. */
function SystemStatusButton() {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const allowed = can('settings.manage');
  const [st, setSt] = useState<SystemStatus | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () =>
    api.systemStatus().then(
      (v) => (setSt(v), setError('')),
      (e) => (setSt(null), setError(e instanceof Error ? e.message : 'Status nicht verfügbar')),
    );
  useEffect(() => {
    if (!allowed) return;
    void load();
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, allowed]);
  if (!allowed) return null;
  const state: HealthState = st?.state ?? 'unknown';
  const label = `Systemstatus: ${error ? 'nicht verfügbar' : SYSTEM_HEALTH_TEXT[state]}`;
  const up = st ? (st.uptimeSeconds >= 86400 ? `${Math.floor(st.uptimeSeconds / 86400)} Tg.` : `${Math.floor(st.uptimeSeconds / 3600)} Std.`) : '';
  return (
    <>
      <span className="relative inline-flex">
        <IconButton icon={Gauge} label={label} size="sm" onPress={() => setOpen(true)} data-testid="system-status" data-state={state} />
        <span className={`pointer-events-none absolute top-1 right-1 size-2 rounded-full ring-2 ring-[var(--cmx-chrome)] ${DOT[state]}`} aria-hidden />
      </span>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Systemstatus"
        size="md"
        testId="system-status-dialog"
        footer={
          <>
            <Button
              size="sm"
              isPending={busy}
              onPress={async () => {
                setBusy(true);
                await load();
                setBusy(false);
              }}
            >
              <RefreshCw size={14} aria-hidden /> Neu prüfen
            </Button>
            <Button size="sm" onPress={() => setOpen(false)}>
              Schliessen
            </Button>
          </>
        }
      >
        {error ? <p className="text-sm text-[var(--danger)]">{error}</p> : null}
        {st ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--muted)]">
              Gesamt: <StatusChip tone={TONE[st.state]} dot>{SYSTEM_HEALTH_TEXT[st.state]}</StatusChip> · Version {st.version} · läuft seit {up} · geprüft {fmt.dateTime(st.checkedAt)}
            </p>
            <ul className="divide-y divide-[var(--separator)]" data-testid="system-checks">
              {st.checks.map((c) => (
                <li key={c.key} className="flex items-start gap-3 py-2" data-testid={`system-check-${c.key}`}>
                  <span className={`mt-1.5 size-2 rounded-full shrink-0 ${DOT[c.state]}`} aria-hidden />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium">{c.label}</span>
                    <span className="block text-xs text-[var(--muted)] break-words">{c.detail}</span>
                  </span>
                  <StatusChip tone={TONE[c.state]}>{SYSTEM_HEALTH_TEXT[c.state]}</StatusChip>
                </li>
              ))}
            </ul>
          </div>
        ) : !error ? (
          <p className="text-sm text-[var(--muted)]">Status wird geladen …</p>
        ) : null}
      </Dialog>
    </>
  );
}
