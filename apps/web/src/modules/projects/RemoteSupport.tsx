import { RUSTDESK_CLIENT_VERSION, RUSTDESK_DOWNLOADS } from '@cmx/contracts';
import { Download, ErrorState, LoadingState, Monitor, notify, PageHeader, SectionCard, SimulatedBadge, StatusChip, TextField } from '@cmx/core';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';
import { CopyRow } from '../files/WebDavAccess';

/**
 * 8.5 Fernwartung wie Altversion („Online Support“ mit RustDesk Server OSS): Werte für Einstellungen → Netzwerk →
 * ID/Relay-Server auf allen beteiligten Geräten, öffentlicher Schlüssel, Serverstatus und Client-Downloads.
 */
/** Logos der Betriebssysteme (eigene, vereinfachte Zeichnungen) */
function OsLogo({ os }: { os: 'apple' | 'linux' | 'windows' }) {
  const cls = 'size-9 text-[var(--foreground)]';
  if (os === 'windows')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden fill="#0078D4">
        <path d="M3 5.5l7.5-1v7H3zM11.5 4.4L21 3v8.5h-9.5zM3 12.5h7.5v7l-7.5-1zM11.5 12.5H21V21l-9.5-1.4z" />
      </svg>
    );
  if (os === 'apple')
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden fill="currentColor">
        <path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.5-1-2.5-3.9zM14 5.5c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.6 2.8-1.4z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" className={cls} aria-hidden>
      <circle cx="12" cy="12" r="10" fill="#E95420" />
      <circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="6.2" cy="12" r="1.7" fill="#fff" />
      <circle cx="14.9" cy="7" r="1.7" fill="#fff" />
      <circle cx="14.9" cy="17" r="1.7" fill="#fff" />
    </svg>
  );
}

/** API-Server: nur bei RustDesk Pro nötig (leer = OSS); Administration kann ihn eintragen */
function ApiServerField() {
  const { settings, updateSettings, session } = useApp();
  const admin = session.user.role === 'admin';
  const [v, setV] = useState(settings.rustdeskApiServer ?? '');
  const [err, setErr] = useState('');
  const saved = settings.rustdeskApiServer ?? '';
  const save = async () => {
    try {
      setErr('');
      await updateSettings({ rustdeskApiServer: v.trim() });
      notify.success('API-Server gespeichert');
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  if (!admin) return saved ? <CopyRow label="API-Server" value={saved} testId="rustdesk-api-server" /> : <CopyRow label="API-Server" value="Leer lassen (OSS)" testId="rustdesk-api-server" />;
  return (
    <TextField
      label="API-Server"
      value={v}
      onChange={setV}
      placeholder="Leer lassen (OSS) – bei RustDesk Pro z. B. https://rustdesk.example.ch"
      hint={v.trim() !== saved ? 'Enter speichert' : saved ? 'Bei RustDesk Pro in den Clients eintragen' : 'Leer = RustDesk Server OSS'}
      error={err}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void save();
        }
      }}
      onBlur={() => v.trim() !== saved && void save()}
      data-testid="rustdesk-api-server"
    />
  );
}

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
              <ApiServerField />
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
            {/* je Betriebssystem eine Kachel mit Logo (15.12.2026); Download in neuem Tab */}
            <ul className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(190px,1fr))]" data-testid="rustdesk-downloads">
              {RUSTDESK_DOWNLOADS.map((d) => (
                <li key={d.url}>
                  <a
                    className="cmx-dash-tile h-full min-h-[145px] p-5 flex flex-col gap-2.5 hover:border-[var(--accent)]"
                    data-tile="indigo"
                    href={d.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="rustdesk-download"
                  >
                    <OsLogo os={d.os} />
                    <strong className="text-sm font-semibold">{d.label}</strong>
                    <small className="text-xs text-[var(--muted)]">{d.hint}</small>
                    <span className="mt-auto inline-flex items-center gap-1.5 text-sm text-[var(--accent)]">
                      <Download size={15} aria-hidden /> Herunterladen
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-xs text-[var(--muted)] mt-3">Offizielle Versionen von github.com/rustdesk. Nur Geräte mit dem öffentlichen Schlüssel dieses Servers können ihn nutzen.</p>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
