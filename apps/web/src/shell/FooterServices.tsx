import { SYSTEM_HEALTH_TEXT, type ExternalServiceStatus, type HealthState, type SystemStatus } from '@cmx/contracts';
import { Activity, Button, Cctv, Dialog, Download, Gauge, IconButton, Laptop, Mail, MonitorPlay, Newspaper, RefreshCw, Server, Shield, SimulatedBadge, StatusChip, Terminal, Video, useFormat, type LucideIcon } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../app/context';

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
};
const SERVICE_DOT: Record<ExternalServiceStatus['state'], string> = { connected: 'bg-[var(--success)]', unavailable: 'bg-[var(--danger)]', simulated: 'bg-[var(--muted)]' };
const SERVICE_TEXT: Record<ExternalServiceStatus['state'], string> = { connected: 'erreichbar', unavailable: 'nicht erreichbar', simulated: 'simuliert' };

/**
 * Footer-Symbole der eingerichteten Dienste (deploy/services). Klick öffnet die Oberfläche des Dienstes in einem neuen Tab;
 * der Punkt zeigt die Erreichbarkeit. Ohne Adresse (Vorschau ohne Server) zeigt ein Dialog die simulierte Schnittstelle.
 */
export function FooterServices() {
  const { api } = useApp();
  const [items, setItems] = useState<ExternalServiceStatus[]>([]);
  const [sel, setSel] = useState<ExternalServiceStatus | null>(null);
  useEffect(() => {
    const load = () => api.integrations.status().then(setItems, () => setItems([]));
    void load();
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [api]);
  // 17.12.2026: Webmail (Bulwark) hat kein eigenes Symbol mehr (öffnet über „Mail“ im Menü); der Punkt beim Mailserver
  // zeigt beide Dienste – läuft einer nicht, ist er rot.
  const web = items.find((s) => s.key === 'webmail');
  const worse = (a: ExternalServiceStatus['state'], b: ExternalServiceStatus['state']): ExternalServiceStatus['state'] => (a === 'unavailable' || b === 'unavailable' ? 'unavailable' : a === 'simulated' || b === 'simulated' ? 'simulated' : 'connected');
  const shown: ExternalServiceStatus[] = items
    .filter((s) => s.key !== 'webmail')
    .map((s) => (s.key === 'mail' && web ? { ...s, state: worse(s.state, web.state), integration: `${s.integration} + ${web.integration}` } : s));
  return (
    <>
      <div className="flex items-center gap-0.5 overflow-x-auto" data-testid="footer-services">
        <SystemStatusButton />
        {shown.map((s) => {
          const Icon = ICONS[s.key] ?? Activity;
          const open = () => (s.url ? window.open(s.url, '_blank', 'noopener,noreferrer') : setSel(s));
          return (
            <span key={s.key} className="relative inline-flex" data-testid={`footer-service-${s.key}`} data-state={s.state}>
              <IconButton icon={Icon} label={`${s.integration} – ${s.label} (${SERVICE_TEXT[s.state]})`} size="sm" onPress={open} />
              <span className={`pointer-events-none absolute top-1 right-1 size-1.5 rounded-full ring-2 ring-[var(--cmx-chrome)] ${SERVICE_DOT[s.state]}`} aria-hidden />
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
            {sel.state === 'unavailable' ? <StatusChip tone="danger">Nicht erreichbar</StatusChip> : <SimulatedBadge />}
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
