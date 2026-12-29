import { permissionsForRole, type CmxApi, type ExportScope, type Permission, type Role } from '@cmx/contracts';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrate } from '../../apps/server/src/db/migrate';
import type { Db } from '../../apps/server/src/db/pool';
import { packBackup, readBackup, runBackupImport, type BackupCtx, type ImportReport } from '../../apps/web/src/modules/shared/backup';
import { Client, emptyDb, startServer } from './helpers';
import { every, fillLists, LISTS, type ListName } from './portability-data';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Export und Import je Liste (Regel 37): derselbe Code wie hinter den Knöpfen, gegen den echten Server.
 * Neue Listen mit `backup=` müssen in LISTS (portability-data.ts) stehen, sonst scheitert der erste Test.
 */
const ME = '00000000-0001-4000-8000-000000000001';
const USER2 = '00000000-0001-4000-8000-000000000002';

const ctx = (api: CmxApi, role: Role = 'admin', without: Permission[] = []): BackupCtx => ({ api, may: (p) => permissionsForRole(role).includes(p as Permission) && !without.includes(p as Permission) });
const pack = async (c: BackupCtx, name: ListName, scope?: ExportScope) => (await packBackup(c, name, LISTS.find(([n]) => n === name)![1], (c.api as any)[name], scope)).zip;
const bring = async (c: BackupCtx, name: ListName, zip: Uint8Array, mode: 'overwrite' | 'skip', change: (r: Record<string, unknown>[]) => Record<string, unknown>[] = (r) => r): Promise<ImportReport> => {
  const p = await readBackup(c, name, 'x.zip', zip);
  return runBackupImport(c, name, { ...p, records: change(p.records) }, mode);
};
const clean = (r: ImportReport) => expect({ errors: r.errors, hints: r.hints }, r.summary).toEqual({ errors: [], hints: [] });

/** Vom Server laufend berechnet oder je Installation verschieden; alles andere muss gleich bleiben */
const VOLATILE = ['version', 'updatedAt', 'updatedBy', 'createdBy', 'myAccess', 'sla'];
/** Inhalt einer Liste; Auswahlwerte, Personen und Zusatzfelder als Name statt Kennung */
async function content(api: CmxApi, name: ListName): Promise<Record<string, any>> {
  const names = new Map<string, string>();
  for (const l of await api.lookups.all()) names.set(l.id, `Wert ${l.type} ${l.label}`);
  for (const u of await api.users.list()) names.set(u.id, `Person ${u.displayName}`);
  for (const b of await api.addressBooks.list()) names.set(b.id, `Buch ${b.isDefault ? 'Firma' : b.name}`);
  for (const m of ['contacts', 'articles'] as const) for (const f of await api.customFields.list(m)) names.set(f.id, `Feld ${m} ${f.label}`);
  const walk = (v: any): any => {
    if (typeof v === 'string') return names.get(v) ?? v;
    if (Array.isArray(v)) return v.map(walk);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.includes(k)).map(([k, x]) => [k, walk(x)])) : v;
  };
  return Object.fromEntries((await every((api as any)[name])).map((r) => [r.id, walk(r)]));
}
const fileText = async (api: CmxApi) => {
  const out: Record<string, unknown> = {};
  for (const f of (await api.files.list({ page: 1, pageSize: 1000, includeArchived: true })).items) out[f.id] = [f.name, f.sizeBytes, [...f.links].sort()];
  return out;
};

async function source() {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  const made = await fillLists(api, USER2);
  return { s, c, api, made };
}
/** Andere Installation: eigene Kennungen für Auswahlwerte und Personen, keine Datensätze */
async function otherInstall(): Promise<{ db: Db; api: CmxApi; client: Client }> {
  const { db } = await emptyDb();
  await migrate(db, fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url)));
  const s = await startServer({}, db);
  const client = new Client(s.url);
  await client.login('admin');
  return { db, api: client.api(), client };
}

