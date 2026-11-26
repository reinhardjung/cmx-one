import type { ExternalServiceStatus } from '@cmx/contracts';
import { Activity, Hexagon, IconButton, Network, Server, Shield, Terminal, TrendingUp, Dialog, SimulatedBadge, StatusChip, type LucideIcon } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';

const ICONS: Record<string, LucideIcon> = { uptime: Activity, servers: Server, patch: Terminal, security: Shield, ai: Hexagon, network: Network, search: TrendingUp };

/** Footer-Symbole externer Dienste. Bis Phase 6 ausschliesslich simulierte Schnittstellen – klar gekennzeichnet. */
export function FooterServices() {
  const { api } = useApp();
  const [items, setItems] = useState<ExternalServiceStatus[]>([]);
  const [sel, setSel] = useState<ExternalServiceStatus | null>(null);
  useEffect(() => {
    api.integrations.status().then(setItems, () => setItems([]));
  }, [api]);
  return (
    <>
      <div className="flex items-center gap-0.5 overflow-x-auto" data-testid="footer-services">
        {items.map((s) => {
          const Icon = ICONS[s.key] ?? Activity;
          return <IconButton key={s.key} icon={Icon} label={`${s.label} (${s.integration})`} size="sm" onPress={() => setSel(s)} />;
        })}
      </div>
      <Dialog open={!!sel} onClose={() => setSel(null)} title={sel?.label ?? ''} size="sm" testId="service-dialog">
        {sel ? (
          <div className="space-y-3 text-sm">
            <p>
              Vorgesehene Integration: <strong>{sel.integration}</strong>
            </p>
            {sel.state === 'unavailable' ? <StatusChip tone="danger">Nicht erreichbar</StatusChip> : <SimulatedBadge />}
            <p className="text-[var(--muted)]">{sel.detail}</p>
            <p className="text-xs text-[var(--muted)]">Die konkrete Zuordnung dieses Symbols ist vorläufig (siehe docs/phase-0/00-analyse.md, offene Punkte).</p>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
