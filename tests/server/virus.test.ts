import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDavFailures } from '../../apps/server/src/dav/app-passwords';
import { virusHooks, virusTick } from '../../apps/server/src/virus/guard';
import { EICAR, fakeClamd } from './fake-clamd';
import { Client, startServer } from './helpers';

/** Virenschutz (Regel 188) mit einer clamd-Attrappe */
let clamd: Awaited<ReturnType<typeof fakeClamd>>;
beforeEach(async () => {
  clamd = await fakeClamd();
  virusHooks.uploadTimeoutMs = 400;
});
afterEach(async () => {
  delete virusHooks.uploadTimeoutMs;
  resetDavFailures();
  await clamd.close();
});
const file = (content: string, name: string) => new File([content], name, { type: 'text/plain' });

async function setup(on = true) {
  const s = await startServer({ clamav: on ? clamd.target : null });
  const c = new Client(s.url);
  await c.login('admin');
  const tickets = async () => (await s.db.query("SELECT i.incident_key AS key, i.state, t.status, t.description FROM alarm_incident i JOIN ticket t ON t.id = i.ticket_id WHERE i.incident_key LIKE 'virus:%' ORDER BY i.incident_key")).rows;
  const scans = async () => (await s.db.query('SELECT name, state, signature FROM virus_scan ORDER BY name, state')).rows;
  const objects = async () => (await s.db.query('SELECT count(*)::int AS n FROM file')).rows[0].n as number;
  return { s, c, api: c.api(), tickets, scans, objects };
}

describe('Virenschutz: Hochladen', () => {
  it('Virus: nicht gespeichert, klare Meldung, ein Ticket; saubere Dateien ohne Spuren', async () => {
    const { s, api, tickets, scans, objects } = await setup();
    const n = await objects();
    const ok = await api.files.upload(file('sauber', 'gut.txt'), {});
    expect(await (await api.files.content(ok.id)).text()).toBe('sauber');
    await expect(api.files.upload(file(EICAR, 'böse.txt'), {})).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('steckt ein Virus') });
    await expect(api.files.replaceContent(ok.id, file(EICAR, 'x.txt'), ok.version)).rejects.toMatchObject({ code: 'validation' });
    expect(await objects()).toBe(n + 1);
    expect(await scans()).toEqual([]);
    const t = await tickets();
    expect(t).toHaveLength(1);
    expect(t[0].description).toMatch(/böse\.txt/);
    expect(t[0].description).toMatch(/Eicar-Test-Signature/);
    // auch im Ordner für halbfertige Uploads bleibt nichts liegen
    expect((await import('node:fs')).readdirSync(join(s.config.storageDir, 'tmp'))).toEqual([]);
  });

  it('WebDAV und Tresor: abgewiesen, das Ticket nennt keinen Namen aus dem Tresor', async () => {
    const { s, c, api, tickets } = await setup();
    const { password, username } = await api.appPasswords.create('Mac');
    const put = (path: string, body: string) => fetch(`${s.url}${path}`, { method: 'PUT', body, headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } });
    expect((await put('/dav/Dateien/a.txt', EICAR)).status).toBe(403);
    expect((await put('/dav/Dateien/._a.txt', EICAR)).status).toBe(403);
    expect((await put('/dav/Dateien/a.txt', 'gut')).status).toBe(201);
    const up = (body: string) => c.fetch(`${s.url}/api/v1/vault/files`, { method: 'POST', body, headers: { 'X-CSRF-Token': c.csrf(), 'X-File-Name': 'geheimer-name.txt', 'Content-Type': 'text/plain' } });
    const bad = await up(EICAR);
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('geheimer-name.txt');
    expect((await up('gut')).status).toBe(200);
    expect(JSON.stringify(await tickets())).not.toContain('geheimer-name');
    expect((await tickets()).map((t) => t.key)).toEqual(['virus:upload:Tresor', 'virus:upload:WebDAV']);
  });

  it('ohne Virenschutz bleibt alles wie bisher', async () => {
    const { s, api, scans } = await setup(false);
    const f = await api.files.upload(file(EICAR, 'a.txt'), {});
    expect(await (await api.files.content(f.id)).text()).toBe(EICAR);
    await virusTick(s.db, s.config);
    expect(await scans()).toEqual([]);
    expect(clamd.state.scans).toBe(0);
  });
});