/** Dieselben Personen wie in der Quelle, mit eigenen Kennungen */
async function samePeople(from: CmxApi, db: Db) {
  for (const { id, displayName } of await from.users.list()) {
    if (id === ME) await db.query('UPDATE app_user SET display_name = $1 WHERE id = $2', [displayName, id]);
    else await db.query("INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES (gen_random_uuid(), 'x:' || $1, $1, md5($1) || '@example.invalid', 'member')", [displayName]);
  }
}
/** Alle Listen beider Seiten vergleichen */
async function sameContent(a: { api: CmxApi; made: Record<ListName, any> }, b: { api: CmxApi }) {
  for (const [n] of LISTS) {
    const want = await content(a.api, n);
    // «Das bin ich» gehört zum Benutzer, nicht zum Kontakt; ohne Kundennummer angelegte Kontakte erhalten eine (Entscheid 14.12.2026)
    if (n === 'contacts') for (const x of Object.values(want)) Object.assign(x, { isMe: false }, x.customerNumber ? {} : { customerNumber: expect.stringMatching(/^(KD-.*)?$/) });
    // Automatische Rechnungen sind dort zuerst aus, sonst stellen zwei Installationen dieselbe Rechnung
    if (n === 'agreements') for (const x of Object.values(want)) Object.assign(x, { autoInvoice: false, autoSend: false });
    const got = await content(b.api, n);
    if (n === 'knowledge') {
      // mitgelieferte Beiträge sind auf beiden Seiten da und kommen nicht doppelt
      const titles = (x: any) => Object.values<any>(x).map((e) => e.title).sort();
      expect(titles(got)).toEqual(titles(want));
      expect(got[a.made.knowledge.id]).toEqual(want[a.made.knowledge.id]);
    } else expect(got, n).toEqual(want);
  }
}

