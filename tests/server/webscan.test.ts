import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, type WebscanInput } from '@cmx/contracts';
import { writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { remoteHooks } from '../../apps/server/src/webscan/remote';
import { resumeWebscans, webscanHooks } from '../../apps/server/src/webscan/run';
import { CMX_KEY, fingerprintOf as fp, SCANNER_IP, serverInput, startFakeScanner, type FakeScanner } from './fake-scanner';
import { Client, startServer } from './helpers';

/**
 * WebScan (Reiny 24.12.2026, Regeln 123 und 169): Adressen prüfen und bestätigen, Scan im Hintergrund immer auf dem verbundenen
 * Scanner, PDF und ZIP in Dateien → „WebScans“; Rechte, Fehler, höchstens drei gleichzeitig, weitere warten.
 */
let scanner: FakeScanner;
/** wartet auch auf Scans, die erst nach einem anderen starten */
async function idle() {
  for (let d: unknown; d !== webscanHooks.done; ) await (d = webscanHooks.done);
}
afterEach(async () => {
  scanner.hold = false;
  await idle();
  webscanHooks.run = undefined;
  webscanHooks.done = undefined;
  netscanHooks.pdf = undefined;
  remoteHooks.pollMs = 3000;
  await scanner.fake.close();
});

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('Fehler erwartet');
};

/** Ersatz für die Python-Skripte; gescannt wird nie auf dem Server von CMX One */
function scripts() {
  const st = { ip: '203.0.113.10', self: '198.51.100.7', calls: [] as string[][] };
  netscanHooks.pdf = async () => Buffer.from('%PDF-1.4 test');
  webscanHooks.run = async (script, args) => {
    st.calls.push([script, ...args]);
    if (args.includes('--nur-ziel')) return { code: 0, stderr: '', stdout: JSON.stringify({ eigene_ip: st.self, ziele: args.filter((a) => a.startsWith('--ziel=')).map((a) => ({ ip: /^[\d.]+$/.test(a.slice(7)) ? a.slice(7) : st.ip, ptr: 'host.example', halter: 'Provider AG', land: 'CH' })) }) };
    if (script !== 'webscan_doku.py') throw new Error(`lokaler Scan: ${script}`);
    await writeFile(args.find((a) => a.startsWith('--html='))!.slice(7), '<html></html>');
    return { code: 0, stderr: '', stdout: JSON.stringify({ name: 'x', ports: 4, hinweise: 3, dringend: 1, gesperrt: true }) };
  };
  return st;
}

/** eigene Firma als Kunde: Sie braucht kein Einverständnis */
async function setup(o: { termix?: TermixConfig | null } = {}) {
  remoteHooks.pollMs = 5;
  scanner = await startFakeScanner();
  const s = await startServer({ termix: o.termix === null ? undefined : scanner.termix });
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  await s.db.query('UPDATE contact SET is_own_company = false WHERE is_own_company');
  const own = await api.contacts.save({ data: { ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: 'Muster AG', displayName: 'Muster AG' } });
  await s.db.query('UPDATE contact SET is_own_company = true WHERE id = $1', [own.id]);
  const input = (o: Partial<WebscanInput> = {}): WebscanInput => ({ contactId: own.id, targetServerId: null, targets: 'kunde.example', domains: 'müster.ch', articleId: null, variantId: null, responsibleUserId: null, notes: [], ...o });
  const create = (o: Partial<WebscanInput> = {}) => api.webscans.save({ data: input(o) });
  /** anlegen, prüfen, starten */
  const start = async (o: Partial<WebscanInput> = {}) => {
    const { id } = await create(o);
    await api.webscans.check(id);
    return { id, ...(await api.webscans.start(id)) };
  };
  return { s, api, input, create, start };
}

