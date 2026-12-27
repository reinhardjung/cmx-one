import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickBillingAddress, pickMainAddress, type Address, type ZipEntry } from '@cmx/contracts';
import pg from 'pg';
import { expect, it } from 'vitest';
import { upgradeEntries } from '../../apps/server/src/data-upgrade';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { ADMIN_URL, dbUrl } from './env';

/** Regel 141 (27.12.2026, Migration 0161): Art der Adresse statt Häkchen, ohne dass sich eine Rechnungsadresse ändert */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));
const KINDS: Address['kind'][] = ['business', 'billing', 'delivery', 'private', 'other'];

interface Row { id: string; contact_id: string; position: number; kind: Address['kind']; label: string; street: string; is_default: boolean; is_billing: boolean; is_delivery?: boolean }
interface Case { contact: string; rows: Row[] }

const make = (kinds: Address['kind'][], def: number, bill: number, labels: string[] = []): Case => {
  const contact = randomUUID();
  // Positionen mit Lücken wie nach dem Entfernen einer Adresse
  return { contact, rows: kinds.map((kind, i) => ({ id: randomUUID(), contact_id: contact, position: i * 2 + 1, kind, label: labels[i] ?? '', street: `Weg ${i}`, is_default: i === def, is_billing: i === bill })) };
};

it('Migration und ältere Datensicherung: jede Kombination behält ihre Rechnungsadresse, nichts geht verloren', async () => {
  const cases: Case[] = [];
  for (let n = 1; n <= 3; n++)
    for (let k = 0; k < KINDS.length ** n; k++) {
      const kinds = Array.from({ length: n }, (_, i) => KINDS[Math.floor(k / KINDS.length ** i) % KINDS.length]!);
      for (let def = -1; def < n; def++) for (let bill = -1; bill < n; bill++) cases.push(make(kinds, def, bill));
    }
  const named = {
    lieferungAlsRechnung: make(['business', 'delivery'], 0, 1),
    privatAlsRechnung: make(['business', 'private'], 0, 1, ['', 'Zuhause']),
    einzigeMitBeidem: make(['business'], 0, 0),
    zweiteGeschaeftlich: make(['business', 'business'], 1, 1),
    artOhneHaekchen: make(['business', 'billing'], 0, -1),
  };
  cases.push(...Object.values(named));
  const before = cases.flatMap((c) => c.rows);

  const name = `cmx_t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
  const db = createPool(dbUrl(name), 2);
  try {
    for (const f of await readdir(DIR)) if (Number(f.slice(0, 4)) < 161) await cp(join(DIR, f), join(old, f));
    await migrate(db, old);
    await db.query("INSERT INTO contact (id, kind, display_name) SELECT id, 'organization', 'Test' FROM unnest($1::uuid[]) id", [cases.map((c) => c.contact)]);
    await db.query(
      `INSERT INTO address (id, contact_id, position, kind, label, street, is_default, is_billing, country_code)
       SELECT id, contact_id, position, kind, label, street, is_default, is_billing, 'CH' FROM json_populate_recordset(null::address, $1::json)`,
      [JSON.stringify(before)],
    );
    await migrate(db, DIR);
    const after = (await db.query('SELECT id::text, contact_id::text, position, kind, label, street, is_delivery FROM address ORDER BY contact_id, position')).rows as Row[];
    const versions = new Map((await db.query('SELECT id::text, version FROM contact')).rows.map((r) => [r.id as string, r.version as number]));
    expect(after).toHaveLength(before.length);
    const byContact = new Map<string, Row[]>();
    for (const r of after) byContact.set(r.contact_id, [...(byContact.get(r.contact_id) ?? []), r]);

    for (const c of cases) {
      const now = byContact.get(c.contact)! as unknown as (Address & Row)[];
      const info = JSON.stringify([c.rows.map((r) => [r.kind, r.is_default, r.is_billing]), now.map((r) => [r.street, r.kind])]);
      const main = c.rows.find((r) => r.is_default) ?? c.rows[0]!;
      const flagged = c.rows.find((r) => r.is_billing);
      // gewollt neu: ohne Häkchen gilt die Art „Rechnung“
      const byKind = c.rows.filter((r) => r.kind === 'billing');
      const bill = flagged ?? byKind.find((r) => r.is_default) ?? byKind[0] ?? main;
      expect(pickBillingAddress(now)!.id, info).toBe(bill.id);
      if (main.kind === 'business' && main !== bill) expect(pickMainAddress(now)!.id, info).toBe(main.id);
      expect(now.map((r) => r.street).sort(), info).toEqual(c.rows.map((r) => r.street).sort());
      expect(new Set(now.map((r) => r.position)).size, info).toBe(now.length);
      const changed = now.some((r, i) => r.id !== c.rows[i]!.id || r.kind !== c.rows[i]!.kind);
      expect(versions.get(c.contact), info).toBe(changed ? 2 : 1);
      // eine Lieferadresse bleibt eine: über die Art, das Häkchen oder (neben einer weiteren) die Bezeichnung
      for (const r of c.rows) if (r.kind === 'delivery') expect(now.some((x) => x.id === r.id && (x.kind === 'delivery' || x.is_delivery || x.label === 'Lieferung')), info).toBe(true);
      expect(now.filter((r) => r.is_delivery).length, info).toBeLessThanOrEqual(now.some((r) => r.kind === 'delivery') ? 0 : 1);
      // nur die bisherige Rechnungsadresse kann ihre Art wechseln
      for (const r of now) if (r.id !== bill.id) expect(r.kind, info).toBe(c.rows.find((x) => x.id === r.id)!.kind);
    }
    const show = (c: Case) => byContact.get(c.contact)!.map((r) => [r.street, r.kind, r.label, r.is_delivery]);
    expect(show(named.lieferungAlsRechnung)).toEqual([['Weg 0', 'business', '', false], ['Weg 1', 'billing', '', true]]);
    expect(show(named.privatAlsRechnung)).toEqual([['Weg 0', 'business', '', false], ['Weg 1', 'billing', 'Privat – Zuhause', false]]);
    expect(show(named.einzigeMitBeidem)).toEqual([['Weg 0', 'business', '', false]]);
    expect(show(named.zweiteGeschaeftlich)).toEqual([['Weg 1', 'business', '', false], ['Weg 0', 'business', '', false]]);
    expect(show(named.artOhneHaekchen)).toEqual([['Weg 0', 'business', '', false], ['Weg 1', 'billing', '', false]]);

    // System → Daten: eine Sicherung aus der Zeit davor ergibt genau dasselbe
    const file: ZipEntry = { name: 'data/address.json', data: new TextEncoder().encode(JSON.stringify(before)) };
    const upgraded = JSON.parse(new TextDecoder().decode((await upgradeEntries(db, [file], 'replace'))[0]!.data)) as Row[];
    const key = (r: Row) => [r.id, r.position, r.kind, r.label, r.is_delivery].join('|');
    expect(upgraded.map(key).sort()).toEqual(after.map(key).sort());
    // eine neue Sicherung bleibt unberührt
    const fresh: ZipEntry = { name: 'data/address.json', data: new TextEncoder().encode(JSON.stringify(after)) };
    expect(await upgradeEntries(db, [fresh], 'replace')).toEqual([fresh]);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
    await rm(old, { recursive: true, force: true });
  }
});
