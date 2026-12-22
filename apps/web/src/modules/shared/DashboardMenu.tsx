import { DashboardSettingsButton } from '../../app/dashboard-config';
import type { useDashboardTiles } from '../../app/hooks';

/** Symbol links vom Modulnamen (Original: ModuleHeading → DashboardSettingsButton): Dialog „Dashboard konfigurieren“ für diesen Bereich. */
export function DashboardMenu({ d }: { d: ReturnType<typeof useDashboardTiles> }) {
  return <DashboardSettingsButton rootId={d.scope} board={d.scope} />;
}