describe('WebScan', () => {
  it('prüft die Adressen, scannt sie auf dem Scanner und legt Bericht und Rohdaten in WebScans ab', async () => {
    const st = scripts();
    const { s, api, create, start } = await setup();
    const id = await scanner.add(s, api);
    expect(await api.webscans.setup()).toMatchObject({ scanner: { id, name: 'Scanner', ipAddress: SCANNER_IP, ready: true } });
    const w = await create();
    expect(w).toMatchObject({ state: 'new', customer: 'Muster AG', targets: 'kunde.example', domains: 'xn--mster-kva.ch' });
    expect((await err(api.webscans.start(w.id))).message).toMatch(/zuerst die Adressen prüfen/);
    expect(await api.webscans.check(w.id)).toMatchObject({ state: 'new', consentNeeded: false, consent: null, checked: [{ ip: '203.0.113.10', hostname: 'host.example', owner: 'Provider AG', country: 'CH' }] });
    expect(st.calls[0]).toEqual(['cmx-webscan.py', '--name=Prüfung', '--nur-ziel', '--fern', '--ziel=kunde.example', '--domain=xn--mster-kva.ch']);
    expect(await api.webscans.start(w.id)).toMatchObject({ state: 'running', scanner: expect.any(String) });
    await idle();
    const done = await api.webscans.status(w.id);
    expect(done).toMatchObject({ state: 'done', step: '', scanner: 'Scanner', ports: 4, findings: 3, urgent: 1, blocked: true });
    expect(done.log.map((l) => l.text)).toEqual([expect.stringMatching(/^Bericht erstellt: 4 offene Ports, 3 Hinweise, unvollständig/), 'Scan gestartet über „Scanner“']);
    expect(done.report!.name).toMatch(/^WebScan Muster AG \d{4}-\d\d-\d\d\.pdf$/);
    // gescannt wird die geprüfte Adresse, nicht der Hostname; danach bleibt auf dem Scanner nichts liegen
    expect(scanner.started).toHaveLength(1);
    expect(scanner.started[0]).toContain('--ziel=203.0.113.10');
    expect(scanner.stopped).toBe(1);
    expect(new Set(scanner.fake.execUsers)).toEqual(new Set(['root']));
    expect(Buffer.from(await (await api.files.content(done.data!.id)).arrayBuffer()).toString()).toBe('PK-fern');
    expect((await s.db.query('SELECT d.name FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [done.report!.id])).rows[0].name).toBe('WebScans');
    expect((await s.db.query('SELECT 1 FROM file_link WHERE file_id = $1', [done.report!.id])).rowCount).toBe(0);
    // abgeschlossen: Adressen stehen fest, der nächste Scan ist ein Duplikat und vergleicht mit dem ersten
    const rec = await api.webscans.get(w.id);
    expect(rec).toMatchObject({ state: 'done', finishedAt: expect.any(String) });
    expect((await err(api.webscans.save({ id: w.id, expectedVersion: rec.version, data: { ...rec, targets: '203.0.113.11' } }))).fieldErrors[0]!.field).toBe('targets');
    expect((await err(api.webscans.start(w.id))).code).toBe('conflict');
    const copy = await api.webscans.duplicate(w.id);
    expect(copy).toMatchObject({ state: 'new', targets: 'kunde.example', finishedAt: null });
    await api.webscans.check(copy.id);
    await api.webscans.start(copy.id);
    await idle();
    expect(st.calls.at(-1)!.some((a) => a.startsWith('--vorher='))).toBe(true);
    // der eigene Server von CMX One taugt nie als Scanner, auch nicht unter anderem Namen
    st.self = SCANNER_IP;
    expect((await err(start())).message).toMatch(/Server von CMX One selbst/);
    st.self = '198.51.100.7';
    // der Scanner sieht sich nicht selbst von aussen
    expect((await err(start({ targets: SCANNER_IP }))).fieldErrors[0]).toMatchObject({ field: 'targets', message: expect.stringMatching(/nicht selbst von aussen/) });
  });

  it('scannt ohne Scanner nicht: weder CMX One selbst noch ein anderer verwalteter Server springt ein', async () => {
    const st = scripts();
    const { s, api, create } = await setup();
    const other = await scanner.add(s, api, 'Hosting', '198.51.100.30', false);
    const scannerNow = async () => (await api.webscans.setup()).scanner;
    expect(await scannerNow()).toBeNull();
    const { id } = await create();
    expect((await err(api.webscans.check(id))).message).toMatch(/kein Scanner verbunden/);
    await s.db.query("UPDATE web_scan SET checked_at = now(), ips = '{203.0.113.10}'");
    expect((await err(api.webscans.start(id))).message).toMatch(/kein Scanner verbunden/);
    // Zugang verloren: sichtbar, aber es wird nicht gescannt
    await s.db.query('UPDATE server SET is_scanner = true, access_verified_at = NULL WHERE id = $1', [other]);
    expect(await scannerNow()).toMatchObject({ id: other, ready: false });
    expect((await err(api.webscans.start(id))).message).toMatch(/keinen Zugang mehr zum Scanner „Hosting“/);
    // der Server von CMX One selbst zählt nie
    await s.db.query('UPDATE server SET access_verified_at = now(), hostname = $2 WHERE id = $1', [other, new URL(s.config.publicOrigin).hostname]);
    expect(await scannerNow()).toBeNull();
    expect(st.calls).toEqual([]);
    expect(scanner.started).toEqual([]);
  });

  it('scannt nicht, wenn die Adresse inzwischen gewechselt hat; ein fehlerhafter Scan lässt sich wiederholen', async () => {
    const st = scripts();
    const { s, api, create } = await setup();
    await scanner.add(s, api);
    const { id } = await create();
    await api.webscans.check(id);
    st.ip = '203.0.113.99';
    expect((await err(api.webscans.start(id))).message).toMatch(/hat sich seit der Prüfung geändert/);
    expect(await api.webscans.status(id)).toMatchObject({ state: 'new', checked: null });
    expect(scanner.started).toEqual([]);
    scanner.fail = 'Dieser Rechner steht im geprüften Netz.';
    await api.webscans.check(id);
    await api.webscans.start(id);
    await idle();
    expect(await api.webscans.status(id)).toMatchObject({ state: 'failed', error: 'Dieser Rechner steht im geprüften Netz.', report: null, log: [{ text: 'Dieser Rechner steht im geprüften Netz.' }, {}] });
    expect(scanner.stopped).toBe(1);
    scanner.fail = '';
    await api.webscans.start(id);
    await idle();
    expect(await api.webscans.status(id)).toMatchObject({ state: 'done', error: '' });
    // geänderte Angaben sind nicht mehr geprüft
    const other = await create();
    await api.webscans.check(other.id);
    await api.webscans.save({ id: other.id, expectedVersion: other.version, data: { ...other, domains: 'andere.ch' } });
    expect(await api.webscans.status(other.id)).toMatchObject({ checked: null });
  });

  it('lässt drei Scans gleichzeitig laufen, dieselbe Adresse nie doppelt; weitere warten und starten von selbst', async () => {
    scripts();
    const { s, api, start } = await setup();
    await scanner.add(s, api);
    scanner.hold = true;
    const state = async (id: string) => (await api.webscans.status(id)).state;
    const one = await start({ targets: '203.0.113.1', domains: '' });
    const same = await start({ targets: '203.0.113.1', domains: '' });
    const [two, three, four] = [await start({ targets: '203.0.113.2', domains: '' }), await start({ targets: '203.0.113.3', domains: '' }), await start({ targets: '203.0.113.4', domains: '' })];
    expect([one, same, two, three, four].map((x) => x.state)).toEqual(['running', 'waiting', 'running', 'running', 'waiting']);
    expect(same.log[0]!.text).toMatch(/^Wartet/);
    expect((await err(api.webscans.start(same.id))).code).toBe('conflict');
    await expect.poll(() => scanner.started.length).toBe(3);
    // beim Start räumt der Scanner nur auf, was nicht mehr läuft
    expect(scanner.started.at(-1)).toContain(one.id);
    // ein Platz wird frei: Dieselbe Adresse läuft noch, darum kommt der andere dran
    scanner.hold = [one.id, three.id, four.id];
    await expect.poll(() => state(two.id)).toBe('done');
    await expect.poll(() => state(four.id)).toBe('running');
    expect(await state(same.id)).toBe('waiting');
    scanner.hold = [three.id, four.id, same.id];
    await expect.poll(() => state(same.id)).toBe('running');
    // gelöscht: wartet nicht mehr
    const gone = await start({ targets: '203.0.113.5', domains: '' });
    expect(gone.state).toBe('waiting');
    await api.webscans.remove(gone.id);
    scanner.hold = false;
    await idle();
    expect(await Promise.all([one.id, same.id, three.id, four.id].map(state))).toEqual(['done', 'done', 'done', 'done']);
    expect((await s.db.query('SELECT state FROM web_scan WHERE id = $1', [gone.id])).rows[0].state).toBe('new');
    // Neustart: laufende enden mit Hinweis, wartende starten
    await s.db.query("UPDATE web_scan SET state = 'running' WHERE id = $1", [one.id]);
    await s.db.query("UPDATE web_scan SET state = 'waiting', queued_at = now() WHERE id = $1", [four.id]);
    await resumeWebscans(s.db, new KeyRing(s.config.instanceKey), s.config);
    await idle();
    expect(await api.webscans.status(one.id)).toMatchObject({ state: 'failed', error: expect.stringMatching(/Neustart/) });
    expect(await state(four.id)).toBe('done');
  });

  it('prüft Eingaben und Rechte', async () => {
    scripts();
    const { s, api, input, create } = await setup();
    await scanner.add(s, api);
    for (const [bad, field] of [[{ targets: '--script=x' }, 'targets'], [{ targets: 'a_b' }, 'targets'], [{ domains: 'https://x.ch' }, 'domains'], [{ domains: 'localhost' }, 'domains'], [{ targets: '', domains: '' }, 'targets'], [{ contactId: null }, 'contactId'], [{ contactId: crypto.randomUUID() }, 'contactId'], [{ articleId: crypto.randomUUID(), variantId: crypto.randomUUID() }, 'articleId']] as const)
      expect((await err(create(bad))).fieldErrors[0]?.field, JSON.stringify(bad)).toBe(field);
    const { id } = await create();
    const m = new Client(s.url);
    await m.login('member');
    const w = m.api().webscans;
    for (const p of [() => w.setup(), () => w.save({ data: input() }), () => w.status(id), () => w.check(id), () => w.start(id)]) expect((await err(p())).code).toBe('forbidden');
    expect((await w.list({ page: 1, pageSize: 10 })).total).toBe(0);
  });

  it('ordnet den Bericht dem externen Server zu, von dem aus gescannt wurde', async () => {
    scripts();
    const { s, api, start } = await setup();
    await scanner.add(s, api);
    const ext = await api.servers.save({ data: serverInput({ name: 'Muster AG, Firewall', hostname: 'muster.ch', ipAddress: '203.0.113.10', external: true, status: 'error', ramUsagePercent: 99 }) });
    // CMX überwacht externe Server nicht: kein Zustand
    expect(ext).toMatchObject({ external: true, status: 'unknown', ramUsagePercent: null });
    for (const targetServerId of [ext.id, null]) {
      await start({ targetServerId, targets: '203.0.113.10' });
      await idle();
    }
    const list = (filters: Record<string, string>) => api.webscans.list({ page: 1, pageSize: 10, filters });
    expect((await list({ targetServerId: ext.id })).items.map((r) => [r.customer, r.targetServerId])).toEqual([['Muster AG', ext.id]]);
    expect((await list({ targets: '203.0.113.10', customer: 'muster', state: 'Abgeschlossen' })).total).toBe(2);
    // ein verwalteter Server lässt sich nicht als extern markieren
    const managed = await scanner.add(s, api, 'Hosting', '203.0.113.20', false);
    const cur = await api.servers.get(managed);
    expect((await err(api.servers.save({ id: managed, expectedVersion: cur.version, data: serverInput({ name: 'Hosting', external: true }) }))).fieldErrors[0]!.field).toBe('external');
    // umgekehrt bleibt der Bericht, wenn „Extern“ ausgeschaltet wird
    await api.servers.save({ id: ext.id, expectedVersion: ext.version, data: serverInput({ name: 'Muster AG, Firewall', ipAddress: '203.0.113.10' }) });
    expect((await list({ targetServerId: ext.id })).total).toBe(1);
    expect((await api.servers.list({ page: 1, pageSize: 10, search: 'Muster AG', filters: { external: 'Verwaltet' } })).total).toBe(1);
  });

  const connects = () => {
    scanner.fake.execHandler.fn = (cmd) => ({ stdout: cmd.includes('authorized_keys') ? 'CMX_KEYS_OK\n' : 'CMX_SUDO_OK\n', code: 0 });
    return fp(scanner.fake.serverKey.hex);
  };

  it('verbindet einen eingetragenen Server ohne Kennwort mit dem hinterlegten CMX-Schlüssel', async () => {
    const { s, api } = await setup();
    const fingerprint = connects();
    const saved = await api.servers.save({ data: serverInput({ name: 'CMX · Scanner', ipAddress: SCANNER_IP }) });
    expect(await api.webscans.setup()).toMatchObject({ scanner: null, publicKey: CMX_KEY });
    const x = { name: 'CMX · Scanner', ipAddress: SCANNER_IP, username: 'root', password: '' };
    expect(await api.webscans.addScanner(x)).toEqual({ state: 'confirm', fingerprint });
    // Schlüssel beim Anbieter noch nicht hinterlegt: verständlicher Hinweis, nichts eingebunden
    scanner.fake.authorized.value = false;
    const denied = await err(api.webscans.addScanner({ ...x, fingerprint }));
    expect(denied.fieldErrors[0]).toMatchObject({ field: 'username', message: expect.stringContaining('noch nicht hinterlegt') });
    scanner.fake.authorized.value = true;
    scanner.fake.execUsers.length = 0;
    expect(await api.webscans.addScanner({ ...x, fingerprint })).toEqual({ state: 'ready', serverId: saved.id });
    expect(scanner.fake.execUsers).toEqual(['root', 'cloudmeister']);
    expect(scanner.fake.loginPassword.seen).toEqual([]);
    expect((await api.webscans.setup()).scanner).toEqual({ id: saved.id, name: 'CMX · Scanner', ipAddress: SCANNER_IP, ready: true });
    // Zugang verloren: der bisherige Scanner wird wirklich neu verbunden, nicht nur als verbunden gemeldet
    scanner.fake.authorized.value = false;
    expect((await err(api.webscans.addScanner(x))).fieldErrors[0]!.field).toBe('username');
    scanner.fake.authorized.value = true;
    expect(await api.webscans.addScanner(x)).toEqual({ state: 'ready', serverId: saved.id });
    // neu aufgesetzt, anderer Host-Schlüssel: nie stillschweigend, sondern als neuer Eintrag
    scanner.fake.serverKey.hex = 'ab'.repeat(32);
    expect((await err(api.webscans.addScanner(x))).message).toMatch(/neu aufgesetzt, zuerst seinen Eintrag/);
    // der Server von CMX One selbst wird abgelehnt
    await s.db.query('UPDATE server SET hostname = $2, is_scanner = false WHERE id = $1', [saved.id, new URL(s.config.publicOrigin).hostname]);
    expect((await err(api.webscans.addScanner(x))).fieldErrors[0]).toMatchObject({ field: 'ipAddress', message: expect.stringMatching(/Server von CMX One selbst/) });
  });

  it('verbindet einen neuen Scanner mit IP und Kennwort; er ersetzt den bisherigen', async () => {
    const { s, api } = await setup();
    const fingerprint = connects();
    const old = await scanner.add(s, api, 'Alt', '198.51.100.40');
    const x = { name: 'Scanner', ipAddress: SCANNER_IP, username: 'root', password: 'falsch' };
    expect((await err(api.webscans.addScanner({ ...x, ipAddress: 'x' }))).fieldErrors[0]!.field).toBe('ipAddress');
    // war als extern eingetragen: Mit dem Zugang verwaltet ihn CMX
    await api.servers.save({ data: serverInput({ name: 'Scanner', ipAddress: x.ipAddress, external: true }) });
    // vor der Bestätigung des Fingerabdrucks geht kein Kennwort an den Server
    expect(await api.webscans.addScanner(x)).toEqual({ state: 'confirm', fingerprint });
    expect(scanner.fake.loginPassword.seen).toEqual([]);
    expect((await err(api.webscans.addScanner({ ...x, fingerprint }))).fieldErrors[0]!.field).toBe('password');
    expect((await api.webscans.setup()).scanner!.id).toBe(old);
    const r = await api.webscans.addScanner({ ...x, password: scanner.fake.loginPassword.value, fingerprint });
    expect((await api.webscans.setup()).scanner).toMatchObject({ id: r.state === 'ready' ? r.serverId : '', name: 'Scanner', ready: true });
    expect((await s.db.query('SELECT external FROM server WHERE ip_address = $1::inet', [x.ipAddress])).rows).toEqual([{ external: false }]);
    // drei Versuche, ein Server; Kennwort steht nirgends
    expect((await s.db.query('SELECT count(*)::int AS n, min(ssh_user) AS u FROM server WHERE ip_address = $1::inet', [x.ipAddress])).rows[0]).toEqual({ n: 1, u: 'cloudmeister' });
    expect(JSON.stringify((await s.db.query('SELECT summary FROM audit_log')).rows)).not.toContain(scanner.fake.loginPassword.value);
    // der frühere ist weiterhin verwaltet: zurück geht es ohne Anmeldung
    expect(await api.webscans.addScanner({ ...x, ipAddress: '198.51.100.40', password: '' })).toEqual({ state: 'ready', serverId: old });
    expect((await api.webscans.setup()).scanner!.id).toBe(old);
    expect((await s.db.query('SELECT count(*)::int AS n FROM server WHERE is_scanner')).rows[0].n).toBe(1);
    const m = new Client(s.url);
    await m.login('member');
    expect((await err(m.api().webscans.addScanner(x))).code).toBe('forbidden');
  });
});