describe('Export und Import je Liste', { timeout: 120_000 }, () => {
  it('jede Liste mit Export und Import ist in diesen Tests enthalten', () => {
    const root = fileURLToPath(new URL('../../apps/web/src/modules/', import.meta.url));
    const found = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx')).flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/\bbackup="(\w+)"/g)].map((m) => m[1]));
    expect([...new Set(found)].sort()).toEqual(LISTS.map(([n]) => n).sort());
  });

  it('gleiche Installation: Überspringen und Überschreiben lassen jede Liste unverändert', async () => {
    const { api } = await source();
    const c = ctx(api);
    const before: any = {};
    for (const [n] of LISTS) before[n] = await content(api, n);
    const files = await fileText(api);
    for (const [n] of LISTS) {
      const zip = await pack(c, n);
      const count = Object.keys(before[n]).length;
      const skip = await bring(c, n, zip, 'skip');
      clean(skip);
      expect(skip.summary, n).toBe(`0 neu, 0 überschrieben, ${count} übersprungen`);
      const over = await bring(c, n, zip, 'overwrite');
      clean(over);
      expect(over.summary, n).toBe(`0 neu, ${count} überschrieben, 0 übersprungen`);
      // Übergaben einspielen ändert auch keine Geräte
      for (const [x] of LISTS) expect(await content(api, x), `${x} nach dem Import von ${n}`).toEqual(before[x]);
    }
    expect(await fileText(api)).toEqual(files);
  });

  it('gelöscht oder geändert: der Import stellt den Stand der Datei wieder her, samt Archiv', async () => {
    const { api, made } = await source();
    const c = ctx(api);
    const deleted: string[] = [];
    for (const [n] of [...LISTS].reverse()) {
      const before = await content(api, n);
      const zip = await pack(c, n, { ids: [made[n].id] });
      await (api as any)[n].setArchived(made[n].id, true);
      clean(await bring(c, n, zip, 'overwrite'));
      expect((await content(api, n))[made[n].id], `${n} archiviert`).toEqual(before[made[n].id]);
      const removed = await (api as any)[n].remove(made[n].id).then(() => true, () => false);
      if (!removed) continue; // wird anderswo gebraucht und lässt sich nicht löschen
      deleted.push(n);
      clean(await bring(c, n, zip, 'overwrite'));
      expect((await content(api, n))[made[n].id], `${n} aus dem Papierkorb`).toEqual(before[made[n].id]);
    }
    expect(deleted.length).toBeGreaterThan(5);
  });

  it('anderes CMX One: jede Liste kommt vollständig an, samt Dateien, Bildern, Zusatzfeldern, Personen und Archiv', async () => {
    const a = await source();
    const b = await otherInstall();
    await samePeople(a.api, b.db);
    const problems: Record<string, unknown> = {};
    for (const [n] of LISTS) {
      const r = await bring(ctx(b.api), n, await pack(ctx(a.api), n), 'skip');
      if (r.errors.length || r.hints.length) problems[n] = r;
    }
    expect(Object.keys(problems)).toEqual(['agreements']);
    expect(problems.agreements).toMatchObject({ errors: [], hints: [expect.stringContaining('Automatisch verrechnen ist ausgeschaltet bei: ')] });
    await sameContent(a, b);
    // Inhalt der Anhänge
    for (const id of [a.made.contacts.photoFileId, a.made.contacts.fileIds[0]]) expect(Buffer.from(await (await b.api.files.content(id)).arrayBuffer())).toEqual(Buffer.from(await (await a.api.files.content(id)).arrayBuffer()));
  });

  it('verkehrte Reihenfolge: Fehlendes wird genannt, ein zweiter Import mit «überschreiben» macht alles vollständig', async () => {
    const a = await source();
    const b = await otherInstall();
    await samePeople(a.api, b.db);
    const zips = new Map<ListName, Uint8Array>();
    for (const [n] of LISTS) zips.set(n, await pack(ctx(a.api), n));
    const first: Record<string, ImportReport> = {};
    // auch innerhalb der Datei verkehrt: Person vor der Organisation, Teilaufgabe vor der Aufgabe
    for (const [n] of [...LISTS].reverse()) first[n] = await bring(ctx(b.api), n, zips.get(n)!, 'skip', (r) => [...r].reverse());
    // Was ohne das Fehlende nicht geht, ist deutsch begründet
    for (const e of Object.values(first).flatMap((r) => r.errors)) expect(e).toMatch(/^.+: .*(fehlt hier\. Ohne diese Angabe geht der Eintrag nicht\.|wählen|erforderlich).*$/s);
    expect(first.servers!.errors).toEqual([]);
    expect(first.servers!.hints.join()).toMatch(/Kontakte gibt es hier nicht, die Verknüpfung fehlt bei: .*Büro Cloud.*Zuerst „Kontakte“ importieren, danach diese Datei noch einmal mit „überschreiben“\./);
    expect(first.contacts!.errors).toEqual([]);
    for (const [n] of LISTS) {
      const r = await bring(ctx(b.api), n, zips.get(n)!, 'overwrite');
      expect(r.errors, n).toEqual([]);
      if (n !== 'agreements') expect(r.hints, n).toEqual([]);
    }
    await sameContent(a, b);
  });

  it('mehrere Pakete: Bezüge über die Paketgrenze gehen nicht verloren', async () => {
    const { api } = await source();
    const c = ctx(api);
    const p = await readBackup(c, 'tasks', 'x.zip', await pack(c, 'tasks'));
    const base = { ...p.records[0]!, notes: [], dependsOnIds: [], parentTaskId: null, description: 'ä'.repeat(9000) };
    const ids = Array.from({ length: 200 }, () => crypto.randomUUID());
    // jede hängt an der letzten, die erst im zweiten Paket kommt
    const records = ids.map((id, i) => ({ ...base, id, title: `Paket ${i}`, parentTaskId: i < 199 ? ids[199] : null }));
    const r = await runBackupImport(c, 'tasks', { ...p, records, files: [], existing: [] }, 'skip');
    clean(r);
    expect(r.summary).toBe('200 neu, 0 überschrieben, 0 übersprungen');
    expect((await every(api.tasks)).filter((t) => t.parentTaskId === ids[199])).toHaveLength(199);
  });

  it('eingeschränkte Rechte: Mitglieder exportieren und importieren, was sie dürfen; Fehlendes wird genannt', async () => {
    const a = await source();
    await a.c.login('member');
    const member = ctx(a.api, 'member');
    for (const [n] of LISTS) {
      if (n === 'budgetItems') await expect(pack(member, n), 'Budget nur für Administratoren').rejects.toThrow();
      else {
        const r = await bring(member, n, await pack(member, n), 'overwrite');
        clean(r);
      }
    }
    await a.c.login('admin');
    const zips = new Map<ListName, Uint8Array>();
    for (const [n] of LISTS) zips.set(n, await pack(ctx(a.api), n));

    // ohne Recht auf Dateien: Export sagt, was fehlt
    const deny = async (db: Db, p: Permission) => void (await db.query('INSERT INTO user_permission (user_id, permission, granted) VALUES ($1, $2, false)', [ME, p]));
    await a.c.login('member');
    await deny(a.s.db, 'files.read');
    expect((await packBackup(ctx(a.api, 'member', ['files.read']), 'contacts', 'contact', a.api.contacts, undefined)).missingFiles).toBeGreaterThan(0);

    // anderes CMX One: Mitglied ohne Dateien und ohne neue Auswahlwerte
    const b = await otherInstall();
    await samePeople(a.api, b.db);
    await b.client.login('member');
    await deny(b.db, 'files.write');
    await deny(b.db, 'lookups.write');
    const limited = ctx(b.api, 'member', ['files.write', 'lookups.write']);
    const r = await bring(limited, 'contacts', zips.get('contacts')!, 'skip');
    expect(r.errors).toContainEqual(expect.stringMatching(/^\d+ Dateien nicht übernommen: Dir fehlt das Recht, Dateien hochzuladen\.$/));
    expect(r.errors).toContainEqual(expect.stringMatching(/^Zoë Voll.*: Auswahlwerte fehlen hier: .*„Prüfwert Ä contact\.level“.*Dir fehlt das Recht, sie anzulegen\.$/));

    // nur lesen: weder Export noch Import
    await b.client.login('readonly');
    await expect(bring(ctx(b.api, 'readonly'), 'snippets', zips.get('snippets')!, 'skip')).rejects.toThrow();
    expect(await every(b.api.snippets)).toEqual([]);
  });
});
