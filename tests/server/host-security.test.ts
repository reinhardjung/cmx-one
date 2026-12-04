import { afterEach, describe, expect, it } from 'vitest';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { serverJobTick } from '../../apps/server/src/hostsec/jobs';
import { vulnHooks } from '../../apps/server/src/hostsec/vuln';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';
import { createHash } from 'node:crypto';

/**
 * 7.4 Host-Sicherheit wie Altversion: Status nur lesend, WAF/GeoBlocking je Domain nach Freigabe (Caddy-Ablehnung →
 * vorherige Konfiguration), Host-Reparatur im 5-Minuten-Fenster, Schwachstellen aus Wordfence (Testersatz).
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const CID = 'a'.repeat(64);
const IMG = 'sha256:' + 'b'.repeat(64);
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  vulnHooks.fetch = undefined;
});
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const sec = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `\n@@CMX:${k}\n${v}`).join('') + '\n@@CMX:end\n';
const STATUS = sec({
  caddy: 'v2.10.0 h1:abc',
  caddy_active: 'active',
  caddy_modules: 'http.handlers.waf\nhttp.matchers.maxmind_geolocation',
  cmx_layout: 'writable',
  cmx_files: '# cmx-domain: shop.example.ch\n# cmx-waf: detection\n# cmx-geo: off\n# cmx-domain: alt.example.ch\n# cmx-waf: blocking\n# cmx-geo: block:CN,RU',
  imports: 'import /etc/caddy/cmx/shop.example.ch.caddy',
  geodb: '1796000000',
  coraza_events: `shop.example.ch\t${JSON.stringify({ transaction: { unix_timestamp: 1796300000000000000, request: { uri: '/?s=<script>' } }, messages: [{ message: 'XSS', data: { id: 941100, msg: 'XSS Attack Detected via libinjection' } }, { data: { id: 949110 } }] })}\nkaputt`,
  crowdsec_active: 'active',
  crowdsec_decisions: JSON.stringify([{ decisions: [{ value: '203.0.113.7', scope: 'Ip', origin: 'crowdsec', scenario: 'crowdsecurity/http-probing', duration: '3h' }] }]),
  crowdsec_bouncers: JSON.stringify([{ name: 'caddy' }]),
  wazuh_active: 'active',
  wazuh_state: "status='disconnected'",
  wazuh_fim: '<disabled>no</disabled>',
  firewall: 'Status: active',
  ssh_password: 'PasswordAuthentication yes',
  ssh_root: 'PermitRootLogin prohibit-password',
  updates: '12;4',
  reboot: 'yes',
  sudo: 'yes',
});

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, wordfenceUrl: 'http://wordfence.test/feed' });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
  const inst = await api.instances.save({ data: { name: 'Shop', status: 'active', serverId: server.id, domain: 'shop.example.ch', application: 'WordPress', appVersion: '6.6', contactId: null, notes: '', responsibleUserId: null, installPath: '/srv/shop' } });
  await api.wordpress.verifyAccess(server.id);
  await api.wordpress.verifyAccess(server.id, fp(fake.serverKey.hex));
  return { s, c, api, server, inst, f: fake };
}
const drain = async (s: TestServer) => {
  for (let i = 0; i < 20 && (await serverJobTick(s.db, s.config)); i++);
};

describe('7.4 Host-Sicherheit', () => {
  it('Sicherheitsstatus nur lesend: Komponenten, Domains, Coraza-Ereignisse, CrowdSec-Entscheidungen, Handlungsbedarf', async () => {
    const { s, c, api, server, f } = await setup();
    const commands: string[] = [];
    f.execHandler.fn = (cmd) => (commands.push(cmd), cmd.includes('@@CMX') && cmd.includes('cscli decisions') ? { stdout: STATUS, code: 0 } : null);
    await api.hostSecurity.refresh(server.id);
    await drain(s);
    const h = await api.hostSecurity.status(server.id);
    expect(h).toMatchObject({ caddy: 'active', coraza: 'installed', geoip: 'installed', cmxLayout: 'writable', crowdsec: 'active', crowdsecBouncers: 1, wazuh: 'active', wazuhConnection: 'disconnected', wazuhFim: 'enabled', firewall: 'active', sshPasswordAuth: 'yes', sshRootLogin: 'no', securityUpdates: 4, rebootRequired: true, sudo: true, effectiveness: 'unverified' });
    expect(h.domains).toEqual([
      { domain: 'alt.example.ch', wafMode: 'blocking', geo: 'block:CN,RU', imported: false },
      { domain: 'shop.example.ch', wafMode: 'detection', geo: 'off', imported: true },
    ]);
    expect(h.events).toEqual([{ at: new Date(1796300000000).toISOString(), domain: 'shop.example.ch', ruleId: 941100, message: 'XSS Attack Detected via libinjection', uri: '/?s=<script>' }]);
    expect(h.decisions[0]).toMatchObject({ value: '203.0.113.7', scenario: 'crowdsecurity/http-probing' });
    // nur lesend: kein Schreiben, kein Neustart im Ablauf
    expect(commands[0]).not.toMatch(/caddy reload|docker start|> \/etc|mv /);
    await c.login('readonly');
    expect((await c.api().hostSecurity.status(server.id)).caddy).toBe('active');
    await expect(c.api().hostSecurity.refresh(server.id)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('WAF/GeoBlocking: Sollwert prüfen und speichern, nach Freigabe anwenden; abgelehnte Konfiguration bleibt ohne Wirkung', async () => {
    const { s, api, inst, f } = await setup();
    await expect(api.hostSecurity.savePolicy(inst.id, { wafMode: 'blocking', anomalyThreshold: 5, geoMode: 'allow', geoCountries: ['DE'], exclusions: [] }, 0)).rejects.toMatchObject({ code: 'validation' });
    await expect(api.hostSecurity.savePolicy(inst.id, { wafMode: 'detection', anomalyThreshold: 5, geoMode: 'off', geoCountries: [], exclusions: [{ ruleId: 942100, exactPath: '/wp-admin/*', reason: 'x' }] }, 0)).rejects.toMatchObject({ code: 'validation' });
    const saved = await api.hostSecurity.savePolicy(inst.id, { wafMode: 'detection', anomalyThreshold: 10, geoMode: 'allow', geoCountries: ['CH', 'DE'], exclusions: [{ ruleId: 942100, exactPath: '/wp-admin/post.php', reason: 'Editor speichert HTML' }] }, 0);
    expect(saved.version).toBe(1);
    await expect(api.hostSecurity.savePolicy(inst.id, saved.policy, 0)).rejects.toMatchObject({ code: 'conflict' });
    const pv = await api.hostSecurity.previewPolicy(inst.id);
    expect(pv.steps.join('\n')).toContain('/etc/caddy/cmx/shop.example.ch.caddy');
    expect(pv.steps.join('\n')).toContain('CRS-Regel 942100 nur für /wp-admin/post.php');
    let snippet = '';
    f.execHandler.fn = (cmd) => {
      const b64 = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d/.exec(cmd)?.[1];
      if (b64) {
        snippet = Buffer.from(b64, 'base64').toString('utf8');
        return { stdout: 'CMX_WAF_APPLIED:shop.example.ch\n' + snippet, code: 0 };
      }
      return { stdout: STATUS, code: 0 };
    };
    await api.hostSecurity.applyPolicy(inst.id, pv.intentHash, 'waf-0001-abcdef');
    await drain(s);
    expect(snippet).toContain('allow_countries CH DE');
    expect(snippet).toContain('SecRuleEngine DetectionOnly');
    expect(snippet).toContain('tx.inbound_anomaly_score_threshold=10');
    expect(snippet).toContain('SecRule REQUEST_FILENAME "@streq /wp-admin/post.php" "id:9901000,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=942100"');
    const after = await api.hostSecurity.wordpress(inst.id);
    expect(after).toMatchObject({ version: 1, appliedVersion: 1, observed: { domain: 'shop.example.ch', imported: true } });
    // neue Fassung, Caddy lehnt ab → Auftrag fehlgeschlagen, angewendet bleibt Fassung 1
    await api.hostSecurity.savePolicy(inst.id, { ...saved.policy, wafMode: 'blocking' }, 1);
    const pv2 = await api.hostSecurity.previewPolicy(inst.id);
    f.execHandler.fn = (cmd) => (cmd.includes('caddy reload') ? { stdout: '', stderr: 'Error: adapting config', code: 134 } : { stdout: STATUS, code: 0 });
    const j = await api.hostSecurity.applyPolicy(inst.id, pv2.intentHash, 'waf-0002-abcdef');
    await drain(s);
    expect(await api.hostSecurity.job(j.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('vorherige ist wieder aktiv') });
    expect((await api.hostSecurity.wordpress(inst.id)).appliedVersion).toBe(1);
    // Vorschau gilt nur für die gespeicherte Fassung
    await api.hostSecurity.savePolicy(inst.id, { ...saved.policy, anomalyThreshold: 20 }, 2);
    await expect(api.hostSecurity.applyPolicy(inst.id, pv2.intentHash, 'waf-0003-abcdef')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('Host-Reparatur: gestoppte Container lesen, Start nur im freigegebenen Fenster und mit unverändertem Abbild', async () => {
    const { s, api, server, f } = await setup();
    let started = false;
    f.execHandler.fn = (cmd) =>
      cmd.includes('docker start')
        ? ((started = true), { stdout: 'Zustand: running|healthy\nCMX_STARTED\n', code: 0 })
        : cmd.includes('status=exited')
          ? { stdout: `\n@@CMX:containers\n${started ? '' : `${CID}|${IMG}|/wordpress-shop|exited|shop|wordpress\n`}kaputt|x\n@@CMX:end\n`, code: 0 }
          : null;
    await api.hostSecurity.refreshContainers(server.id);
    await drain(s);
    const list = await api.hostSecurity.containers(server.id);
    expect(list).toEqual([expect.objectContaining({ containerId: CID, imageId: IMG, name: 'wordpress-shop', project: 'shop', service: 'wordpress', state: 'exited' })]);
    const pv = await api.hostSecurity.previewRepair(server.id, CID);
    expect(Date.parse(pv.window!.end) - Date.parse(pv.window!.start)).toBe(300_000);
    expect(pv.steps.join('\n')).toContain('docker start aaaaaaaaaaaa');
    await expect(api.hostSecurity.repair(server.id, CID, { start: pv.window!.start, end: new Date(Date.parse(pv.window!.end) + 1000).toISOString() }, pv.intentHash, 'rep-0001-abcdef')).rejects.toMatchObject({ code: 'validation' });
    const j = await api.hostSecurity.repair(server.id, CID, pv.window!, pv.intentHash, 'rep-0002-abcdef');
    expect((await api.hostSecurity.repair(server.id, CID, pv.window!, pv.intentHash, 'rep-0002-abcdef')).id).toBe(j.id);
    await drain(s);
    expect(await api.hostSecurity.job(j.id)).toMatchObject({ state: 'succeeded', output: expect.stringContaining('CMX_STARTED') });
    expect(await api.hostSecurity.containers(server.id)).toEqual([]);
    // abgelaufenes Fenster: nicht mehr ausgeführt
    await api.hostSecurity.refreshContainers(server.id);
    f.execHandler.fn = (cmd) => (cmd.includes('status=exited') ? { stdout: `\n@@CMX:containers\n${CID}|${IMG}|/wordpress-shop|exited|shop|wordpress\n@@CMX:end\n`, code: 0 } : { stdout: 'CMX_STARTED', code: 0 });
    await drain(s);
    const pv2 = await api.hostSecurity.previewRepair(server.id, CID);
    const j2 = await api.hostSecurity.repair(server.id, CID, pv2.window!, pv2.intentHash, 'rep-0003-abcdef');
    await s.db.query("UPDATE server_job SET window_end = now() - interval '1 second' WHERE id = $1", [j2.id]);
    await drain(s);
    expect((await api.hostSecurity.job(j2.id)).state).toBe('expired');
  });

  it('Schwachstellen: Wordfence-Feed nur für installierte Komponenten, Befund nach Versionsbereich, Schlüssel verschlüsselt', async () => {
    const { s, api, inst } = await setup();
    await s.db.query("INSERT INTO wp_status (instance_id, checked_at, wp_version) VALUES ($1, now(), '6.6.2')", [inst.id]);
    await s.db.query("INSERT INTO wp_component (instance_id, kind, slug, name, version, active) VALUES ($1, 'plugin', 'shop', 'Shop', '2.0.0', true), ($1, 'plugin', 'safe', 'Safe', '3.0.0', true)", [inst.id]);
    const KEY = 'K'.repeat(40);
    let auth = '';
    vulnHooks.fetch = (async (_url: string, init?: RequestInit) => {
      auth = String((init?.headers as Record<string, string>).Authorization);
      if (auth !== `Bearer ${KEY}`) return new Response('no', { status: 401 });
      const feed = {
        'id-1': { id: 'id-1', title: 'Shop <= 2.0.5 – SQL Injection', cve: 'CVE-2026-0001', cvss: { score: 9.8 }, references: ['https://example.invalid/a'], software: [{ type: 'plugin', slug: 'shop', affected_versions: { '* - 2.0.5': { from_version: '*', from_inclusive: true, to_version: '2.0.5', to_inclusive: true } }, patched_versions: ['2.0.6'] }] },
        'id-2': { id: 'id-2', title: 'Safe < 3.0.0', software: [{ type: 'plugin', slug: 'safe', affected_versions: { x: { from_version: '*', from_inclusive: true, to_version: '3.0.0', to_inclusive: false } } }] },
        'id-3': { id: 'id-3', title: 'Fremd', software: [{ type: 'plugin', slug: 'nicht-installiert', affected_versions: { x: { from_version: '*', to_version: '*' } } }] },
        'id-4': { id: 'id-4', title: 'WordPress Core 6.6.0–6.6.2', software: [{ type: 'core', slug: 'wordpress', affected_versions: { x: { from_version: '6.6.0', from_inclusive: true, to_version: '6.6.2', to_inclusive: true } }, patched_versions: ['6.6.3'] }] },
      };
      return new Response(JSON.stringify(feed), { status: 200 });
    }) as typeof fetch;
    const v0 = await api.hostSecurity.vulnSettings();
    expect(v0).toMatchObject({ keyConfigured: false, state: 'not_configured' });
    await expect(api.hostSecurity.saveVulnSettings({ apiKey: 'kurz', expectedVersion: 0 })).rejects.toMatchObject({ code: 'validation' });
    await api.hostSecurity.saveVulnSettings({ apiKey: KEY, expectedVersion: 0 });
    const stored = (await s.db.query('SELECT api_key FROM vuln_source WHERE id = 1')).rows[0].api_key as Buffer;
    expect(stored.toString('utf8')).not.toContain(KEY);
    const v1 = await api.hostSecurity.refreshVulns();
    expect(v1).toMatchObject({ state: 'available', advisories: 3 });
    const st = await api.hostSecurity.wordpress(inst.id);
    expect(st.findings.map((x) => x.advisoryId)).toEqual(['id-1', 'id-4']);
    expect(st.findings[0]).toMatchObject({ slug: 'shop', detectedVersion: '2.0.0', cvss: 9.8, fixVersions: ['2.0.6'], cve: 'CVE-2026-0001' });
    // falscher Schlüssel → Quelle „nicht erreichbar“, Fehler ohne Schlüssel
    await api.hostSecurity.saveVulnSettings({ apiKey: 'X'.repeat(40), expectedVersion: 1 });
    await expect(api.hostSecurity.refreshVulns()).rejects.toMatchObject({ code: 'unavailable' });
    const v2 = await api.hostSecurity.vulnSettings();
    expect(v2).toMatchObject({ state: 'unavailable', error: 'Wordfence lehnt den Schlüssel ab.' });
  });
});