describe('Virenschutz: Nachholen', () => {
  it('ClamAV antwortet nicht: angenommen, später geprüft, bei Fund gesperrt, nach Fehlalarm freigegeben', async () => {
    const { s, c, api, tickets, scans } = await setup();
    clamd.state.down = true;
    const bad = await api.files.upload(file(EICAR, 'a.txt'), {});
    const copy = await api.files.upload(file(EICAR, 'b.txt'), {});
    const good = await api.files.upload(file('gut', 'c.txt'), {});
    expect((await scans()).map((x) => x.state)).toEqual(['pending', 'pending', 'pending']);
    expect((await api.files.processing(bad.id)).virus).toMatchObject({ state: 'pending' });
    expect(await (await api.files.content(bad.id)).text()).toBe(EICAR);

    clamd.state.down = false;
    await virusTick(s.db, s.config);
    expect((await api.files.processing(good.id)).virus).toBeNull();
    for (const f of [bad, copy]) {
      expect((await api.files.processing(f.id)).virus).toEqual({ state: 'infected', signature: 'Eicar-Test-Signature' });
      await expect(api.files.content(f.id)).rejects.toMatchObject({ code: 'forbidden' });
    }
    const t = await tickets();
    expect(t.length).toBeGreaterThanOrEqual(1);
    expect(t[0].description).toContain(`#/files/${bad.id}`);

    await c.login('member');
    await expect(c.api().files.releaseVirus(bad.id)).rejects.toMatchObject({ code: 'forbidden' });
    await c.login('admin');
    expect((await c.api().files.releaseVirus(bad.id)).virus).toBeNull();
    expect(await (await c.api().files.content(bad.id)).text()).toBe(EICAR);
    await expect(c.api().files.content(copy.id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(c.api().files.releaseVirus(bad.id)).rejects.toMatchObject({ code: 'conflict' });
    // die Freigabe bleibt
    await virusTick(s.db, s.config);
    expect(await (await c.api().files.content(bad.id)).text()).toBe(EICAR);
  });

  it('endgültig gelöscht: auch der gesperrte Inhalt verschwindet; zu gross bleibt vermerkt', async () => {
    const { s, api, scans } = await setup();
    clamd.state.down = true;
    const f = await api.files.upload(file(EICAR, 'a.txt'), {});
    clamd.state.down = false;
    await virusTick(s.db, s.config);
    const key = (await s.db.query('SELECT storage_key FROM file WHERE id = $1', [f.id])).rows[0].storage_key;
    expect(existsSync(join(s.config.storageDir, 'quarantine', key))).toBe(true);
    await api.files.remove(f.id, f.version);
    await api.trash.purge('file', f.id);
    await s.db.query("UPDATE virus_scan SET created_at = now() - interval '2 hours'");
    await virusTick(s.db, s.config);
    expect(existsSync(join(s.config.storageDir, 'quarantine', key))).toBe(false);
    clamd.state.limit = 3;
    await api.files.upload(file('viel zu gross', 'd.txt'), {});
    expect(await scans()).toEqual([{ name: 'd.txt', state: 'skipped', signature: '' }]);
  });

  it('Ausfall über 30 Minuten und alte Signaturen: je ein Ticket, schliesst sich selbst', async () => {
    const { s, tickets } = await setup();
    clamd.state.down = true;
    const t0 = Date.now();
    await virusTick(s.db, s.config, t0);
    expect(await tickets()).toEqual([]);
    await virusTick(s.db, s.config, t0 + 31 * 60_000);
    await virusTick(s.db, s.config, t0 + 32 * 60_000);
    expect(await tickets()).toMatchObject([{ key: 'virus:down', state: 'firing', status: 'open' }]);
    clamd.state.down = false;
    clamd.state.date = new Date(t0 - 9 * 86_400_000);
    // Frische Installation: alte Signaturen aus dem Abbild sind in den ersten zwei Stunden kein Ticket
    await virusTick(s.db, s.config, t0);
    expect(await tickets()).toMatchObject([{ key: 'virus:down', state: 'resolved', status: 'closed' }]);
    await virusTick(s.db, s.config, t0 + 121 * 60_000);
    expect(await tickets()).toMatchObject([{ key: 'virus:down', state: 'resolved', status: 'closed' }, { key: 'virus:old', state: 'firing' }]);
    clamd.state.date = new Date(t0);
    await virusTick(s.db, s.config, t0);
    expect((await tickets())[1]).toMatchObject({ key: 'virus:old', state: 'resolved', status: 'closed' });
  });
});

describe('Virenschutz: Mails des eigenen Mailservers', () => {
  it('Virus abgelehnt mit Ticket, sauber und bei Ausfall angenommen, nur mit Schlüssel', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cmx-virus-'));
    try {
      const provision = join(dir, 'p.json');
      const token = 'x'.repeat(40);
      await writeFile(provision, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin', password: 'p'.repeat(20), domain: 'example.ch', imapHost: 'mail.example.ch', webmailUrl: 'https://webmail.example.ch', virusToken: token }));
      const { s, tickets } = await setup();
      s.config.mailProvisionFile = provision;
      const ask = async (contents: string, login?: string, key = token) => {
        const r = await fetch(`${s.url}/api/v1/mail/virus-check`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ context: { stage: 'data', ...(login ? { sasl: { login } } : {}) }, envelope: { from: { address: 'a@fremd.example' }, to: [{ address: 'info@example.ch' }] }, message: { headers: [['Subject', ' Hallo\r\n']], contents, size: 10 } }),
        });
        return { status: r.status, body: (await r.json()) as { action?: string; response?: { status: number } } };
      };
      expect((await ask('x', undefined, 'y'.repeat(40))).status).toBe(403);
      expect((await ask('Guten Tag')).body).toMatchObject({ action: 'accept', modifications: [{ value: 'clean' }] });
      expect((await ask(EICAR)).body).toMatchObject({ action: 'reject', response: { status: 550 } });
      expect((await ask(EICAR, 'info@example.ch')).body.action).toBe('reject');
      await expect.poll(async () => (await tickets()).map((t) => t.key)).toEqual(['virus:mail-in', 'virus:mail-out:info@example.ch']);
      await clamd.close();
      expect((await ask(EICAR)).body).toMatchObject({ action: 'accept', modifications: [{ value: 'not scanned' }] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
