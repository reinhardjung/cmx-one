import { describe, expect, it } from 'vitest';
import { moduleOfRoute, MODULES } from '../../apps/web/src/app/nav';

/** Reihenfolge der Menüpunkte je Bereich (DESIGN-DECISIONS.md Nr. 101) */
describe('Menü-Reihenfolge', () => {
  const labels = (key: string) => MODULES.find((m) => m.key === key)!.items.map((i) => i.label);

  it('Dashboard steht zuerst', () => {
    for (const m of MODULES) {
      const at = m.items.findIndex((i) => i.label === 'Dashboard');
      if (at >= 0) expect(at, m.label).toBe(0);
    }
  });

  it('KI: Dashboard und Assistent (Regel 117)', () => {
    expect(labels('assistant')).toEqual(['Dashboard', 'Assistent']);
    expect(moduleOfRoute('ki', 'assistant').key).toBe('assistant');
    expect(moduleOfRoute('assistant', 'assistant').key).toBe('assistant');
  });

  it('Kontakte stehen zuletzt, ausser in Start und Business (danach in Tickets Alarme, Server, Instanzen und in Tickets und Projekten Dateien)', () => {
    for (const m of MODULES) {
      const after = m.key === 'tickets' ? ['mon-alarms', 'servers', 'instances', 'files'] : m.key === 'projects' ? ['files'] : [];
      const items = m.items.filter((i) => !after.includes(i.key));
      const at = items.findIndex((i) => i.key === 'contacts');
      if (at < 0) continue;
      expect(at, m.label).toBe(m.key === 'start' || m.key === 'business' ? 1 : items.length - 1);
    }
  });

  it('Alarme stehen nur im Bereich Tickets, nur für die Administration; alte Links führen dorthin', () => {
    expect(labels('tickets')).toEqual(['Dashboard', 'Tickets', 'Wissen', 'Fernwartung', 'Kontakte', 'Alarme', 'Server', 'Instanzen', 'Dateien']);
    const found = MODULES.flatMap((m) => m.items.filter((i) => i.path === 'monitoring/alarms'));
    expect(found).toHaveLength(1);
    expect(found[0]!.adminOnly).toBe(true);
    expect(moduleOfRoute('monitoring/alarms', 'monitoring').key).toBe('tickets');
    expect(moduleOfRoute('monitoring/wazuh', 'monitoring').key).toBe('monitoring');
  });

  it('Server und Instanzen stehen auch in Tickets; der Bereich bleibt beim Öffnen erhalten (Reiny 25.12.2026)', () => {
    for (const p of ['servers', 'instances', 'servers/123', 'instances/123']) {
      expect(moduleOfRoute(p, 'tickets').key, p).toBe('tickets');
      expect(moduleOfRoute(p, 'server').key, p).toBe('server');
    }
  });

  it('Dateien stehen in Projekte und Tickets zuletzt; der Bereich bleibt beim Öffnen erhalten (Reiny 27.12.2026)', () => {
    for (const key of ['projects', 'tickets']) {
      expect(labels(key).at(-1), key).toBe('Dateien');
      for (const p of ['files', 'files/123']) expect(moduleOfRoute(p, key).key, p).toBe(key);
    }
  });

  it('Bereich Display: Displays, Vorlagen, Kacheln, nur für die Administration; alte Links führen dorthin', () => {
    expect(labels('display')).toEqual(['Displays', 'Vorlagen', 'Kacheln']);
    expect(MODULES.find((m) => m.key === 'display')!.adminOnly).toBe(true);
    expect(MODULES.filter((m) => m.items.some((i) => i.key === 'displays'))).toHaveLength(1);
    for (const old of ['inventory', null, 'start']) expect(moduleOfRoute('displays/123', old).key).toBe('display');
  });

  it('Business ohne Tresor, Zugangsdaten und Newsletter; alte Links öffnen Office, Server behält Zugangsdaten', () => {
    expect(labels('business')).toEqual(['Dashboard', 'Kontakte', 'Artikel', 'Belege', 'Verträge', 'Zahlungen', 'Budget', 'Projekte', 'Server', 'Instanzen', 'Dateien']);
    for (const p of ['vault', 'credentials', 'newsletter']) expect(moduleOfRoute(p, 'business').key, p).toBe('meeting');
    expect(moduleOfRoute('vault', 'files').key).toBe('meeting');
    expect(moduleOfRoute('credentials', 'server').key).toBe('server');
    expect(moduleOfRoute('files', 'business').key).toBe('business');
  });

  it('System: MailScan ist der letzte Scan, danach nur noch der Netzplan (Reiny 24. und 31.12.2026, Regeln 125 und 187)', () => {
    expect(labels('system').slice(-2)).toEqual(['MailScan', 'Netzplan']);
  });

  it('System: Trennlinien nur vor NetScan und vor dem Netzplan (Reiny 24. und 31.12.2026, Regel 101)', () => {
    const lines = MODULES.flatMap((m) => m.items.filter((i, at) => at > 0 && i.group !== m.items[at - 1]!.group).map((i) => `${m.key}:${i.key}`));
    expect(lines).toEqual(['system:netscan', 'system:system-netplan']);
  });

  it('Hauptobjekt folgt direkt auf das Dashboard', () => {
    expect(labels('server')).toEqual(['Dashboard', 'Server', 'Instanzen', 'Zugangsdaten', 'SSH-Keys', 'Snippets', 'Kontakte']);
    // NetScan direkt über WebScan (Reiny 24.12.2026, Regeln 123 und 124)
    expect(labels('system')).toEqual(['Dashboard', 'Daten', 'Backup', 'Video', 'Updates', 'Pakete', 'VPN', 'NetScan', 'WebScan', 'SiteScan', 'MailScan', 'Netzplan']);
    expect(labels('projects')).toEqual(['Dashboard', 'Projekte', 'Aufgaben', 'Kalender', 'Zeiterfassung', 'Kontakte', 'Dateien']);
    expect(labels('meeting')).toEqual(['Dashboard', 'Mail', 'Meetings', 'Kalender', 'Projekte', 'Dateien', 'Tresor', 'Zugangsdaten', 'Newsletter', 'Kontakte']);
    expect(labels('shop')).toEqual(['Dashboard', 'Artikel', 'Server', 'Instanzen', 'Meetings', 'Kontakte']);
  });
});
