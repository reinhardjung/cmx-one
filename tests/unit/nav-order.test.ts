import { describe, expect, it } from 'vitest';
import { MODULES } from '../../apps/web/src/app/nav';

/** Reihenfolge der Menüpunkte je Bereich (DESIGN-DECISIONS.md Nr. 101) */
describe('Menü-Reihenfolge', () => {
  const labels = (key: string) => MODULES.find((m) => m.key === key)!.items.map((i) => i.label);

  it('Dashboard steht zuerst', () => {
    for (const m of MODULES) {
      const at = m.items.findIndex((i) => i.label === 'Dashboard');
      if (at >= 0) expect(at, m.label).toBe(0);
    }
  });

  it('Kontakte stehen zuletzt, ausser in Start und Business', () => {
    for (const m of MODULES) {
      const at = m.items.findIndex((i) => i.key === 'contacts');
      if (at < 0) continue;
      expect(at, m.label).toBe(m.key === 'start' || m.key === 'business' ? 1 : m.items.length - 1);
    }
  });

  it('Hauptobjekt folgt direkt auf das Dashboard', () => {
    expect(labels('server')).toEqual(['Dashboard', 'Server', 'Instanzen', 'Zugangsdaten', 'SSH-Keys', 'Snippets', 'Kontakte']);
    expect(labels('projects')).toEqual(['Dashboard', 'Projekte', 'Aufgaben', 'Kalender', 'Zeiterfassung', 'Kontakte']);
    expect(labels('meeting')).toEqual(['Dashboard', 'Mail', 'Meetings', 'Kalender', 'Projekte', 'Dateien', 'Tresor', 'Zugangsdaten', 'Kontakte']);
    expect(labels('shop')).toEqual(['Dashboard', 'Artikel', 'Server', 'Instanzen', 'Meetings', 'Kontakte']);
  });
});
