import type { FleetHost } from '@cmx/contracts';
import { IconButton, Laptop, notify, SectionCard, SimulatedBadge, useFormat, X } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

/**
 * Geräte-Überwachung pro Kunde (FleetDM, Reiny 20.12.2026): Geräte des Kontakts – über die Seriennummer im Inventar
 * oder unter Monitor → FleetDM von Hand zugewiesen. Klick auf den Namen öffnet das Gerät in FleetDM (neuer Tab).
 * Die Karte erscheint nur, wenn FleetDM angebunden ist und der Kontakt Geräte hat.
 */
export function FleetCard({ contactId }: { contactId: string }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { value, status, reload } = useLoad(() => api.fleet.contactHosts(contactId), [api, contactId]);
  const [busy, setBusy] = useState(false);
  if (status !== 'ready' || !value || (!value.configured && !value.simulated) || !value.hosts.length) return null;
  const unassign = async (h: FleetHost) => {
    setBusy(true);
    try {
      await api.fleet.assign(h.id, null);
      notify.success('Zuweisung entfernt', `${h.name} steht wieder unter Monitor → FleetDM.`);
      reload();
    } catch (e) {
      notify.error('Zuweisung nicht entfernt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const issues = (h: FleetHost) =>
    [h.vulnerabilities ? `${h.vulnerabilities} ${h.vulnerabilities === 1 ? 'Schwachstelle' : 'Schwachstellen'}` : '', h.failingPolicies ? `${h.failingPolicies} ${h.failingPolicies === 1 ? 'Richtlinie' : 'Richtlinien'} nicht erfüllt` : '']
      .filter(Boolean)
      .join(' · ');
  return (
    <SectionCard title="Geräte (Fleet)" icon={Laptop} actions={value.simulated ? <SimulatedBadge>Testdaten</SimulatedBadge> : undefined}>
      <ul className="divide-y divide-[var(--separator)] -mx-1" data-testid="contact-fleet">
        {value.hosts.map((h) => (
          <li key={h.id} className="flex items-center gap-2.5 px-1 py-1.5" data-testid="contact-fleet-host">
            <span className="flex-1 min-w-0">
              {h.url ? (
                <a href={h.url} target="_blank" rel="noopener noreferrer" className="block text-sm font-semibold truncate hover:text-[var(--accent)] hover:underline">
                  {h.name}
                </a>
              ) : (
                <span className="block text-sm font-semibold truncate">{h.name}</span>
              )}
              <span className="block text-xs text-[var(--muted)] truncate">{[h.os || h.platform, h.status === 'online' ? '' : `zuletzt ${fmt.dateTime(h.seenAt)}`].filter(Boolean).join(' · ')}</span>
              {issues(h) ? <span className="block text-xs text-[var(--warning)] truncate">{issues(h)}</span> : null}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
              <span className={`inline-block size-[7px] rounded-full ${h.status === 'online' ? 'bg-[var(--success)]' : 'bg-[var(--muted)]'}`} aria-hidden />
              {h.status === 'online' ? 'Online' : 'Offline'}
            </span>
            {h.assignment === 'manual' && can('servers.write') ? (
              <IconButton icon={X} size="sm" variant="ghost" label={`Zuweisung von ${h.name} entfernen`} isDisabled={busy} onPress={() => void unassign(h)} data-testid="contact-fleet-unassign" />
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
