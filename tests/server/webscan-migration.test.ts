import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { upgradeEntries } from '../../apps/server/src/data-upgrade';
import { migrate } from '../../apps/server/src/db/migrate';
import { emptyDb } from './helpers';

/** Regel 169 (29.12.2026, Migration 0186): Bisherige Berichte und Einverständnisse bleiben als Einträge erhalten */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));

it('macht aus bisherigen WebScans und offenen Einverständnissen je einen Eintrag', async () => {
  const { db } = await emptyDb();
  const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
  try {
    await cp(DIR, old, { recursive: true });
    for (const f of await readdir(old)) if (Number(f.slice(0, 4)) >= 186) await rm(join(old, f));
    await migrate(db, old);
    const [user, contact, scanner] = [randomUUID(), randomUUID(), randomUUID()];
    await db.query("INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES ($1, 'toni', 'Toni', 't@example.ch', 'admin')", [user]);
    await db.query("INSERT INTO contact (id, kind, display_name, company_name) VALUES ($1, 'organization', 'Muster AG', 'Muster AG')", [contact]);
    await db.query("INSERT INTO server (id, name, status, ip_address, access_fingerprint, access_verified_at) VALUES ($1, 'Scanner', 'active', '198.51.100.9', 'SHA256:' || repeat('a', 43), now())", [scanner]);
    const run = (x: Record<string, unknown>) => {
      const r: Record<string, unknown> = { id: randomUUID(), name: 'Susi', scanner: 'Scanner', server_id: scanner, targets: ['31.165.222.102', '203.0.113.9'], domains: [], state: 'succeeded', started_at: '2026-12-29T20:48:00Z', finished_at: '2026-12-29T20:55:00Z', actor_id: user, ports: 2, ...x };
      return db.query(`INSERT INTO web_scan (${Object.keys(r).join()}) VALUES (${Object.keys(r).map((_, i) => `$${i + 1}`).join()})`, Object.values(r)).then(() => r.id as string);
    };
    const consent = (x: Record<string, unknown>) => {
      const r: Record<string, unknown> = { id: randomUUID(), kind: 'web', contact_id: contact, targets: ['anschluss.muster.ch'], ips: ['203.0.113.10'], domains: ['muster.ch', 'shop.muster.ch'], token: randomUUID(), token_expires_at: new Date(Date.now() + 86_400_000), created_by: user, ...x };
      return db.query(`INSERT INTO scan_consent (${Object.keys(r).join()}) VALUES (${Object.keys(r).map((_, i) => `$${i + 1}`).join()})`, Object.values(r)).then(() => r.id as string);
    };
    const signed = { signed_at: new Date(), signer: 'Mia', signature: 'M1 1', scope: 'always' };
    const used = await consent(signed);
    const open = await consent({});
    const ready = await consent({ ...signed, scope: 'once', ips: [], targets: [], domains: ['neu.ch'] });
    // nichts Offenes: abgelaufen, widerrufen, zu alt
    await consent({ token_expires_at: new Date(Date.now() - 1000) });
    await consent({ ...signed, revoked_at: new Date() });
    await consent({ ...signed, scope: 'once', signed_at: new Date(Date.now() - 40 * 86_400_000) });
    const susi = await run({});
    const customer = await run({ name: 'Muster AG', contact_id: contact, consent_id: used, targets: [], domains: ['muster.ch'], blocked: true });
    const failed = await run({ state: 'failed', error: 'weg' });

    const saved = await Promise.all(
      ['web_scan', 'scan_consent', 'contact', 'server'].map(async (t) => ({ name: `data/${t}.json`, data: new TextEncoder().encode((await db.query(`SELECT json_agg(x)::text AS j FROM ${t} x`)).rows[0].j) })),
    );

    await migrate(db, DIR);
    const rows = (await db.query('SELECT id::text, name, contact_id::text, targets, domains, state, ips, checked_at IS NOT NULL AS checked, created_at, responsible_user_id::text AS u FROM web_scan')).rows;
    expect(rows).toHaveLength(5);
    const of = (id: string) => rows.find((r) => r.id === id)!;
    expect(of(susi)).toMatchObject({ name: 'Susi', contact_id: null, targets: '31.165.222.102, 203.0.113.9', domains: '', state: 'done', u: user });
    expect(new Date(of(susi).created_at).toISOString()).toBe('2026-12-29T20:48:00.000Z');
    expect(of(customer)).toMatchObject({ contact_id: contact, domains: 'muster.ch', state: 'done' });
    expect(of(failed).state).toBe('failed');
    const link = new Map((await db.query('SELECT id::text, web_scan_id::text AS scan FROM scan_consent')).rows.map((r) => [r.id as string, r.scan as string | null]));
    expect(link.get(used)).toBe(customer);
    expect(of(link.get(open)!)).toMatchObject({ contact_id: contact, targets: 'anschluss.muster.ch', domains: 'muster.ch, shop.muster.ch', ips: ['203.0.113.10'], state: 'new', checked: true });
    expect(of(link.get(ready)!)).toMatchObject({ targets: '', domains: 'neu.ch', state: 'new', checked: true });
    expect([...link.values()].filter(Boolean)).toHaveLength(3);
    expect((await db.query('SELECT scan_id::text, ip FROM web_scan_address')).rows).toEqual([{ scan_id: link.get(open), ip: '203.0.113.10' }]);
    expect((await db.query('SELECT id::text FROM server WHERE is_scanner')).rows).toEqual([{ id: scanner }]);

    // eine ältere Sicherung aus „System → Daten“ ergibt dasselbe
    const seen = async () => ({
      scans: (await db.query("SELECT name, contact_id::text, targets, domains, state, ips, checked_at, created_at, responsible_user_id::text AS u FROM web_scan ORDER BY state, name, targets, domains")).rows,
      consents: (await db.query('SELECT k.id::text, w.targets, w.domains, w.state FROM scan_consent k LEFT JOIN web_scan w ON w.id = k.web_scan_id ORDER BY k.id')).rows,
      addresses: (await db.query('SELECT position, ip, owner FROM web_scan_address')).rows,
      scanner: (await db.query('SELECT id::text FROM server WHERE is_scanner')).rows,
    });
    const migrated = await seen();
    const next = await upgradeEntries(db, saved, 'replace');
    await db.query('TRUNCATE web_scan, scan_consent, server CASCADE');
    for (const t of ['server', 'web_scan', 'scan_consent', 'web_scan_address']) {
      const j = new TextDecoder().decode(next.find((e) => e.name === `data/${t}.json`)!.data);
      if (t === 'web_scan') await db.query('ALTER TABLE web_scan DISABLE TRIGGER ALL');
      await db.query(`INSERT INTO ${t} SELECT * FROM json_populate_recordset(null::${t}, $1::json)`, [j]);
    }
    expect(await seen()).toEqual(migrated);
    // eine heutige Sicherung bleibt, wie sie ist
    expect(await upgradeEntries(db, next, 'replace')).toEqual(next);
  } finally {
    await rm(old, { recursive: true, force: true });
  }
});
