/**
 * G32 Server-/Instanz-Editor: Überwachung nur lesend (Beszel bzw. Uptime Kuma, bis Phase 6 simuliert), Instanzen auf
 * dem Server, Zugangsdaten, Tickets und SSH-Schlüssel („nur zugeordnete“ + „Schlüssel zuordnen“).
 */
import { INSTANCE_HOSTED_TEXT, isApiError, regionNumber, formatUptime, REACHABILITY_TEXT, TICKET_STATUS_TEXT, type Credential, type Instance, type InstanceInput, type Server, type SiteBackupHealth, type SshPublicKey, type Ticket } from '@cmx/contracts';
import { Activity, Button, ConfirmDialog, Cpu, DatabaseBackup, HardDrive, HoverHint, IconButton, KeyRound, Layers, Lock, LockKeyhole, MemoryStick, notify, SearchSelect, SectionCard, SelectField, SimulatedBadge, StatusChip, Ticket as TicketIcon, Trash2, Unlink, useFormat, type LucideIcon } from '@cmx/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad, useReturnToTab } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { listAll } from '../projects/boards';
import { useAddInTab } from '../shared/fields';
import { HEALTH } from './Server';
import { RecordLabel } from '../shared/RecordLabel';

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)]">{children}</p>;

function Meter({ label, value, icon: Icon, testId }: { label: string; value: number | null; icon: LucideIcon; testId: string }) {
  const v = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  const tone = v == null ? 'bg-[var(--muted)]' : v >= 90 ? 'bg-[var(--danger)]' : v >= 70 ? 'bg-[var(--warning)]' : 'bg-[var(--success)]';
  return (
    <div title={v == null ? 'Keine aktuelle Messung' : `${v} %`}>
      <div className="flex items-center justify-between text-xs text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5">
          <Icon size={13} aria-hidden />
          {label}
        </span>
        <strong className="text-sm text-[var(--foreground)] tabular-nums" data-testid={testId}>
          {v == null ? '—' : `${v} %`}
        </strong>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-[var(--default)] overflow-hidden" role={v == null ? undefined : 'meter'} aria-label={v == null ? undefined : label} aria-valuenow={v ?? undefined} aria-valuemin={0} aria-valuemax={100}>
        <span className={`block h-full ${tone}`} style={{ width: `${v ?? 0}%` }} />
      </div>
    </div>
  );
}
const Dl = ({ items }: { items: [string, ReactNode, string][] }) => (
  <dl className="grid gap-3 sm:grid-cols-2 mt-4 text-sm">
    {items.map(([k, v, id]) => (
      <div key={k}>
        <dt className="text-xs text-[var(--muted)]">{k}</dt>
        <dd className="font-medium tabular-nums" data-testid={id}>
          {v}
        </dd>
      </div>
    ))}
  </dl>
);

/** Monitoring (Beszel) – nur lesend */
export function MonitoringCard({ serverId, reloadKey }: { serverId: string; reloadKey?: unknown }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, status } = useLoad(() => api.monitoring.server(serverId), [api, serverId, reloadKey]);
  return (
    <SectionCard title="Monitoring" icon={Activity} actions={value?.simulated ? <SimulatedBadge>Simuliert · Beszel-Anbindung folgt</SimulatedBadge> : null}>
      <div data-testid="server-monitoring" data-state={!value ? 'loading' : value.simulated ? 'simulated' : !value.connected ? 'not-connected' : value.matched ? 'live' : 'unmatched'}>
        {status === 'error' ? (
          <Empty>Überwachung derzeit nicht verfügbar.</Empty>
        ) : !value ? (
          <Empty>Wird geladen …</Empty>
        ) : !value.simulated && !value.connected ? (
          <Empty>Beszel ist noch nicht angebunden. Die Administration richtet die Anbindung in der Installation ein (CMX_BESZEL_URL).</Empty>
        ) : !value.matched ? (
          <Empty>Kein aktueller Eintrag in Beszel. Name, Hostname oder IP-Adresse des Servers müssen mit dem System in Beszel übereinstimmen.</Empty>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Meter label="CPU" value={value.cpuPercent} icon={Cpu} testId="mon-cpu" />
              <Meter label="RAM" value={value.ramPercent} icon={MemoryStick} testId="mon-ram" />
              <Meter label="Festplatte" value={value.diskPercent} icon={HardDrive} testId="mon-disk" />
            </div>
            <Dl
              items={[
                ['Laufzeit (Uptime)', formatUptime(value.uptimeSeconds), 'mon-uptime'],
                ['Zuletzt gemeldet', value.reportedAt ? fmt.dateTime(value.reportedAt) : 'Noch keine Meldung', 'mon-reported'],
              ]}
            />
            <p className="mt-3 text-xs text-[var(--muted)]">Quelle: Beszel{value.simulated ? ' (simuliert)' : ''} · Werte werden automatisch übernommen und sind hier nicht änderbar.</p>
          </>
        )}
      </div>
    </SectionCard>
  );
}

