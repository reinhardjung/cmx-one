/** Offene Ports je Server (Regel 184): im System-Ticket und in der Karte „Sicherheit“ entscheiden, was offen bleibt */
import type { ServerPort, ServerPorts } from '@cmx/contracts';
import { Button, notify, SectionCard, ShieldCheck, StatusChip, useFormat, type Tone } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

const stateOf = (p: ServerPort): [string, Tone] =>
  p.state === 'open' ? ['Offen, nicht entschieden', 'warning'] : p.state === 'allowed' ? ['Erlaubt', 'success'] : p.failed ? ['Nicht geschlossen', 'danger'] : p.applied ? ['Geschlossen', 'neutral'] : ['Wird geschlossen', 'accent'];

export function PortList({ value, onChange }: { value: ServerPorts; onChange: (v: ServerPorts) => void }) {
  const { api, session } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const admin = session.user.role === 'admin' && can('servers.write');
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (p: ServerPort, allow: boolean) => {
    setBusy(p.port);
    try {
      onChange(await api.hostSecurity.decidePort(value.serverId, p.port, allow));
      notify.success(allow ? `${p.label} ist erlaubt` : `${p.label} wird geschlossen`, 'Das wirkt innert einer Viertelstunde.');
    } catch (e) {
      notify.error('Nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <ul className="divide-y divide-[var(--separator)] text-sm" data-testid="host-ports">
      {value.ports.map((p) => {
        const [text, tone] = stateOf(p);
        return (
          <li key={p.port} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid={`host-port-${p.port}`}>
            <div className="min-w-0 flex-1 basis-52">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.label}</span>
                <StatusChip tone={tone}>{text}</StatusChip>
              </div>
              <div className="text-xs text-[var(--muted)]">
                {[p.program && `Programm ${p.program}`, p.closeAt && `schliesst sich ohne Antwort am ${fmt.dateTime(p.closeAt)}`, p.decidedAt && `${p.decidedBy}, ${fmt.dateTime(p.decidedAt)}`].filter(Boolean).join(' · ')}
              </div>
            </div>
            {admin ? (
              <div className="flex gap-2">
                {p.state !== 'allowed' ? (
                  <Button size="sm" isDisabled={!!busy} isPending={busy === p.port} onPress={() => void decide(p, true)} data-testid="host-port-allow">
                    Erlauben
                  </Button>
                ) : null}
                {p.state !== 'close' ? (
                  <Button size="sm" isDisabled={!!busy} onPress={() => void decide(p, false)} data-testid="host-port-close">
                    Schliessen
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Karte im Ticket „Unbekannte offene Ports“; bei allen anderen Tickets nichts */
export function TicketPortsCard({ ticketId, version }: { ticketId: string; version: number }) {
  const { api } = useApp();
  const d = useLoad(() => api.hostSecurity.ticketPorts(ticketId), [api, ticketId, version]);
  if (!d.value?.ports.length) return null;
  return (
    <SectionCard title="Offene Ports" icon={ShieldCheck}>
      <PortList value={d.value} onChange={d.setValue} />
    </SectionCard>
  );
}
