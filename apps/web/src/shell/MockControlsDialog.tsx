import { Button, Checkbox, Dialog, SelectField, SimulatedBadge } from '@cmx/core';
import type { Role } from '@cmx/contracts';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import type { MockControls } from '../adapters/mock/db';

/**
 * Mock-Steuerung (nur Frontend Edition): simuliert Latenz, Fehler, Leerzustände, Rollen und Dienstausfälle,
 * damit alle UI-Zustände reproduzierbar geprüft werden können. Nicht Bestandteil des Produktionsbuilds.
 */
export function MockControlsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { api } = useApp();
  const db = (api as unknown as { db?: { controls: MockControls; setControls: (p: Partial<MockControls>) => void; reset: () => void } }).db;
  const [c, setC] = useState<MockControls | null>(db?.controls ?? null);
  useEffect(() => {
    if (open && db) setC({ ...db.controls });
  }, [open, db]);
  if (!db || !c) return null;
  const apply = () => {
    db.setControls(c);
    window.location.reload();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Mock-Steuerung"
      description="Frontend Edition: alle Daten und Schnittstellen sind simuliert."
      size="md"
      testId="mock-controls"
      footer={
        <div className="flex w-full justify-between gap-2">
          <Button variant="danger-soft" onPress={() => (db.reset(), window.location.reload())} data-testid="mock-reset">
            Testdaten zurücksetzen
          </Button>
          <div className="flex gap-2">
            <Button onPress={onClose}>Abbrechen</Button>
            <Button variant="primary" onPress={apply} data-testid="mock-apply">
              Anwenden
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <SimulatedBadge>Simulierte Umgebung</SimulatedBadge>
        <SelectField
          label="Rolle"
          required
          value={c.role}
          onChange={(v) => v && setC({ ...c, role: v as Role })}
          options={[
            { value: 'admin', label: 'Admin' },
            { value: 'member', label: 'Mitarbeitende' },
            { value: 'readonly', label: 'Nur lesen' },
          ]}
          data-testid="mock-role"
        />
        <SelectField
          label="Latenz"
          required
          value={String(c.latency)}
          onChange={(v) => v && setC({ ...c, latency: Number(v) })}
          options={[
            { value: '0', label: 'Keine' },
            { value: '120', label: 'Normal (120 ms)' },
            { value: '1500', label: 'Langsam (1,5 s)' },
          ]}
        />
        <SelectField
          label="Fehlersimulation"
          required
          value={c.failure}
          onChange={(v) => v && setC({ ...c, failure: v as MockControls['failure'] })}
          options={[
            { value: 'none', label: 'Keine Fehler' },
            { value: 'lists', label: 'Laden schlägt fehl' },
            { value: 'save', label: 'Speichern schlägt fehl' },
          ]}
          data-testid="mock-failure"
        />
        <Checkbox label="Leere Listen simulieren" checked={c.empty} onChange={(v) => setC({ ...c, empty: v })} />
        <Checkbox label="Externe Dienste nicht erreichbar" checked={c.servicesDown} onChange={(v) => setC({ ...c, servicesDown: v })} />
      </div>
    </Dialog>
  );
}
