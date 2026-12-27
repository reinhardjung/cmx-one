import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Db } from '../../apps/server/src/db/pool';
import { ensureDoctorSnippet, ensureRootCredential, OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import { startServer } from './helpers';

/** Regel 143: Was CMX One oder die Installation von selbst anlegt, entsteht genau einmal. Gelöscht bleibt gelöscht. */
const ownServer = async (db: Db, name = 'CMX') =>
  (await db.query("INSERT INTO server (id, name, status, hostname, notes) VALUES (gen_random_uuid(), $1, 'active', 'one.example.ch', $2) RETURNING id", [name, OWN_SERVER_NOTE])).rows[0].id as string;
const count = async (db: Db, sql: string) => Number((await db.query(`SELECT count(*) AS n FROM ${sql}`)).rows[0].n);

describe('Einträge der Installation', () => {
  it('Notzugang und Doctor-Snippet kommen auch nach dem Leeren des Papierkorbs nicht wieder', async () => {
    const s = await startServer();
    const admin = (await s.db.query("SELECT id FROM app_user WHERE role = 'admin' LIMIT 1")).rows[0].id as string;
    // ohne eigenen Server kein Vermerk: sonst fehlten die Einträge, wenn er später dazukommt
    expect(await ensureDoctorSnippet(s.db)).toBe(false);
    await ownServer(s.db);
    expect(await ensureRootCredential(s.db, s.config.instanceKey, admin)).toBe(true);
    expect(await ensureDoctorSnippet(s.db)).toBe(true);
    await s.db.query("DELETE FROM credential WHERE title = 'root (Notzugang)'");
    await s.db.query("DELETE FROM snippet WHERE name = 'CMX One Doctor'");
    expect(await ensureRootCredential(s.db, s.config.instanceKey, admin)).toBe(false);
    expect(await ensureDoctorSnippet(s.db)).toBe(false);
  });

  it('own-server.sh (läuft bei jedem Update): SSH-Schlüssel, Zuordnung und Betriebssystem nur einmal', async () => {
    const s = await startServer();
    const root = mkdtempSync(join(tmpdir(), 'own-server-'));
    const [bin, home] = [join(root, 'bin'), join(root, 'home')];
    mkdirSync(join(root, 'services'), { recursive: true });
    mkdirSync(join(home, '.ssh'), { recursive: true });
    mkdirSync(bin);
    const put = (f: string, c: string) => {
      writeFileSync(f, c);
      chmodSync(f, 0o755);
    };
    cpSync('deploy/services/own-server.sh', join(root, 'services/own-server.sh'));
    // Rootprüfung nur im Test überspringen (EUID lässt sich nicht nachstellen)
    writeFileSync(join(root, 'services/own-server.sh'), readFileSync(join(root, 'services/own-server.sh'), 'utf8').replace('[[ $EUID -eq 0 ]]', '[[ 0 -eq 0 ]]'));
    // nachgestellte Datenbankverbindung: schreibt jeden SQL-Auftrag mit, ausgeführt wird er unten gegen die echte Datenbank
    put(join(root, 'cmx.sh'), `#!/usr/bin/env bash\nfor a; do last=$a; done\nprintf '%s\\0' "$last" >>"${root}/sql"\n`);
    put(join(bin, 'curl'), '#!/bin/sh\necho 203.0.113.7\n');
    put(join(bin, 'id'), '#!/bin/sh\nexit 0\n');
    put(join(bin, 'getent'), `#!/bin/sh\necho "chef:x:1:1::${home}:/bin/sh"\n`);
    const key = 'AAAAC3NzaC1lZDI1NTE5AAAAIGNteC1vbmUtdGVzdC1rZXktMDEyMzQ1Njc4OWFiY2RlZg';
    put(join(bin, 'ssh-keygen'), '#!/bin/sh\ncat >/dev/null\necho "256 SHA256:testfingerabdruck chef (ED25519)"\n');
    writeFileSync(join(home, '.ssh/authorized_keys'), `ssh-ed25519 ${key} chef@mac\n`);
    const update = async () => {
      writeFileSync(join(root, 'sql'), '');
      const r = spawnSync('bash', [join(root, 'services/own-server.sh')], { env: { PATH: `${bin}:${process.env.PATH}`, SUDO_USER: 'chef' }, encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      for (const sql of readFileSync(join(root, 'sql'), 'utf8').split('\0').filter((x) => x.trim())) await s.db.query(sql);
    };
    const KEYS = "ssh_public_key WHERE fingerprint = 'SHA256:testfingerabdruck'";

    await update(); // erster Start vor der Einrichtung: noch kein eigener Server
    expect(await count(s.db, KEYS)).toBe(0);
    const id = await ownServer(s.db);
    await update();
    expect(await count(s.db, KEYS)).toBe(1);
    expect(await count(s.db, `server_ssh_key WHERE server_id = '${id}'`)).toBe(1);
    const os = (await s.db.query('SELECT os, host(ip_address) AS ip FROM server WHERE id = $1', [id])).rows[0] as { os: string; ip: string };
    expect(os.os).not.toBe('');
    expect(os.ip).toBe('203.0.113.7');

    // Zuordnung entfernt, Betriebssystem aus der Nachschlagetabelle gelöscht: das nächste Update lässt beides
    await s.db.query('DELETE FROM server_ssh_key WHERE server_id = $1', [id]);
    await s.db.query("DELETE FROM lookup_value WHERE type = 'server.os' AND label = $1", [os.os]);
    await update();
    expect(await count(s.db, `server_ssh_key WHERE server_id = '${id}'`)).toBe(0);
    expect(Number((await s.db.query("SELECT count(*) AS n FROM lookup_value WHERE type = 'server.os' AND label = $1", [os.os])).rows[0].n)).toBe(0);
    // Schlüssel endgültig gelöscht: kommt nicht wieder
    await s.db.query(`DELETE FROM ${KEYS}`);
    await update();
    expect(await count(s.db, KEYS)).toBe(0);
  });

  it('setup.sh legt den gelöschten eigenen Server nicht wieder an', async () => {
    const s = await startServer();
    const sh = readFileSync('deploy/services/setup.sh', 'utf8');
    const sql = /-c "(INSERT INTO server \(id, name, status, hostname, notes\)[\s\S]*?)" <\/dev\/null/.exec(sh)![1]!;
    const run = (host: string) => s.db.query(sql.replaceAll('$BASE', 'example.ch').replaceAll('$HOSTNAME_FQDN', host).replaceAll('${SUDO_USER:-root}', 'chef'));
    const OWN = `server WHERE notes = '${OWN_SERVER_NOTE}' AND deleted_at IS NULL`;
    await run('one.example.ch');
    await run('one.example.ch');
    expect(await count(s.db, OWN)).toBe(1);
    await s.db.query(`UPDATE server SET deleted_at = now() WHERE notes = '${OWN_SERVER_NOTE}'`);
    await run('one.example.ch');
    expect(await count(s.db, OWN)).toBe(0);
    await s.db.query(`DELETE FROM server WHERE notes = '${OWN_SERVER_NOTE}'`);
    await run('one.example.ch');
    expect(await count(s.db, OWN)).toBe(0);
  });
});
