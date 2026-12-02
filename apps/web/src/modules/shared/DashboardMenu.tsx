import { LayoutGrid, ToggleMenu } from '@cmx/core';
import type { useDashboardTiles } from '../../app/hooks';

/** Symbol links vom Modulnamen: Dashboard-Kacheln dieses Moduls ein-/ausblenden. */
export function DashboardMenu({ d }: { d: ReturnType<typeof useDashboardTiles> }) {
  return <ToggleMenu icon={LayoutGrid} label="Dashboard-Kacheln ein-/ausblenden" items={d.tiles.map((t) => ({ ...t, on: d.show(t.key) }))} onToggle={d.toggle} onSetAll={d.setAll} onDefault={d.reset} testId="dashboard-menu" />;
}