/** Erreichbarkeit (Uptime Kuma) – nur lesend */
export function ReachabilityCard({ instanceId }: { instanceId: string }) {
  const { api } = useApp();
  const fmt = useFormat();
  const { value, status } = useLoad(() => api.monitoring.instance(instanceId), [api, instanceId]);
  const tone = value?.state === 'up' ? 'success' : value?.state === 'down' ? 'danger' : 'neutral';
  return (
    <SectionCard title="Erreichbarkeit" icon={Activity} actions={value?.simulated ? <SimulatedBadge>Simuliert · Uptimes-Anbindung folgt</SimulatedBadge> : null}>
      <div data-testid="instance-reachability" data-state={!value ? 'loading' : value.simulated ? 'simulated' : !value.connected ? 'not-connected' : value.matched ? 'live' : 'unmatched'}>
        {status === 'error' ? (
          <Empty>Erreichbarkeit derzeit nicht verfügbar.</Empty>
        ) : !value ? (
          <Empty>Wird geladen …</Empty>
        ) : !value.simulated && !value.connected ? (
          <Empty>Uptimes ist noch nicht angebunden. Die Administration richtet die Anbindung in der Installation ein (CMX_UPTIME_KUMA_URL).</Empty>
        ) : !value.matched ? (
          <Empty>Kein Monitor in Uptimes gefunden. Die Domain der Instanz muss in der überwachten Adresse vorkommen oder der Monitor gleich heissen.</Empty>
        ) : (
          <>
            <span data-testid="reach-state">
              <StatusChip tone={tone} dot>
                {REACHABILITY_TEXT[value.state]}
              </StatusChip>
            </span>
            <Dl
              items={[
                ['Antwortzeit', value.responseMs != null ? `${value.responseMs} ms` : '—', 'reach-response'],
                ['Verfügbarkeit 24 h', value.uptimePercent24h != null ? `${regionNumber(value.uptimePercent24h)} %` : '—', 'reach-uptime'],
                ['Zuletzt geprüft', value.checkedAt ? fmt.dateTime(value.checkedAt) : 'Noch keine Prüfung', 'reach-checked'],
              ]}
            />
            <p className="mt-3 text-xs text-[var(--muted)]">Quelle: Uptimes{value.simulated ? ' (simuliert)' : ''} · nur lesend.</p>
          </>
        )}
      </div>
    </SectionCard>
  );
}

/** Eingabe zum Speichern eines geladenen Datensatzes (ohne Verwaltungsfelder) */
export function recordInput(rec: object): Record<string, unknown> {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = rec as Record<string, unknown>;
  return rest;
}

/**
 * Instanzen auf diesem Server (Regel 149): „+“ ordnet eine bestehende Instanz zu oder legt in einem neuen Tab eine an.
 * Zuordnen und Lösen ändern nur den Server der Instanz und gelten sofort, unabhängig von „Speichern“ am Server.
 */
