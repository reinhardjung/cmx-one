import { RUSTDESK_CLIENT_VERSION, RUSTDESK_DOWNLOADS } from '@cmx/contracts';
import { Download, ErrorState, LoadingState, Monitor, PageHeader, SectionCard, SimulatedBadge, StatusChip } from '@cmx/core';
import { useApp } from '../../app/context';
import { useLoad } from '../../app/hooks';
import { CopyRow } from '../files/WebDavAccess';

/**
 * 8.5 Fernwartung wie Altversion („Online Support“ mit RustDesk Server OSS): Werte für Einstellungen → Netzwerk →
 * ID/Relay-Server auf allen beteiligten Geräten, öffentlicher Schlüssel, Serverstatus und Client-Downloads.
 */
export function RemoteSupportPage() {
  const { api } = useApp();
  const { value: info, status, error, reload } = useLoad(() => api.remoteSupport.info(), [api]);
  return (
    <div className="space-y-4" data-testid="remote-support">
      <PageHeader
        title="Fernwartung"
        icon={Monitor}
        subtitle="Eigener RustDesk-Server für Fernsupport: Verbindungsdaten für alle beteiligten Geräte."
        badge={info?.simulated ? <SimulatedBadge>Simulierte Werte</SimulatedBadge> : undefined}
      />
      {status === 'loading' ? (
        <LoadingState />
      ) : status === 'error' ? (
        <ErrorState message={error} onRetry={reload} />
      ) : info && !info.configured ? (
        <SectionCard title="Nicht eingerichtet" icon={Monitor}>
          <p className="text-sm text-[var(--muted)]" data-testid="remote-support-off">
            Der RustDesk-Server ist auf dieser Installation nicht eingerichtet. Die Administration aktiviert ihn mit CMX_RUSTDESK=1 und CMX_RUSTDESK_HOST in deploy/.env (siehe Betriebsanleitung).
          </p>
        </SectionCard>
      ) : info ? (
        <>
          <SectionCard title="RustDesk Server OSS" icon={Monitor}>
            <p className="mb-3" data-testid="remote-support-status">
              {info.serverActive === true ? (
                <StatusChip tone="success" dot>
                  Server ist betriebsbereit
                </StatusChip>
              ) : info.serverActive === false ? (
                <StatusChip tone="danger" dot>
                  Server ist derzeit nicht betriebsbereit
                </StatusChip>
              ) : (
                <StatusChip tone="neutral">Serverstatus wird derzeit nicht bestätigt</StatusChip>
              )}
            </p>
            <p className="text-sm text-[var(--muted)] mb-3">
              Diese Werte im RustDesk-Client unter <strong>Einstellungen → Netzwerk → ID/Relay-Server</strong> auf allen beteiligten Geräten eintragen.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <CopyRow label="ID-Server" value={info.host} testId="rustdesk-id-server" />
              <CopyRow label="Relay-Server" value={info.host} testId="rustdesk-relay-server" />
              <div className="grid gap-1">
                <span className="text-sm text-[var(--muted)]">API-Server</span>
                <code className="block rounded-lg bg-[var(--default)] px-3 py-2 text-sm">Leer lassen (OSS)</code>
              </div>
              {info.publicKey ? (
                <CopyRow label="Öffentlicher Key" value={info.publicKey} testId="rustdesk-key" />
              ) : (
                <div className="grid gap-1">
                  <span className="text-sm text-[var(--muted)]">Öffentlicher Key</span>
                  <code className="block rounded-lg bg-[var(--default)] px-3 py-2 text-sm" data-testid="rustdesk-key-missing">
                    Öffentlicher Schlüssel noch nicht verfügbar
                  </code>
                </div>
              )}
            </div>
          </SectionCard>
          <SectionCard title={`RustDesk ${RUSTDESK_CLIENT_VERSION} herunterladen`} icon={Download}>
            <ul className="grid gap-2 sm:grid-cols-2" data-testid="rustdesk-downloads">
              {RUSTDESK_DOWNLOADS.map((d) => (
                <li key={d.url}>
                  <a className="text-[var(--accent)] inline-flex items-center gap-1.5" href={d.url} target="_blank" rel="noopener noreferrer">
                    <Download size={16} aria-hidden /> {d.label}
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-xs text-[var(--muted)] mt-2">Offizielle Versionen von github.com/rustdesk. Nur Geräte mit dem öffentlichen Schlüssel dieses Servers können ihn nutzen.</p>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
