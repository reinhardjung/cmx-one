import { Button, Checkbox, Dialog, notify } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { MODULES } from '../app/nav';
import { DASHBOARD_TILES } from '../modules/dashboard/tiles';

/** R15: Dashboard-Konfiguration synchronisiert Modul- und Kachelsichtbarkeit; je Spalte eine übergeordnete Checkbox (alle/teilweise/keine). */
export function DashboardConfigDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { prefs, updatePrefs } = useApp();
  const [hiddenModules, setHiddenModules] = useState<string[]>(prefs.hiddenModules);
  const [hiddenTiles, setHiddenTiles] = useState<string[]>(prefs.hiddenTiles);
  useEffect(() => {
    if (open) {
      setHiddenModules(prefs.hiddenModules);
      setHiddenTiles(prefs.hiddenTiles);
    }
  }, [open, prefs]);
  const toggleModule = (key: string, visible: boolean) => {
    setHiddenModules((h) => (visible ? h.filter((x) => x !== key) : [...h, key]));
    // Kacheln des Moduls synchron mitschalten
    const tiles: string[] = DASHBOARD_TILES.filter((t) => t.module === key).map((t) => t.key);
    setHiddenTiles((h) => (visible ? h.filter((x) => !tiles.includes(x)) : Array.from(new Set([...h, ...tiles]))));
  };
  const allTilesVisible = hiddenTiles.length === 0;
  const configurable = MODULES.filter((m) => m.key !== 'start');
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Dashboard und Module konfigurieren"
      size="lg"
      testId="dashboard-config"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            data-testid="dashboard-config-save"
            onPress={async () => {
              await updatePrefs({ hiddenModules, hiddenTiles });
              notify.success('Ansicht gespeichert');
              onClose();
            }}
          >
            Speichern
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        <section>
          {/* übergeordnete Checkbox: alle / teilweise / keine */}
          <div className="mb-2 pb-2 border-b border-[var(--separator)]">
            <Checkbox
              label={<span className="font-semibold">Module</span>}
              checked={hiddenModules.length === 0}
              isIndeterminate={hiddenModules.length > 0 && hiddenModules.length < configurable.length}
              onChange={() => (hiddenModules.length === 0 ? (setHiddenModules(configurable.map((m) => m.key)), setHiddenTiles(DASHBOARD_TILES.map((t) => t.key))) : (setHiddenModules([]), setHiddenTiles([])))}
              data-testid="modules-toggle-all"
            />
          </div>
          <ul className="space-y-2 pl-1">
            {configurable.map((m) => (
              <li key={m.key}>
                <Checkbox label={m.label} checked={!hiddenModules.includes(m.key)} onChange={(v) => toggleModule(m.key, v)} data-testid={`cfg-module-${m.key}`} />
              </li>
            ))}
          </ul>
        </section>
        <section>
          <div className="mb-2 pb-2 border-b border-[var(--separator)]">
            <Checkbox
              label={<span className="font-semibold">Dashboard-Kacheln</span>}
              checked={allTilesVisible}
              isIndeterminate={!allTilesVisible && hiddenTiles.length < DASHBOARD_TILES.length}
              onChange={() => setHiddenTiles(allTilesVisible ? DASHBOARD_TILES.map((t) => t.key) : [])}
              data-testid="tiles-toggle-all"
            />
          </div>
          <ul className="space-y-2 pl-1">
            {DASHBOARD_TILES.map((t) => (
              <li key={t.key}>
                <Checkbox
                  label={t.label}
                  checked={!hiddenTiles.includes(t.key)}
                  isDisabled={hiddenModules.includes(t.module)}
                  onChange={(v) => setHiddenTiles((h) => (v ? h.filter((x) => x !== t.key) : [...h, t.key]))}
                  data-testid={`cfg-tile-${t.key}`}
                />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
