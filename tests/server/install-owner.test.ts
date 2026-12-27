import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** 17.12.2026: Einträge der Installation (created_by leer) bekommen beim Login des Administrators ihn als Zuständigen. */
const until = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
  // läuft nach dem Login im Hintergrund; auf langsamen CI-Rechnern bis 20 s (4 s waren zu knapp)
  for (let i = 0; i < 200; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
};

describe('Eigener Server', () => {
  it('ist in der Serverliste gekennzeichnet, von Hand angelegte und gleich benannte Server nicht', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login();
    const own = randomUUID();
    await srv.db.query(`INSERT INTO server (id, name, status, hostname, notes) VALUES ($1, 'example · ONE', 'active', 'one.example.invalid', 'CMX-One-Server dieser Installation')`, [own]);
    const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, own: isOwn, ...data } = await c.api().servers.get(own);
    expect(isOwn).toBe(true);
    const copy = await c.api().servers.save({ data: { ...data, hostname: 'kunde.example.invalid' } });
    expect((await c.api().servers.list({ page: 1, pageSize: 500 })).items.filter((s) => s.own).map((s) => s.id)).toEqual([own]);
    expect(copy.own).toBeUndefined();
  });
});

describe('Zuständig für Einträge der Installation', () => {
  it('Administrator wird Zuständiger des eigenen Servers und Eigentümer des SSH-Schlüssels; Mitarbeitende nicht; gesetzte bleiben', async () => {
    const { srv, idp } = await setupOidc();
    const own = randomUUID();
    const other = randomUUID();
    const key = randomUUID();
    await srv.db.query(`INSERT INTO server (id, name, status, hostname, notes) VALUES ($1, 'example · ONE', 'active', 'one.example.invalid', 'CMX-One-Server dieser Installation')`, [own]);
    await srv.db.query(
      `INSERT INTO ssh_public_key (id, name, key_type, fingerprint, public_key) VALUES ($1, 'Installation', 'ssh-ed25519', 'SHA256:installtest', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIInstallTestKeyBodyOnly installer')`,
      [key],
    );

    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    await new Promise((r) => setTimeout(r, 300));
    expect((await srv.db.query('SELECT responsible_user_id FROM server WHERE id = $1', [own])).rows[0].responsible_user_id).toBeNull();

    const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    const resp = await until(async () => (await srv.db.query('SELECT responsible_user_id FROM server WHERE id = $1', [own])).rows[0].responsible_user_id, (v) => !!v);
    expect(resp).toBe(chef.id);
    // Schlüssel-Besitzer setzt derselbe Hintergrundlauf getrennt vom Server – ebenfalls abwarten (CI, 20.12.2026)
    const keyOwner = await until(async () => (await srv.db.query('SELECT owner_user_id FROM ssh_public_key WHERE id = $1', [key])).rows[0].owner_user_id, (v) => !!v);
    expect(keyOwner).toBe(chef.id);

    // „root (Notzugang)“: leerer Eintrag am eigenen Server, Besitzer Administrator, ohne Passwort; nur einmal
    const creds = await until(async () => (await chef.api.credentials.list({ page: 1, pageSize: 50 })).items, (v) => v.length > 0);
    expect(creds.map((c) => [c.title, c.serverId, c.username, c.hasPassword])).toEqual([['root (Notzugang)', own, 'root', false]]);
    await srv.db.query('UPDATE credential SET deleted_at = now()');
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    await new Promise((r) => setTimeout(r, 300));
    expect((await srv.db.query('SELECT count(*)::int AS n FROM credential')).rows[0].n).toBe(1);

    // von Hand angelegt (created_by gesetzt) oder schon zugeordnet: unverändert
    await srv.db.query(`INSERT INTO server (id, name, status, hostname, created_by, responsible_user_id) VALUES ($1, 'Kunde', 'active', 'k.example.invalid', $2, NULL)`, [other, ada.id]);
    await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    await new Promise((r) => setTimeout(r, 300));
    expect((await srv.db.query('SELECT responsible_user_id FROM server WHERE id = $1', [other])).rows[0].responsible_user_id).toBeNull();
  });
});
