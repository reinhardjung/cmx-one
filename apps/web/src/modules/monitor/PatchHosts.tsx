/**
 * Liste hinter einer PatchMon-Kachel (Regel 162): alle Server, die die Kachel zählt, mit „Neu starten“ und
 * „Updates installieren und neu starten“. Beides mit Rückfrage und nur für Administratoren; wo es nicht geht, steht der Grund.
 */
import { HOST_ACTION_STATE_TEXT, HOST_ACTIONS, hostActionConfirm, PATCH_TILES, type HostActionKind, type HostActionState, type MonitorDetail, type MonitorTable, type PatchTile } from '@cmx/contracts';
import { Button, Dialog, notify, StatusChip, TileCard, useFormat, type Tone } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { clearTile } from '../../app/tile-filters';
import { DOT, EmptyBox } from '../dashboard/DashboardParts';
import { TileChip } from '../shared/useTileFilter';

type Row = MonitorTable['rows'][number];
type Host = Row & { patch: NonNullable<Row['patch']> };
type Pending = { action: HostActionKind; server: NonNullable<Host['patch']['server']> };

const TONE: Record<HostActionState, Tone> = { queued: 'neutral', running: 'accent', succeeded: 'success', failed: 'danger', unknown_result: 'warning' };
const DOT_TONE = { ok: 'success', warning: 'warning', critical: 'danger', unknown: 'neutral', off: 'neutral' } as const;
const busy = (h: Host) => h.patch.run?.state === 'queued' || h.patch.run?.state === 'running';

export function PatchHosts({ detail, tile, onChanged }: { detail: MonitorDetail; tile: PatchTile; onChanged: () => void }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = session.user.role === 'admin' && can('servers.write');
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [sending, setSending] = useState(false);
  const all = detail.tables.flatMap((t) => t.rows).filter((r): r is Host => !!r.patch);
  const hosts = all.filter((h) => PATCH_TILES[tile].match(h.patch));

  // solange ein Auftrag läuft, öfter nachsehen (sonst jede Minute)
  const open = all.some(busy);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => document.visibilityState === 'visible' && onChanged(), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const run = async () => {
    if (!confirm) return;
    setSending(true);
    try {
      await api.hostSecurity.runAction(confirm.server.id, confirm.action);
      notify.success(`${HOST_ACTIONS[confirm.action].label}: gestartet`, `Das Ergebnis erscheint als Notiz am Server ${confirm.server.name}.`);
      setConfirm(null);
      onChanged();
    } catch (e) {
      notify.error('Nicht gestartet', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="mb-4">
        <TileChip label={PATCH_TILES[tile].label} onClear={clearTile} />
      </div>
      <TileCard title="Server" hint={`${hosts.length} von ${all.length}`} testId="patch-hosts">
        {hosts.length ? (
          <ul className="divide-y divide-[var(--border)]">
            {hosts.map((h, i) => {
              const { server, run: last, reason } = h.patch;
              const name = String(h.cells.name);
              const link = server ? `#/servers/${server.id}?module=server` : h.links?.name;
              const facts = [
                `${h.patch.updates ?? 0} Updates offen, davon ${h.patch.security ?? 0} für die Sicherheit`,
                h.patch.reboot ? 'Neustart nötig' : null,
                h.cells.seen && h.cells.seen !== '—' ? `Letzte Meldung ${h.cells.seen}` : null,
              ].filter(Boolean);
              return (
                <li key={i} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center" data-testid="patch-host">
                  <div className="flex min-w-0 flex-1 gap-3">
                    <span className={`mt-1.5 size-[7px] shrink-0 rounded-full ${DOT[DOT_TONE[h.health ?? 'unknown']]}`} aria-hidden />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {link ? (
                          <a href={link} {...(server ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="text-sm font-semibold break-words hover:text-[var(--accent)] hover:underline" data-testid="patch-host-name">
                            {server?.name ?? name}
                          </a>
                        ) : (
                          <span className="text-sm font-semibold break-words" data-testid="patch-host-name">
                            {name}
                          </span>
                        )}
                        {last ? (
                          <span data-testid="patch-host-run">
                            <StatusChip tone={TONE[last.state]}>
                              {last.action === 'updates_reboot' ? 'Updates und Neustart' : 'Neustart'}: {HOST_ACTION_STATE_TEXT[last.state]}
                            </StatusChip>
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-[var(--muted)]">{facts.join(' · ')}</p>
                      {last?.finishedAt ? <p className="mt-1 text-xs text-[var(--muted)]">Beendet {fmt.dateTime(last.finishedAt)}. Einzelheiten stehen als Notiz am Server.</p> : null}
                      {admin && reason ? (
                        <p className="mt-1 text-xs" data-testid="patch-host-reason">
                          Hier nicht möglich: {reason}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {admin && server && !reason ? (
                    <div className="flex flex-col gap-2 sm:flex-row lg:shrink-0">
                      <Button size="sm" variant="secondary" isDisabled={busy(h)} onPress={() => setConfirm({ action: 'reboot', server })} data-testid="patch-host-reboot">
                        Neu starten
                      </Button>
                      <Button size="sm" variant="primary" isDisabled={busy(h)} onPress={() => setConfirm({ action: 'updates_reboot', server })} data-testid="patch-host-updates">
                        Updates installieren und neu starten
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyBox>Kein Server passt zu diesem Filter.</EmptyBox>
        )}
      </TileCard>
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm ? HOST_ACTIONS[confirm.action].label : ''}
        testId="patch-confirm"
        footer={
          <>
            <Button variant="ghost" onPress={() => setConfirm(null)}>
              Abbrechen
            </Button>
            <Button variant="primary" isPending={sending} onPress={() => void run()} data-testid="patch-confirm-run">
              Ausführen
            </Button>
          </>
        }
      >
        {confirm ? (
          <div className="space-y-2 text-sm">
            <p className="font-semibold break-words">
              {confirm.server.name}
              {confirm.server.hostname && confirm.server.hostname !== confirm.server.name ? ` (${confirm.server.hostname})` : ''}
            </p>
            <p>{hostActionConfirm(confirm.action, confirm.server.own)}</p>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