export function ServerInstancesCard({ serverId, serverName, mod }: { serverId: string; serverName: string; mod: string }) {
  const { api } = useApp();
  const can = useCan();
  const addInTab = useAddInTab();
  const write = can('servers.write') && can('instances.write');
  const { value, status, reload } = useLoad(async () => (can('instances.read') ? await listAll<Instance>(api.instances, {}) : null), [api, serverId]);
  const { value: servers } = useLoad(() => listAll<Server>(api.servers, {}), [api]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [move, setMove] = useState<Instance | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  // im anderen Tab angelegte Instanzen erscheinen nach der Rückkehr ohne Neuladen
  useReturnToTab(reload);
  useEffect(() => {
    if (adding) field.current?.querySelector('input')?.focus();
  }, [adding]);
  if (!value && status === 'ready') return null;
  const here = (value ?? []).filter((i) => i.serverId === serverId);
  const nameOf = (id: string) => servers?.find((s) => s.id === id)?.name;
  const from = (i: Instance) => (i.serverId ? (nameOf(i.serverId) ? `„${nameOf(i.serverId)}“` : 'einem anderen Server') : '');
  const toggle = (open: boolean) => (setAdding(open), setError(null));
  const assign = async (i: Instance, to: string | null) => {
    setBusy(true);
    try {
      // Stand der Liste mitgeben: Hat jemand die Instanz inzwischen geändert, wird nichts überschrieben
      await api.instances.save({ id: i.id, expectedVersion: i.version, data: { ...recordInput(i), serverId: to } as unknown as InstanceInput });
      notify.success(to ? 'Instanz zugeordnet' : 'Zuordnung gelöst', to ? `${i.name}: ${serverName}` : `${i.name} bleibt als Instanz bestehen.`);
      toggle(false);
    } catch (e) {
      notify.error(to ? 'Instanz nicht zugeordnet' : 'Zuordnung nicht gelöst', (isApiError(e) && e.fieldErrors?.map((f) => f.message).join(' ')) || errorMessage(e));
    } finally {
      setBusy(false);
      setMove(null);
      reload();
    }
  };
  const choose = (id: string | null) => {
    const i = value?.find((x) => x.id === id);
    if (!i || busy) return;
    setError(null);
    if (i.hosted) setError(`${i.name}: ${INSTANCE_HOSTED_TEXT}`);
    else if (i.serverId) setMove(i);
    else void assign(i, serverId);
  };
  const create = addInTab('instance', serverId);
  return (
    <SectionCard title="Instanzen" icon={Layers} onAdd={write && value ? () => toggle(!adding) : undefined} addLabel="Instanz zuordnen">
      <div data-testid="server-instances">
        {!value ? (
          <Empty>{status === 'error' ? 'Instanzen derzeit nicht verfügbar.' : 'Wird geladen …'}</Empty>
        ) : here.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {here.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-1.5 min-w-0" data-testid="server-instance">
                <a className="font-medium truncate hover:text-[var(--accent)] hover:underline" href={href(`instances/${i.id}`, mod)}>
                  {i.name}
                </a>
                <span className="text-xs text-[var(--muted)] truncate">{i.domain}</span>
                <span className="ml-auto shrink-0">
                  <StatusChip tone={HEALTH[i.status].tone}>{HEALTH[i.status].label}</StatusChip>
                </span>
                {write ? (
                  i.hosted ? (
                    <HoverHint label={INSTANCE_HOSTED_TEXT} className="size-8 shrink-0 items-center justify-center text-[var(--muted)]">
                      <Lock size={16} aria-hidden />
                    </HoverHint>
                  ) : (
                    <IconButton icon={Unlink} label={`Zuordnung von „${i.name}“ lösen`} size="sm" isDisabled={busy} onPress={() => void assign(i, null)} data-testid="server-instance-release" />
                  )
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Keine Instanzen auf diesem Server.</Empty>
        )}
        {adding && value ? (
          <div ref={field} className="mt-3">
            <SearchSelect
              label={<RecordLabel kind="instance" id={null}>Instanz zuordnen</RecordLabel>}
              aria-label="Instanz zuordnen"
              value={null}
              onChange={choose}
              options={value.filter((i) => i.serverId !== serverId).map((i) => ({ value: i.id, label: i.name, description: [i.domain, i.serverId ? `${i.hosted ? 'läuft auf' : 'zugeordnet zu'} ${from(i)}` : ''].filter(Boolean).join(' · ') || undefined }))}
              isDisabled={busy}
              error={error}
              action={create ? { ...create, onAction: (q) => (toggle(false), create.onAction(q)) } : undefined}
              strict
              data-testid="server-instance-assign"
            />
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={!!move}
        title="Instanz anders zuordnen"
        message={move ? `„${move.name}“ ist ${from(move)} zugeordnet. Stattdessen „${serverName}“ zuordnen? Auf den Servern selbst ändert sich dadurch nichts.` : ''}
        confirmLabel="Zuordnen"
        pending={busy}
        onClose={() => setMove(null)}
        onConfirm={() => move && void assign(move, serverId)}
      />
    </SectionCard>
  );
}

const BACKUP_TONE: Record<SiteBackupHealth, 'success' | 'warning' | 'danger'> = { ok: 'success', warning: 'warning', critical: 'danger' };
const sizeText = (b: number | null) => (b == null ? '' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/** Website-Sicherungen eines Hosting-Servers (Stand der stündlichen Abfrage; nur bei Hosting-Servern) */
export function ServerSiteBackupsCard({ serverId, mod }: { serverId: string; mod: string }) {
  const { api } = useApp();
  const { value } = useLoad(() => api.siteBackups.server(serverId), [api, serverId]);
  if (!value || (!value.checkedAt && !value.error && !value.sites.length)) return null;
  return (
    <SectionCard title="Sites-Backup" icon={DatabaseBackup} href={href('monitoring/site-backups', 'monitoring')}>
      <div data-testid="server-site-backups">
        {value.error ? <p className="text-sm text-[var(--danger)] mb-1">Abfrage fehlgeschlagen: {value.error}</p> : null}
        {value.cron === false ? <p className="text-sm text-[var(--danger)] mb-1">Der tägliche Lauf ist auf dem Server nicht eingerichtet.</p> : null}
        {value.sites.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {value.sites.map((x) => (
              <li key={x.domain} className="flex items-center gap-2 py-1.5 min-w-0">
                {x.instanceId ? (
                  <a className="font-medium truncate hover:text-[var(--accent)] hover:underline" href={href(`instances/${x.instanceId}`, mod)}>
                    {x.domain}
                  </a>
                ) : (
                  <span className="font-medium truncate">{x.domain}</span>
                )}
                <span className="text-xs text-[var(--muted)] truncate">{[`${x.count} aufbewahrt`, sizeText(x.bytes)].filter(Boolean).join(' · ')}</span>
                <span className="ml-auto shrink-0" title={x.lastError ?? undefined}>
                  <StatusChip tone={BACKUP_TONE[x.health]}>{x.text}</StatusChip>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Keine Websites auf diesem Server.</Empty>
        )}
      </div>
    </SectionCard>
  );
}

/** Zugangsdaten des Servers bzw. der Instanz (nur Titel und Benutzer; Passwort nur auf der Seite Zugangsdaten) */
export function LinkedCredentialsCard({ serverId, instanceId, mod: _mod }: { serverId?: string; instanceId?: string; mod: string }) {
  const { api } = useApp();
  const can = useCan();
  const { value } = useLoad(async () => (can('credentials.read') ? (await listAll<Credential>(api.credentials, {})).filter((c) => (serverId ? c.serverId === serverId : c.instanceId === instanceId)) : null), [api, serverId, instanceId]);
  if (value === null) return null;
  return (
    <SectionCard title="Zugangsdaten" icon={LockKeyhole} href={href('credentials', 'server')}>
      <div data-testid="linked-credentials">
        {!value ? (
          <Empty>Wird geladen …</Empty>
        ) : value.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {value.map((c) => (
              <li key={c.id} className="py-1.5 flex items-center gap-2 min-w-0">
                <span className="font-medium truncate">{c.title}</span>
                <span className="text-xs text-[var(--muted)] truncate">{c.username}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Keine Zugangsdaten hinterlegt.</Empty>
        )}
      </div>
    </SectionCard>
  );
}

/** Tickets zu diesem Server (Feld „Server“ im Ticket) */
export function ServerTicketsCard({ serverId }: { serverId: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value } = useLoad(async () => (can('tickets.read') ? (await listAll<Ticket>(api.tickets, {})).filter((t) => t.serverId === serverId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : null), [api, serverId]);
  if (value === null) return null;
  return (
    <SectionCard title="Tickets" icon={TicketIcon}>
      <div data-testid="server-tickets">
        {!value ? (
          <Empty>Wird geladen …</Empty>
        ) : value.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {value.slice(0, 6).map((t) => (
              <li key={t.id} className="py-1.5 flex items-center gap-2 min-w-0">
                <a className="font-medium truncate hover:text-[var(--accent)] hover:underline" href={href(`tickets/${t.id}`, 'tickets')}>
                  {t.number ? `${t.number} · ` : ''}
                  {t.subject}
                </a>
                <span className="ml-auto text-xs text-[var(--muted)] shrink-0">
                  {TICKET_STATUS_TEXT[t.status]} · {fmt.date(t.createdAt.slice(0, 10))}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Keine Tickets zu diesem Server.</Empty>
        )}
        <Button size="sm" variant="ghost" className="mt-2" onPress={() => navigate(href('tickets/new', 'tickets', { server: serverId }))} isDisabled={!can('tickets.write')}>
          Ticket zu diesem Server anlegen
        </Button>
      </div>
    </SectionCard>
  );
}

/** SSH-Schlüssel: nur zugeordnete anzeigen, „Schlüssel zuordnen“ statt Häkchenliste */
export function SshKeysCard({ keys, value, onChange, disabled }: { keys: SshPublicKey[]; value: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
  const assigned = value.map((id) => keys.find((k) => k.id === id)).filter((k): k is SshPublicKey => !!k);
  const free = keys.filter((k) => !value.includes(k.id));
  return (
    <SectionCard title="SSH-Keys" icon={KeyRound} href={href('keys', 'server')}>
      <div data-testid="server-sshkeys">
        {assigned.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm mb-3">
            {assigned.map((k) => (
              <li key={k.id} className="py-1.5 flex items-center gap-2 min-w-0" data-testid="sshkey-assigned">
                <span className="font-medium truncate">{k.name}</span>
                <span className="text-xs text-[var(--muted)]">{k.keyType}</span>
                <span className="ml-auto" />
                {!disabled ? <IconButton icon={Trash2} label={`${k.name} entfernen`} size="sm" variant="ghost" onPress={() => onChange(value.filter((x) => x !== k.id))} tooltip={false} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)] mb-3">Noch keine Schlüssel zugeordnet.</p>
        )}
        {!disabled ? (
          free.length ? (
            <SelectField label={<RecordLabel kind="sshKey" id={null}>Schlüssel zuordnen</RecordLabel>} aria-label="Schlüssel zuordnen" value={null} onChange={(id) => id && onChange([...value, id])} options={free.map((k) => ({ value: k.id, label: `${k.name} (${k.keyType})` }))} data-testid="sshkey-assign" />
          ) : keys.length ? (
            <p className="text-xs text-[var(--muted)]">Alle vorhandenen Schlüssel sind zugeordnet.</p>
          ) : (
            <p className="text-xs text-[var(--muted)]">Noch keine öffentlichen Schlüssel hinterlegt (Seite SSH-Keys).</p>
          )
        ) : null}
      </div>
    </SectionCard>
  );
}
