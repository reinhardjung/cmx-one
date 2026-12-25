import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DisplayPairStart, DisplayView, ZipEntry } from '@cmx/contracts';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { upgradeEntries } from '../../apps/server/src/data-upgrade';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { ADMIN_URL, dbUrl } from './env';
import { Client, ORIGIN, startServer } from './helpers';

/** Hell oder Dunkel je Display statt je Vorlage (25.12.2026, Migration 0155) */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));
const id = (n: number) => `00000000-00ab-4000-8000-${String(n).padStart(12, '0')}`;

describe('Migration 0155', () => {
  it('Displays übernehmen das Design ihrer ersten Vorlage, gespeicherte Zeiten bleiben', async () => {
    const name = `cmx_t_${randomBytes(6).toString('hex')}`;
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
    const db = createPool(dbUrl(name), 2);
    try {
      for (const f of await readdir(DIR)) if (Number(f.slice(0, 4)) < 155) await cp(join(DIR, f), join(old, f));
      await migrate(db, old);
      await db.query("INSERT INTO display_template (id, name, design) VALUES ($1, 'Hell', 'light'), ($2, 'Dunkel', 'dark')", [id(1), id(2)]);
      await db.query("INSERT INTO display_device (id, name, screen, secret_hash) VALUES ($1, 'A', 'vorlagen', 'a'), ($2, 'B', 'vorlagen', 'b'), ($3, 'C', 'it-lage', 'c')", [id(11), id(12), id(13)]);
      await db.query('INSERT INTO display_device_template (device_id, position, template_id, seconds) VALUES ($1, 1, $3, 20), ($1, 2, $4, 45), ($2, 1, $4, 20), ($2, 2, $3, 20)', [id(11), id(12), id(1), id(2)]);
      await migrate(db, DIR);
      const rows = (await db.query("SELECT name, design, reload_token <> '' AS reload FROM display_device ORDER BY name")).rows;
      expect(rows).toEqual([{ name: 'A', design: 'light', reload: true }, { name: 'B', design: 'dark', reload: true }, { name: 'C', design: 'dark', reload: true }]);
      expect((await db.query('SELECT seconds FROM display_device_template WHERE device_id = $1 ORDER BY position', [id(11)])).rows).toEqual([{ seconds: 20 }, { seconds: 45 }]);
    } finally {
      await db.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
      await rm(old, { recursive: true, force: true });
    }
  });
});

it('ältere Datensicherung: Das Design kommt von der ersten Vorlage', async () => {
  const entry = (n: string, rows: unknown[]): ZipEntry => ({ name: `data/${n}.json`, data: new TextEncoder().encode(JSON.stringify(rows)) });
  const out = await upgradeEntries(null as never, [
    entry('display_template', [{ id: id(1), design: 'light' }, { id: id(2), design: 'dark' }]),
    entry('display_device', [{ id: id(11) }, { id: id(12) }, { id: id(13), design: 'light' }]),
    entry('display_device_template', [{ device_id: id(11), position: 2, template_id: id(2) }, { device_id: id(11), position: 1, template_id: id(1) }]),
  ], 'replace');
  const devices = JSON.parse(new TextDecoder().decode(out.find((e) => e.name === 'data/display_device.json')!.data)) as { design: string }[];
  expect(devices.map((d) => d.design)).toEqual(['light', 'dark', 'light']);
});

it('Design am Display: dunkel als Vorgabe, änderbar, fehlt = unverändert; die Anzeige erhält es auch bei festen Bildschirmen', async () => {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  const p = (await (await fetch(`${s.url}/api/v1/display/pair`, { method: 'POST', headers: { Origin: ORIGIN } })).json()) as DisplayPairStart;
  const input = { name: 'Büro', screen: 'it-lage' as const, options: { ticketGroups: [], greeting: '', line: '', wifiSsid: '', wifiPassword: '', wifiShowPassword: false } };
  const d = await api.displays.claim({ ...input, code: p.code });
  expect(d.design).toBe('dark');
  expect((await api.displays.save(d.id, { ...input, design: 'light' }, d.version)).design).toBe('light');
  expect((await api.displays.save(d.id, input, d.version + 1)).design).toBe('light');
  await expect(api.displays.save(d.id, { ...input, design: 'bunt' as never }, d.version + 2)).rejects.toMatchObject({ code: 'validation' });
  const v = (await (await fetch(`${s.url}/api/v1/display/view`, { headers: { Authorization: `Bearer ${p.secret}` } })).json()) as Extract<DisplayView, { state: 'ready' }>;
  expect(v).toMatchObject({ screen: 'it-lage', design: 'light' });
});
