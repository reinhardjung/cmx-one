import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loginAs, setupOidc } from './oidc-helpers';

/** Phase 7: Zugänge der Installation landen verschlüsselt im Tresor jedes Administrators (nie per E-Mail). */
const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
  for (let i = 0; i < 40; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
};

describe('Zugänge der Installation im Tresor', () => {
  it('Administrator erhält je Zugang eine Notiz; Mitarbeitende nicht; Klartext nicht in der DB; Änderung aktualisiert', async () => {
    const { srv, idp } = await setupOidc();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-install-'));
    const file = join(dir, 'install_notes.json');
    const notes = [
      { key: 'wazuh', title: 'Wazuh-Dashboard', text: 'https://secure.example.invalid\nBenutzer: admin\nPasswort: Wz-Geheim-1!' },
      { key: 'fleet', title: 'FleetDM', text: 'Passwort: Fl-Geheim-2!' },
      { key: 'Ungültig Schlüssel', title: 'wird übergangen', text: 'x' },
    ];
    await writeFile(file, JSON.stringify(notes));
    srv.config.installNotesFile = file;

    const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    const items = await until(() => chef.api.vault.list(), (v) => v.length >= 2);
    expect(items.map((i) => i.title).sort()).toEqual(['FleetDM', 'Wazuh-Dashboard']);
    const wazuh = items.find((i) => i.title === 'Wazuh-Dashboard')!;
    expect((await chef.api.vault.getNote(wazuh.id)).text).toContain('Wz-Geheim-1!');

    const dump = JSON.stringify((await srv.db.query('SELECT * FROM vault_item')).rows);
    expect(dump).not.toContain('Wz-Geheim-1!');
    expect(dump).not.toContain('Wazuh-Dashboard');

    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    expect(await ada.api.vault.list()).toEqual([]);

    // erneute Anmeldung ohne Änderung: keine Doppelten
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    await new Promise((r) => setTimeout(r, 300));
    expect(await chef.api.vault.list()).toHaveLength(2);

    // geänderter Zugang: dieselbe Notiz wird aktualisiert
    notes[0]!.text = 'Passwort: Wz-Neu-3!';
    await writeFile(file, JSON.stringify(notes));
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    const after = await until(
      async () => (await chef.api.vault.getNote(wazuh.id)).text,
      (t) => t.includes('Wz-Neu-3!'),
    );
    expect(after).toContain('Wz-Neu-3!');
    expect(await chef.api.vault.list()).toHaveLength(2);

    // gelöschte Notiz bleibt gelöscht (Regel 143), auch wenn sich der Zugang ändert; die andere wird weiter aktualisiert
    await chef.api.vault.remove(wazuh.id, (await chef.api.vault.getNote(wazuh.id)).version);
    const fleet = items.find((i) => i.title === 'FleetDM')!;
    notes[0]!.text = 'Passwort: Wz-Neu-4!';
    notes[1]!.text = 'Passwort: Fl-Neu-4!';
    await writeFile(file, JSON.stringify(notes));
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    await until(async () => (await chef.api.vault.getNote(fleet.id)).text, (t) => t.includes('Fl-Neu-4!'));
    expect((await chef.api.vault.list()).map((i) => i.title)).toEqual(['FleetDM']);
  });

  it('ohne Datei oder mit kaputter Datei: Anmeldung funktioniert, keine Notizen', async () => {
    const { srv, idp } = await setupOidc();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-install-'));
    const file = join(dir, 'install_notes.json');
    await writeFile(file, '{kein json');
    srv.config.installNotesFile = file;
    const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    await new Promise((r) => setTimeout(r, 300));
    expect(await chef.api.vault.list()).toEqual([]);
    srv.config.installNotesFile = join(dir, 'fehlt.json');
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    expect(await chef.api.vault.list()).toEqual([]);
  });
});
